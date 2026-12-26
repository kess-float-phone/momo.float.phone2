import { boostCSS } from "./css-boost";

/**
 * 把 CSS 裡的 @import 抽出來單獨返回。
 *
 * @import 不能留在會話 <style> 裡：iOS WebKit 在 @import 仍在載入/重試期間
 * 會把整張樣式表的所有規則都掛起。使用者常引 Google Fonts，在無法直連的網路
 * 下該請求反覆失敗重試，整張自定義 CSS 就會在"生效↔失效"之間來回翻轉——
 * 表現為劇情頁拉到頂/底時頁面在有 CSS 和無 CSS 之間閃爍。抽成獨立的
 * <link rel="stylesheet"> 後字型載入失敗隻影響字型本身，其餘規則始終生效。
 */
export function extractCssImports(raw: string): { imports: string[]; css: string } {
  const imports: string[] = [];
  if (!raw || !raw.includes("@import")) return { imports, css: raw };
  const css = raw.replace(
    /@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)[^;]*;/gi,
    (_match, _q1, urlInParens: string | undefined, _q2, bareUrl: string | undefined) => {
      const url = (urlInParens || bareUrl || "").trim();
      if (url) imports.push(url);
      return "";
    }
  );
  return { imports, css };
}

export type ScopeOptions = { boost?: boolean; within?: boolean };

/**
 * Scope raw CSS so every rule selector is prefixed with a scope selector.
 * - `body` / `html` / `:root` selectors are replaced with the scope selector.
 * - `@keyframes` / `@font-face` blocks are passed through unchanged.
 * - Media queries are handled recursively.
 *
 * 沒帶 options 時輸出跟以前一字不差（tests/memory/css-scoper.test.ts 鎖住）。
 * - boost：使用者寫的外觀（顏色、背景、邊框、陰影、圓角、字型）一定蓋過內建版面；位置、寬高、間距照原本權重。
 * - within：全域 CSS 用。原本那份還在 head，這裡只多補一份對範圍內生效的外觀；要跟 boost 一起給。
 */
export function scopeSessionCSS(raw: string, scopeSelector: string, options?: ScopeOptions): string {
  if (!raw.trim()) return "";
  if (options?.boost) return boostCSS(raw, scopeSelector, options.within === true);

  const result: string[] = [];
  let i = 0;

  while (i < raw.length) {
    // Skip whitespace
    while (i < raw.length && /\s/.test(raw[i])) {
      result.push(raw[i]);
      i++;
    }
    if (i >= raw.length) break;

    // Skip comments
    if (raw[i] === "/" && raw[i + 1] === "*") {
      const end = raw.indexOf("*/", i + 2);
      if (end === -1) {
        result.push(raw.slice(i));
        break;
      }
      result.push(raw.slice(i, end + 2));
      i = end + 2;
      continue;
    }

    // Handle @-rules
    if (raw[i] === "@") {
      const atRuleMatch = raw.slice(i).match(/^@([\w-]+)\s*/);
      if (atRuleMatch) {
        const atName = atRuleMatch[1].toLowerCase();

        // @import — pass through unchanged (e.g. Google Fonts)
        if (atName === "import") {
          const semiEnd = raw.indexOf(";", i);
          if (semiEnd === -1) {
            result.push(raw.slice(i));
            break;
          }
          result.push(raw.slice(i, semiEnd + 1));
          i = semiEnd + 1;
          continue;
        }

        // Pass-through rules (don't scope)
        if (atName === "keyframes" || atName === "font-face") {
          const braceStart = raw.indexOf("{", i);
          if (braceStart === -1) {
            result.push(raw.slice(i));
            break;
          }
          const blockEnd = findMatchingBrace(raw, braceStart);
          result.push(raw.slice(i, blockEnd + 1));
          i = blockEnd + 1;
          continue;
        }

        // Media queries and other container rules — recurse into body
        if (atName === "media" || atName === "supports" || atName === "layer") {
          const braceStart = raw.indexOf("{", i);
          if (braceStart === -1) {
            result.push(raw.slice(i));
            break;
          }
          const blockEnd = findMatchingBrace(raw, braceStart);
          const prelude = raw.slice(i, braceStart + 1);
          const body = raw.slice(braceStart + 1, blockEnd);
          result.push(prelude);
          result.push(scopeSessionCSS(body, scopeSelector));
          result.push("}");
          i = blockEnd + 1;
          continue;
        }
      }
    }

    // Regular rule: selector { ... }
    const braceStart = raw.indexOf("{", i);
    if (braceStart === -1) {
      // No more braces — remaining text is malformed, just push it
      result.push(raw.slice(i));
      break;
    }

    const selectorText = raw.slice(i, braceStart).trim();
    const blockEnd = findMatchingBrace(raw, braceStart);
    const body = raw.slice(braceStart, blockEnd + 1);

    // Scope each selector in comma-separated list
    const scopedSelector = selectorText
      .split(",")
      .map((sel) => scopeSingleSelector(sel.trim(), scopeSelector))
      .join(", ");

    result.push(scopedSelector + " " + body);
    i = blockEnd + 1;
  }

  return result.join("");
}

function scopeSingleSelector(sel: string, scope: string): string {
  if (!sel) return sel;
  const lower = sel.toLowerCase();
  // Replace body/html/:root with the scope selector
  if (lower === "body" || lower === "html" || lower === ":root") {
    return scope;
  }
  // Selectors starting with body/html/:root — replace the element part
  if (/^(body|html|:root)\s/i.test(sel)) {
    return scope + " " + sel.replace(/^(body|html|:root)\s*/i, "");
  }
  if (/^(body|html|:root)\./i.test(sel)) {
    return scope + sel.replace(/^(body|html|:root)/i, "");
  }
  // 選擇器就是 scope 本身（如使用者寫 .chat-app { --var: ... }）：直接返回 scope，
  // 否則會被錯誤地變成 ".chat-app .chat-app"，導致變數沒法掛到 scope 元素上
  if (sel === scope) {
    return scope;
  }
  // 選擇器以 scope 開頭並跟著空格/偽類/屬性（如 .chat-app .foo / .chat-app:hover / .chat-app[data-x]）：
  // 已經包含 scope 了，不要重複字首，否則也會失效
  if (sel.startsWith(scope + " ") || sel.startsWith(scope + ":") || sel.startsWith(scope + "[") || sel.startsWith(scope + ".") || sel.startsWith(scope + ">")) {
    return sel;
  }
  // Normal selector — prefix with scope
  return scope + " " + sel;
}

function findMatchingBrace(text: string, openPos: number): number {
  let depth = 0;
  for (let i = openPos; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return text.length - 1;
}
