// lib/chat-rhythm.ts — 私聊「此刻的節奏」：比較對方這一輪和前幾輪的長短、情緒與連發，
// 有明顯變化才給一小段提示（最多兩點）。只看已載入歷史的尾端，不連網、不呼叫模型。

type RhythmMessage = { role: string; content?: string; mediaType?: string };

type TurnStat = { length: number; energy: number; bubbles: number };

const EARLIER_TURNS = 8;
const SCAN_LIMIT = 80;
const MIN_EARLIER = 2;

// 驚嘆、波浪、連續問號、笑聲（哈哈）、拉長的字（啊啊啊）、emoji 各算一次
const ENERGY_RE = /[!！]+|[~～]+|[?？]{2,}|(哈|呵|嘿|嘻)\1+|([^哈呵嘿嘻\s.。…,，、])\2{2,}|\p{Extended_Pictographic}/gu;

function measure(messages: RhythmMessage[]): TurnStat {
  let length = 0;
  let energy = 0;
  for (const m of messages) {
    const text = typeof m.content === "string" ? m.content.trim() : "";
    if (m.mediaType === "sticker" || /^\[表情包[:：]/.test(text)) {
      energy += 1;
      continue;
    }
    length += text.replace(/\s+/g, "").length;
    energy += text.match(ENERGY_RE)?.length ?? 0;
  }
  return { length, energy: Math.min(energy, 6), bubbles: messages.length };
}

/** 把歷史尾端切成「這一輪」（結尾連續的使用者訊息）與前幾輪使用者訊息；最新一則不是使用者就回 null。 */
export function splitUserTurns(history: RhythmMessage[]): { current: RhythmMessage[]; earlier: RhythmMessage[][] } | null {
  const turns: RhythmMessage[][] = [];
  let currentTurn: RhythmMessage[] | null = null;
  let lastRole = "";
  for (let i = history.length - 1, seen = 0; i >= 0 && seen < SCAN_LIMIT; i -= 1, seen += 1) {
    const m = history[i];
    if (m.role !== "user" && m.role !== "assistant") continue;
    if (m.role === "assistant") {
      if (!lastRole) return null; // 最新一則是助手：這輪不是對方剛說完
      lastRole = "assistant";
      currentTurn = null;
      continue;
    }
    if (!currentTurn) {
      if (turns.length > EARLIER_TURNS) break;
      currentTurn = [];
      turns.push(currentTurn);
    }
    currentTurn.unshift(m);
    lastRole = "user";
  }
  if (!turns.length) return null;
  const [current, ...earlier] = turns;
  return { current, earlier };
}

/** 有明顯變化時回一段提示（最多兩點）；變化不明顯、前面輪數不夠、最新一則不是使用者都回空。 */
export function buildRhythmHint(history: RhythmMessage[], charName = "你"): string {
  const split = splitUserTurns(history);
  if (!split || split.earlier.length < MIN_EARLIER) return "";
  const cur = measure(split.current);
  if (cur.length === 0 && cur.energy === 0) return ""; // 只有圖片、語音等，量不出來
  const prev = split.earlier.map(measure);
  const avg = (key: keyof TurnStat) => prev.reduce((s, t) => s + t[key], 0) / prev.length;
  const avgLen = avg("length");
  const avgEnergy = avg("energy");
  const avgBubbles = avg("bubbles");

  const signals: Array<{ text: string; strength: number }> = [];
  if (avgLen >= 10 && cur.length <= avgLen * 0.4) {
    signals.push({ text: "回得明顯比前面短", strength: avgLen / Math.max(cur.length, 1) / 2.5 });
  } else if (cur.length >= 40 && cur.length >= avgLen * 2.5) {
    signals.push({ text: "說得比前面長很多，像是有話想講", strength: cur.length / Math.max(avgLen, 1) / 2.5 });
  }
  if (avgEnergy >= 1 && cur.energy === 0) {
    signals.push({ text: "語氣明顯平下來（少了驚嘆、笑聲或表情）", strength: avgEnergy });
  } else if (cur.energy >= 2 && cur.energy >= avgEnergy + 2) {
    signals.push({ text: "情緒明顯比前面高", strength: (cur.energy - avgEnergy) / 2 });
  }
  if (cur.bubbles >= 3 && cur.bubbles >= avgBubbles + 2) {
    signals.push({ text: "一口氣連發了好幾則", strength: (cur.bubbles - avgBubbles) / 2 });
  }
  if (!signals.length) return "";
  const picked = signals.sort((a, b) => b.strength - a.strength).slice(0, 2);
  return [
    "### 此刻的節奏",
    "對方這一輪和前幾輪比起來：",
    ...picked.map(s => `- ${s.text}`),
    `察覺到就好；要不要跟著調整長短和語氣、怎麼接，照${charName}自己的性格來，不要學對方的字句。`,
  ].join("\n");
}

// ── 開頭別一直一樣：他最近幾輪的第一句 ──
const OPENER_TURNS = 3;
const OPENER_MAX = 4;

/** 一則訊息的開頭：去掉方括號指令（狀態值、表情包…）後，第一個標點或空白前的字，最多 4 個字。 */
function openerOf(text: string): string {
  const body = text.replace(/\[[^\]\n]*\]/g, "").trim();
  const head = body.split(/[\s，,。.！!？?…~～、：:；;「」"']/u)[0] ?? "";
  return Array.from(head).slice(0, OPENER_MAX).join("");
}

/** 他最近 3 輪回覆的第一則都用同一個開頭時，回一句提醒；沒重複、輪數不夠都回空。 */
export function buildOpenerHint(history: RhythmMessage[]): string {
  const firsts: string[] = [];
  let turnFirst: string | null = null;
  for (let i = history.length - 1, seen = 0; i >= 0 && seen < SCAN_LIMIT && firsts.length < OPENER_TURNS; i -= 1, seen += 1) {
    const m = history[i];
    if (m.role === "assistant") {
      const text = typeof m.content === "string" ? m.content : "";
      if (m.mediaType && m.mediaType !== "text") continue;
      if (text.trim()) turnFirst = text; // 往回走：同一輪裡越前面的越晚看到，留下的是這輪第一則
      continue;
    }
    if (m.role === "user" && turnFirst !== null) {
      firsts.push(openerOf(turnFirst));
      turnFirst = null;
    }
  }
  if (firsts.length < OPENER_TURNS || !firsts[0] || firsts.some(o => o !== firsts[0])) return "";
  return `你最近 ${OPENER_TURNS} 輪的第一句都用「${firsts[0]}」起頭；這次換個開頭，照你自己的習慣說。`;
}
