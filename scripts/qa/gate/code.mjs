// 讀程式碼用：認得字串和 JSX，"image/*"、https:// 不會被當成註解。
import ts from "typescript";

export const parse = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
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
      if (prev !== undefined && gap === " " && !(/^[,(\[:!]$/.test(prev) || /^[,)\]!]$/.test(token) || combinator(prev) || combinator(token))) out += " ";
      // 沒有空白的註解不是後代選擇器；只有會把兩個字詞黏成一個時留記號
      if (prev !== undefined && gap === "/**/" && namePart.test(prev) && (namePart.test(token) || token === "(")) out += "/**/";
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
