// 讀 build.ts 存下來的整包，照段落算字數、佔比、離結尾多遠，印成 Markdown。
// 用法：node scripts/qa/prompt-whole/analyze.mjs <這版.json> [舊版.json]
// 字數＝字元數（含標點、換行、標記）；token 用 lib/token-counter.ts 同一條算式估的，不是真的計價。
import { readFileSync, readdirSync } from "node:fs";

const [now, before] = process.argv.slice(2);
const ROOT = new URL("../../../", import.meta.url);
const sources = Object.fromEntries(["lib/", "lib/real-world/"].flatMap(dir => readdirSync(new URL(dir, ROOT)).filter(f => f.endsWith(".ts")).map(f => [dir + f, readFileSync(new URL(dir + f, ROOT), "utf8").split("\n")])));
/** 檔案裡第一次出現這串字的行號 */
const at = (file, needle) => { const i = sources[file]?.findIndex(line => line.includes(needle)) ?? -1; return i < 0 ? file : `${file}:${i + 1}`; };
const PRESET = "lib/builtin-preset.ts", ALIVE = "lib/chat-alive.ts";
const CARD = "角色卡", HERS = "她的資料", BOOK = "世界書", MEM = "記憶", CHAT = "最近對話", STATE = "此刻與狀態", RULE = "規則", FORMAT = "輸出格式";
export const CATS = [CARD, HERS, BOOK, MEM, CHAT, STATE, RULE, FORMAT];

/** 整段：從符合的那行開始，到下一個符合的為止 */
const BLOCKS = [
  [/^【語言】/, "語言", RULE, "lib/llm-prompt-assembler.ts", "【語言】"],
  [/^你現在進行沉浸式/, "沉浸說明", RULE, "lib/chat-alive.ts", "沉浸式【微信體】"],
  [/^<personaDescription>/, "她的資料", HERS, "lib/llm-prompt-assembler.ts", "buildUserPersonaText("],
  [/^<worldInfo(Before|After)?>/, "世界書", BOOK, "lib/llm-prompt-assembler.ts", "worldInfoBefore"],
  [/^<charDescription>/, "角色卡", CARD, "lib/llm-prompt-assembler.ts", "You are "],
  [/^You are /, "角色卡", CARD, "lib/llm-prompt-assembler.ts", "You are "],
  [/^【(故事裡的城市|時代與科技|修復室|河堤|寵物店|電台|外婆的食譜|小禾|許和|灰色圍巾|打雷|相處)】/, "世界書", BOOK, "lib/llm-prompt-assembler.ts", "worldInfoBefore"],
  [/^### 紅包$/, "群聊輸出格式與指令", FORMAT, PRESET, "\"### 紅包\""],
  [/^<example_dialogue>/, "角色卡的示例對話", CARD, "lib/example-dialogue.ts", "<example_dialogue>"],
  [/^<member name=/, "成員區塊標籤", FORMAT, "lib/llm-prompt-assembler.ts", "<member name"],
  [/^<current_state>/, "狀態值", STATE, "lib/llm-prompt-assembler.ts", "current_state"],
  [/^<memoryCore>/, "核心記憶與常駐認知", MEM, "lib/memory-service.ts", "retrieveCoreMemoriesForPrompt"],
  [/^<private_with_user>/, "成員自己跟她的私聊", CHAT, "lib/group-private-gap.ts", "空窗"],
  [/^<\/?shortTermMemory>/, "對話外框", FORMAT, PRESET, "shortTermMemory"],
  [/^(<recent_|\[私聊 )/, "帶進來的私聊原文", CHAT, "lib/short-term-assembler.ts", "recent_chat"],
  [/^【感情不是買賣】/, "感情不是買賣", RULE, "lib/plain-talk.ts", "感情不是買賣"],
  [/^【內建文風】/, "內建文風", RULE, "lib/house-prose.ts", "【內建文風】"],
  [/^<calendarSchedule>/, "本週日程", STATE, "lib/calendar-storage.ts", "buildCalendarScheduleMarker"],
  [/^【目標與心情】/, "目標（群聊）", STATE, "lib/group-chat-engine.ts", "目標與心情"],
  [/^<memoryLongTerm>/, "想起的長期記憶", MEM, "lib/memory-injector.ts", "export function formatLongTermMemories"],
  [/^（這些是你心裡本來就知道的事/, "記憶怎麼用", RULE, "lib/memory-injector.ts", "這些是你心裡本來就知道的事"],
  [/^### 各成員想起的事怎麼用/, "記憶怎麼用（群聊）", RULE, "lib/memory-injector.ts", "各成員想起的事怎麼用"],
  [/^查網頁規則/, "查網頁規則", RULE, "lib/tool-prompt.ts", "查網頁規則"],
  [/^需要動作時使用可用動作介面/, "工具說明一行", FORMAT, "lib/group-chat-engine.ts", "需要動作時使用可用動作介面"],
  [/^<chat_output_format>/, "線上格式：開頭", FORMAT, PRESET, "# 文字聊天模式"],
  [/^【(雙語輸出規則|群聊雙語規則|線下雙語規則)/, "雙語規則", FORMAT, "lib/chat-engine.ts", "buildChatBilingualInstruction("],
  [/^## 狀態數值/, "狀態數值與內心格式", FORMAT, "lib/chat-status-region.ts", "狀態數值"],
  [/^## Chat Messages/, "聊天怎麼寫（12 條）", RULE, PRESET, "## Chat Messages"],
  [/^## 富媒體指令/, "富媒體指令", FORMAT, PRESET, "## 富媒體指令"],
  [/^### 聊天室全屏特效/, "全屏特效", FORMAT, "lib/chat-screen-effects.ts", "聊天室全屏特效"],
  [/^<chat_blacklist_instruction>/, "被拉黑時的規則", RULE, PRESET, "## 被拉黑狀態規則"],
  [/^### 音樂分享指令/, "音樂、朋友圈、群訊息指令", FORMAT, PRESET, "### 音樂分享指令"],
  [/^## 完整示例/, "完整示例", FORMAT, "lib/chat-status-region.ts", "完整示例"],
  [/^<group_chat_format>/, "群聊格式：開頭", FORMAT, PRESET, "你正在模擬一個微信群聊"],
  [/^## 規則$/, "群聊規則", RULE, PRESET, "你正在模擬一個微信群聊"],
  [/^##核心演繹規則/, "群聊核心演繹規則（順序）", RULE, PRESET, "##核心演繹規則"],
  [/^## 輸出格式$/, "群聊輸出格式與指令", FORMAT, "lib/chat-status-region.ts", "狀態值與內心"],
  [/^【完整示例】/, "群聊完整示例", FORMAT, "lib/preset-factory-compat.ts", "【完整示例】"],
  [/^成員之間的往事/, "成員往事不能編", RULE, "lib/group-private-gap.ts", "只能用群聊紀錄或設定裡寫明的"],
  [/^### 現實世界（成員）/, "成員所在地與世界觀", STATE, "lib/real-world/prompt.ts", "### 現實世界（成員）"],
  [/^### 成員與.*的關係/, "成員和她的關係", STATE, "lib/real-world/relationship.ts", "成員與"],
  [/^<chat_offline_format>/, "線下格式：開頭", FORMAT, PRESET, "【線下模式】"],
  [/^## 輸出硬性格式/, "線下硬性格式與篇幅", FORMAT, PRESET, "## 輸出硬性格式"],
  [/^## 線下模式規則/, "線下模式規則", RULE, PRESET, "## 線下模式規則"],
  [/^## 輸出示例/, "線下示例", FORMAT, PRESET, "## 輸出示例"],
  [/^- \*\*設定優先\*\*/, "設定優先", RULE, "lib/chat-offline-bridge.ts", "設定優先"],
  [/^### 記下心情的餘波/, "記下心情的餘波", FORMAT, "lib/feeling-aftermath.ts", "### 記下心情的餘波"],
  [/^當你確實希望與使用者線下見面/, "見面邀請卡", FORMAT, "lib/chat-engine.ts", 'case "meetingInvite"'],
  [/^私聊備註資訊/, "備註", FORMAT, "lib/chat-engine.ts", "私聊備註資訊"],
  [/^### 現實世界$/, "現實世界與關係", STATE, "lib/real-world/prompt.ts", "### 現實世界"],
  [/^說中文時用台灣/, "台灣用語", RULE, "lib/taiwan-phrasing.ts", "TAIWAN_PHRASING_LINE ="],
  [/^### 此刻/, "此刻：事實", STATE, ALIVE, "### 此刻"],
  [/^你上一輪心裡想的是/, "上一輪內心", STATE, ALIVE, "你上一輪心裡想的是"],
  [/^\[內心\] 寫你這一刻/, "內心怎麼寫", RULE, "lib/chat-engine.ts", "const INNER_THOUGHT_RULE ="],
  [/^【你自己的目標】/, "他的目標", STATE, "lib/char-goals.ts", "【你自己的目標】"],
  [/^【你這陣子自己的事】/, "他自己的事", STATE, "lib/char-life.ts", "【你這陣子自己的事】"],
  [/^### 還留在你心裡的情緒/, "還留著的情緒", STATE, "lib/feeling-aftermath.ts", "還留在你心裡的情緒"],
  [/^【想寫信的話】/, "想寫信", FORMAT, "lib/his-letters.ts", "這次除了回聊天"],
  [/^### 先不要提的事/, "先不要提的事", RULE, "lib/chat-engine.ts", "### 先不要提的事"],
  [/^【前文用過，禁止再用】/, "前文用過的不再寫", RULE, "lib/story-continuity.ts", "前文用過"],
  [/^【從這裡接】/, "從這裡接", RULE, "lib/story-continuity.ts", "【從這裡接】"],
  [/^### 這一輪的寫法/, "這一輪的寫法", RULE, "lib/chat-offline-bridge.ts", "### 這一輪的寫法"],
  [/^這一輪的描寫切入點/, "這一輪的寫法", RULE, "lib/chat-offline-bridge.ts", "切入點"],
  [/^【回話前的提醒】/, "回話前的提醒", RULE, "lib/persona-anchor.ts", "【回話前的提醒】"],
];
/** 只算這一行，下一行回到原本那段 */
const LINES = [
  [/^- (關心要有理由|約好的事|說的話和理由|說到約定|約定要靠|時間只是背景|天氣怎麼提|這是各成員照自己的作息)/, "此刻：規則", RULE, ALIVE, "關心要有理由"],
  [/^日期、做到哪、成功或失敗以這裡為準/, "他自己的事：規則", RULE, "lib/char-life.ts", "日期、做到哪"],
  [/^- (照.*的個性消化它|禁止冷暴力)/, "還留著的情緒：規則", RULE, "lib/feeling-aftermath.ts", "的個性消化它"],
  [/^(你是[^，。\n]{1,12}：|說話方式：)/, "角色卡摘要（貼在最後）", CARD, "lib/persona-anchor.ts", "function whoLine"],
  [/^你和.*的關係：/, "關係（線下）", STATE, "lib/real-world/relationship.ts", "照這個關係互動"],
  [/^(群裡的.*就是和你私聊的同一個人|以下是你自己和)/, "私聊不能帶進群（每位成員一次）", RULE, "lib/group-private-gap.ts", "只當作你心裡的背景"],
];

const text = m => typeof m.content === "string" ? m.content : (m.content ?? []).map(p => p.text ?? "").join("");
const tokens = s => { const cjk = (s.match(/[⺀-鿿豈-﫿︰-﹏　-〿぀-ゟ゠-ヿ가-힯]/g) ?? []).length; return Math.ceil(cjk / 1.5 + (s.length - cjk) / 4); };

export function split(file) {
  const body = JSON.parse(readFileSync(file, "utf8")).body, segments = [], group = body.messages[0].content.includes("<member name=");
  let pos = 0;
  body.messages.forEach((message, index) => {
    const content = text(message);
    if (message.role !== "system") {
      const last = segments.at(-1);
      if (last?.name === "聊天紀錄") { last.text += content; last.chars += content.length; last.end = pos + content.length; last.to = index; last.turns++; }
      else segments.push({ name: "聊天紀錄", cat: CHAT, role: "user／assistant", src: at("lib/llm-prompt-assembler.ts", "resolveHistoryPromptRole("), chars: content.length, text: content, start: pos, end: pos + content.length, from: index, to: index, turns: 1 });
      pos += content.length;
      return;
    }
    let block = null;
    const lines = content.split("\n");
    lines.forEach((line, i) => {
      const size = line.length + (i < lines.length - 1 ? 1 : 0), clean = line.trim();
      const hit = BLOCKS.find(([rx]) => rx.test(clean));
      if (hit) block = hit;
      // 群聊的成員區塊裡，核心記憶沒有自己的標籤，接在角色卡後面一條一條列
      else if (group && block?.[2] === CARD && clean.startsWith("- ")) block = BLOCKS.find(([, name]) => name === "核心記憶與常駐認知");
      const use = (block?.[1] === "內建文風" ? null : LINES.find(([rx]) => rx.test(clean))) ?? block ?? [null, "未分類", RULE, "", ""];
      const last = segments.at(-1);
      if (last && last.name === use[1] && last.to === index) { last.chars += size; last.end = pos + size; last.text += `\n${line}`; }
      else segments.push({ name: use[1], cat: use[2], role: "system", src: at(use[3], use[4]), chars: size, text: line, start: pos, end: pos + size, from: index, to: index });
      pos += size;
    });
  });
  return { body, segments, total: pos };
}

if (now && process.argv[1]?.endsWith("analyze.mjs")) {
  const { body, segments, total } = split(now), pct = n => `${(n / total * 100).toFixed(1)}%`, n = v => v.toLocaleString("en-US");
  const all = body.messages.map(text).join("");
  console.log(`整包 ${n(total)} 字、${body.messages.length} 則，估 ${n(tokens(all))} token；工具定義另外 ${body.tools?.length ?? 0} 個、${n(JSON.stringify(body.tools ?? "").length)} 字\n`);
  const byCat = CATS.map(cat => [cat, segments.filter(s => s.cat === cat).reduce((sum, s) => sum + s.chars, 0)]);
  console.log(`| 類別 | 字數 | 佔比 |\n|---|---:|---:|\n${byCat.map(([cat, c]) => `| ${cat} | ${n(c)} | ${pct(c)} |`).join("\n")}\n`);
  // 同一則裡被單行打斷的同名段落合起來
  const rows = [];
  for (const s of segments) { const old = rows.find(r => r.name === s.name && r.from === s.from); if (old) { old.chars += s.chars; old.times += 1; old.end = s.end; } else rows.push({ ...s, times: 1 }); }
  console.log(`| 第幾則 | 送出身分 | 段落 | 類別 | 字數 | 佔比 | 離結尾 | 出處 |\n|---|---|---|---|---:|---:|---:|---|\n${rows.map(r => `| ${r.from === r.to ? r.from + 1 : `${r.from + 1}–${r.to + 1}`} | ${r.role} | ${r.name}${r.name === "世界書" && r.times > 1 ? "" : ""} | ${r.cat} | ${n(r.chars)} | ${pct(r.chars)} | ${n(total - r.end)} | ${r.src} |`).join("\n")}\n`);
  const users = body.messages.map((m, i) => ({ m, i })).filter(({ m }) => m.role === "user"), last = users.at(-1);
  const after = body.messages.slice(last.i + 1);
  console.log(`她剛說的話：第 ${last.i + 1} 則，後面還有 ${after.length} 則、${n(after.reduce((s, m) => s + text(m).length, 0))} 字`);
  const stamps = (segments.filter(s => s.cat === CHAT).map(s => s.text).join("\n").match(/\(\d{4}-\d\d-\d\d \d\d:\d\d\)\n?/g) ?? []);
  const bans = list => list.filter(s => s.cat === RULE || s.cat === FORMAT).reduce((t, s) => t + (s.text.match(/禁止|嚴禁|一律/g) ?? []).length, 0);
  console.log(`最近對話裡的時間標記 ${stamps.length} 個、${n(stamps.join("").length)} 字；規則和格式裡「禁止／嚴禁／一律」共 ${bans(segments)} 次${before ? `（舊版 ${bans(split(before).segments)} 次）` : ""}`);
  const lost = segments.filter(s => s.name === "未分類" && s.text.trim());
  if (lost.length) console.log(`未分類：${lost.map(s => JSON.stringify(s.text.slice(0, 80))).join("\n")}`);
  if (before) {
    const old = split(before), sum = (list, name) => list.filter(s => s.name === name).reduce((t, s) => t + s.chars, 0);
    const names = [...new Set([...old.segments, ...segments].map(s => s.name))];
    const guide = list => list.filter(s => s.cat === RULE || s.cat === FORMAT).reduce((t, s) => t + s.chars, 0);
    console.log(`\n舊版整包 ${n(old.total)} 字；規則＋格式 ${n(guide(old.segments))} → ${n(guide(segments))} 字`);
    for (const cat of [RULE, FORMAT]) console.log(`${cat}：${n(old.segments.filter(s => s.cat === cat).reduce((t, s) => t + s.chars, 0))} → ${n(segments.filter(s => s.cat === cat).reduce((t, s) => t + s.chars, 0))}`);
    console.log(`\n| 段落 | 舊 | 新 | 差 |\n|---|---:|---:|---:|\n${names.map(name => [name, sum(old.segments, name), sum(segments, name)]).filter(([name, a, b]) => a !== b && [RULE, FORMAT].includes([...segments, ...old.segments].find(s => s.name === name).cat)).map(([name, a, b]) => `| ${name} | ${n(a)} | ${n(b)} | ${b > a ? "+" : ""}${n(b - a)} |`).join("\n")}`);
  }
}
