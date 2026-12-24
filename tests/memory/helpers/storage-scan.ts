// 掃原始碼，找出所有會寫進瀏覽器儲存的地方（kv 鍵、localStorage 鍵、IndexedDB 庫名）。
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";

export type ScanKey = { store: "kv" | "localStorage"; kind: "key" | "prefix"; value: string; at: string };
export type ScanResult = { keys: ScanKey[]; databases: { value: string; at: string }[]; unresolved: string[] };

type FileInfo = { path: string; source: ts.SourceFile; consts: Map<string, ts.Expression>; fns: Map<string, ts.Expression>; imports: Map<string, { from: string; name: string }> };
type Resolved = { kind: "key" | "prefix"; value: string };

const KV_CALLS = new Set(["kvSet", "kvSetAsync", "registerKvMigration", "registerDynamicPrefix"]);

function listFiles(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (!["node_modules", "server", "api", "qa-preview"].includes(entry.name)) listFiles(full, out);
        } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(full);
    }
    return out;
}

/** 函式只有一個 return 時，拿那個 return 的內容（鍵名產生器大多長這樣） */
function returnedExpression(fn: ts.FunctionLikeDeclaration): ts.Expression | undefined {
    if (!fn.body) return undefined;
    if (!ts.isBlock(fn.body)) return fn.body;
    let found: ts.Expression | undefined;
    const visit = (node: ts.Node) => {
        if (ts.isFunctionLike(node)) return;
        if (ts.isReturnStatement(node) && node.expression) found = node.expression;
        ts.forEachChild(node, visit);
    };
    fn.body.forEachChild(visit);
    return found;
}

function readInfo(root: string, path: string): FileInfo {
    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const info: FileInfo = { path, source, consts: new Map(), fns: new Map(), imports: new Map() };
    const visit = (node: ts.Node) => {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
            const init = node.initializer;
            if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
                const ret = returnedExpression(init);
                if (ret) info.fns.set(node.name.text, ret);
            } else if (!info.consts.has(node.name.text)) info.consts.set(node.name.text, init);
        }
        if (ts.isFunctionDeclaration(node) && node.name) {
            const ret = returnedExpression(node);
            if (ret) info.fns.set(node.name.text, ret);
        }
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
            const spec = node.moduleSpecifier.text;
            const from = spec.startsWith("@/") ? join(root, spec.slice(2)) : spec.startsWith(".") ? resolve(path, "..", spec) : "";
            const named = node.importClause?.namedBindings;
            if (from && named && ts.isNamedImports(named)) {
                for (const item of named.elements) info.imports.set(item.name.text, { from, name: (item.propertyName ?? item.name).text });
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
    return info;
}

export function scanStorage(root: string): ScanResult {
    const infos = new Map<string, FileInfo>();
    for (const dir of ["lib", "components", "app"]) for (const path of listFiles(join(root, dir))) infos.set(path, readInfo(root, path));
    const lookupFile = (from: string) => infos.get(`${from}.ts`) ?? infos.get(`${from}.tsx`) ?? infos.get(join(from, "index.ts"));

    const resolveExpr = (expr: ts.Expression, info: FileInfo, depth = 0): Resolved | null => {
        if (depth > 8) return null;
        if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr)) return resolveExpr(expr.expression, info, depth + 1);
        if (ts.isStringLiteralLike(expr)) return { kind: "key", value: expr.text };
        if (ts.isTemplateExpression(expr)) {
            if (expr.head.text) return { kind: "prefix", value: expr.head.text };
            const first = resolveExpr(expr.templateSpans[0].expression, info, depth + 1);
            if (!first) return null;
            return first.kind === "prefix" ? first : { kind: "prefix", value: first.value + expr.templateSpans[0].literal.text };
        }
        if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
            const left = resolveExpr(expr.left, info, depth + 1);
            return left ? { kind: "prefix", value: left.value } : null;
        }
        if (ts.isIdentifier(expr) || (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression))) {
            const name = ts.isIdentifier(expr) ? expr.text : (expr.expression as ts.Identifier).text;
            const table = ts.isIdentifier(expr) ? "consts" : "fns";
            const local = info[table].get(name);
            if (local && local !== expr) return resolveExpr(local, info, depth + 1);
            const imported = info.imports.get(name);
            const target = imported && lookupFile(imported.from);
            const remote = target && target[table].get(imported.name);
            return remote ? resolveExpr(remote, target, depth + 1) : null;
        }
        return null;
    };

    const result: ScanResult = { keys: [], databases: [], unresolved: [] };
    for (const info of infos.values()) {
        const file = relative(root, info.path).replace(/\\/g, "/");
        const visit = (node: ts.Node) => {
            if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
                const callee = node.expression.getText(info.source);
                const arg = node.arguments?.[0];
                const at = file;
                const isLocal = /(^|\.)localStorage\.setItem$/.test(callee);
                if (arg && (KV_CALLS.has(callee) || isLocal)) {
                    const found = resolveExpr(arg, info);
                    if (!found || !found.value) result.unresolved.push(`${file} ${callee}(${arg.getText(info.source)})`);
                    else result.keys.push({ store: isLocal ? "localStorage" : "kv", ...found, kind: callee === "registerDynamicPrefix" ? "prefix" : found.kind, at });
                }
                if (arg && (/(^|\.)indexedDB\.open$/.test(callee) || callee === "openIndexedDbAtLeast")) {
                    const found = resolveExpr(arg, info);
                    if (found) result.databases.push({ value: found.value, at });
                    else result.unresolved.push(`${file} ${callee}(${arg.getText(info.source)})`);
                }
            }
            if (ts.isClassDeclaration(node) && node.heritageClauses?.some(h => /\bDexie\b/.test(h.getText(info.source)))) {
                const visitSuper = (child: ts.Node) => {
                    if (ts.isCallExpression(child) && child.expression.kind === ts.SyntaxKind.SuperKeyword) {
                        const found = child.arguments[0] && resolveExpr(child.arguments[0], info);
                        if (found) result.databases.push({ value: found.value, at: file });
                        else result.unresolved.push(`${file} Dexie super()`);
                    }
                    ts.forEachChild(child, visitSuper);
                };
                visitSuper(node);
            }
            ts.forEachChild(node, visit);
        };
        visit(info.source);
    }
    return result;
}
