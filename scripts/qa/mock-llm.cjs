// 本機驗收用的假模型：讀提示詞裡的「輸出格式」，照格式回一份填好的內容，讓「生成後才會出現」的內頁也巡得到。
// 用法：node scripts/qa/mock-llm.cjs（預設埠 3999）；種子頁的 baseUrl 指到 http://127.0.0.1:3999/v1。
const http = require("http");
const PORT = Number(process.env.MOCK_PORT) || 3999;
const LONG = "這是一段用來檢查版面的長文字，會換行、有標點，也有英文 Rainy Day 和數字 2048。他把杯子放回桌上，停了一下，才把剩下的話打完。";
let seq = 0;

function value(key, raw) {
  const v = raw.trim().replace(/^<(.*)>$/s, "$1");
  const n = ++seq;
  if (/回[覆復]|書名/.test(key)) return v; // 要跟別的區塊對得上的欄位照抄
  const when = new Date(Date.now() - n * 47 * 60_000);
  const p = (x) => String(x).padStart(2, "0");
  const day = `${when.getFullYear()}-${p(when.getMonth() + 1)}-${p(when.getDate())}`;
  const hm = `${p(when.getHours())}:${p(when.getMinutes())}`;
  if (/YYYY-MM-DDTHH/.test(v) || /ISO/.test(v)) return `${day}T${hm}:00+08:00`;
  if (/YYYY-MM-DD HH/.test(v)) return `${day} ${hm}`;
  if (/YYYY-MM-DD/.test(v)) return day;
  if (/分:秒/.test(v)) return "3:42";
  let picks = null;
  if (/或/.test(v) && v.length < 24) picks = v.split(/\s*或\s*/);
  else if (/^[^/\s]{1,12}(\/[^/\s]{1,12})+$/.test(v) && !v.includes(".")) picks = v.split("/");
  if (picks) return picks[n % picks.length];
  if (/^(true|false|是|否)$/.test(v)) return v;
  if (/數字|分鐘數|數量$/.test(v)) return String(((n * 37) % 900) + 3);
  if (/價格|總價|金額/.test(v)) return `$${((n * 53) % 900) + 20}`;
  if (/圖示|符號/.test(key)) return /^(圖示|單個|商品)/.test(v) ? "🎧" : v;
  if (/正文|內容|詳情|內心|描述|備註|轉寫|情境|原因|摘要/.test(key)) return `${v.slice(0, 12)}${n}：${LONG}`;
  return `${v.slice(0, 14)}${/[0-9]$/.test(v) ? "" : n}`;
}

/** 從提示詞的「輸出格式」取出 #區塊 與 [欄位]，填值並把每種區塊補到 3 個 */
function fillTagged(instruction) {
  const start = instruction.search(/輸出格式/);
  if (start < 0) return "";
  const lines = [];
  for (const line of instruction.slice(start).split("\n").slice(1)) {
    if (/^(規則|格式要求|正文風格示例|要求|# 輸出前)/.test(line.trim())) break;
    if (/^#{1,3}\S/.test(line) || /^\[[^\]]+\]/.test(line) || !line.trim()) lines.push(line);
  }
  const blocks = [];
  for (const line of lines) {
    if (line.startsWith("#") || blocks.length === 0) blocks.push([line]);
    else blocks[blocks.length - 1].push(line);
  }
  const depth = (b) => (/^(#+)/.exec(b[0]) || ["", ""])[1].length;
  const maxDepth = Math.max(0, ...blocks.map(depth));
  const out = [];
  blocks.forEach((block, i) => {
    const fill = (l) => {
      const m = /^(\[([^\]]+)\])(.*)$/s.exec(l);
      return m ? m[1] + value(m[2], m[3]) : l;
    };
    const emit = (head) => out.push([head, ...block.slice(1)].map(fill).join("\n"));
    emit(block[0]);
    const m = /^(#+)(.*?)(\d+)\s*$/.exec(block[0]);
    if (!m || m[1].length !== maxDepth) return;
    const next = blocks[i + 1];
    const prefix = m[1] + m[2];
    if (next && next[0].startsWith(prefix) && /^\d+\s*$/.test(next[0].slice(prefix.length))) return;
    for (let k = Number(m[3]) + 1; k <= 3; k++) emit(`${prefix}${k}`);
  });
  return out.join("\n");
}

const partText = (content) => (typeof content === "string" ? content : (content || []).map((c) => c.text || "").join("\n"));

function answer(body) {
  const text = (body.messages || []).map((m) => partText(m.content)).join("\n");
  const parts = [...text.matchAll(/<checkphone_([a-z]+)_instruction>([\s\S]*?)<\/checkphone_\1_instruction>/g)];
  if (parts.length === 1) return fillTagged(parts[0][2]);
  if (parts.length > 1) return parts.map((m) => `<<<APP:${m[1]}>>>\n${fillTagged(m[2])}\n<<<END_APP>>>`).join("\n");
  return Array.from({ length: 6 }, (_, i) => `第${i + 1}段。${LONG}`).join("\n\n");
}

function handle(req, res, raw) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  if (req.method === "OPTIONS") { res.end(); return; }
  let body = {};
  try { body = JSON.parse(raw); } catch { /* 空的就用預設回覆 */ }
  const text = answer(body);
  if (body.stream) {
    res.setHeader("Content-Type", "text/event-stream");
    for (const chunk of text.match(/[\s\S]{1,400}/g) || []) {
      res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: chunk } }] })}\n\n`);
    }
    res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    return;
  }
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }] }));
}

if (require.main === module) {
  http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => handle(req, res, raw));
  }).listen(PORT, () => console.log(`mock llm on ${PORT}`));
}
module.exports = { answer, fillTagged };
