// 使用者自己寫的 CSS 要蓋得過新版面：外觀（顏色、背景、邊框、陰影、圓角、字型）加權重，
// 位置、寬高、間距照原本的權重，免得照舊版面寫的數字把新版面撐壞。
// 只有 scopeSessionCSS(..., { boost: true }) 會走到這裡。

/** 借一個 id 的權重；沒有任何元素用這個 id */
const HEAVY = ":not(#_)";

/** 外觀類的屬性。opacity 不列：我們的收合、淡出靠它，補 !important 會收不起來 */
const LOOK = /^(?:--|color$|background|border(?!-(?:collapse|spacing))|outline|box-shadow|text-(?:shadow|decoration|emphasis)|-webkit-text-(?:fill|stroke)|(?:-webkit-)?backdrop-filter|filter$|font|letter-spacing|fill$|stroke$|stroke-width|caret-color|accent-color)/;

/** 自動主題美化包的規則都掛在這幾個記號底下；它不算使用者自己寫的，不加權（跟 chat-room-art.ts 同一個判斷） */
const PACK = /data-float-(?:dark|theme)|float-dark-/;
/** 聊天的自訂 CSS 欄裡，只寫 [data-float-theme="dark"] 是使用者替深色另外配色，算自己寫的 */
const PACK_ONLY = /data-float-dark|float-dark-/;

const PSEUDO_ELEMENT = /::|:(?:before|after|first-line|first-letter)(?![\w-])/;
const ROOT = /^(?::root|html|body)(?![\w-])/i;
/** 這些的內容不是一般規則，原樣放回去 */
const RAW_BLOCKS = /^(?:-webkit-|-moz-)?(?:keyframes|font-face|property|counter-style|font-feature-values|font-palette-values|page|view-transition|position-try)$/;
/** 裡面還是一般規則，往裡面走 */
const GROUPS = /^(?:media|supports|layer|container|scope|starting-style|document|-moz-document)$/;

/** url( 的括號位置 → 收尾的括號。沒加引號時裡面的符號都不算 */
function urlEnd(text: string, open: number): number {
  let i = open + 1;
  while (/\s/.test(text[i] ?? "")) i++;
  const quote = text[i] === '"' || text[i] === "'" ? text[i] : "";
  if (quote) for (i++; i < text.length && text[i] !== quote; i++) if (text[i] === "\\") i++;
  for (; i < text.length && text[i] !== ")"; i++) if (text[i] === "\\") i++;
  return i;
}

/** 從 at 往後找第一個在最外層的 stops 字元；引號、註解、括號、url()、反斜線裡面的都跳過。找不到回傳結尾 */
function seek(text: string, at: number, stops: string): number {
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") { i++; continue; }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) return text.length;
      i = end + 1;
      continue;
    }
    if (depth === 0 && stops.includes(c)) return i;
    if (c === '"' || c === "'") {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++;
      continue;
    }
    if (c === "(") {
      // url(data:...;,) 裡面的符號都不算
      if (/url$/i.test(text.slice(Math.max(0, i - 3), i))) { i = urlEnd(text, i); continue; }
      depth++;
    } else if (c === "[") depth++;
    else if ((c === ")" || c === "]") && depth) depth--;
  }
  return text.length;
}

/** { 的位置 → 對應的 }；沒關好就到結尾 */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i = seek(text, i + 1, "{}")) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i;
  }
  return text.length;
}

const stripComments = (text: string) => {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) return out;
      i = end + 1;
      out += " ";
    } else if (c === '"' || c === "'") {
      const from = i;
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++;
      out += text.slice(from, i + 1);
    } else if (c === "(" && /url$/i.test(out)) {
      const end = urlEnd(text, i);
      out += text.slice(i, end + 1);
      i = end;
    } else out += c;
  }
  return out;
};

export function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  for (let at = 0; at <= text.length;) {
    const end = seek(text, at, separator);
    parts.push(text.slice(at, end));
    at = end + 1;
  }
  return parts;
}

type Item = { property: string; value: string; important: boolean } | { selector: string; body: string };

function readBody(body: string): Item[] {
  const items: Item[] = [];
  for (let at = 0; at < body.length;) {
    const end = seek(body, at, ";{");
    const head = body.slice(at, end);
    // --變數: { ... } 的值可以有大括號，那是值不是巢狀規則
    if (body[end] === "{" && !/^\s*--[\w-]+\s*:/.test(stripComments(head))) {
      const close = closing(body, end);
      items.push({ selector: stripComments(head).trim(), body: body.slice(end + 1, close) });
      at = close + 1;
      continue;
    }
    const stop = body[end] === "{" ? seek(body, closing(body, end), ";") : end;
    const text = stripComments(body.slice(at, stop)).trim();
    at = stop + 1;
    const colon = text.indexOf(":");
    if (colon < 1) continue;
    const name = text.slice(0, colon).trim();
    const raw = text.slice(colon + 1).trim();
    const value = raw.replace(/\s*!\s*important\s*$/i, "");
    if (value || name.startsWith("--")) items.push({ property: name.startsWith("--") ? name : name.toLowerCase(), value, important: value !== raw });
  }
  return items;
}

const declare = (property: string, value: string, important: boolean) => `${property}:${value}${important ? "!important" : ""};`;

/** @keyframes 名字 → 它會動到的屬性。!important 會蓋過動畫，同一條規則裡有用到就不補 */
type Animated = Map<string, string[]>;

function readKeyframes(css: string): Animated {
  const found: Animated = new Map();
  for (const match of css.matchAll(/@(?:-webkit-|-moz-)?keyframes\s+["']?([\w-]+)["']?\s*\{/gi)) {
    const open = match.index + match[0].length - 1;
    const steps = readBody(css.slice(open + 1, closing(css, open)));
    found.set(match[1], steps.flatMap((step) => "body" in step ? readBody(step.body).flatMap((item) => "property" in item ? [item.property] : []) : []));
  }
  return found;
}

function animatedIn(items: Item[], keyframes: Animated): (property: string) => boolean {
  const names = items.flatMap((item) => "property" in item && /^(?:-webkit-)?animation(?:-name)?$/.test(item.property) ? item.value.split(/[\s,]+/) : []);
  const used = names.flatMap((name) => keyframes.get(name) ?? []);
  // background 和 background-color 這種算同一個
  return (property) => used.some((other) => other === property || other.startsWith(`${property}-`) || property.startsWith(`${other}-`));
}

/** 一條規則拆成三份：版面（原本的權重）、外觀（加權）、使用者本來就寫 !important 的外觀（再重一點，強弱順序才不會變） */
function splitBody(items: Item[], keyframes: Animated): { layout: string; look: string; strong: string } {
  const out = { layout: "", look: "", strong: "" };
  const moving = animatedIn(items, keyframes);
  for (const item of items) {
    if ("body" in item) {
      // 巢狀規則：選擇器原樣，跟著外層的權重
      const inner = splitBody(readBody(item.body), keyframes);
      for (const key of ["layout", "look", "strong"] as const) if (inner[key]) out[key] += `${item.selector}{${inner[key]}}`;
    } else if (!LOOK.test(item.property)) out.layout += declare(item.property, item.value, item.important);
    else if (item.important) out.strong += declare(item.property, item.value, true);
    else out.look += declare(item.property, item.value, !moving(item.property));
  }
  return out;
}

/** 主題變數另外存一份 --own-*：各頁把 --c-* 接成自己的顏色後，還認得出使用者設了什麼（見 styles/own-theme.css） */
function ownVariables(items: Item[]): string {
  return items.map((item) => "property" in item && /^--c-[\w-]+$/.test(item.property) && item.value
    ? declare(`--own-${item.property.slice(4)}`, item.value, true) : "").join("");
}

/** 選擇器有沒有指到特定東西；`*`、`div`、`button` 這種一寫就是整頁，不加權 */
const isPointed = (selector: string) => /[.#[]/.test(selector);

type Scoped = {
  /** 原本權重的選擇器；null＝不用再寫一次（全域 CSS 已經在 head 裡了） */
  plain: string | null;
  /** times：借幾個 id 的權重；null＝不加權 */
  heavy: ((times: number) => string) | null;
  /** 指的就是整個範圍（:root、body、範圍自己），主題變數要另存一份 */
  whole: boolean;
};

/** 每條前面加範圍：跟原本 scopeSessionCSS 同一套規則 */
function prefixed(selector: string, scope: string): Scoped {
  const root = ROOT.exec(selector);
  if (root) {
    const rest = selector.slice(root[0].length);
    if (!rest) return { plain: scope, heavy: (times) => scope + HEAVY.repeat(times), whole: true };
    const end = seek(rest, 0, " >+~\t\n");
    const own = rest.slice(0, end);
    const after = rest.slice(end);
    // body::before → 範圍::before；html[data-x] .y → 條件留在外面
    const join = (inner: string) => !own ? inner + after : PSEUDO_ELEMENT.test(own) ? inner + own + after : `${root[0]}${own} ${inner}${after}`;
    return { plain: join(scope), heavy: (times) => join(scope + HEAVY.repeat(times)), whole: !after && !PSEUDO_ELEMENT.test(own) };
  }
  if (selector === scope) return { plain: scope, heavy: (times) => scope + HEAVY.repeat(times), whole: true };
  if (selector.startsWith(scope) && /[\s:[.>+~]/.test(selector[scope.length])) {
    return { plain: selector, heavy: (times) => scope + HEAVY.repeat(times) + selector.slice(scope.length), whole: false };
  }
  const nested = /^[>+~&]/.test(selector) ? `${scope}${selector.replace(/^&/, "")}` : `${scope} ${selector}`;
  return {
    plain: nested,
    heavy: isPointed(selector) ? (times) => scope + HEAVY.repeat(times) + nested.slice(scope.length) : null,
    whole: false,
  };
}

/** 全域 CSS：選擇器照原樣，只在範圍裡面的東西上加權 */
function within(selector: string, scope: string): Scoped {
  // 聊天室會搬到手機外框外面，拿掉開頭的 .phone-shell 才指得到
  const clean = selector.replace(/^\.phone-shell\s+(?![>+~])/, "");
  const whole = /^(?::root|html|body|\.phone-shell)(?![\w-])[^\s>+~]*$/i.test(clean) && !PSEUDO_ELEMENT.test(clean);
  if (whole) {
    const plain = /^(?::root|html|body|\.phone-shell)$/i.test(clean);
    return { plain: null, heavy: (times) => `${plain ? "" : `${clean} `}${scope}${HEAVY.repeat(times)}`, whole };
  }
  if (!isPointed(clean)) return { plain: null, heavy: null, whole: false };
  const last = lastCompound(clean);
  const pseudo = PSEUDO_ELEMENT.exec(clean.slice(last));
  const at = pseudo ? last + pseudo.index : clean.length;
  return { plain: null, heavy: (times) => `${clean.slice(0, at)}${HEAVY.repeat(times)}:is(${scope},${scope} *)${clean.slice(at)}`, whole: false };
}

/** 最後一段選擇器從哪裡開始（空白、>、+、~ 之後） */
function lastCompound(selector: string): number {
  let start = 0;
  for (let at = seek(selector, 0, " >+~\t\n"); at < selector.length; at = seek(selector, at + 1, " >+~\t\n")) start = at + 1;
  return start;
}

export function boostCSS(raw: string, scope: string, insideOnly: boolean): string {
  const keyframes = readKeyframes(raw);
  const walk = (css: string): string => {
    let out = "";
    for (let at = 0; at < css.length;) {
      const head = seek(css, at, "{;}");
      const prelude = stripComments(css.slice(at, head)).trim();
      if (css[head] !== "{") {
        // @import、@charset、@layer a, b; 這種一行的；多出來的 } 丟掉
        if (prelude.startsWith("@") && css[head] === ";" && !insideOnly) out += `${prelude};`;
        at = head + 1;
        continue;
      }
      const close = closing(css, head);
      const body = css.slice(head + 1, close);
      at = close + 1;
      const name = /^@([\w-]+)/.exec(prelude)?.[1].toLowerCase();
      if (name) {
        if (GROUPS.test(name) && !RAW_BLOCKS.test(name)) {
          const inner = walk(body);
          if (inner) out += `${prelude}{${inner}}`;
        } else if (!insideOnly) out += `${prelude}{${body}}`;
        continue;
      }
      const items = readBody(body);
      const parts = splitBody(items, keyframes);
      const own = ownVariables(items);
      for (const piece of splitTopLevel(prelude, ",")) {
        const selector = piece.trim();
        if (!selector) continue;
        if ((insideOnly ? PACK : PACK_ONLY).test(selector)) {
          // 美化包：照沒加權時的包法
          if (!insideOnly) out += `${scope} ${selector}{${body.trim()}}`;
          continue;
        }
        const target = insideOnly ? within(selector, scope) : prefixed(selector, scope);
        if (!target.heavy) {
          if (target.plain) out += `${target.plain}{${body.trim()}}`;
          continue;
        }
        if (target.plain && parts.layout) out += `${target.plain}{${parts.layout}}`;
        // 全域的 :root、body 只取主題變數，整頁的底色、字型仍由原本那份決定
        const look = insideOnly && target.whole ? own : parts.look + (target.whole ? own : "");
        if (look) out += `${target.heavy(1)}{${look}}`;
        if (parts.strong && !(insideOnly && target.whole)) out += `${target.heavy(2)}{${parts.strong}}`;
      }
    }
    return out;
  };
  return walk(raw);
}
