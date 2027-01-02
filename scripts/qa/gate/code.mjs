// 讀程式碼用：認得字串和 JSX，"image/*"、https:// 不會被當成註解。
import ts from "typescript";

export const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
/** 匯入、轉出、import()、require() 寫的模組路徑和行號；註解和一般字串不算 */
export function imports(file, text) {
  const source = parse(file, text), out = [];
  const visit = node => {
    const from = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
      : ts.isExternalModuleReference(node) ? node.expression
      : ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === "require") ? node.arguments[0] : undefined;
    if (from && ts.isStringLiteralLike(from)) out.push({ path: from.text, line: source.getLineAndCharacterOfPosition(from.getStart(source)).line + 1 });
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}
/** 註解換成空白，行數和位置不變 */
export function uncomment(file, text) {
  const source = parse(file, text), marks = new Map();
  const visit = node => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const inside = node.getChildren(source);
    if (inside.length) return inside.forEach(visit);
    if (node.kind !== ts.SyntaxKind.JsxText) for (const one of [...(ts.getTrailingCommentRanges(text, node.pos) ?? []), ...(ts.getLeadingCommentRanges(text, node.pos) ?? [])]) marks.set(one.pos, one.end);
  };
  visit(source);
  let out = "", at = 0;
  for (const [from, to] of [...marks].sort((a, b) => a[0] - b[0])) { if (from < at) continue; out += text.slice(at, from) + text.slice(from, to).replace(/[^\n]/g, " "); at = to; }
  return out + text.slice(at);
}

/** JSX 的文字照 React 的收法：跨行的縮排和空行不算，同一行裡的空格算 */
const jsxText = raw => {
  const lines = raw.split(/\r\n|\n|\r/);
  return lines.map((line, i) => { const head = i ? line.replace(/^[ \t]+/, "") : line; return i < lines.length - 1 ? head.replace(/[ \t]+$/, "") : head; }).filter(Boolean).join(" ");
};
/** 程式的意思：語法樹的形狀加每個字詞。註解和排版不算；字串內容、會改變斷句的換行（return 後換行）算 */
export function meaning(file, text) {
  const source = parse(file, text);
  if (source.parseDiagnostics.length) return text; // 讀不懂就照原文比
  const walk = node => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return "";
    if (node.kind === ts.SyntaxKind.JsxExpression && !node.expression) return ""; // {/* 註解 */}
    if (node.kind === ts.SyntaxKind.JsxText) { const shown = jsxText(text.slice(node.pos, node.end)); return shown && JSON.stringify(shown); }
    const inside = node.getChildren(source);
    if (!inside.length && node.kind !== ts.SyntaxKind.SyntaxList) return `${node.kind}:${JSON.stringify(text.slice(node.getStart(source), node.end))}`;
    return `${node.kind}(${inside.map(walk).filter(Boolean).join(",")})`;
  };
  return walk(source);
}
/** 樣式的意思：拿掉註解和排版用的空白；引號和 url() 裡的內容原樣保留。
 *  先切成字詞，再照「選擇器／宣告」分段：> + ~ 兩邊的空白只有在選擇器裡不算（calc() 裡的要算）。 */
export function cssMeaning(text) {
  const tokens = text.match(/\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|url\(\s*[^"'\s)](?:\\[\s\S]|[^\\)])*\)|\\(?:[0-9a-f]{1,6}\s?|[\s\S])|\s+|[\s\S]/gi) ?? [];
  const namePart = /^(?:[\w%\u0080-\uffff-]|\\[\s\S]+)$/;
  let out = "", segment = [], gap = "", depth = 0, semicolon = false;
  const flush = end => {
    const selector = end === "{" && segment[0]?.token !== "@";
    const combinator = token => selector && /^[>+~]$/.test(token);
    if (end === "}" && !segment.length && semicolon) out = out.slice(0, -1);
    segment.forEach(({ token, gap }, i) => {
      const prev = segment[i - 1]?.token;
      // 值裡的註解把兩邊隔開（0/**/.5em 是兩個值），當空白；選擇器裡的不是後代選擇器（.a/**/.b）
      if (prev !== undefined && (gap === " " || gap && !selector) && !(/^[,(\[:!]$/.test(prev) || /^[,)\]!]$/.test(token) || combinator(prev) || combinator(token))) out += " ";
      // 選擇器裡的註解只有會把兩個字詞黏成一個時留記號
      else if (selector && gap === "/**/" && namePart.test(prev ?? "") && namePart.test(token)) out += "/**/";
      out += token;
    });
    out += end; semicolon = end === ";"; segment = [];
  };
  for (const token of tokens) {
    if (/^\s/.test(token)) { gap = " "; continue; }
    if (token.startsWith("/*")) { gap ||= "/**/"; continue; }
    if (token === "(") depth++; else if (token === ")") depth--;
    if (depth <= 0 && /^[{};]$/.test(token)) flush(token); else segment.push({ token, gap });
    gap = "";
  }
  flush("");
  return out;
}

const printer = ts.createPrinter({ removeComments: true });
const say = (node, source) => printer.printNode(ts.EmitHint.Unspecified, node, source);
/** 加進去會讓測試少跑、或改掉整個檔怎麼跑的寫法 */
const WEAKENS = /\b(?:test|it|describe)\.(?:skip|todo|only)\b|\b(?:skip|todo|only)\s*:\s*(?:true|["'`])|\bt\.(?:skip|todo)\(|\bprocess\.(?:exit|env)\b|\bonTaipeiDevice\(|\b(?:before|after)(?:Each)?\(|\bmock\.timers\b/;
const calls = (node, names) => { let call = ts.isExpressionStatement(node) ? node.expression : null; while (call && (ts.isAwaitExpression(call) || ts.isVoidExpression(call))) call = call.expression; return !!call && ts.isCallExpression(call) && names.test(call.expression.getText()); };
/** 放在最外層不會動到別條測試的：新測試、宣告、有名字的匯入 */
const newOutside = node => calls(node, /^(?:test|it|describe)$/) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isVariableStatement(node) || (ts.isImportDeclaration(node) && !!node.importClause);
/** 放進既有測試裡只會更嚴的：多一條斷言、多一個提示詞入口 */
const newInside = node => calls(node, /^(?:assert(?:\.\w+)*|add)$/) || ts.isVariableStatement(node);
const bodyOf = node => { let found = null; const look = one => { if (found) return; if (ts.isBlock(one) && ts.isFunctionLike(one.parent)) { found = one; return; } ts.forEachChild(one, look); }; look(node); return found; };
const imported = (node, source) => ts.isImportDeclaration(node) ? { from: node.moduleSpecifier.text, names: say(node, source).match(/[\w$]+/g) ?? [] } : null;

function grown(a, A, b, B) {
  if (say(a, A) === say(b, B)) return true;
  const from = imported(a, A), to = imported(b, B);
  if (from || to) return !!from && !!to && from.from === to.from && from.names.every(name => to.names.includes(name));
  const x = bodyOf(a), y = bodyOf(b);
  if (!x || !y) return false;
  const shell = (node, body, source) => { const text = source.text; return say(parse("a.tsx", `${text.slice(node.getStart(source), body.getStart(source))}{}${text.slice(body.end, node.end)}`), source); };
  return shell(a, x, A) === shell(b, y, B) && within(x.statements, A, y.statements, B, newInside);
}
function within(before, A, after, B, fresh) {
  let at = 0;
  for (const node of after) {
    if (at < before.length && grown(before[at], A, node, B)) { at++; continue; }
    if (!fresh(node) || WEAKENS.test(say(node, B))) return false;
  }
  return at === before.length;
}
/** 測試檔只加了新的測試或斷言，原有的一條都沒動（註解掉、包進 if、提早離開都算動到） */
export function onlyAddsTests(file, before, after) {
  const A = parse(file, before), B = parse(file, after);
  return !A.parseDiagnostics.length && !B.parseDiagnostics.length && within(A.statements, A, B.statements, B, newOutside);
}

const LESS = /^(?:skip|only|todo)$/, CALLS = /^(?:test|it|describe|suite)$/, NODE_TEST = /^(?:node:)?test$/;
/** 括號、型別、await 拿掉之後真正的那一段 */
const bare = node => { while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node)) node = node.expression; return node; };
const textIn = raw => { const node = bare(raw); return ts.isStringLiteralLike(node) ? node.text : ""; };
const nameOf = node => ts.isPropertyAccessExpression(node) ? node.name.text : ts.isElementAccessExpression(node) ? textIn(node.argumentExpression) : "";
/** 欄位名稱：skip、"skip"、["skip"] 都一樣 */
const keyOf = name => !name ? "" : ts.isComputedPropertyName(name) ? textIn(name.expression) : name.text ?? "";
/** 從某一種東西拿某個名字，拿到的是什麼：測試函式、測試給的 t，或「.skip」「t.skip」這種關掉測試的 */
const member = (kind, name) => {
  if (["module", "test"].includes(kind) && (name === "default" || CALLS.test(name)) || kind === "context" && name === "test") return "test";
  return !LESS.test(name) ? null : ["module", "test"].includes(kind) ? `.${name}` : kind === "context" && name !== "only" ? `t.${name}` : null;
};
/**
 * 測試裡會讓它不跑、或只跑它自己的寫法：{ how, title, nth, line }，nth 是同一個檔裡同名測試的第幾個。
 * 不看字，看這個名字是從哪裡來的：改名、解構、包括號、選項先存成變數都認得；資料剛好叫 skip、別的東西叫 t 都不算。
 * 跨檔案傳來的看不到，整套測試跑的時候有被跳過的也會擋（tests.mjs）。
 */
export const weakenings = (file, text) => /\b(?:skip|only|todo)\b/.test(text) ? examine(file, text).found : [];
/** 這個檔有幾個叫這個名字的測試 */
export const testsNamed = (file, text, title) => examine(file, text).titles.filter(one => one === title).length;
function examine(file, text) {
  const name = `/${file.split("/").at(-1)}`, source = parse(name, text), host = { getSourceFile: one => one === name ? source : undefined, getDefaultLibFileName: () => "", writeFile() {}, getCurrentDirectory: () => "/", getCanonicalFileName: one => one, useCaseSensitiveFileNames: () => true, getNewLine: () => "\n", fileExists: one => one === name, readFile: () => undefined };
  const checker = ts.createProgram([name], { noLib: true, noResolve: true, allowJs: true, types: [] }, host).getTypeChecker();
  const all = [], out = [], known = new Map(), gather = node => { all.push(node); ts.forEachChild(node, gather); };
  gather(source);
  const calls = all.filter(ts.isCallExpression), declared = id => checker.getSymbolAtLocation(id)?.declarations?.[0];
  /** 繞一圈又指回自己的當作不知道 */
  const once = (key, work) => { if (!known.has(key)) { known.set(key, null); known.set(key, work()); } return known.get(key); };
  const functionOf = raw => { const node = bare(raw), from = ts.isIdentifier(node) ? declared(node) : node, made = from && ts.isVariableDeclaration(from) && from.initializer ? bare(from.initializer) : from; return made && ts.isFunctionLike(made) ? made : null; };
  /** 測試函式的第一個參數，或別人把 t 傳進來的那個參數 */
  const isContext = param => /\bTestContext\b/.test(param.type?.getText(source) ?? "") || calls.some(call => {
    const at = param.parent.parameters.indexOf(param);
    return at === 0 && call.arguments.some(arg => functionOf(arg) === param.parent) && /^(?:test$|\.)/.test(kindOf(call.expression) ?? "") || functionOf(call.expression) === param.parent && !!call.arguments[at] && kindOf(call.arguments[at]) === "context";
  });
  const kindOfDeclared = decl => once(decl, () => {
    if (ts.isImportClause(decl)) return NODE_TEST.test(decl.parent.moduleSpecifier.text) || CALLS.test(decl.name.text) ? "test" : null;
    if (ts.isNamespaceImport(decl)) return NODE_TEST.test(decl.parent.parent.moduleSpecifier.text) ? "module" : null;
    if (ts.isImportSpecifier(decl)) { const from = (decl.propertyName ?? decl.name).text; return member(NODE_TEST.test(decl.parent.parent.parent.moduleSpecifier.text) ? "module" : CALLS.test(from) ? "test" : null, from); }
    if (ts.isBindingElement(decl)) return member(kindOfDeclared(decl.parent.parent), keyOf(decl.propertyName ?? decl.name));
    if (ts.isImportEqualsDeclaration(decl)) return ts.isExternalModuleReference(decl.moduleReference) && NODE_TEST.test(textIn(decl.moduleReference.expression)) ? "test" : null;
    if (ts.isVariableDeclaration(decl)) return decl.initializer ? kindOf(decl.initializer) : null;
    return ts.isParameter(decl) && isContext(decl) ? "context" : null;
  });
  const kindOf = raw => {
    const node = bare(raw);
    if (ts.isIdentifier(node)) { const decl = declared(node); return decl ? kindOfDeclared(decl) : CALLS.test(node.text) ? "test" : null; }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return member(kindOf(node.expression), nameOf(node));
    // require 拿到的就是測試函式本身，import() 拿到的是整包
    const how = ts.isCallExpression(node) && node.arguments[0] && NODE_TEST.test(textIn(node.arguments[0])) && node.expression.getText(source);
    return how === "require" ? "test" : how === "import" ? "module" : null;
  };
  const tests = calls.filter(call => /^(?:test$|\.)/.test(kindOf(call.expression) ?? "")), titles = tests.map(({ arguments: [first] }) => (!first || functionOf(first) ? "" : textIn(first) || first.getText(source)).replace(/\s+/g, " "));
  const note = (how, node) => {
    let up = node; while (up && !tests.includes(up)) up = up.parent;
    const at = tests.indexOf(up), title = titles[at] ?? "";
    out.push({ how, title, nth: titles.slice(0, at + 1).filter(one => one === title).length, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
  };
  /** 傳給測試的選項：直接寫的、先存成變數的、展開進來的、二選一的 */
  const options = (raw, call, seen = new Set()) => {
    const node = bare(raw);
    if (seen.has(node)) return; seen.add(node);
    if (ts.isIdentifier(node)) { const from = declared(node); if (from && ts.isVariableDeclaration(from) && from.initializer) options(from.initializer, call, seen); }
    else if (ts.isConditionalExpression(node)) { options(node.whenTrue, call, seen); options(node.whenFalse, call, seen); }
    else if (ts.isObjectLiteralExpression(node)) for (const one of node.properties) {
      if (ts.isSpreadAssignment(one)) options(one.expression, call, seen);
      else if (LESS.test(keyOf(one.name)) && !(one.initializer && /^(?:false|undefined)$/.test(bare(one.initializer).getText(source)))) note(`{ ${keyOf(one.name)} }`, call);
    }
  };
  for (const node of all) {
    const less = kind => kind?.includes(".") ? kind : null;
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) { const how = LESS.test(nameOf(node)) && less(kindOf(node)); if (how) note(how, node); }
    else if (ts.isImportSpecifier(node) || ts.isBindingElement(node)) { const how = less(kindOfDeclared(node)); if (how) note(how, node); }
    else if (ts.isCallExpression(node)) {
      const kind = kindOf(node.expression);
      if (less(kind) && ts.isIdentifier(bare(node.expression))) note(kind, node);
      if (tests.includes(node)) for (const arg of node.arguments) options(arg, node);
    }
  }
  return { found: out, titles };
}
