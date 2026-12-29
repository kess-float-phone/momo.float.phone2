// 冒險模式：從模型回覆裡取出 JSON（純函式，方便測）。

const STRUCTURAL: Record<string, string> = { "，": ",", "：": ":", "；": ";" };

// ── Extract JSON from LLM response (handles code blocks, quotes, truncation, etc.) ──
export function extractJSON(text: string): string {
  // 本來就讀得懂的原樣交出去：下面的修補會動到內文的引號、角分角秒和反引號
  const whole = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  if (whole.startsWith("{")) try { JSON.parse(whole); return whole; } catch { /* 要修 */ }
  let s = text.replace(/```(?:json)?\s*/gi, "").replace(/```/g, "").trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start >= 0 && end > start) s = s.slice(start, end + 1);
  // Remove comments (// ...)
  s = s.replace(/\/\/[^\n"]*(?=\n)/g, "");
  // Walk through char by char — handle smart quotes, newlines, etc. with string awareness
  let fixed = "";
  let inString = false;
  let escaped = false;
  const SMART_DOUBLE = /[\u201C\u201D\u201E\u201F\u2033\u2036\uFF02]/;
  const SMART_SINGLE = /[\u2018\u2019\u201A\u201B\u2032\u2035]/;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (escaped) { fixed += ch; escaped = false; continue; }
    if (ch === "\\") { fixed += ch; escaped = true; continue; }
    if (ch === '"') { inString = !inString; fixed += ch; continue; }
    if (inString) {
      // Smart quotes inside a string → escape them
      if (SMART_DOUBLE.test(ch)) { fixed += '\\"'; continue; }
      if (SMART_SINGLE.test(ch)) { fixed += "'"; continue; }
      if (ch === "\n") { fixed += "\\n"; continue; }
      if (ch === "\r") { continue; }
      if (ch === "\t") { fixed += "\\t"; continue; }
    } else {
      // Smart quotes outside a string → treat as regular quote (string boundary)
      if (SMART_DOUBLE.test(ch)) { inString = true; fixed += '"'; continue; }
      // 全形標點只在字串外當結構符號；字串裡的是劇情內文，要原樣留著
      if (STRUCTURAL[ch]) { fixed += STRUCTURAL[ch]; continue; }
      // Remove trailing commas before ] or }
      if (ch === "]" || ch === "}") fixed = fixed.replace(/,\s*$/, "");
    }
    fixed += ch;
  }
  s = fixed;
  // Try parse
  try { JSON.parse(s); return s; } catch { /* try repair */ }
  // Count unclosed brackets
  let braces = 0, brackets = 0;
  let inStr = false, escape = false;
  for (const ch of s) {
    if (escape) { escape = false; continue; }
    if (ch === "\\") { escape = true; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === "{") braces++;
    if (ch === "}") braces--;
    if (ch === "[") brackets++;
    if (ch === "]") brackets--;
  }
  // Remove any trailing partial value (cut at last complete comma)
  if (braces > 0 || brackets > 0) {
    const lastComma = s.lastIndexOf(",");
    if (lastComma > s.length * 0.5) {
      s = s.slice(0, lastComma);
    }
  }
  // Close open brackets/braces
  for (let i = 0; i < brackets; i++) s += "]";
  for (let i = 0; i < braces; i++) s += "}";
  return s;
}
