// lib/story-file.ts — 劇情的「故事檔案」「他現在以為的」「他那邊」「結局」。純函式。
//
// 資料怎麼放：模型在同一次回覆裡寫的變動，拆出來跟著那一段訊息存（StoryMessage.fileOps／hisSide／ending）；
// 使用者改過、補過、刪過的另外存在這條劇情上（StorySession.fileEdits）。畫面和提示詞看到的檔案，是把還在的段落從頭疊一次。
// 所以刪掉、重寫、還原某一段時檔案自動跟著對，舊存檔沒有這些欄位就是空的，不用轉檔。

import { halfWidthDigits } from "./number-draft";
import { storyPace, storyScriptPrompt, type StoryScriptState } from "./story-scripts";

export type StoryFileKind = "person" | "date" | "said" | "open" | "belief";
export type StoryFileOp =
  | { t: "add"; id: string; kind: StoryFileKind; text: string; truth?: string; first?: string }
  | { t: "set"; target: string; kind: StoryFileKind; text: string; truth?: string; why?: string }
  | { t: "done"; target: string };
export type StoryFileItem = {
  id: string; kind: StoryFileKind; text: string;
  /** 實際上是怎樣：只給模型，不顯示給使用者 */
  truth?: string;
  /** 第一次做的事（牽手、告白、親吻…） */
  first?: string;
  /** 劃掉的上一版，和是什麼讓他改觀 */
  old?: { text: string; why?: string };
  done?: boolean;
  /** 使用者改過或自己補的：之後的回覆不能蓋掉 */
  mine?: boolean;
};
/** 使用者自己改、補、刪的一條；整條留著，原本那一段被刪了也不會不見 */
export type StoryFileEdit = { id: string; kind: StoryFileKind; text: string; first?: string; /** 模型原本寫的 */ was?: string; deleted?: boolean };
export type StoryEnding = { title: string; text: string };
export type StoryExtras = { fileOps?: StoryFileOp[]; hisSide?: string; ending?: StoryEnding };

type FileTurn = { role: string } & StoryExtras;

export const STORY_FILE_SECTIONS: ReadonlyArray<{ kind: Exclude<StoryFileKind, "belief">; title: string; add: string }> = [
  { kind: "person", title: "人物", add: "名字、年齡、在做什麼" },
  { kind: "date", title: "重要的日子", add: "哪一天、發生什麼" },
  { kind: "said", title: "說過的話", add: "誰答應過什麼" },
  { kind: "open", title: "還沒解開的事", add: "寫成一個問題" },
];

const LINE_MAX = 90;
const OPS_MAX = 12;
/** 送進提示詞的條數上限（她改過的一定留，其餘留最近的）；聊再長也不會一直變大 */
const PROMPT_MAX: Record<StoryFileKind, number> = { person: 12, date: 14, said: 12, open: 8, belief: 8 };

/** 回覆裡寫的編號：「3」「第 3 條」「３」；負的、小數、寫了兩個數字的都不算，不去動別條 */
export function storyLineNumber(text: string): number {
  const plain = halfWidthDigits(text).trim();
  const digits = plain.match(/\d+/g) ?? [];
  return digits.length === 1 && !/[-−]\s*\d/.test(plain) ? Number(digits[0]) : Number.NaN;
}

// 1.20 和 120 是不同的數字：數字中間的點留著
const bare = (text: string) => text.replace(/(\d)[.．](?=\d)/g, "$1點").replace(/[\s\p{P}\p{S}]/gu, "").toLowerCase();
/** 同一句會跟檔案裡每一條比，拆好的留著用；滿了就整批丟掉重來 */
const cached = <T,>(make: (text: string) => T) => {
  const kept = new Map<string, T>();
  return (text: string): T => {
    let value = kept.get(text);
    if (value === undefined) {
      if (kept.size >= 2000) kept.clear();
      kept.set(text, value = make(text));
    }
    return value;
  };
};
const bareOf = cached(bare);
const pairsOf = cached((s: string) => new Set(Array.from({ length: Math.max(0, s.length - 1) }, (_, i) => s.slice(i, i + 2))));
const coreOf = cached((text: string) => bare(text.replace(/星期|禮拜|周/g, "週").replace(/說好|答應|約好|一起|[會要想將再也了著過的就把他她你我您妳]/g, "")));

/** 一句說會、一句說不會：是相反的兩件事 */
const denies = cached((text: string) => (text.replace(/還沒|有沒有|是不是|會不會|能不能|要不要|不知道|不曉得|不過|不但|不只|不久|沒想到|不小心|忍不住|差別|特別|別人|分別/g, "").match(/[不沒未無別]/g) ?? []).length % 2);
const numbersOf = cached((text: string) => text.normalize("NFKC").match(/\d+(?:\.\d+)?/g) ?? []);
/** 都寫了數字、個數一樣、數目不同（1.20 元和 120 元）：也是兩件事 */
const otherNumbers = (a: string, b: string): boolean => { const x = numbersOf(a), y = numbersOf(b); return x.length > 0 && x.length === y.length && x.some((n, i) => Number(n) !== Number(y[i])); };
const opposite = (a: string, b: string): boolean => denies(a) !== denies(b) || otherNumbers(a, b);
/** 只差在一個詞、而且兩邊寫的不一樣（看海／看山、六點／七點）：是兩件事，不是換個說法 */
function otherThing(a: string, b: string): boolean {
  const x = coreOf(a), y = coreOf(b);
  let from = 0, x2 = x.length, y2 = y.length;
  while (from < x2 && from < y2 && x[from] === y[from]) from += 1;
  while (x2 > from && y2 > from && x[x2 - 1] === y[y2 - 1]) { x2 -= 1; y2 -= 1; }
  const p = x.slice(from, x2), q = y.slice(from, y2);
  return !!p && !!q && p.length <= 4 && q.length <= 4 && ![...p].some(ch => q.includes(ch));
}
/** 兩句像不像（重疊的兩字組）：擋「換個說法又寫一次」 */
function alike(a: string, b: string): boolean {
  const x = bareOf(a), y = bareOf(b);
  if (!x || !y) return false;
  if (x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x)))) return true;
  const p = pairsOf(x), q = pairsOf(y);
  // 長度差太多，全部重疊也不到六成
  if (2 * Math.min(p.size, q.size) < 0.6 * (p.size + q.size)) return false;
  let same = 0;
  for (const pair of p) if (q.has(pair)) same += 1;
  return p.size + q.size > 0 && (2 * same) / (p.size + q.size) >= 0.6;
}
/** 人物的年齡、工作會變，還是同一個人；其他的差一個詞就是另一件事 */
const same = (kind: StoryFileKind, a: string, b: string) => alike(a, b) && (kind === "person" ? !otherPerson(a, b) : !otherThing(a, b) && !opposite(a, b));
/** 給世界狀態用：換個說法還是同一件事 */
export const sameStoryThing = (a: string, b: string): boolean => bareOf(a) === bareOf(b) || (alike(a, b) && !otherThing(a, b) && !opposite(a, b));
const headName = (text: string) => bare(text.split(/[，,：:、。（(\s]/)[0] || "");
/** 年齡、工作寫得一樣，名字不同就是兩個人；「林小雨」和「小雨」還是同一位 */
function otherPerson(a: string, b: string): boolean {
  const x = headName(a), y = headName(b);
  return x.length > 0 && y.length > 0 && x.length <= 6 && y.length <= 6 && !x.includes(y) && !y.includes(x);
}

/** 牽手、告白、親吻：同一件事的不同說法算同一個 */
export function firstKey(name: string): string {
  const text = bare(name).replace(/^第[一1]次/, "");
  if (KISS.test(text)) return "親吻";
  if (/牽(?![掛連涉扯強制引線狗貓])|拉手|握手/.test(text)) return "牽手";
  if (/告白|表白/.test(text)) return "告白";
  if (HUG.test(text)) return "擁抱";
  return text.slice(0, 10);
}
// 「父親」「相親」「親手」「抱怨」「抱貓」這些只是同一個字，不是親吻和擁抱
const KISS = /吻(?!合)|(?<![父母雙單至相成訂定提迎結娶娘鄉探省血近宗姻])親(?!家|自|眼|身|耳|筆|口|近|密|切|暱|昵|人|戚|友|朋|屬|生|子|情|愛|兄|弟|姊|姐|妹|哥|爹|爸|媽|娘|臨|手(?!背|心|指|腕))/;
const HUG = /抱(?!怨|歉|負|憾|恨|病|佛|不平|枕|養|走|(?:[起著了住到過]*(?:一?[隻個束本箱盒把])?小?(?:貓|狗|兔|鳥|孩|嬰|寶寶|花|書|箱|盒|娃|玩偶|行李|旅行|背包|包包|紙|衣|枕|電腦|文件|資料|東西|棉被|吉他)))|(?<![簇蜂])擁(?!有|擠|護|戴|堵|塞)/;

/** 還沒解開的事只收問題；寫出答案的不收 */
export function asOpenQuestion(text: string): string {
  const body = text.trim().replace(/[？?。]+$/, "");
  if (!body || /[。？?！!；;]/.test(body)) return "";
  const asked = /[？?]$/.test(text.trim());
  // 帶「因為」「原來」這類詞的多半是答案；真的在問的才收
  if (/其實|原來|答案|真相是|事實上|因為|是為了/.test(body) && !(asked && reallyAsks(body))) return "";
  return asked || /嗎|呢$|誰|什麼|甚麼|怎麼|怎樣|為何|哪|幾|多少|有沒有|是不是|會不會|能不能|要不要/.test(body) ? `${body}？` : "";
}
function reallyAsks(body: string): boolean {
  if (/(?:不知道|不曉得|不清楚|不敢問|沒說|忘了).*(?:什麼|甚麼|怎麼|誰|哪|為何)/.test(body)) return false;
  if (/(?:什麼|甚麼|誰|為何|怎麼|怎樣|哪[個裡一年天位些]|多少|幾[個歲次])(?!也|都)/.test(body)) return true;
  // 「原來就認識她嗎」是問以前，不是揭曉
  return /原來[就的住在]/.test(body) && !/其實|答案|真相是|事實上|因為|是為了/.test(body) && /嗎$|有沒有|是不是/.test(body);
}

/** 把還在的段落從頭疊一次，再套上使用者自己改的 */
export function buildStoryFile(turns: readonly FileTurn[], edits: readonly StoryFileEdit[] = []): StoryFileItem[] {
  const mine = new Map(edits.map(edit => [edit.id, edit]));
  const items = new Map<string, StoryFileItem>();
  /** 解開過的：原本那段刪掉、或她改過這條，也還是解開 */
  const solved = new Set<string>();
  for (const turn of turns) {
    if (turn.role !== "assistant" || !turn.fileOps?.length) continue;
    for (const op of turn.fileOps) {
      if (op.t === "done") {
        const item = items.get(op.target);
        solved.add(op.target);
        if (item?.kind === "open") item.done = true;
        continue;
      }
      if (op.t === "set") {
        const item = items.get(op.target);
        if (mine.has(op.target)) continue;
        // 原本那條所在的段落已經刪掉：這一段寫的就是現在的樣子
        if (!item) { items.set(op.target, { id: op.target, kind: op.kind, text: op.text }); continue; }
        if (item.kind === "belief") item.old = { text: item.text, ...(op.why ? { why: op.why } : {}) };
        item.text = op.text;
        if (op.truth) item.truth = op.truth; else if (item.kind === "belief") delete item.truth;
        continue;
      }
      // 她改過或刪掉的，換個說法再寫一次也不收
      if (edits.some(edit => edit.kind === op.kind && (
        same(op.kind, edit.text, op.text) || (edit.was && same(op.kind, edit.was, op.text))
        || (op.first && edit.first === op.first)
        || (op.kind === "person" && headName(edit.text) === headName(op.text))
      ))) {
        if (mine.has(op.id)) items.set(op.id, { id: op.id, kind: op.kind, text: op.text, ...(op.first ? { first: op.first } : {}) });
        continue;
      }
      const twin = [...items.values()].find(item => item.kind === op.kind && !item.done && (op.first ? item.first === op.first : !item.first && same(op.kind, item.text, op.text)));
      if (twin) {
        if (!twin.first && bare(op.text).length > bare(twin.text).length) twin.text = op.text;
        continue;
      }
      const { t: _t, ...item } = op;
      items.set(op.id, item);
    }
  }
  for (const edit of edits) {
    if (edit.deleted) { items.delete(edit.id); continue; }
    items.set(edit.id, { ...items.get(edit.id), id: edit.id, kind: edit.kind, text: edit.text, ...(edit.first ? { first: edit.first } : {}), mine: true, ...(edit.kind === "open" && solved.has(edit.id) ? { done: true } : {}) });
  }
  return [...items.values()];
}

export function editStoryFileItem(edits: readonly StoryFileEdit[], item: StoryFileItem, text: string | null): StoryFileEdit[] {
  const before = edits.find(edit => edit.id === item.id);
  const was = before ? before.was : item.mine ? undefined : item.text;
  const next: StoryFileEdit = { id: item.id, kind: item.kind, text: text ?? item.text, ...(item.first ? { first: item.first } : {}), ...(was ? { was } : {}), ...(text === null ? { deleted: true } : {}) };
  // 自己補的、又刪掉：不留痕跡，之後故事裡真的寫到還是收
  if (text === null && !was) return edits.filter(edit => edit.id !== item.id);
  return before ? edits.map(edit => (edit.id === item.id ? next : edit)) : [...edits, next];
}
export function addStoryFileItem(edits: readonly StoryFileEdit[], kind: StoryFileKind, text: string): StoryFileEdit[] {
  return [...edits, { id: `me-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, kind, text }];
}

/** 這一輪送出去的檔案：編號照這個順序，回覆裡的「更新 3」才對得回同一條 */
export function storyFileForPrompt(items: readonly StoryFileItem[]): StoryFileItem[] {
  const out: StoryFileItem[] = [];
  for (const kind of ["person", "date", "said", "open", "belief"] as const) {
    const all = items.filter(item => item.kind === kind && !item.done);
    const spare = Math.max(0, PROMPT_MAX[kind] - all.filter(item => item.mine).length);
    const recent = new Set(spare ? all.filter(item => !item.mine).slice(-spare) : []);
    out.push(...all.filter(item => item.mine || recent.has(item)));
  }
  return out;
}

// ── 從回覆裡拆出來 ──

const EXTRA_TAGS = "his_side|story_file|story_ending";

/** 沒寫、寫壞、寫到一半斷掉：回空的，檔案就維持上一版；正文不受影響 */
export function parseStoryFileOps(block: string, shown: readonly StoryFileItem[], newId: () => string): StoryFileOp[] {
  const ops: StoryFileOp[] = [];
  const cut = (value = "") => value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, LINE_MAX);
  const KINDS: Record<string, StoryFileKind> = { 人物: "person", 日子: "date", 說過: "said", 未解: "open", 以為: "belief" };
  for (const raw of block.split("\n")) {
    if (ops.length >= OPS_MAX) break;
    const [head, ...rest] = raw.replace(/^[\s\-*•]+/, "").split(/[｜|]/).map(cut);
    if (!rest[0]) continue;
    if (head === "第一次") {
      const first = firstKey(rest[0]);
      if (first) ops.push({ t: "add", id: newId(), kind: "date", first, text: cut(`第一次${first}${rest[1] ? `，${rest[1]}` : ""}`) });
      continue;
    }
    if (head === "更新" || head === "解開") {
      const target = shown[storyLineNumber(rest[0]) - 1];
      if (!target) continue;
      if (head === "解開") { if (target.kind === "open") ops.push({ t: "done", target: target.id }); continue; }
      const text = target.kind === "open" ? asOpenQuestion(rest[1] ?? "") : rest[1];
      if (text && !target.mine && text !== target.text) ops.push({ t: "set", target: target.id, kind: target.kind, text, ...(target.kind === "belief" && rest[2] ? { why: rest[2] } : {}) });
      continue;
    }
    const kind = KINDS[head];
    if (!kind) continue;
    const text = kind === "open" ? asOpenQuestion(rest[0]) : rest[0];
    if (text) ops.push({ t: "add", id: newId(), kind, text, ...(kind === "belief" && rest[1] ? { truth: rest[1] } : {}) });
  }
  return ops;
}

/** 把正文以外的欄位拆走，剩下的照原本的方式解析。思考內容裡提到標籤不算。 */
export function extractStoryExtras(raw: string, ctx: { shown: readonly StoryFileItem[]; canEnd: boolean; newId: () => string }): { text: string } & StoryExtras {
  const at = raw.toLowerCase().lastIndexOf("</think");
  const head = at < 0 ? "" : raw.slice(0, at);
  const blocks: Record<string, string> = {};
  const body = raw.slice(head.length)
    .replace(new RegExp(`<(${EXTRA_TAGS})\\b[^>]*>([\\s\\S]*?)</\\1\\s*>`, "gi"), (_all, tag: string, inner: string) => {
      blocks[tag.toLowerCase()] ??= inner.trim();
      return "";
    })
    // 沒收尾的：到下一個欄位為止整段拿掉，不當成正文，也不採用
    .replace(new RegExp(`<(?:${EXTRA_TAGS})\\b[^>]*>[\\s\\S]*?(?=<(?:${EXTRA_TAGS}|content|summary|story_status|story_theater)\\b|</content>|$)`, "gi"), "")
    .replace(new RegExp(`</(?:${EXTRA_TAGS})\\s*>`, "gi"), "");
  const plain = (text = "") => text.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "").replace(/\n{3,}/g, "\n\n").trim();
  const fileOps = blocks.story_file ? parseStoryFileOps(blocks.story_file, ctx.shown, ctx.newId) : [];
  const hisSide = plain(blocks.his_side).replace(/^(?:無|沒有|略)[。]?$/, "").slice(0, 900);
  const [title = "", ...lines] = plain(blocks.story_ending).split("\n").map(line => line.trim()).filter(Boolean);
  const name = title.replace(/^(?:結局(?:名字)?[：:｜|]?)/, "").replace(/^[《「【\s]+|[》」】\s]+$/g, "").slice(0, 16);
  return {
    text: (head + body).replace(/\n{4,}/g, "\n\n\n").trim(),
    ...(fileOps.length ? { fileOps } : {}),
    ...(hisSide ? { hisSide } : {}),
    ...(ctx.canEnd && name && lines.length ? { ending: { title: name, text: lines.slice(0, 6).join("\n") } } : {}),
  };
}

// ── 畫面 ──

/** 整行都包在括號裡的是場外補充，不是她說的話 */
export const isStoryAside = (line: string): boolean => /^\s*(?:（[^（）]+）|\([^()]+\))\s*$/.test(line);
export function splitStoryAsides(text: string): Array<{ aside: boolean; text: string }> {
  const out: Array<{ aside: boolean; text: string }> = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) { if (out.length) out[out.length - 1].text += "\n"; continue; }
    const aside = isStoryAside(line), last = out[out.length - 1];
    if (last && last.aside === aside) last.text += `\n${line}`; else out.push({ aside, text: line });
  }
  return out.map(part => ({ ...part, text: part.text.trim() }));
}

/** 結局寫在哪一段（最後一個）；沒有就是還沒走到 */
export const storyEndingIndex = (turns: readonly FileTurn[]): number => { for (let i = turns.length - 1; i >= 0; i -= 1) if (turns[i].ending) return i; return -1; };
/** 這一輪可不可以寫結局：有劇本、還沒寫過、步調要的段數夠了 */
export function storyCanEnd(turns: readonly FileTurn[], script?: StoryScriptState): boolean {
  return Boolean(script) && storyEndingIndex(turns) < 0 && turns.filter(turn => turn.role === "assistant").length + 1 >= storyPace(script?.pace).minTurns;
}

// ── 提示詞 ──

export type StoryFilePromptInput = {
  turns: readonly (FileTurn & { rawContent?: string })[];
  edits?: readonly StoryFileEdit[];
  script?: StoryScriptState;
  names: { char: string; user: string };
};

export function buildStoryFilePrompt({ turns, edits, script, names }: StoryFilePromptInput): { text: string; shown: StoryFileItem[]; canEnd: boolean } {
  const { char, user } = names;
  const shown = storyFileForPrompt(buildStoryFile(turns, edits));
  const canEnd = storyCanEnd(turns, script);
  const ended = storyEndingIndex(turns) >= 0;
  const list = (kind: StoryFileKind, title: string) => {
    const rows = shown.flatMap((item, i) => item.kind === kind
      ? [`${i + 1}. ${item.text}${item.mine ? "（使用者寫定，照這條，禁止改）" : ""}${item.truth ? `（實際：${item.truth}。${char}不知道）` : ""}`] : []);
    return rows.length ? [`【${title}】`, ...rows] : [];
  };
  const firsts = shown.flatMap(item => item.first ? [item.first] : []);
  const aside = turns.slice(-6).flatMap(turn => turn.hisSide ? [turn.hisSide.replace(/\s+/g, " ").slice(0, 200)] : []).slice(-2);
  const lastUser = [...turns].reverse().find(turn => turn.role === "user")?.rawContent ?? "";
  const lines = [
    ...(script ? [storyScriptPrompt(script, names), ""] : []),
    "# 故事檔案",
    ...(shown.length ? ["這個劇情目前確定的事。正文照這份寫，禁止跟它矛盾。",
      ...list("person", "人物"), ...list("date", "重要的日子"), ...list("said", "說過的話"), ...list("open", "還沒解開的事"), ...list("belief", `${char}相信的事`)]
      : ["還是空的。這一輪把前文和設定裡已經確定的先記下來。"]),
    ...(firsts.length ? [`已經有過第一次的：${firsts.join("、")}。之後照樣可以再做，禁止再寫成第一次。`] : []),
    ...(aside.length ? [`${char}那邊最近的事（${user}不知道）：${aside.join("／")}`] : []),
    "",
    "# 劇情怎麼走",
    `- ${char}只能照自己看到、聽到、被告知的事行動。禁止說破、暗示或剛好猜中${char}還不知道的事。`,
    `- ${char}相信錯的事，要等故事裡真的發生能讓${char}改觀的事才會變。禁止一次道歉就全部沒事。`,
    `- 需要${user}決定的時刻，寫到${char}說完或停下就收，等${user}回應。禁止替${user}決定、說話或答應。`,
    "- 牽手、告白、親吻這類第一次只有一次。前文、記憶或故事檔案裡有過的，禁止再寫成第一次。",
    "- 禁止用意外、生病或惡毒女配推劇情。配角有自己的工作、打算和生活，不是為了幫忙或破壞誰才出現。",
    ...(/（[^（）]+）|\([^()]+\)/.test(lastUser) ? [`- ${user}寫在括號裡的是給你的場外指示，照著安排。那不是${user}說的話，也不是${user}做的動作，禁止讓故事裡的人聽見或回應。`] : []),
    ...(script ? [ended ? "- 結局已經寫過，現在是之後的日子：從結局留下的樣子接著過，照樣有新的事。禁止再寫一次結局。"
      : canEnd ? `- 可以收尾了：主要的心結有了結果，而且${user}已經回應過，才寫結局；還沒到就照常寫。結局由前面發生的事決定，不一定圓滿。`
        : "- 故事還在走。禁止收尾、預告結局或寫成最後一段。"] : []),
    "",
    "# 正文以外的欄位",
    `- 正文裡有人傳來日常訊息或看到動態時，把那則單獨包成 <story_slip>：第一行寫誰傳的或誰的動態、什麼時候，第二行起寫內容，標籤前後空一行。故事裡沒有就不用，見得到面時禁止拿訊息代替見面。`,
    "下面的寫在 </summary> 之後，照這個順序：",
    `- <his_side>：這一段有${user}不在場的時間才寫，沒有就整個不寫。第三人稱，80 到 200 字，寫${char}那段時間實際做的事。${user}本人看得到，故事裡的${user}不知道，禁止讓故事裡的${user}因此知道。不算進正文字數。`,
    ...(canEnd ? ["- <story_ending>：寫結局的那一段才寫。第一行是結局的名字，八個字以內；下面二到四行收尾，每行一句。正文裡禁止提到結局兩個字。"] : []),
    "- <story_file>：只記這一段新增或改變的事，一行一條，沒有就寫「無」。用「｜」隔開：",
    "  人物｜名字、年齡、在做什麼",
    "  日子｜哪一天、發生什麼",
    "  說過｜誰答應了什麼",
    "  第一次｜牽手、告白、親吻這類，寫是哪一種｜什麼時候",
    "  未解｜還沒說清楚的事，只寫成一個問句，禁止寫出答案",
    `  以為｜${char}現在相信、但不完全對的事｜實際上是怎樣`,
    "  更新｜上面的編號｜新的整條內容｜因為看到或聽到什麼",
    "  解開｜上面「還沒解開的事」的編號",
  ];
  return { text: lines.join("\n"), shown, canEnd };
}
