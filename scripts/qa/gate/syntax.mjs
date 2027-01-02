// 看語法樹認寫法：分得出寫入和讀取、標頭和網址參數、完整名稱和開頭相同。不放任何專案的名字，要認什麼由呼叫的人給。
import ts from "typescript";

/** 括號、型別斷言、! 拿掉之後真正的那一段 */
const bare = node => { while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node))) node = node.expression; return node; };
const textOf = node => { const one = bare(node); return one && ts.isStringLiteralLike(one) ? one.text : undefined; };
/** a.b、a?.b、a["b"] 拿的名字；單獨的名字就是自己 */
const nameOf = raw => { const node = bare(raw); return !node ? undefined : ts.isIdentifier(node) ? node.text : ts.isPropertyAccessExpression(node) ? node.name.text : ts.isElementAccessExpression(node) ? textOf(node.argumentExpression) : undefined; };
const keyOf = name => !name ? undefined : ts.isComputedPropertyName(name) ? textOf(name.expression) : name.text;
const each = (root, visit) => { const walk = node => { visit(node); ts.forEachChild(node, walk); }; walk(root); };
const assigns = node => ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;

/** 同一個檔裡每個名字宣告成什麼（型別和一開始給的值）。同名的全部算，不分範圍 */
function declared(source) {
  const out = new Map();
  each(source, node => {
    if (!(ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isPropertyDeclaration(node)) || !ts.isIdentifier(node.name)) return;
    out.set(node.name.text, [...(out.get(node.name.text) ?? []), { type: node.type?.getText(source) ?? "", value: bare(node.initializer) }]);
  });
  return out;
}
const made = (value, kind) => !!value && ts.isNewExpression(value) && nameOf(value.expression) === kind;

/**
 * 寫 HTTP 標頭的地方。names 裡任一個（不分大小寫）被寫入就算；讀取不算。
 * with：物件字面值要同時有這些名字才算（不管順序、中間隔什麼）；另外用指定或 set 塞進標頭的不受這個限制。
 * anywhere：名字本身就只會是標頭，set 和指定不必看收的人像不像標頭（網址參數照樣不算）。
 */
function headerWrites(source, { names, with: also = [], anywhere = false }) {
  const wanted = new Set(names.map(one => one.toLowerCase())), hits = [], vars = declared(source);
  const is = name => name !== undefined && wanted.has(name.toLowerCase());
  const keys = object => object.properties.map(one => keyOf(one.name)?.toLowerCase());
  const takes = raw => {
    const node = bare(raw), name = nameOf(node) ?? "", known = vars.get(name) ?? [];
    if (name === "searchParams" || made(node, "URLSearchParams") || known.some(one => /\bURLSearchParams\b/.test(one.type) || made(one.value, "URLSearchParams"))) return false;
    return anywhere || /headers?$/i.test(name) || made(node, "Headers") || known.some(one => /\bHeaders(?:Init)?\b/.test(one.type) || made(one.value, "Headers")
      || !!one.value && ts.isObjectLiteralExpression(one.value) && keys(one.value).some(key => key === "content-type" || key === "authorization"));
  };
  each(source, node => {
    if (ts.isObjectLiteralExpression(node)) {
      const have = keys(node), hit = node.properties.find(one => is(keyOf(one.name)));
      if (hit && also.every(one => have.includes(one.toLowerCase()))) hits.push(hit);
    } else if (assigns(node)) {
      const left = bare(node.left);
      if ((ts.isPropertyAccessExpression(left) || ts.isElementAccessExpression(left)) && is(nameOf(left)) && takes(left.expression)) hits.push(left);
    } else if (ts.isCallExpression(node)) {
      const call = bare(node.expression);
      if (/^(?:set|append)$/.test(nameOf(call) ?? "") && call.expression && is(textOf(node.arguments[0])) && takes(call.expression)) hits.push(node.arguments[0]);
    } else if (ts.isNewExpression(node) && nameOf(node.expression) === "Headers") {
      // new Headers([["名字", 值]])
      const list = bare(node.arguments?.[0]);
      if (list && ts.isArrayLiteralExpression(list)) for (const pair of list.elements) if (ts.isArrayLiteralExpression(pair) && is(textOf(pair.elements[0]))) hits.push(pair);
    }
  });
  return hits;
}

/** 讀這幾個環境變數（名稱要整個一樣）：點、中括號、解構，process.env 先存成別的名字也算 */
function envReads(source, { names }) {
  const wanted = new Set(names), hits = [], vars = declared(source);
  const direct = node => !!node && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && nameOf(node) === "env" && nameOf(node.expression) === "process";
  const isEnv = raw => { const node = bare(raw); return direct(node) || !!node && ts.isIdentifier(node) && (vars.get(node.text) ?? []).some(one => direct(one.value)); };
  each(source, node => {
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && wanted.has(nameOf(node)) && isEnv(node.expression)) hits.push(node);
    else if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && isEnv(node.initializer))
      for (const one of node.name.elements) if (wanted.has(keyOf(one.propertyName ?? one.name))) hits.push(one);
  });
  return hits;
}

/** 「field 等於 value 而且 empty 是空的」寫在同一串 && 裡。空的只認 !x、!x.trim()，括號不影響 */
function equalsAndEmpty(source, { field, value, empty }) {
  const hits = [], and = node => !!node && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken;
  const parts = raw => { const node = bare(raw); return and(node) ? [...parts(node.left), ...parts(node.right)] : [node]; };
  const equals = node => ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken].includes(node.operatorToken.kind)
    && [[node.left, node.right], [node.right, node.left]].some(([a, b]) => nameOf(a) === field && textOf(b) === value);
  const isEmpty = node => {
    if (!ts.isPrefixUnaryExpression(node) || node.operator !== ts.SyntaxKind.ExclamationToken) return false;
    let what = bare(node.operand);
    if (ts.isCallExpression(what) && nameOf(what.expression) === "trim" && !what.arguments.length) what = bare(bare(what.expression).expression);
    return nameOf(what) === empty;
  };
  const visit = node => {
    // 一整串只看最外面那一層
    if (and(node)) { let up = node.parent; while (up && ts.isParenthesizedExpression(up)) up = up.parent; if (!and(up)) { const list = parts(node); if (list.some(equals) && list.some(isEmpty)) hits.push(node); } }
  };
  each(source, visit);
  return hits;
}

const KINDS = { headerWrites, envReads, equalsAndEmpty };
/** 宣告成資料的寫法 → { re：先看字有沒有出現，沒有就不必解析；find：語法樹上符合的位置 } */
export function matcher(syntax) {
  const literal = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), list = syntax.map(one => {
    if (!KINDS[one.kind]) throw new Error(`沒有這種寫法：${one.kind}`);
    return { ...one, words: one.names ?? [one.value] };
  });
  return {
    re: new RegExp(list.flatMap(one => one.words).map(literal).join("|"), "i"),
    find: source => [...new Set(list.flatMap(one => KINDS[one.kind](source, one)).map(node => node.getStart(source)))].sort((a, b) => a - b),
  };
}
