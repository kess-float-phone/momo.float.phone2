// lib/story-world.ts — 劇情的「世界狀態」：現在的場景、人在哪和狀況、東西在誰手上、誰怎麼看誰、誰知道什麼秘密、還沒了結的事。純函式。
//
// 資料怎麼放：模型在同一次回覆裡寫的變動跟著那一段存（StoryMessage.worldOps）；使用者改、補、刪、鎖住的存在這一局上
// （StorySession.worldEdits），帶著時間。現在的樣子是把還在的段落和她的修改照時間從頭疊一次，
// 所以重寫、刪除、往回退不用另外撤銷。只給劇情續寫用，不進角色記憶，也不帶到聊天。

import { sameStoryThing, storyLineNumber } from "./story-file";
import { compareTime } from "./time-order";

export type StoryWorldKind = "scene" | "person" | "item" | "relation" | "secret" | "open";
export type StoryWorldValue = {
  kind: StoryWorldKind;
  /** 場景：地點／時間；人物、東西、關係：名字；秘密、還沒了結：那件事本身 */
  who: string;
  /** 人物：在哪／狀況／穿著；關係：對誰 */
  to?: string;
  /** 現在的樣子；秘密是知道的人；還沒了結可以空著 */
  text: string;
};
export type StoryWorldOp =
  | ({ t: "set"; id: string } & StoryWorldValue)
  | { t: "end"; id: string }
  /** 沒寫完或讀不懂：照原文留著等使用者看，不動原本那一項 */
  | { t: "check"; id: string; raw: string; guess?: StoryWorldValue };
/** 使用者最後一次對某一項做的事。鎖住期間模型寫的都不算 */
export type StoryWorldEdit = StoryWorldValue & { id: string; at: string; /** 字是她寫的 */ mine?: boolean; from?: string; locked?: boolean; deleted?: boolean };
export type StoryWorldItem = StoryWorldValue & { id: string; /** 哪一段改的；沒有就是使用者自己寫的 */ from?: string; mine?: boolean; locked?: boolean; /** 越大越新 */ turn: number };
export type StoryWorldCheck = { id: string; raw: string; from: string; guess?: StoryWorldValue };
type WorldTurn = { id?: string; role: string; createdAt?: string; worldOps?: StoryWorldOp[] };

export const STORY_PLACE = "地點", STORY_TIME = "時間";
export const STORY_WORLD_ASPECTS = ["在哪", "狀況", "穿著"] as const;
export const STORY_WORLD_SECTIONS: ReadonlyArray<{ kind: StoryWorldKind; title: string; who: string; to?: string; text: string; choices?: readonly string[] }> = [
  { kind: "scene", title: "場景", who: "", text: "現在在哪裡、什麼時候", choices: [STORY_PLACE, STORY_TIME] },
  { kind: "person", title: "人物", who: "名字", text: "現在怎麼樣", choices: STORY_WORLD_ASPECTS },
  { kind: "item", title: "東西", who: "什麼東西", text: "在誰手上、放在哪" },
  { kind: "relation", title: "關係", who: "誰", to: "對誰", text: "怎麼看對方" },
  { kind: "secret", title: "秘密", who: "什麼事", text: "誰知道" },
  { kind: "open", title: "還沒了結的事", who: "什麼事", text: "走到哪了（可以空著）" },
];

const VALUE_MAX = 160, OPS_MAX = 24, CHECKS_PER_TURN = 6, CHECKS_KEPT = 20;
const PROMPT_ROWS = 40, PROMPT_CHARS = 2200;

const key = (text = "") => text.normalize("NFKC").replace(/[\s\p{P}\p{S}]/gu, "").toLowerCase();
/** 「小雨（同事）」的名字是小雨 */
const nameOnly = (text: string) => key(text.replace(/[（(][^（）()]*[）)]/g, "")) || key(text);
const labelled = (kind: StoryWorldKind) => kind === "item" || kind === "person" || kind === "relation";

/** 名字指的是誰：寫法一樣最準；沒寫身分而只有一個人叫這名字，就是那個人；有兩個以上分不出來 */
function resolveName(name: string, known: readonly string[]): string | null {
  const exact = known.find(item => key(item) === key(name));
  if (exact) return exact;
  // 寫了身分、又跟現有的都不一樣：是另一個人
  if (nameOnly(name) !== key(name)) return name;
  const same = [...new Map(known.filter(item => nameOnly(item) === key(name)).map(item => [key(item), item])).values()];
  return same.length > 1 ? null : same[0] ?? name;
}
const namesIn = (items: Iterable<StoryWorldItem>, kind: StoryWorldKind): string[] => {
  const out: string[] = [];
  for (const item of items) {
    if (kind === "item" ? item.kind === "item" : item.kind === "person" || item.kind === "relation") out.push(item.who);
    if (kind !== "item" && item.kind === "relation" && item.to) out.push(item.to);
  }
  return out;
};
function findSame(items: Iterable<StoryWorldItem>, value: StoryWorldValue): StoryWorldItem | undefined {
  for (const item of items) {
    if (item.kind !== value.kind) continue;
    if (value.kind === "secret" || value.kind === "open" ? sameStoryThing(item.who, value.who) : key(item.who) === key(value.who) && key(item.to) === key(value.to)) return item;
  }
  return undefined;
}

/** 把還在的段落和她的修改照時間疊起來 */
export function buildStoryWorld(turns: readonly WorldTurn[], edits: readonly StoryWorldEdit[] = []): { items: StoryWorldItem[]; checks: StoryWorldCheck[] } {
  const items = new Map<string, StoryWorldItem>();
  let checks: StoryWorldCheck[] = [];
  const gone: StoryWorldEdit[] = [];
  const waiting = [...edits].sort((a, b) => compareTime(a.at, b.at));
  const editsUntil = (at: string | undefined, turn: number) => {
    while (waiting.length && (at === undefined || compareTime(waiting[0].at, at) < 0)) {
      const { at: _at, deleted, from, ...edit } = waiting.shift()!;
      if (deleted) {
        items.delete(edit.id);
        checks = checks.filter(check => check.id !== edit.id);
        gone.push({ ...edit, at: _at });
        continue;
      }
      // 只是解開鎖、字不是她寫的：那一段已經退掉，就跟著退
      if (!edit.mine && !edit.locked && !items.has(edit.id)) continue;
      const twin = edit.mine || edit.locked ? findSame(items.values(), edit) : undefined;
      if (twin && twin.id !== edit.id) items.delete(twin.id);
      items.set(edit.id, { ...edit, ...(edit.mine ? {} : { from }), turn });
    }
  };
  turns.forEach((message, turn) => {
    if (message.role !== "assistant" || !message.worldOps?.length) return;
    editsUntil(message.createdAt ?? "", turn);
    for (const op of message.worldOps) {
      if (op.t === "end") { if (!items.get(op.id)?.locked) items.delete(op.id); continue; }
      if (op.t === "check") { checks.push({ id: op.id, raw: op.raw, from: message.id ?? "", ...(op.guess ? { guess: op.guess } : {}) }); continue; }
      const { t: _t, id, ...value } = op;
      let old = items.get(id);
      // 等的時候她刪掉了那一項：不讓更新把它放回來，留著給她核對
      if (!old && gone.some(edit => edit.id === id)) { checks.push({ id: `${id}-${turn}`, raw: storyWorldLine(value), from: message.id ?? "", guess: value }); continue; }
      if (!old) {
        if (labelled(value.kind)) {
          const who = resolveName(value.who, namesIn(items.values(), value.kind));
          const to = value.kind === "relation" ? resolveName(value.to ?? "", namesIn(items.values(), value.kind)) : value.to;
          if (who === null || to === null) {
            checks.push({ id, raw: storyWorldLine(value), from: message.id ?? "", guess: value });
            continue;
          }
          value.who = who;
          if (to) value.to = to;
        }
        old = findSame(items.values(), value);
      }
      if (old?.locked) continue;
      // 她刪掉的，原樣再寫一次不收
      if (!old && gone.some(edit => edit.kind === value.kind && edit.text === value.text && findSame([{ ...edit, turn }], value))) continue;
      const now = old ?? { ...value, id, turn };
      items.set(now.id, { ...value, who: now.who, id: now.id, from: message.id, turn });
      checks = checks.filter(check => !check.guess || !findSame([{ ...check.guess, id: check.id, turn }], { ...value, who: now.who }));
    }
  });
  editsUntil(undefined, turns.length);
  return { items: [...items.values()], checks: checks.slice(-CHECKS_KEPT) };
}

/** 一整條寫成一句，給提示詞、待核對和朗讀用 */
export function storyWorldLine({ kind, who, to, text }: StoryWorldValue): string {
  if (kind === "relation") return `${who}對${to}：${text}`;
  if (kind === "person") return `${who}・${to}：${text}`;
  if (kind === "secret") return `${who}（知道的人：${text}）`;
  return text ? `${who}：${text}` : who;
}

// ── 使用者自己改的 ──

const put = (edits: readonly StoryWorldEdit[], next: StoryWorldEdit) => [...edits.filter(edit => edit.id !== next.id), next];
const valueOf = ({ kind, who, to, text }: StoryWorldValue): StoryWorldValue => ({ kind, who, ...(to ? { to } : {}), text });
const stamp = () => new Date().toISOString();

/** 改一條或補一條；補的跟現有的是同一項，就改那一項 */
export function saveStoryWorldItem(edits: readonly StoryWorldEdit[], items: readonly StoryWorldItem[], value: StoryWorldValue, id?: string, at = stamp()): StoryWorldEdit[] {
  const target = id ? items.find(item => item.id === id) : findSame(items, value);
  return put(edits, { ...valueOf(value), id: target?.id ?? `w-me-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, at, mine: true, ...(target?.locked ? { locked: true } : {}) });
}
export function lockStoryWorldItem(edits: readonly StoryWorldEdit[], item: StoryWorldItem, locked: boolean, at = stamp()): StoryWorldEdit[] {
  return put(edits, { ...valueOf(item), id: item.id, at, ...(item.mine ? { mine: true } : {}), ...(item.from ? { from: item.from } : {}), ...(locked ? { locked: true } : {}) });
}
export function removeStoryWorldItem(edits: readonly StoryWorldEdit[], item: StoryWorldItem | StoryWorldCheck, at = stamp()): StoryWorldEdit[] {
  const value: StoryWorldValue = "raw" in item ? { kind: "open", who: "", text: item.raw } : valueOf(item);
  return put(edits, { ...value, id: item.id, at, deleted: true });
}

// ── 從回覆裡讀出來 ──

const KINDS: Record<string, StoryWorldKind> = { 場景: "scene", 人物: "person", 物品: "item", 東西: "item", 關係: "relation", 秘密: "secret", 祕密: "secret", 未了: "open" };
const ASPECTS: Record<string, string> = { 在哪: "在哪", 地點: "在哪", 位置: "在哪", 狀況: "狀況", 狀態: "狀況", 身體: "狀況", 受傷: "狀況", 穿著: "穿著", 衣著: "穿著" };

function readLine(raw: string, shown: readonly StoryWorldItem[], newId: () => string): StoryWorldOp | null {
  const line = raw.replace(/<[^>]*>/g, "").replace(/^[\s\-*•]+/, "").replace(/\s+/g, " ").trim();
  if (!line || /^`{3}/.test(line) || /^[（(]?(?:無|沒有|沒有變化|無變化)[)）]?[。.]?$/.test(line)) return null;
  const check = (guess?: StoryWorldValue): StoryWorldOp => ({ t: "check", id: newId(), raw: line.slice(0, VALUE_MAX), ...(guess ? { guess } : {}) });
  const [head, a = "", b = "", ...rest] = line.split(/[｜|]/).map(part => part.trim());
  if (line.length > VALUE_MAX + 60) return check();
  if (head === "更新" || head === "結束") {
    const target = /^\D{0,3}\d+\D{0,3}$/.test(a.normalize("NFKC")) ? shown[storyLineNumber(a) - 1] : undefined;
    if (!target || (head === "更新" && (!b || rest.some(Boolean)))) return check(target && valueOf(target));
    if (target.locked) return null;
    if (head === "結束") return { t: "end", id: target.id };
    return b === target.text ? null : { t: "set", id: target.id, ...valueOf(target), text: b };
  }
  const kind = KINDS[head];
  if (!kind || !a) return check();
  const more = rest.filter(Boolean);
  const set = (value: StoryWorldValue): StoryWorldOp => ({ t: "set", id: newId(), ...value });
  if (kind === "scene") {
    const who = /^(?:地點|在哪|場所)$/.test(a) ? STORY_PLACE : /^(?:時間|時候)$/.test(a) ? STORY_TIME : "";
    return who && b && !more.length ? set({ kind, who, text: b }) : check();
  }
  if (kind === "person") {
    const to = ASPECTS[b];
    return to && more.length === 1 ? set({ kind, who: a, to, text: more[0] }) : check(to ? { kind, who: a, to, text: more.join("，") } : undefined);
  }
  if (kind === "relation") return b && more.length === 1 && key(a) !== key(b) ? set({ kind, who: a, to: b, text: more[0] }) : check(b ? { kind, who: a, to: b, text: more.join("，") } : undefined);
  if (more.length || (!b && kind !== "open")) return check({ kind, who: a, text: [b, ...more].filter(Boolean).join("，") });
  return set({ kind, who: a, text: b });
}

/** complete=false：寫到一半斷掉，最後一行一定不完整 */
export function parseStoryWorldOps(block: string, shown: readonly StoryWorldItem[], newId: () => string, complete = true): StoryWorldOp[] {
  const lines = block.split("\n").filter(line => line.trim());
  const out: StoryWorldOp[] = [];
  let odd = 0;
  lines.forEach((line, i) => {
    if (out.length >= OPS_MAX) return;
    let op = readLine(line, shown, newId);
    if (op && op.t !== "check" && !complete && i === lines.length - 1) {
      const target = op.t === "end" ? shown.find(item => item.id === op!.id) : op;
      op = { t: "check", id: newId(), raw: line.replace(/\s+/g, " ").trim().slice(0, VALUE_MAX), ...(target ? { guess: valueOf(target) } : {}) };
    }
    if (!op || (op.t === "check" && ++odd > CHECKS_PER_TURN)) return;
    out.push(op);
  });
  return out;
}

const OPEN = /<story_world\b[^>]*>/i;
/** 把 <story_world> 從回覆拿掉並讀出變動。思考內容裡提到的不算；沒收尾時到下一個標籤為止 */
export function extractStoryWorld(raw: string, ctx: { shown: readonly StoryWorldItem[]; newId: () => string; /** 模型是自己寫完的，不是被截斷 */ finished: boolean }): { text: string; worldOps?: StoryWorldOp[] } {
  const at = raw.toLowerCase().lastIndexOf("</think");
  const head = at < 0 ? "" : raw.slice(0, at);
  let body = raw.slice(head.length), worldOps: StoryWorldOp[] | undefined;
  for (let hit = OPEN.exec(body); hit; hit = OPEN.exec(body)) {
    const from = hit.index + hit[0].length, after = body.slice(from);
    const close = /<\/story_world\s*>/i.exec(after), next = /\n\s*<\/?[a-z][\w-]*[^>\n]*>/i.exec(after);
    const closed = Boolean(close) && !(next && next.index < close!.index && /^\s*<story_world\b/i.test(next[0]));
    const end = closed ? close!.index : next ? next.index : after.length;
    // 收尾標籤只寫了一半：不算內容
    const inner = after.slice(0, end).replace(/<\/?[a-z_]*$/i, "");
    if (!worldOps) worldOps = parseStoryWorldOps(inner, ctx.shown, ctx.newId, closed || Boolean(next) || ctx.finished);
    body = body.slice(0, hit.index) + after.slice(closed ? end + close![0].length : end);
  }
  // 連開頭標籤都沒寫完就斷了
  body = body.replace(/<\/story_world\s*>/gi, "").replace(/<story_w[a-z]*$/i, "");
  return { text: (head + body).trimEnd(), ...(worldOps?.length ? { worldOps } : {}) };
}

// ── 提示詞 ──

/** 這一輪帶哪些：場景一定帶，再來是在場或剛提到的、鎖住的、最近有變的；有上限，聊再長也不會一直變大 */
export function storyWorldForPrompt(items: readonly StoryWorldItem[], recentText = ""): StoryWorldItem[] {
  const said = key(recentText);
  const place = key(items.find(item => item.kind === "scene" && item.who === STORY_PLACE)?.text);
  const here = new Set(items.filter(item => {
    if (item.kind !== "person" || item.to !== "在哪" || !place) return false;
    // 「雜貨店門口」和「巷口的雜貨店」：有兩個字連著一樣就當作在場，只影響先後
    const where = key(item.text);
    return Array.from({ length: Math.max(0, where.length - 1) }, (_, i) => where.slice(i, i + 2)).some(pair => place.includes(pair));
  }).map(item => key(item.who)));
  const latest = Math.max(0, ...items.map(item => item.turn));
  const named = (text?: string) => { const name = nameOnly(text ?? ""); return name.length > 0 && said.includes(name); };
  const score = (item: StoryWorldItem) => item.kind === "scene" ? 1000
    : (here.has(key(item.who)) || here.has(key(item.to)) || [...here].some(name => item.kind === "item" && key(item.text).includes(name)) ? 40 : 0)
      + (named(item.who) || (item.kind === "relation" && named(item.to)) ? 30 : 0) + (item.locked ? 35 : 0) + (item.turn > latest - 6 ? 20 : 0) + (item.kind === "person" || item.kind === "relation" ? 10 : 0);
  const ranked = [...items].map(item => ({ item, rank: score(item) })).sort((a, b) => b.rank - a.rank || b.item.turn - a.item.turn);
  const kept = new Set<StoryWorldItem>();
  let chars = 0;
  for (const { item } of ranked) {
    const size = storyWorldLine(item).length + 5;
    if (kept.size >= PROMPT_ROWS || chars + size > PROMPT_CHARS) continue;
    kept.add(item);
    chars += size;
  }
  return STORY_WORLD_SECTIONS.flatMap(section => items.filter(item => item.kind === section.kind && kept.has(item)));
}

export function buildStoryWorldPrompt({ turns, edits, names }: {
  turns: readonly (WorldTurn & { rawContent?: string })[];
  edits?: readonly StoryWorldEdit[];
  names: { user: string };
}): { text: string; shown: StoryWorldItem[] } {
  const { items } = buildStoryWorld(turns, edits);
  const shown = storyWorldForPrompt(items, turns.slice(-2).map(turn => turn.rawContent ?? "").join("\n"));
  const lines = [
    "# 世界狀態",
    ...(shown.length ? [
      "故事現在的樣子。跟前文的摘要不一樣時，以這份為準。",
      ...STORY_WORLD_SECTIONS.flatMap(section => {
        const rows = shown.flatMap((item, i) => item.kind === section.kind ? [`${i + 1}. ${storyWorldLine(item)}${item.locked ? "（鎖住，禁止改）" : ""}`] : []);
        return rows.length ? [`【${section.title}】`, ...rows] : [];
      }),
      "- 禁止讓人沒有移動就換了地方，禁止傷勢、穿著、東西無故消失或換手。",
      "- 秘密只有名單上的人知道。禁止讓名單以外的人說破、暗示或照著行動。",
      "- 關係有方向，兩邊分開看。禁止拿一邊的感覺當成兩邊都有。",
      "- 禁止在正文裡照抄或條列這份內容。",
    ] : ["還是空的。這一輪把故事此刻的樣子記下來，只記前文確定的，禁止自己補。"]),
    "",
    `- <story_world>：放在整個回覆的最後面，前面的欄位都寫完才寫。只寫這一段讓世界狀態變了的項目，沒變的禁止重抄，都沒變就寫「無」。一行一項，用「｜」隔開，每一格都要寫滿：`,
    "  場景｜地點｜現在在哪裡",
    "  場景｜時間｜現在是什麼時候",
    "  人物｜名字｜在哪｜現在的位置",
    "  人物｜名字｜狀況｜身體和傷勢",
    "  人物｜名字｜穿著｜現在穿什麼",
    "  物品｜東西｜在誰手上或放在哪",
    "  關係｜誰｜對誰｜現在怎麼看對方",
    "  秘密｜什麼事｜所有知道的人",
    "  未了｜約好、欠著或還沒做完的事｜走到哪了",
    "  更新｜上面的編號｜最後一格的新內容，寫完整",
    "  結束｜上面的編號",
    `- 名字寫全名，${names.user}也寫名字，禁止用代名詞。兩個人同名時，名字後面用括號加身分，之後每次都照同樣的寫法，禁止混在一起。`,
    "- 不確定的禁止寫進 <story_world>。",
  ];
  return { text: lines.join("\n"), shown };
}
