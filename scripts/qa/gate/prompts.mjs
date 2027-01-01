// 提示詞檢查：每個入口真的會送出去的全文，這次和 main 比。少一條「禁止」、少一個入口、有送模型的地方沒列進來，就擋下。
//   OUT=a.json npx tsx --test scripts/qa/prompt-health.test.ts   先在 main 和這次各存一份
//   node scripts/qa/gate/prompts.mjs main.json now.json           再比
// 負責人同意換掉的禁令，寫進 docs/decisions.md 的「換掉的禁令」才放行。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { uncomment } from "./code.mjs";

export const BAN = /禁止|不要|不得|嚴禁|不准|絕不|不可(?!思議|能)/;
const textOf = content => typeof content === "string" ? content : (content ?? []).map(part => part.text ?? "").join("");
/** 同分的假記憶每次挑的不一樣，換成同一句才比得出真的差別 */
const full = entry => entry.calls.flat().map(m => textOf(m.content)).join("\n").replace(/[^\n]*第 \d+ 次一起去市場買菜[^\n]*/g, "（假記憶）");
/** 拆成一句一句：前面的項目符號、編號、粗體不算 */
export const sentences = text => text.split(/[。！？；\n]/).map(tidy).filter(Boolean);
export const tidy = text => text.replace(/\*\*|`/g, "").replace(/^[\s\-–•・>#*]+|^\s*(?:\d+|[一二三四五六七八九十]+)[.、)）]\s*/g, "").trim();
/** 所有禁令：句子自己寫了禁止的，和「以下一律禁止：」底下逐條列的 */
export function bansIn(text) {
  const out = new Set(sentences(text).filter(one => BAN.test(one)));
  let under = false;
  for (const line of text.split("\n")) {
    const item = /^\s*(?:[-–•・*]|(?:\d+|[一二三四五六七八九十]+)[.、)）])\s*\S/.test(line), head = tidy(line);
    if (item && under) for (const one of sentences(line)) out.add(one);
    if (/[：:]$/.test(head) && (!item || !under)) under = BAN.test(head); else if (!item && head) under = false;
  }
  return out;
}
const counts = list => list.reduce((map, one) => map.set(one, (map.get(one) ?? 0) + 1), new Map());

/** 一邊說禁止、另一邊叫他做同一件事（只提醒：要人看過才知道是不是真的打架） */
export function clashes(list) {
  const out = [];
  for (const ban of list) for (const [, what] of ban.matchAll(/(?:禁止|不要|不得|不准)([^，、：；（）「」]{4,20})/g))
    for (const other of list) if (other !== ban && !BAN.test(other) && new RegExp(`(?:要|必須|一定|請|可以)${what.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(other)) out.push(`「${ban.slice(0, 60)}」↔「${other.slice(0, 60)}」`);
  return [...new Set(out)];
}
/** 情境自己寫明的：別人的私聊、沒看到就收回的不能出現；改口的新說法要在；群裡各人的私聊只在自己那段 */
export function leaks(entry) {
  const text = full(entry), name = `${entry.group}・${entry.name}`, out = [];
  for (const word of entry.never ?? []) if (text.includes(word)) out.push(`${name}：不該送的送出去了「${word}」`);
  for (const word of entry.must ?? []) if (!text.includes(word)) out.push(`${name}：該帶的沒帶到「${word}」`);
  if (entry.apart) {
    const own = text.split("<private_with_user>").slice(1).map(part => part.split("</private_with_user>")[0]), outside = text.replace(/<private_with_user>[\s\S]*?<\/private_with_user>/g, "");
    for (const word of entry.apart) { if (outside.includes(word)) out.push(`${name}：私聊跑到自己那段外面「${word}」`); if (own.filter(part => part.includes(word)).length !== 1) out.push(`${name}：私聊要剛好在一個人的段落「${word}」`); }
    if (own.some(part => entry.apart.filter(word => part.includes(word)).length > 1)) out.push(`${name}：兩個人的私聊混在同一段`);
  }
  return out;
}
/** docs/decisions.md 裡「- 換掉：舊句」那幾行；要同時寫「負責人同意」才算 */
export const agreed = text => (text.split(/^## /m).find(part => part.startsWith("換掉的禁令")) ?? "").split(/^- 換掉：/m).slice(1).filter(one => /負責人同意：\d{4}-\d{2}-\d{2}/.test(one)).flatMap(one => sentences(one.split("\n")[0]));

export function compare(before, now, okay = []) {
  const key = one => `${one.group}・${one.name}`, old = new Map(before.map(one => [key(one), one])), fresh = new Map(now.map(one => [key(one), one]));
  const out = { block: [], added: [], calls: [], lost: new Map(), gained: new Map(), twice: [], clash: [], size: [] }, ok = new Set(okay);
  const note = (map, text, where) => map.set(text, [...(map.get(text) ?? []), where]);
  for (const name of old.keys()) if (!fresh.has(name)) (ok.has(tidy(`入口 ${name}`)) ? out.calls : out.block).push(`少了一個入口：${name}`);
  for (const [name, one] of fresh) {
    if (!one.calls.length) out.block.push(`${name} 沒有組出內容：${one.error ?? ""}`);
    out.block.push(...leaks(one));
    const was = old.get(name);
    if (!was) { out.added.push(name); continue; }
    if (was.calls.length !== one.calls.length) out.calls.push(`${name} 送模型 ${was.calls.length} 次 → ${one.calls.length} 次`);
    const a = full(was), b = full(one);
    if (a === b) continue;
    const A = counts(sentences(a)), B = counts(sentences(b));
    for (const text of A.keys()) if (!B.has(text)) note(out.lost, text, name);
    for (const text of B.keys()) if (!A.has(text)) note(out.gained, text, name);
    for (const [text, n] of B) if (text.length >= 12 && n > 1 && n > (A.get(text) ?? 0)) out.twice.push(`${name}：「${text.slice(0, 80)}」出現 ${n} 次`);
    const known = new Set(clashes([...A.keys()]));
    for (const text of clashes([...B.keys()])) if (!known.has(text)) out.clash.push(`${name}：${text}`);
    if (a.length !== b.length) out.size.push([name, a.length, b.length]);
  }
  const bans = new Set(before.flatMap(one => [...bansIn(full(one))]));
  for (const [text, where] of out.lost) if (bans.has(text) && !ok.has(text)) out.block.push(`少了禁令：「${text}」（${where.length} 個入口：${where.slice(0, 4).join("、")}${where.length > 4 ? "…" : ""}）。換句話說、加嚴也算少了原本那句，同意過的記進 docs/decisions.md`);
  return out;
}

/** 有送模型的檔案；每一個都要在入口清單或例外裡，才不會加了新功能卻沒人檢查 */
const SEND = /\b(?:fetchLlmPayload|simpleLLMCall|sendLLM\w*Request|callLLM|callGlobalLLM|requestQaCompletion|generate(?:Group)?(?:Offline)?(?:Native)?(?:Raw)?(?:Chat)?Completion)\(/;
export const senders = files => Object.entries(files).filter(([file, text]) => SEND.test(text) && SEND.test(uncomment(file, text))).map(([file]) => file).sort();
export function siteGaps(files, list, entries) {
  const known = new Map(list.split("\n").map(line => line.trim()).filter(line => line && !line.startsWith("#")).map(line => [line.split(/\s+/)[0], line.replace(/^\S+\s*/, "")]));
  const now = senders(files), have = new Set(entries), untested = [...known].filter(([, by]) => by.startsWith("沒測："));
  const wrong = [...known].filter(([, by]) => !by.startsWith("沒測：")).flatMap(([file, by]) => by.split("、").filter(name => !have.has(name)).map(name => `${file} 寫著由「${name}」檢查，但沒有這個入口`));
  return { untested: untested.map(([file, why]) => `${file}：${why.slice(3)}`),
    block: [...now.filter(file => !known.has(file)).map(file => `${file} 會送模型，但沒人檢查：補進入口，再寫進 scripts/qa/prompt-sites.txt`), ...wrong,
      ...[...known.keys()].filter(file => !now.includes(file)).map(file => `${file} 已經不送模型了，從 scripts/qa/prompt-sites.txt 拿掉`)] };
}

export function report(r, total) {
  const list = (title, items, max = 40) => items.length ? [`\n**${title}（${items.length}）**`, ...items.slice(0, max).map(one => `- ${one}`), ...(items.length > max ? [`- …還有 ${items.length - max} 個，全部在產出檔`] : [])] : [];
  const said = map => [...map].map(([text, where]) => `${text.slice(0, 160)}（${where.length} 個入口，例如 ${where[0]}）`);
  return [`### 提示詞（${total} 個入口）`, r.block.length ? "**擋下**" : "沒有少任何一條禁止", ...r.block.map(one => `- ${one}`),
    ...list("送模型的次數變了", r.calls), ...list("新的入口", r.added), ...list("多了", said(r.gained)), ...list("少了", said(r.lost)), ...list("重複", r.twice), ...list("可能互相衝突，要人看", r.clash), ...list("還沒有入口檢查的", r.untested ?? []),
    ...(r.size.length ? ["\n**字數**", "| 入口 | main | 這次 | 差 |", "|---|---|---|---|", ...r.size.map(([name, a, b]) => `| ${name} | ${a} | ${b} | ${b > a ? "+" : ""}${b - a} |`)] : [])].join("\n");
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const load = file => JSON.parse(fs.readFileSync(file, "utf8")), now = load(process.argv[3]);
  const { read } = await import("./arch.mjs");
  const result = compare(load(process.argv[2]), now, fs.existsSync("docs/decisions.md") ? agreed(fs.readFileSync("docs/decisions.md", "utf8")) : []);
  const sites = siteGaps(read("."), fs.readFileSync("scripts/qa/prompt-sites.txt", "utf8"), now.map(one => `${one.group}・${one.name}`));
  result.block.push(...sites.block); result.untested = sites.untested;
  const text = report(result, now.length);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  if (process.env.REPORT) { fs.mkdirSync(path.dirname(process.env.REPORT), { recursive: true }); fs.writeFileSync(process.env.REPORT, text); }
  process.exit(result.block.length ? 1 : 0);
}
