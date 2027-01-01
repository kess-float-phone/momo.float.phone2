import { currentDefaultName } from "./old-default-names";
import { ACTION_TEXT, INNER_TEXT, STORY_DAILY_MARK, STYLE_NOTES } from "./style-texts";
import { clipText } from "./clip-text";
import { compareTime } from "./time-order";
import { ROUND_SUMMARY_MAX, clipAtSentence } from "./round-summary";
import Dexie from "dexie";
import { currentSummary, storyProseOf } from "./story-continuity";
import { DurableTable, readWithReopen } from "./durable-table";
import { formatChatTimestamp } from "./llm-prompt-assembler";
import { hydrateKvDb, kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { StoryEnding, StoryFileEdit, StoryFileOp } from "./story-file";
import type { StoryWorldEdit, StoryWorldOp } from "./story-world";
import type { StoryScriptState } from "./story-scripts";
import { noteLateMessage } from "./late-messages";

export type StoryUiPrefs = {
  hideBubble?: boolean;
  hideAvatar?: boolean;
  hideTimestamp?: boolean;
  theme?: string;
  /** 是否啟用劇情頁的角色繫結語音。 */
  voiceEnabled?: boolean;
  /** 當前角色劇情頁獨立桌布（data URL 或可訪問 URL）。 */
  wallpaper?: string;
  /** 當前劇情會話上傳的字型檔案（data URL）。 */
  customFontDataUrl?: string;
  /** 當前劇情會話使用的遠端字型 URL。 */
  customFontUrl?: string;
  /** 上傳字型的原始檔名，僅用於設定頁展示。 */
  customFontName?: string;
  /** 是否在劇情輸入欄顯示自動閱讀控制。 */
  autoReadingEnabled?: boolean;
  /** 自動閱讀滾動速度，單位為畫素/秒。 */
  autoReadingSpeed?: number;
  /** 是否在“續寫”右側顯示快捷輸入面板按鈕。 */
  quickInputEnabled?: boolean;
  /** 當前角色啟用的快捷輸入方案（存於公用方案倉庫），僅儲存選擇。 */
  activeQuickInputSchemeId?: string;
  /** @deprecated 舊版按角色儲存的快捷輸入選項；已遷移進公用方案倉庫。 */
  quickInputOptions?: string[];
  /** @deprecated 舊版按角色儲存的插入游標位置；已遷移進公用方案倉庫。 */
  quickInputCursor?: "left" | "middle" | "right";
};

/** 快捷輸入面板預設選項：成對引號 + 常用標點。 */
export const STORY_DEFAULT_QUICK_INPUT_OPTIONS = ["“”", "「」", "，", "？", "……"];

export type StoryTailScheme = {
  id: string;
  name: string;
  /** 寫入生成提示詞的輸出格式/契約。 */
  prompt: string;
  /** 在沙盒 iframe 中執行的 HTML/CSS/JS 渲染模板。 */
  renderHtml?: string;
  /** 傳給渲染模板的可編輯預覽原文。 */
  preview: string;
};

// ── 劇情尾部內建方案（劇情設定頁與小卷工具共用）──────────
// 渲染畫布在沙盒 iframe 裡執行，AI 輸出原文經 window.STORY_RAW / {{RAW}} 注入。

export const STORY_DEFAULT_STATUS_RENDER = `<style>
:root{--bg:#fff;--text:#334155;--sub:#94a3b8;--line:#e2e8f0}
@media(prefers-color-scheme:dark){:root{--bg:#1c1c1e;--text:#e5e7eb;--sub:#94a3b8;--line:#334155}}
*{box-sizing:border-box}body{margin:0;background:transparent;color:var(--text);font:13px/1.55 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}
.status{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:2px}
.item{min-width:0;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--bg)}
.key{display:block;color:var(--sub);font-size:10px;margin-bottom:2px}.value{display:block;overflow-wrap:anywhere;white-space:pre-wrap}
</style>
<div id="status" class="status"></div>
<script>
const root=document.getElementById('status');
const rows=(window.STORY_RAW||'').split(/\\n+/).flatMap(line=>line.split(/\\s{2,}/)).map(v=>v.trim()).filter(Boolean);
for(const row of rows){const parts=row.split(/[｜|：:]/);const item=document.createElement('div');item.className='item';const key=document.createElement('span');key.className='key';key.textContent=parts.length>1?parts.shift().trim():'狀態';const value=document.createElement('span');value.className='value';value.textContent=parts.join('｜').trim()||row;item.append(key,value);root.append(item)}
</script>`;

export const STORY_DEFAULT_THEATER_RENDER = `<style>
:root{--paper:#fffdf8;--text:#4b5563;--sub:#9a8f80;--line:#eadfce}
@media(prefers-color-scheme:dark){:root{--paper:#24211d;--text:#e7e1d8;--sub:#a89f94;--line:#4a433a}}
*{box-sizing:border-box}body{margin:0;background:transparent;color:var(--text);font:13px/1.8 Georgia,"Songti SC",serif}
.theater{position:relative;padding:16px 17px;border:1px solid var(--line);border-radius:14px;background:var(--paper)}
.title{margin-bottom:7px;color:var(--sub);font:10px/1.2 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;letter-spacing:.22em}.text{white-space:pre-wrap;overflow-wrap:anywhere}
</style>
<section class="theater"><div class="title">小劇場</div><div id="text" class="text"></div></section>
<script>document.getElementById('text').textContent=window.STORY_RAW||''</script>`;

export const STORY_DEFAULT_STATUS_SCHEME: StoryTailScheme = {
  id: "status-default",
  name: "關係溫度卡",
  prompt: "在 </content> 之後、<summary> 之前輸出 <story_status>，簡潔記錄當前時間、地點、關係溫度和狀態。關係只寫角色這一邊的感受；使用者只寫看得到的動作，禁止替使用者的心情下結論。內容會進入下一輪上下文。",
  renderHtml: STORY_DEFAULT_STATUS_RENDER,
  preview: "時間｜夜晚  地點｜窗邊\n關係溫度｜72%  狀態｜靠近",
};

export const STORY_DEFAULT_STATUS_HTML_SCHEME: StoryTailScheme = {
  id: "status-html",
  name: "自定義 HTML 狀態列",
  prompt: "在 </content> 之後、<summary> 之前輸出 <story_status>，依次記錄時間、地點、關係與狀態；只輸出結構化純文本，不要自行輸出 HTML。關係只寫角色這一邊的感受；使用者只寫看得到的動作，禁止替使用者的心情下結論。內容會進入下一輪上下文。",
  renderHtml: STORY_DEFAULT_STATUS_RENDER,
  preview: "時間｜夜晚  地點｜窗邊\n關係｜逐漸靠近  狀態｜安靜相伴",
};

export const STORY_DEFAULT_THEATER_SCHEME: StoryTailScheme = {
  id: "theater-default",
  name: "片尾彩蛋",
  prompt: "在 </content> 之後、<summary> 之前輸出 <story_theater>，寫一段不影響主線的短小片尾彩蛋；預設僅展示，不進入下一輪上下文。",
  renderHtml: STORY_DEFAULT_THEATER_RENDER,
  preview: "片尾彩蛋｜如果那一刻被拍成照片，大概會被珍藏很久。",
};

export const STORY_DEFAULT_FURRY_THEATER_SCHEME: StoryTailScheme = {
  id: "theater-furry",
  name: "毛茸茸派對小劇場",
  prompt: "在 </content> 之後、<summary> 之前輸出 <story_theater>，寫一段“毛茸茸派對”小劇場：假設角色和使用者都是某一種毛茸茸的動物，基於剛剛發生的劇情，描寫一段他們以動物形態互動的小故事；預設僅展示，不進入下一輪上下文。",
  renderHtml: STORY_DEFAULT_THEATER_RENDER,
  preview: "毛茸茸派對｜大尾巴掃了掃你的鼻尖，你們依偎在陽光下打著呼嚕。",
};

/** 快捷輸入面板方案：一組命名好的選項 + 插入游標位置，保存於公用方案倉庫。 */
export type StoryQuickInputScheme = {
  id: string;
  name: string;
  /** 點按即插入輸入框的選項列表。 */
  options: string[];
  /** 點按選項插入後，游標落在插入內容的左邊/中間/右邊。 */
  cursor?: "left" | "middle" | "right";
};

/** 公用方案倉庫：文風/狀態列/小劇場/快捷輸入方案的定義都全域性共享，角色只儲存“啟用哪一個”的選擇。 */
export type StorySchemeRepository = {
  proseStyleSchemes: StoryProseStyleScheme[];
  statusSchemes: StoryTailScheme[];
  theaterSchemes: StoryTailScheme[];
  quickInputSchemes: StoryQuickInputScheme[];
};

// 小說筆法（和聊天線下同一套）：篇幅照劇情 App 自己的字數設定，這裡只管寫法。
// 下面兩句「側重」是上一版出廠：她在前面加過自己的字的方案照舊用它，整段都是出廠的才換成現在的
const STORY_INNER_EMPHASIS = "側重內心：貼近角色寫，寫他心裡真的冒出來的念頭（可以用 *心聲*），用他自己的想法和口氣，禁止旁白替他解釋是什麼情緒；跟動作、場景交錯，不要整段停在獨白裡；動作和神情照常寫，只是比重少一些。";
/** 上一版出廠：叫他把感受和拉扯寫出來，會變成旁白解釋情緒 */
const PREV_STORY_INNER = "側重內心：貼近角色寫，把他當下的念頭、感受和心裡的拉扯寫出來（可以用 *心聲*），跟動作、場景交錯，不要整段停在獨白裡；動作和神情照常寫，只是比重少一些。";
const STORY_ACTION_EMPHASIS = "側重看得見的：以動作、表情、語氣、停頓和手邊的東西為主，情緒多半從細節裡透出來；內心照常可以寫（可以用 *心聲*），只是比重少一些、點到為止，不大段剖白。";
const STORY_NOVEL_BASE = "細膩優美、像小說：光影、聲音、溫度、場景裡的物件和角色的動作、神情、對白交織著寫；挑一兩個最打動人的瞬間放慢，給光線、力道、溫度或聲音一個特寫；其他動作讓人看得懂就好，禁止一步一步交代。";
/** 上一版出廠的開頭：會把動作一筆一筆交代 */
const PREV_STORY_NOVEL_BASE = "細膩優美、像小說：光影、聲音、溫度、場景裡的物件和角色的動作、神情、對白交織著寫；先寫清楚誰做了什麼、現場因此有什麼改變，再挑一兩個最打動人的瞬間放慢，給光線、力道、溫度或聲音一個特寫。";
/** 沒選過就用這個：只有小說筆法 */
const STORY_PLAIN_PROSE_STYLE: StoryProseStyleScheme = { id: "style-novel", name: "預設", prompt: STORY_NOVEL_BASE };
export const STORY_NOVEL_PROSE_STYLE_SCHEMES: StoryProseStyleScheme[] = [
  { id: "style-novel-inner", name: "小說・內心", prompt: `${STORY_NOVEL_BASE}${INNER_TEXT}` },
  { id: "style-novel-action", name: "小說・動作", prompt: `${STORY_NOVEL_BASE}${ACTION_TEXT}` },
];

// 舊版出廠的兩句（存在使用者倉庫與劇情設定的副本裡）：讀的時候逐字換成新版，改過的不動
const LEGACY_STORY_INNER = "貼近角色寫，把他當下的念頭、感受和心裡的拉扯寫出來（可以用 *心聲*），跟動作、場景交錯，不要整段停在獨白裡。";
const LEGACY_STORY_ACTION = "像鏡頭一樣只拍外在：動作、表情、語氣、停頓和手邊的東西；不寫角色心裡在想什麼、感覺如何，不用 *心聲*，也不用「他覺得」「他心想」這類句子，情緒全讓人從細節裡看出來。";
/** 文風方案的提示詞：舊出廠「只拍外在、不寫內心」換成新版「側重」寫法（內心與動作只是比重不同） */
const LEGACY_CINEMA_PROMPT = "使用清晰鏡頭感與場面\u6392\u7a0b推進劇情，語言\u524b\u5236，畫面明確。";
const LEGACY_FACTORY_PROSE: Record<string, string> = {
  [LEGACY_CINEMA_PROMPT]: "style-cinema",
  "使用清晰鏡頭感與場面調度推進劇情，用語克制，畫面明確。": "style-cinema",
  "節奏舒緩，重視細小動作、感官變化和情緒遞進，避免突然跳轉關係。": "style-delicate",
  "一場只推進一點點，把試探、停頓和兩人之間的距離寫細。關係每往前一步，都要有前面發生過的事撐著。禁止突然親近或突然告白。": "style-delicate",
  "以畫面和對白為主，場景切得乾脆，少用形容詞，情緒留在動作和沒說完的話裡。禁止旁白解釋心情。": "style-cinema",
  "寫生活裡的小事、鬥嘴和細節，對白多、節奏快，好笑從各人的個性來。禁止硬塞衝突或沉重的過去。": "style-daily",
};
export function upgradeStoryProsePrompt(prompt: string): string {
  // 整段仍是舊出廠的才換
  const factory = LEGACY_FACTORY_PROSE[prompt.trim()];
  if (factory) return STORY_DEFAULT_PROSE_STYLE_SCHEMES.find(scheme => scheme.id === factory)?.prompt ?? prompt;
  // 舊出廠的那段一定在最後；她在自己的提示詞中間引用（例如當反例）的不動
  const text = prompt.trimEnd();
  // 整段都是出廠的小說筆法：開頭和後面那段一起換
  const base = [PREV_STORY_NOVEL_BASE, STORY_NOVEL_BASE].find(head => text.startsWith(head)), novel = base ? text.slice(base.length) : "";
  if ([STORY_INNER_EMPHASIS, PREV_STORY_INNER, LEGACY_STORY_INNER].includes(novel)) return STORY_NOVEL_BASE + INNER_TEXT;
  if ([STORY_ACTION_EMPHASIS, LEGACY_STORY_ACTION].includes(novel)) return STORY_NOVEL_BASE + ACTION_TEXT;
  for (const [old, now] of [[LEGACY_STORY_ACTION, STORY_ACTION_EMPHASIS], [PREV_STORY_INNER, STORY_INNER_EMPHASIS], [LEGACY_STORY_INNER, STORY_INNER_EMPHASIS]]) if (text.endsWith(old)) return text.slice(0, -old.length) + now;
  return prompt;
}
/** 狀態列、小劇場方案的提示詞：舊出廠寫「在正文末尾」，跟輸出格式說的位置打架；整段仍是舊出廠的才換，改過的不動 */
export function upgradeStoryTailPrompt(prompt: string): string {
  // 狀態列舊出廠寫「雙方狀態」，會替使用者的心情下結論；整段仍是舊出廠的才換
  const statusTail: ReadonlyArray<readonly [string, string]> = [
    ["簡潔記錄當前時間、地點、關係溫度和雙方狀態；內容會進入下一輪上下文。", STORY_DEFAULT_STATUS_SCHEME.prompt],
    ["依次記錄時間、地點、關係與雙方狀態；只輸出結構化純文本，不要自行輸出 HTML。內容會進入下一輪上下文。", STORY_DEFAULT_STATUS_HTML_SCHEME.prompt],
  ];
  const status = statusTail.find(([tail]) => ["在正文末尾輸出", "在 </content> 之後、<summary> 之前輸出"].some(head => prompt.trim() === `${head} <story_status>，${tail}`));
  if (status) return status[1];
  const factory = [STORY_DEFAULT_STATUS_SCHEME, STORY_DEFAULT_STATUS_HTML_SCHEME, STORY_DEFAULT_THEATER_SCHEME, STORY_DEFAULT_FURRY_THEATER_SCHEME];
  const at = "在 </content> 之後、<summary> 之前輸出";
  return factory.find(scheme => scheme.prompt.replace(at, "在正文末尾輸出") === prompt.trim())?.prompt ?? prompt;
}
/** 舊使用者的倉庫補上小說筆法兩個方案（只補一次、只補缺的；刪掉後不會再自動加回，不改目前啟用的方案） */
const STORY_NOVEL_SCHEMES_ADDED_KEY = "ai_phone_story_novel_schemes_added_v1";
/** 同樣只補一次：預設（放最前面，沒選過的用它）、輕快 */
const STORY_PLAIN_SCHEME_ADDED_KEY = "float_story_plain_scheme_added_v1";
const STORY_DAILY_SCHEME_ADDED_KEY = "float_story_daily_scheme_added_v1";
const STORY_DAILY_PROSE_STYLE: StoryProseStyleScheme = { id: "style-daily", name: "輕快", prompt: `${STORY_DAILY_MARK}，重心放在人物之間的鬥嘴、互動和當下細節，好笑從各人的個性來。景物和過場簡單帶過。禁止硬塞衝突或沉重的過去。` };
/** 改名：還叫舊出廠名字的才換 */
const currentProseName = (id: string, name: string): string => (id === STORY_DAILY_PROSE_STYLE.id && name === "輕鬆日常" ? STORY_DAILY_PROSE_STYLE.name : name);
/** 以前的預設。不再列給新使用者；選著它的角色照用，倉庫裡有的不刪 */
export const STORY_NATURAL_PROSE_STYLE: StoryProseStyleScheme = { id: "style-natural", name: "自然文風", prompt: "自然、連貫地推進場景，動作與對白比例均衡，不替使用者決定心理和行動。" };
/** 這位選的是「自然文風」、倉庫裡卻沒有（從來沒存過倉庫）：補在最後，選擇才不會被換掉 */
export function proseSchemesFor(settings: StoryCharacterSettings | undefined, schemes: StoryProseStyleScheme[]): StoryProseStyleScheme[] {
  const id = STORY_NATURAL_PROSE_STYLE.id;
  return settings?.activeProseStyleSchemeId === id && !schemes.some(item => item.id === id) && !settings.proseStyleSchemes?.some(item => item.id === id)
    ? [...schemes, { ...STORY_NATURAL_PROSE_STYLE }] : schemes;
}

/** 文風方案內建預設（首次使用/倉庫為空時注入公用倉庫）。 */
export const STORY_DEFAULT_PROSE_STYLE_SCHEMES: StoryProseStyleScheme[] = [
  STORY_PLAIN_PROSE_STYLE,
  ...STORY_NOVEL_PROSE_STYLE_SCHEMES,
  { id: "style-delicate", name: "細膩慢熱", prompt: "一場只走一小步，把時間放慢：話出口之前的停頓、試探和接話之間的空檔、兩個人的距離怎麼變。關係每往前一步，都要有前面發生過的事撐著。禁止突然親近或突然告白。" },
  { id: "style-cinema", name: "電影感", prompt: "新場景直接從事情進行到一半切入。鏡頭有遠有近：遠的看場地和兩個人的位置，近的停在手、臉或一樣東西上。換場乾脆，少用形容詞。對白短、不解釋，可以停在沒說完的地方。禁止旁白解釋心情。" },
  STORY_DAILY_PROSE_STYLE,
];

/** 選單上短一點的名字、選到時那句說明（只給她看，不送）；內容或名字改過的就是她自己的，不顯示 */
const PROSE_SHOWN: Record<string, { label?: string; note: string }> = {
  "style-novel": { note: STYLE_NOTES.plain },
  "style-novel-inner": { label: "小說內心", note: STYLE_NOTES.inner },
  "style-novel-action": { label: "小說動作", note: STYLE_NOTES.action },
  "style-delicate": { label: "慢熱", note: "一次只靠近一點點" },
  "style-cinema": { note: "一鏡一鏡切，話不說滿" },
  "style-daily": { note: "鬥嘴多、節奏快，輕鬆好笑" },
};
export function storyProseShown(scheme: StoryProseStyleScheme): { label: string; note: string } {
  const factory = STORY_DEFAULT_PROSE_STYLE_SCHEMES.find(item => item.id === scheme.id), shown = PROSE_SHOWN[scheme.id];
  return {
    label: factory && shown?.label && scheme.name === factory.name ? shown.label : scheme.name,
    note: factory && shown && upgradeStoryProsePrompt(scheme.prompt).trim() === factory.prompt ? shown.note : "",
  };
}

/** 快捷輸入面板內建預設方案。 */
export const STORY_DEFAULT_QUICK_INPUT_SCHEME: StoryQuickInputScheme = {
  id: "quick-default",
  name: "預設符號",
  options: [...STORY_DEFAULT_QUICK_INPUT_OPTIONS],
  cursor: "middle",
};

function defaultStorySchemeRepository(): StorySchemeRepository {
  return {
    proseStyleSchemes: STORY_DEFAULT_PROSE_STYLE_SCHEMES.map((item) => ({ ...item })),
    statusSchemes: [STORY_DEFAULT_STATUS_SCHEME, STORY_DEFAULT_STATUS_HTML_SCHEME].map((item) => ({ ...item })),
    theaterSchemes: [STORY_DEFAULT_THEATER_SCHEME, STORY_DEFAULT_FURRY_THEATER_SCHEME].map((item) => ({ ...item })),
    quickInputSchemes: [{ ...STORY_DEFAULT_QUICK_INPUT_SCHEME, options: [...STORY_DEFAULT_QUICK_INPUT_SCHEME.options] }],
  };
}

/** 公用方案倉庫的 KV 鍵；已登記進資料備份模組（創作與玩法），隨匯出備份走。 */
const STORY_SCHEME_REPO_KEY = "ai_phone_story_scheme_repo_v1";

/** 倉庫事件：倉庫內容變化（設定頁/小卷工具寫入）時廣播，劇情頁據此重新整理。 */
export const STORY_SCHEME_REPO_EVENT = "story-scheme-repo-updated";

function sanitizeProseStyleScheme(raw: unknown): StoryProseStyleScheme | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id.trim()) return null;
  // 新建方案時 prompt 留空是正常狀態（等使用者填寫），不能因此丟棄整個方案。
  const id = item.id.trim();
  return {
    id,
    name: typeof item.name === "string" && item.name.trim() ? currentProseName(id, currentDefaultName(item.name.trim())) : "未命名文風",
    prompt: typeof item.prompt === "string" ? item.prompt : "",
  };
}

function sanitizeTailScheme(raw: unknown): StoryTailScheme | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id.trim()) return null;
  return {
    id: item.id.trim(),
    name: typeof item.name === "string" && item.name.trim() ? currentDefaultName(item.name.trim()) : "未命名方案",
    prompt: typeof item.prompt === "string" ? item.prompt : "",
    renderHtml: typeof item.renderHtml === "string" ? item.renderHtml : "",
    preview: typeof item.preview === "string" ? item.preview : "",
  };
}

function sanitizeQuickInputScheme(raw: unknown): StoryQuickInputScheme | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id.trim()) return null;
  if (!Array.isArray(item.options)) return null;
  const options = item.options.filter((option): option is string => typeof option === "string");
  const cursor = item.cursor === "left" || item.cursor === "right" ? item.cursor : "middle";
  return {
    id: item.id.trim(),
    name: typeof item.name === "string" && item.name.trim() ? currentDefaultName(item.name.trim()) : "未命名方案",
    options,
    cursor,
  };
}

/** 讀取公用方案倉庫；列表缺失/為空時補預設方案，損壞資料自動剔除。 */
export function loadStorySchemeRepository(): StorySchemeRepository {
  const fallback = defaultStorySchemeRepository();
  let raw: unknown = null;
  try {
    const text = kvGet(STORY_SCHEME_REPO_KEY);
    if (text) raw = JSON.parse(text);
  } catch {
    raw = null;
  }
  if (!raw || typeof raw !== "object") return fallback;
  const item = raw as Record<string, unknown>;

  const proseStyleSchemes = Array.isArray(item.proseStyleSchemes)
    ? item.proseStyleSchemes.map(sanitizeProseStyleScheme).filter((s): s is StoryProseStyleScheme => s !== null)
    : [];
  const statusSchemes = Array.isArray(item.statusSchemes)
    ? item.statusSchemes.map(sanitizeTailScheme).filter((s): s is StoryTailScheme => s !== null)
    : [];
  const theaterSchemes = Array.isArray(item.theaterSchemes)
    ? item.theaterSchemes.map(sanitizeTailScheme).filter((s): s is StoryTailScheme => s !== null)
    : [];
  const quickInputSchemes = Array.isArray(item.quickInputSchemes)
    ? item.quickInputSchemes.map(sanitizeQuickInputScheme).filter((s): s is StoryQuickInputScheme => s !== null)
    : [];

  if (proseStyleSchemes.length && kvGet(STORY_NOVEL_SCHEMES_ADDED_KEY) !== "1") {
    const missing = STORY_NOVEL_PROSE_STYLE_SCHEMES.filter((scheme) => !proseStyleSchemes.some((item) => item.id === scheme.id));
    proseStyleSchemes.push(...missing.map((item) => ({ ...item })));
    kvSet(STORY_NOVEL_SCHEMES_ADDED_KEY, "1");
    if (missing.length) kvSet(STORY_SCHEME_REPO_KEY, JSON.stringify({ ...item, proseStyleSchemes }));
  }
  if (proseStyleSchemes.length && kvGet(STORY_PLAIN_SCHEME_ADDED_KEY) !== "1") {
    const missing = !proseStyleSchemes.some((scheme) => scheme.id === STORY_PLAIN_PROSE_STYLE.id);
    if (missing) proseStyleSchemes.unshift({ ...STORY_PLAIN_PROSE_STYLE });
    kvSet(STORY_PLAIN_SCHEME_ADDED_KEY, "1");
    if (missing) kvSet(STORY_SCHEME_REPO_KEY, JSON.stringify({ ...item, proseStyleSchemes }));
  }
  if (proseStyleSchemes.length && kvGet(STORY_DAILY_SCHEME_ADDED_KEY) !== "1") {
    const missing = !proseStyleSchemes.some((scheme) => scheme.id === STORY_DAILY_PROSE_STYLE.id);
    if (missing) proseStyleSchemes.push({ ...STORY_DAILY_PROSE_STYLE });
    kvSet(STORY_DAILY_SCHEME_ADDED_KEY, "1");
    if (missing) kvSet(STORY_SCHEME_REPO_KEY, JSON.stringify({ ...item, proseStyleSchemes }));
  }
  return {
    proseStyleSchemes: proseStyleSchemes.length ? proseStyleSchemes : fallback.proseStyleSchemes,
    statusSchemes: statusSchemes.length ? statusSchemes : fallback.statusSchemes,
    theaterSchemes: theaterSchemes.length ? theaterSchemes : fallback.theaterSchemes,
    quickInputSchemes: quickInputSchemes.length ? quickInputSchemes : fallback.quickInputSchemes,
  };
}

/** 儲存公用方案倉庫並廣播變更事件。 */
export function saveStorySchemeRepository(repo: StorySchemeRepository): void {
  // 第一次存：畫面上已經列出全部預設，她拿掉的就是不要，之後不再補回來
  if (kvGet(STORY_SCHEME_REPO_KEY) === null) {
    kvSet(STORY_NOVEL_SCHEMES_ADDED_KEY, "1");
    kvSet(STORY_DAILY_SCHEME_ADDED_KEY, "1");
    kvSet(STORY_PLAIN_SCHEME_ADDED_KEY, "1");
  }
  kvSet(STORY_SCHEME_REPO_KEY, JSON.stringify(repo));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(STORY_SCHEME_REPO_EVENT));
  }
}

/** 讀取公用倉庫裡的尾部方案；角色設定不再持有方案列表（遷移後僅剩啟用選擇）。 */
export function loadStoryTailSchemes(settings: StoryCharacterSettings | undefined): {
  statusSchemes: StoryTailScheme[];
  theaterSchemes: StoryTailScheme[];
} {
  const repo = loadStorySchemeRepository();
  // 相容匯入的舊備份：會話裡還帶著舊版方案列表時優先展示（hydrate 遷移會將其併入倉庫）
  return {
    statusSchemes: settings?.statusSchemes?.length ? settings.statusSchemes : repo.statusSchemes,
    theaterSchemes: settings?.theaterSchemes?.length ? settings.theaterSchemes : repo.theaterSchemes,
  };
}

/** 真正生效的劇情設定：沒存過的欄位補上畫面顯示的預設。設定頁、預覽和送出都用這一份 */
export function effectiveStorySettings(value: StoryCharacterSettings | undefined, repo: StorySchemeRepository = loadStorySchemeRepository()): StoryCharacterSettings {
  const settings = value ?? {};
  const known = (id: string | undefined, shared: { id: string }[], own?: { id: string }[]) => !!id && [...shared, ...(own ?? [])].some((item) => item.id === id);
  return {
    ...settings,
    presetName: currentDefaultName(settings.presetName || "預設劇情"),
    minChars: settings.minChars ?? 800,
    maxChars: settings.maxChars ?? 1500,
    userPerspective: settings.userPerspective || "username",
    // 啟用選擇超出倉庫範圍時回落：舊 id → 按舊文風名匹配 → 首個方案
    activeProseStyleSchemeId: known(settings.activeProseStyleSchemeId, proseSchemesFor(settings, repo.proseStyleSchemes), settings.proseStyleSchemes)
      ? settings.activeProseStyleSchemeId
      : repo.proseStyleSchemes.find((item) => item.name === settings.proseStyle)?.id || repo.proseStyleSchemes[0]?.id,
    activeStatusSchemeId: known(settings.activeStatusSchemeId, repo.statusSchemes, settings.statusSchemes)
      ? settings.activeStatusSchemeId
      : repo.statusSchemes[0]?.id,
    activeTheaterSchemeId: known(settings.activeTheaterSchemeId, repo.theaterSchemes, settings.theaterSchemes)
      ? settings.activeTheaterSchemeId
      : repo.theaterSchemes[0]?.id,
  };
}

/** 解析某角色當前啟用的文風/狀態列/小劇場方案（公用倉庫 + 舊資料回退）。 */
export function resolveActiveStorySchemes(settings: StoryCharacterSettings | undefined): {
  proseStyle: StoryProseStyleScheme | null;
  status: StoryTailScheme | null;
  theater: StoryTailScheme | null;
} {
  const repo = loadStorySchemeRepository();
  const pickProse = settings?.proseStyleSchemes?.find((item) => item.id === settings?.activeProseStyleSchemeId) || null;
  const pickStatus = settings?.statusSchemes?.find((item) => item.id === settings?.activeStatusSchemeId) || null;
  const pickTheater = settings?.theaterSchemes?.find((item) => item.id === settings?.activeTheaterSchemeId) || null;
  // 啟用的方案被刪（如別的角色刪掉了公用方案，本角色選擇懸空）時回落首個方案，
  // 與設定頁 normalizeSettings、resolveActiveQuickInputScheme 的回落語義一致，
  // 避免該角色的文風/尾部輸出靜默失效。
  return {
    proseStyle: proseSchemesFor(settings, repo.proseStyleSchemes).find((item) => item.id === settings?.activeProseStyleSchemeId) || pickProse || repo.proseStyleSchemes[0] || null,
    status: repo.statusSchemes.find((item) => item.id === settings?.activeStatusSchemeId) || pickStatus || repo.statusSchemes[0] || null,
    theater: repo.theaterSchemes.find((item) => item.id === settings?.activeTheaterSchemeId) || pickTheater || repo.theaterSchemes[0] || null,
  };
}

/** 解析某角色當前啟用的快捷輸入方案；舊版欄位遷移前的兜底也在這裡處理。 */
export function resolveActiveQuickInputScheme(prefs: StoryUiPrefs | undefined, repoInput?: StorySchemeRepository): StoryQuickInputScheme {
  const repo = repoInput ?? loadStorySchemeRepository();
  const selected = repo.quickInputSchemes.find((item) => item.id === prefs?.activeQuickInputSchemeId);
  if (selected) return selected;
  // 遷移前/舊備份兜底：用角色自己儲存的選項匹配倉庫裡的同內容方案
  const legacyOptions = (prefs?.quickInputOptions ?? []).filter((item) => item.trim());
  if (legacyOptions.length) {
    const cursor = prefs?.quickInputCursor ?? "middle";
    const matched = repo.quickInputSchemes.find((item) => item.cursor === cursor && item.options.length === legacyOptions.length && item.options.every((option, index) => option === legacyOptions[index]));
    if (matched) return matched;
  }
  return repo.quickInputSchemes[0] || STORY_DEFAULT_QUICK_INPUT_SCHEME;
}

/** 劇情正文文風方案：只約束 AI 的寫作方式，不定義任何尾部輸出結構。 */
export type StoryProseStyleScheme = {
  id: string;
  name: string;
  prompt: string;
};

export type StoryPromptEntry = {
  id: string;
  name: string;
  content: string;
  enabled: boolean;
};

export type StoryCharacterSettings = {
  presetName?: string;
  extraPrompt?: string;
  customPromptEntries?: StoryPromptEntry[];
  /** 以前「大預設的條目」存的勾選：已經不用，資料留著 */
  enabledPresetPromptIds?: string[];
  minChars?: number;
  maxChars?: number;
  userPerspective?: "second" | "third" | "username";
  proseStyle?: string;
  proseStylePrompt?: string;
  /** 當前角色啟用的文風方案（存於公用方案倉庫），僅儲存選擇。 */
  activeProseStyleSchemeId?: string;
  /** 當前角色啟用的狀態列方案（存於公用方案倉庫），僅儲存選擇。 */
  activeStatusSchemeId?: string;
  /** 當前角色啟用的小劇場方案（存於公用方案倉庫），僅儲存選擇。 */
  activeTheaterSchemeId?: string;
  /** @deprecated 舊版按角色儲存的文風方案列表；已遷移進公用方案倉庫。 */
  proseStyleSchemes?: StoryProseStyleScheme[];
  /** @deprecated 舊版按角色儲存的狀態列方案列表；已遷移進公用方案倉庫。 */
  statusSchemes?: StoryTailScheme[];
  /** @deprecated 舊版按角色儲存的小劇場方案列表；已遷移進公用方案倉庫。 */
  theaterSchemes?: StoryTailScheme[];
  floatingPhoneEnabled?: boolean;
  floatingPhoneInContext?: boolean;
};

export type StoryOwnerType = "single" | "group";

/** 多人見面組儲存在 KV 中，具體劇情訊息仍按 StorySession 分會話儲存。 */
export type StoryGroup = {
  id: string;
  name: string;
  characterIds: string[];
  createdAt: string;
  updatedAt: string;
};

export type StorySession = {
  id: string;
  characterId: string;
  title?: string;
  /** 舊資料預設時自動遷移為 single。 */
  ownerType?: StoryOwnerType;
  /** single 時為角色 id；group 時為多人組 id。 */
  ownerId?: string;
  /** 多人劇情的全部參與角色；第一個角色作為 API/預設繫結的主角色。 */
  participantIds?: string[];
  /** 同一見面物件下的劇情分頁；main 固定為第一節主線。 */
  branchId?: string;
  branchName?: string;
  branchOrder?: number;
  createdAt?: string;
  /** 新分線是否允許讀取建立前的最近記憶；開啟後由 UI 鎖定，避免反覆改變語義。 */
  inheritRecentMemory?: boolean;
  inheritRecentMemoryLocked?: boolean;
  /** 獨立劇情不讀取角色短期、核心和長期記憶。 */
  independentStory?: boolean;
  /** 小說目錄頁展示的自定義標籤，儲存在該故事的主線會話上。 */
  catalogTags?: string[];
  /** 從相簿設定的劇情封面/頭像（data URL）；通常儲存在主線會話。 */
  storyAvatar?: string;
  /** 邀請或快捷新建後，首次進入時由角色自動開啟劇情。 */
  autoStartPrompt?: string;
  /** 自動開場沒寫成：留著那次的開場提示，她按「續寫」時照原本的再開一次 */
  autoStartRetry?: string;
  autoStartRequestedAt?: string;
  /** 獨立劇情結束後可顯式併入角色記憶。 */
  endedAt?: string;
  includedInMemoryAt?: string;
  updatedAt: string;
  customCSS?: string;
  foldTags?: string;            // Comma-separated tag names to fold for this session.
  contextExcludedTags?: string; // Comma-separated tag names stripped before sending story history to the LLM.
  uiPrefs?: StoryUiPrefs;
  /** 劇情 APP 專屬設定；每個角色的唯一會話各自獨立儲存。 */
  settings?: StoryCharacterSettings;
  /** 這條分線選的劇本（lib/story-scripts.ts）；自由開始的沒有 */
  script?: StoryScriptState;
  /** 故事檔案裡使用者自己改、補、刪的（lib/story-file.ts） */
  fileEdits?: StoryFileEdit[];
  /** 這一局有沒有在記世界狀態（lib/story-world.ts）；舊的局沒有這欄＝關 */
  worldOn?: boolean;
  /** 世界狀態裡使用者自己改、補、刪、鎖住的 */
  worldEdits?: StoryWorldEdit[];
  /** 走到結局後收進書架的時間 */
  shelvedAt?: string;
  lastMessageId?: string;
  lastMessagePreview?: string;
  lastMessageAt?: string;
};

export type StoryMessageRole = "user" | "assistant" | "system";

export type StoryMessage = {
  id: string;
  sessionId: string;
  role: StoryMessageRole;
  rawContent: string;
  renderedContent?: string;
  storySummary?: string;
  /** 她改過正文、摘要沒跟著改：讀的時候改用正文 */
  summaryStale?: boolean;
  regexSignature?: string;
  parserVersion?: number;
  createdAt: string;
  /** 模型寫到一半停了（length／safety／other）：段落下方顯示原因與「接著寫」 */
  cut?: "length" | "safety" | "gemini_safety" | "other";
  /** 這一段回覆帶的故事檔案變動、他那邊、結局；跟著這一段一起刪、一起還原 */
  fileOps?: StoryFileOp[];
  hisSide?: string;
  ending?: StoryEnding;
  /** 這一段讓世界狀態變了什麼 */
  worldOps?: StoryWorldOp[];
  /** 失敗訊息：那次原本在做什麼，重新生成照同樣的方式再做（舊的沒有） */
  retry?: StoryRetry;
  /** 小手機聊完接回來的逐字稿：每一句是聊天室的哪一則（舊的沒有） */
  phone?: StoryPhoneSource;
};
/** content：接回來當時那則的原文；text：逐字稿裡的那一句 */
export type StoryPhoneSource = { sessionId: string; lines: { id: string; content: string; text: string }[] };
/** auto：自動開場；其他是哪一段、保留它接著寫還是重寫、是不是從斷點接 */
export type StoryRetry = { auto: true } | { msgId: string; keepSelf: boolean; resumeCut: boolean };

export type StoryProjectionEntry = {
  id: string;
  timestamp: string;
  content: string;
};

class StoryDatabase extends Dexie {
  sessions!: Dexie.Table<StorySession, string>;
  messages!: Dexie.Table<StoryMessage, string>;

  constructor() {
    super("AiPhoneStoryDB");
    this.version(1).stores({
      sessions: "id, characterId, updatedAt",
      messages: "id, sessionId, createdAt",
    });
  }
}

const storyDb = new StoryDatabase();
const sessionWrites = new DurableTable<StorySession>(storyDb, storyDb.sessions, item => item.id);
const messageWrites = new DurableTable<StoryMessage>(storyDb, storyDb.messages, item => item.id);

const STORY_GROUPS_KEY = "ai_phone_story_groups_v1";
registerKvMigration(STORY_GROUPS_KEY);

/** 「顯示會劇透的內容」：預設顯示，只在關掉時存一筆；所有劇情共用 */
const STORY_HIDE_SPOILERS_KEY = "story-hide-spoilers-v1";
registerKvMigration(STORY_HIDE_SPOILERS_KEY);
export const loadStoryHideSpoilers = (): boolean => kvGet(STORY_HIDE_SPOILERS_KEY) === "1";
export const saveStoryHideSpoilers = (hide: boolean): void => kvSet(STORY_HIDE_SPOILERS_KEY, hide ? "1" : "");

let _hydrated = false;
/** 上一次沒讀出來：先不開新主線，免得把原本的擠掉 */
let _loadFailed = false;
export const STORY_LOAD_FAILED_MESSAGE = "劇情沒讀出來，再試一次";
let _sessionsCache: StorySession[] = [];
let _messagesCache: StoryMessage[] = [];

function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function parseTime(value: string | undefined): number {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function getStorySessionActivityTime(session: StorySession): number {
  const lastMessageTime = _messagesCache
    .filter((message) => message.sessionId === session.id)
    .reduce((latest, message) => Math.max(latest, parseTime(message.createdAt)), 0);
  return Math.max(lastMessageTime, parseTime(session.updatedAt));
}

function isPreferredStorySession(candidate: StorySession, current: StorySession): boolean {
  // 有寫過內容的優先：剛新開的空主線不能把原本那條擠掉
  const written = (session: StorySession) => _messagesCache.some((message) => message.sessionId === session.id);
  const mine = written(candidate);
  if (mine !== written(current)) return mine;
  const candidateTime = getStorySessionActivityTime(candidate);
  const currentTime = getStorySessionActivityTime(current);
  if (candidateTime !== currentTime) return candidateTime > currentTime;
  const candidateUpdated = parseTime(candidate.updatedAt);
  const currentUpdated = parseTime(current.updatedAt);
  if (candidateUpdated !== currentUpdated) return candidateUpdated > currentUpdated;
  return candidate.id.localeCompare(current.id) > 0;
}

function normalizeStorySessions(sessions: StorySession[]): { items: StorySession[]; changed: boolean } {
  const normalized: StorySession[] = [];
  const indexByBranch = new Map<string, number>();
  let changed = false;

  for (const session of sessions) {
    const id = session.id?.trim();
    const characterId = session.characterId?.trim();
    if (!id || !characterId) {
      changed = true;
      continue;
    }
    const ownerType: StoryOwnerType = session.ownerType === "group" ? "group" : "single";
    const ownerId = session.ownerId?.trim() || characterId;
    const branchId = session.branchId?.trim() || "main";
    const branchName = currentDefaultName(session.branchName?.trim() || "") || (branchId === "main" ? "主線劇情" : session.title?.trim() || "分線劇情");
    const createdAt = session.createdAt || session.updatedAt || new Date().toISOString();
    const participantIds = ownerType === "group"
      ? Array.from(new Set((session.participantIds || [characterId]).map((value) => value.trim()).filter(Boolean)))
      : [characterId];
    const branchOrder = branchId === "main" ? 0 : Math.max(1, session.branchOrder ?? 1);
    const item: StorySession = {
      ...session,
      id,
      characterId,
      ownerType,
      ownerId,
      participantIds,
      branchId,
      branchName,
      branchOrder,
      createdAt,
    };
    if (
      id !== session.id || characterId !== session.characterId || ownerType !== session.ownerType
      || ownerId !== session.ownerId || branchId !== session.branchId || branchName !== currentDefaultName(session.branchName || "")
      || createdAt !== session.createdAt || branchOrder !== session.branchOrder
      || participantIds.join("\u0000") !== (session.participantIds || []).join("\u0000")
    ) changed = true;
    const branchKey = `${ownerType}:${ownerId}:${branchId}`;
    const existingIndex = indexByBranch.get(branchKey);
    if (existingIndex === undefined) {
      indexByBranch.set(branchKey, normalized.length);
      normalized.push(item);
      continue;
    }

    changed = true;
    if (isPreferredStorySession(item, normalized[existingIndex])) {
      normalized[existingIndex] = item;
    }
  }

  return { items: normalized, changed };
}

function persistStorySessionsSnapshot(sessions: StorySession[]): void {
  sessionWrites.replaceAll(sessions).catch(() => undefined);
}

// ── 舊版按角色儲存的方案 → 公用方案倉庫遷移 ──────────────────
// 舊資料裡文風/狀態列/小劇場方案列表掛在每個角色的 settings 上、快捷輸入
// 選項掛在 uiPrefs 上；現在統一併入公用倉庫（去重後共享），角色側只保留
// “啟用哪一個”的 id 選擇。匯入舊備份後同樣走這裡再遷一次。
async function migrateLegacyStorySchemeData(): Promise<void> {
  const hasLegacy = _sessionsCache.some((session) => Boolean(
    session.settings?.proseStyleSchemes?.length
    || session.settings?.statusSchemes?.length
    || session.settings?.theaterSchemes?.length
    || session.uiPrefs?.quickInputOptions?.length,
  ));
  if (!hasLegacy) return;
  // 必須先等 kv 水合完成再讀倉庫，否則會把已有倉庫誤判為空、用預設值覆蓋
  try { await hydrateKvDb(); } catch { /* 讀取失敗時按當前快取繼續 */ }

  const repo = loadStorySchemeRepository();
  let repoChanged = false;
  const tailKey = (item: StoryTailScheme) => `${item.name}∥${item.prompt}∥${item.renderHtml || ""}∥${item.preview || ""}`;
  const proseKey = (item: StoryProseStyleScheme) => `${item.name}∥${item.prompt}`;

  // 合併去重規則：內容完全相同 → 視為同一方案；id 空閒 → 沿用原 id；
  // id 已被佔用但內容不同（該角色改過同名方案）→ 另存為新方案並重對映啟用選擇
  function makeMerger<T extends { id: string; name: string }>(
    existing: T[],
    contentKey: (item: T) => string,
    clone: (item: T, id: string, name: string) => T,
  ) {
    const seenIds = new Set(existing.map((item) => item.id));
    const seenContent = new Set(existing.map(contentKey));
    const seenNames = new Set(existing.map((item) => item.name));
    return (list: T[], idMap: Map<string, string>) => {
      for (const scheme of list) {
        const content = contentKey(scheme);
        if (seenContent.has(content)) continue;
        let id = scheme.id;
        let name = scheme.name;
        if (seenIds.has(id)) {
          // 同 id 不同內容：保留這份角色自定義，另立新方案
          id = `${id}-migrated-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          let n = 2;
          while (seenNames.has(name)) { name = `${scheme.name} ${n}`; n += 1; }
          idMap.set(scheme.id, id);
        }
        seenIds.add(id);
        seenContent.add(content);
        seenNames.add(name);
        existing.push(clone(scheme, id, name));
        repoChanged = true;
      }
    };
  }

  const mergeProse = makeMerger(repo.proseStyleSchemes, proseKey, (item, id, name) => ({ id, name, prompt: item.prompt }));
  const mergeStatus = makeMerger(repo.statusSchemes, tailKey, (item, id, name) => ({ ...item, id, name }));
  const mergeTheater = makeMerger(repo.theaterSchemes, tailKey, (item, id, name) => ({ ...item, id, name }));

  const quickSigs = new Map<string, string>();
  for (const scheme of repo.quickInputSchemes) {
    quickSigs.set(`${scheme.cursor || "middle"}∥${scheme.options.join("\u0000")}`, scheme.id);
  }
  const quickNames = new Set(repo.quickInputSchemes.map((item) => item.name));

  for (const session of [..._sessionsCache]) {
    const settings = session.settings;
    const prefs = session.uiPrefs;
    let settingsChanged = false;
    let prefsChanged = false;
    let nextSettings = settings ? { ...settings } : undefined;
    let activeQuickInputSchemeId = prefs?.activeQuickInputSchemeId;

    if (settings?.proseStyleSchemes?.length) {
      const idMap = new Map<string, string>();
      mergeProse(settings.proseStyleSchemes, idMap);
      if (idMap.has(settings.activeProseStyleSchemeId || "")) {
        nextSettings = { ...nextSettings!, activeProseStyleSchemeId: idMap.get(settings.activeProseStyleSchemeId!) };
      }
      settingsChanged = true;
    }
    if (settings?.statusSchemes?.length) {
      const idMap = new Map<string, string>();
      mergeStatus(settings.statusSchemes, idMap);
      if (idMap.has(settings.activeStatusSchemeId || "")) {
        nextSettings = { ...nextSettings!, activeStatusSchemeId: idMap.get(settings.activeStatusSchemeId!) };
      }
      settingsChanged = true;
    }
    if (settings?.theaterSchemes?.length) {
      const idMap = new Map<string, string>();
      mergeTheater(settings.theaterSchemes, idMap);
      if (idMap.has(settings.activeTheaterSchemeId || "")) {
        nextSettings = { ...nextSettings!, activeTheaterSchemeId: idMap.get(settings.activeTheaterSchemeId!) };
      }
      settingsChanged = true;
    }

    if (prefs?.quickInputOptions?.length) {
      const options = prefs.quickInputOptions.filter((item) => item.trim());
      if (options.length) {
        const cursor = prefs.quickInputCursor ?? "middle";
        const sig = `${cursor}∥${options.join("\u0000")}`;
        const existingId = quickSigs.get(sig);
        if (existingId) {
          activeQuickInputSchemeId = existingId;
        } else {
          const id = `quick-migrated-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          let name = "自定義符號";
          let n = 2;
          while (quickNames.has(name)) { name = `自定義符號 ${n}`; n += 1; }
          quickNames.add(name);
          repo.quickInputSchemes.push({ id, name, options, cursor });
          quickSigs.set(sig, id);
          repoChanged = true;
          activeQuickInputSchemeId = id;
        }
      }
      // 選項全空 = 使用預設選項，交給 resolveActiveQuickInputScheme 回落首個方案
      prefsChanged = true;
    } else if (prefs && (prefs.quickInputOptions !== undefined || prefs.quickInputCursor !== undefined)) {
      prefsChanged = true; // 顯式清空過的舊欄位也一併移除
    }

    if (!settingsChanged && !prefsChanged) continue;
    updateStorySession(session.id, {
      ...(settingsChanged ? { settings: { ...nextSettings, proseStyleSchemes: undefined, statusSchemes: undefined, theaterSchemes: undefined } } : {}),
      ...(prefsChanged ? { uiPrefs: { ...prefs, quickInputOptions: undefined, quickInputCursor: undefined, activeQuickInputSchemeId } } : {}),
      // 遷移是資料結構調整而非使用者活動，保留原排序時間戳
      updatedAt: session.updatedAt,
    });
  }

  if (repoChanged) saveStorySchemeRepository(repo);
}

export function isStoryHydrated(): boolean {
  return _hydrated;
}

export async function hydrateStoryStorage(): Promise<void> {
  if (_hydrated || typeof window === "undefined") return;
  // 劇情多人組與“上次停留分頁”儲存在 KV；先水合，避免首屏把已有組誤判為空。
  try { await hydrateKvDb(); } catch { /* KV 失敗不阻塞 IndexedDB 劇情訊息 */ }
  // 讀不出來就保持「還沒讀好」，不當成沒有劇情：那樣點進角色會新開一條主線，下次啟動把原本的會話擠掉
  let sessions: StorySession[];
  let messages: StoryMessage[];
  try {
    [sessions, messages] = await readWithReopen(storyDb, () => Promise.all([
      storyDb.sessions.toArray(),
      storyDb.messages.toArray(),
    ]));
  } catch (error) {
    console.warn("[StoryStorage] hydration failed, will retry on next call:", error);
    _loadFailed = true;
    return;
  }
  if (_hydrated) return;
  _loadFailed = false;
  _messagesCache = messages;
  const normalized = normalizeStorySessions(sessions);
  _sessionsCache = normalized.items;
  if (normalized.changed) persistStorySessionsSnapshot(normalized.items);
  // 遷移失敗不應阻塞劇情資料水合（舊結構資料下次啟動會再嘗試遷移）
  try {
    await migrateLegacyStorySchemeData();
  } catch (error) {
    console.warn("[StoryStorage] scheme migration failed:", error);
  }
  _hydrated = true;
}

export function loadStorySessions(): StorySession[] {
  const normalized = normalizeStorySessions(_sessionsCache);
  if (normalized.changed) _sessionsCache = normalized.items;
  // 空值安全：舊版本/異常匯入的資料可能缺 updatedAt，排序不能讓頁面崩潰
  return [..._sessionsCache].sort((a, b) => compareTime(b.updatedAt || "", a.updatedAt || ""));
}

export function loadStoryMessages(sessionId: string): StoryMessage[] {
  return _messagesCache
    .filter((message) => message.sessionId === sessionId)
    .sort((a, b) => compareTime(a.createdAt || "", b.createdAt || ""));
}

/** 線上私聊銜接用：該角色最近一次「使用者有參與」的見面劇情的尾段訊息（只讀記憶體快取，不連網）。
 *  排除獨立劇情（不接角色既有關係與記憶的另起新故事）；多人劇情只要該角色在場就算。 */
export type StoryBridgeScene = {
  sessionId: string;
  group: boolean;
  messages: Array<{ id: string; role: "user" | "assistant"; rawContent: string; createdAt: string }>;
};

export function loadRecentStorySceneForBridge(characterId: string, take = 6): StoryBridgeScene | null {
  if (!_hydrated || !characterId) return null;
  let best: StorySession | null = null;
  let bestAt = "";
  for (const s of _sessionsCache) {
    if (!s?.id || s.independentStory || !s.lastMessageAt) continue;
    const inScene = s.characterId === characterId || (s.ownerType === "group" && !!s.participantIds?.includes(characterId));
    if (!inScene) continue;
    if (s.lastMessageAt > bestAt) { best = s; bestAt = s.lastMessageAt; }
  }
  if (!best) return null;
  const messages: StoryBridgeScene["messages"] = [];
  let userSeen = !!best.autoStartPrompt; // 使用者主動請角色開場也算有參與
  for (let i = _messagesCache.length - 1; i >= 0; i -= 1) {
    const m = _messagesCache[i];
    if (m.sessionId !== best.id || m.role === "system") continue;
    if (messages.length < take) messages.unshift({ id: m.id, role: m.role, rawContent: m.rawContent, createdAt: m.createdAt });
    if (m.role === "user") userSeen = true;
    if (messages.length >= take && userSeen) break;
  }
  if (!messages.length || !userSeen) return null;
  return { sessionId: best.id, group: best.ownerType === "group", messages };
}

export type CreateStorySessionOptions = {
  ownerType?: StoryOwnerType;
  ownerId?: string;
  participantIds?: string[];
  branchId?: string;
  branchName?: string;
  branchOrder?: number;
  inheritRecentMemory?: boolean;
  independentStory?: boolean;
  script?: StoryScriptState;
  baseSession?: StorySession;
};

export function getStorySessionOwnerKey(session: Pick<StorySession, "characterId" | "ownerType" | "ownerId">): string {
  const ownerType: StoryOwnerType = session.ownerType === "group" ? "group" : "single";
  return `${ownerType}:${session.ownerId || session.characterId}`;
}

export function loadStorySessionsForOwner(ownerType: StoryOwnerType, ownerId: string): StorySession[] {
  return loadStorySessions()
    .filter((session) => getStorySessionOwnerKey(session) === `${ownerType}:${ownerId}`)
    .sort((a, b) => (a.branchOrder ?? 0) - (b.branchOrder ?? 0) || (a.createdAt || "").localeCompare(b.createdAt || ""));
}

export function createOrGetStorySession(characterId: string, options: CreateStorySessionOptions = {}): StorySession {
  const normalized = normalizeStorySessions(_sessionsCache);
  if (normalized.changed) {
    _sessionsCache = normalized.items;
    persistStorySessionsSnapshot(normalized.items);
  }
  const ownerType: StoryOwnerType = options.ownerType === "group" ? "group" : "single";
  const ownerId = options.ownerId?.trim() || characterId;
  const branchId = options.branchId?.trim() || "main";
  const existing = _sessionsCache.find((session) => (
    getStorySessionOwnerKey(session) === `${ownerType}:${ownerId}`
    && (session.branchId || "main") === branchId
  ));
  if (existing) return existing;
  if (_loadFailed) throw new Error(STORY_LOAD_FAILED_MESSAGE);

  const now = new Date().toISOString();
  const base = options.baseSession;
  const ownerSessions = loadStorySessionsForOwner(ownerType, ownerId);
  const session: StorySession = {
    id: generateId("story_sess"),
    characterId,
    ownerType,
    ownerId,
    participantIds: ownerType === "group"
      ? Array.from(new Set((options.participantIds || [characterId]).filter(Boolean)))
      : [characterId],
    branchId,
    branchName: options.branchName?.trim() || (branchId === "main" ? "主線劇情" : `分線劇情 ${ownerSessions.length}`),
    branchOrder: branchId === "main" ? 0 : options.branchOrder ?? Math.max(0, ...ownerSessions.map((item) => item.branchOrder ?? 0)) + 1,
    inheritRecentMemory: branchId === "main" ? true : Boolean(options.inheritRecentMemory),
    inheritRecentMemoryLocked: branchId !== "main" && Boolean(options.inheritRecentMemory),
    independentStory: branchId === "main" ? false : Boolean(options.independentStory),
    ...(options.script ? { script: options.script } : {}),
    // 新的局預設記；主線自己關掉過，分線照著關
    worldOn: base?.worldOn !== false,
    createdAt: now,
    updatedAt: now,
    foldTags: base?.foldTags ?? "think,thinking,story_status,story_theater",
    contextExcludedTags: base?.contextExcludedTags ?? "think,thinking,story_theater",
    customCSS: base?.customCSS,
    settings: base?.settings ? { ...base.settings } : undefined,
    uiPrefs: base?.uiPrefs ? { ...base.uiPrefs } : {},
  };
  _sessionsCache.unshift(session);
  sessionWrites.put(session).catch(() => undefined);
  return session;
}

export function deleteStorySessions(sessionIds: string[], options?: { allowMain?: boolean }): void {
  const requested = new Set(sessionIds);
  const deletable = _sessionsCache
    .filter((session) => requested.has(session.id) && (options?.allowMain || (session.branchId || "main") !== "main"))
    .map((session) => session.id);
  if (!deletable.length) return;
  const ids = new Set(deletable);
  const messageIds = _messagesCache.filter((message) => ids.has(message.sessionId)).map((message) => message.id);
  _sessionsCache = _sessionsCache.filter((session) => !ids.has(session.id));
  _messagesCache = _messagesCache.filter((message) => !ids.has(message.sessionId));
  sessionWrites.deleteMany(deletable).catch(() => undefined);
  messageWrites.deleteMany(messageIds).catch(() => undefined);
}

function sanitizeStoryGroup(raw: unknown): StoryGroup | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const id = typeof item.id === "string" ? item.id.trim() : "";
  const characterIds = Array.isArray(item.characterIds)
    ? Array.from(new Set(item.characterIds.filter((value): value is string => typeof value === "string" && Boolean(value.trim())).map((value) => value.trim())))
    : [];
  if (!id || characterIds.length < 2) return null;
  const now = new Date().toISOString();
  return {
    id,
    name: typeof item.name === "string" && item.name.trim() ? currentDefaultName(item.name.trim()) : "多人劇情",
    characterIds,
    createdAt: typeof item.createdAt === "string" ? item.createdAt : now,
    updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : now,
  };
}

export function loadStoryGroups(): StoryGroup[] {
  try {
    const raw = JSON.parse(kvGet(STORY_GROUPS_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.map(sanitizeStoryGroup).filter((item): item is StoryGroup => item !== null)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

export function saveStoryGroups(groups: StoryGroup[]): void {
  kvSet(STORY_GROUPS_KEY, JSON.stringify(groups.map(sanitizeStoryGroup).filter(Boolean)));
}

export function createStoryGroup(characterIds: string[], name?: string): StoryGroup {
  const ids = Array.from(new Set(characterIds.map((id) => id.trim()).filter(Boolean)));
  if (ids.length < 2) throw new Error("多人劇情至少需要選擇兩個角色");
  const now = new Date().toISOString();
  const group: StoryGroup = {
    id: generateId("story_group"),
    name: name?.trim() || "多人劇情",
    characterIds: ids,
    createdAt: now,
    updatedAt: now,
  };
  saveStoryGroups([group, ...loadStoryGroups()]);
  return group;
}

export function updateStoryGroup(groupId: string, updates: Partial<Pick<StoryGroup, "name" | "characterIds">>): StoryGroup | null {
  const groups = loadStoryGroups();
  const index = groups.findIndex((group) => group.id === groupId);
  if (index < 0) return null;
  const characterIds = updates.characterIds
    ? Array.from(new Set(updates.characterIds.filter(Boolean)))
    : groups[index].characterIds;
  if (characterIds.length < 2) return null;
  const next = {
    ...groups[index],
    ...updates,
    name: updates.name?.trim() || groups[index].name,
    characterIds,
    updatedAt: new Date().toISOString(),
  };
  groups[index] = next;
  saveStoryGroups(groups);
  return next;
}

export function deleteStoryGroup(groupId: string): void {
  saveStoryGroups(loadStoryGroups().filter((group) => group.id !== groupId));
  const sessionIds = _sessionsCache.filter((session) => getStorySessionOwnerKey(session) === `group:${groupId}`).map((session) => session.id);
  deleteStorySessions(sessionIds, { allowMain: true });
}

export function updateStorySession(sessionId: string, updates: Partial<StorySession>): StorySession | null {
  const idx = _sessionsCache.findIndex((session) => session.id === sessionId);
  if (idx === -1) return null;
  const next: StorySession = {
    ..._sessionsCache[idx],
    ...updates,
    uiPrefs: { ..._sessionsCache[idx].uiPrefs, ...updates.uiPrefs },
    updatedAt: updates.updatedAt || new Date().toISOString(),
  };
  const joinsMemory = Boolean(next.independentStory && next.includedInMemoryAt && !_sessionsCache[idx].includedInMemoryAt);
  _sessionsCache[idx] = next;
  sessionWrites.put(next).catch(() => undefined);
  // 獨立劇情結束才加入記憶：摘要的時間多半比整理進度早，記成晚到的，下次整理才讀得到
  if (joinsMemory) {
    const participants = next.participantIds?.length ? next.participantIds : [next.characterId];
    for (const message of loadStoryMessages(next.id)) {
      if (message.role === "assistant" && message.storySummary) noteLateMessage(participants, { id: `story_projection_${message.id}`, createdAt: message.createdAt });
    }
  }
  return next;
}

const storyPreview = (message: StoryMessage) => clipText(storyPreviewText(message), 64);
const storyPreviewText = (message: StoryMessage) => (message.renderedContent || message.rawContent).replace(/\s+/g, " ").trim();

/** 刪掉、改掉最後一則以後，會話記的「最後一則」跟著換；不動更新時間，清單的先後不變 */
function syncLastStoryMessage(sessionId: string): void {
  const session = _sessionsCache.find((item) => item.id === sessionId);
  if (!session) return;
  const last = loadStoryMessages(sessionId).at(-1);
  if (session.lastMessageId === last?.id && (!last || session.lastMessagePreview === storyPreview(last))) return;
  updateStorySession(sessionId, {
    lastMessageId: last?.id,
    lastMessagePreview: last ? storyPreview(last) : "",
    lastMessageAt: last?.createdAt,
    updatedAt: session.updatedAt,
  });
}

export function pushStoryMessage(
  input: Omit<StoryMessage, "id" | "createdAt">
): StoryMessage {
  const message: StoryMessage = {
    ...input,
    id: generateId("story_msg"),
    createdAt: new Date().toISOString(),
  };
  _messagesCache.push(message);
  messageWrites.put(message).catch(() => undefined);

  updateStorySession(message.sessionId, {
    lastMessageId: message.id,
    lastMessagePreview: storyPreview(message),
    lastMessageAt: message.createdAt,
    updatedAt: message.createdAt,
  });

  return message;
}

let launchedAt = 0;
/** 剛從聊天點進來：指名要看他，就算在劇情裡隱藏了也照開 */
export const storyJustLaunched = (): boolean => Date.now() - launchedAt < 8000;

/** 把指定分頁設為劇情 APP 下次開啟的目標頁，可由聊天邀請等跨 APP 流程呼叫。 */
export function saveStoryLaunchTarget(session: StorySession): void {
  launchedAt = Date.now();
  const ownerType: StoryOwnerType = session.ownerType === "group" ? "group" : "single";
  const ownerId = session.ownerId || session.characterId;
  const ownerKey = `${ownerType}:${ownerId}`;
  let pageMap: Record<string, string> = {};
  try {
    const parsed = JSON.parse(kvGet("story-active-page-map-v1") || "{}");
    if (parsed && typeof parsed === "object") pageMap = parsed as Record<string, string>;
  } catch { /* 損壞的舊值直接重建 */ }
  kvSet("story-active-page-map-v1", JSON.stringify({ ...pageMap, [ownerKey]: session.id }));
  kvSet("story-last-active-target-v1", JSON.stringify({ ownerType, ownerId }));
  kvSet("story-last-active-character-id", session.characterId);
}

/** Delete a single story message */
export function deleteStoryMessage(messageId: string): void {
    const sessionId = _messagesCache.find(m => m.id === messageId)?.sessionId;
    _messagesCache = _messagesCache.filter(m => m.id !== messageId);
    messageWrites.deleteMany([messageId]).catch(() => undefined);
    if (sessionId) syncLastStoryMessage(sessionId);
}

/** 「刪除以下」會動到的：照畫面的先後，這一則和它後面的。這個會話裡沒有這一則就是空的 */
export function loadStoryMessagesFrom(sessionId: string, messageId: string): StoryMessage[] {
    const all = loadStoryMessages(sessionId);
    const start = all.findIndex(m => m.id === messageId);
    return start < 0 ? [] : all.slice(start);
}

/** Delete a message and all messages after it (display order, same session) */
export function deleteStoryMessagesFrom(sessionId: string, messageId: string): void {
    const ids = new Set(loadStoryMessagesFrom(sessionId, messageId).map(m => m.id));
    if (!ids.size) return;
    _messagesCache = _messagesCache.filter(m => !ids.has(m.id));
    messageWrites.deleteMany([...ids]).catch(() => undefined);
    syncLastStoryMessage(sessionId);
}

const pairs = (text: string) => { const key = text.replace(/[\s\p{P}\p{S}]+/gu, ""); return new Set(Array.from({ length: Math.max(0, key.length - 1) }, (_, i) => key.slice(i, i + 2))); };
/** 摘要寫到、原本的正文也有的字詞，新的正文裡不見了 */
function dropsWordsOf(summary: string, before: string, after: string): boolean {
    const old = pairs(before), now = pairs(after);
    return [...pairs(summary)].some(pair => old.has(pair) && !now.has(pair));
}

/** 前面被「不、沒、未、別」擋掉的字詞（「沒有正式答應」的「答應」） */
function deniedPairs(text: string): Set<string> {
    const plain = text.replace(/有沒有|是不是|會不會|能不能|要不要|不得不|忍不住|不過|不但|不只|不久|不小心|差別|特別|個別|分別|別人/g, "");
    return new Set([...plain.matchAll(/[不沒未別](?:有|能|肯|想|要|會|再|辦法|打算|正式|真的|馬上|當場|完全|直接)*(?=([\p{L}\p{N}]{2}))/gu)].map(hit => hit[1]));
}
/** 同一個字詞，一邊有「沒」一邊沒有：意思反過來了（只看 words 裡寫到、兩邊都還在的） */
function flipsWordsOf(words: string, before: string, after: string): boolean {
    const a = deniedPairs(before), b = deniedPairs(after), old = pairs(before), now = pairs(after);
    return [...pairs(words)].some(pair => old.has(pair) && now.has(pair) && a.has(pair) !== b.has(pair));
}
/**
 * 她改了正文：故事檔案、世界狀態裡這一段記下的事，有一半以上的字詞被改掉、或意思反過來，就標成不算數（不刪）；
 * 改回來就照常。只改幾個字、或本來就不是照正文字面寫的，照舊。
 */
function recheckOp<T extends { stale?: true }>(op: T, text: string, before: string, after: string): T {
    const words = [...pairs(text)], old = pairs(before), now = pairs(after);
    if (!words.length) return op;
    const stale = op.stale
        ? words.filter(pair => !now.has(pair)).length * 2 >= words.length || flipsWordsOf(text, text, after)
        : words.filter(pair => old.has(pair) && !now.has(pair)).length * 2 >= words.length || flipsWordsOf(text, before, after);
    if (stale === Boolean(op.stale)) return op;
    const { stale: _was, ...rest } = op;
    return (stale ? { ...rest, stale: true } : rest) as T;
}

/** Edit a story message's rawContent (renderedContent will be rebuilt by cache invalidation) */
export function editStoryMessage(messageId: string, newRawContent: string): void {
    const idx = _messagesCache.findIndex(m => m.id === messageId);
    if (idx === -1) return;
    const before = _messagesCache[idx];
    // 改掉的字摘要裡也有（紅磚改成白榕）：存著的摘要是舊版的事，先標起來。改錯字、潤句子不影響。
    // 標過的一直標著，重新摘要才拿掉：再改一次不會讓舊摘要又算數
    const summary = before.storySummary?.trim() ?? "";
    const was = storyProseOf(before.rawContent), next = storyProseOf(newRawContent);
    const stale = before.role === "assistant" && Boolean(summary) && (before.summaryStale || (newRawContent !== before.rawContent
        && (dropsWordsOf(summary, was, next) || flipsWordsOf(summary, was, next))));
    _messagesCache[idx] = {
        ...before,
        ...(before.fileOps ? { fileOps: before.fileOps.map(op => op.t === "done" ? op : recheckOp(op, op.text, was, next)) } : {}),
        ...(before.worldOps ? { worldOps: before.worldOps.map(op => op.t !== "set" ? op : recheckOp(op, op.kind === "secret" || op.kind === "open" ? op.who : op.text, was, next)) } : {}),
        summaryStale: stale || undefined,
        rawContent: newRawContent,
        renderedContent: undefined,
        regexSignature: undefined,
        parserVersion: undefined,
    };
    messageWrites.put(_messagesCache[idx]).catch(() => undefined);
    syncLastStoryMessage(before.sessionId);
}

export function replaceStoryMessages(sessionId: string, messages: StoryMessage[]): void {
  const nextIds = new Set(messages.map((message) => message.id));
  const removedIds = _messagesCache
    .filter((message) => message.sessionId === sessionId && !nextIds.has(message.id))
    .map((message) => message.id);
  _messagesCache = _messagesCache.filter((message) => message.sessionId !== sessionId);
  _messagesCache.push(...messages);
  syncLastStoryMessage(sessionId);
  // 先寫新的、寫成了才刪多的：以前先整段刪掉再寫，寫不進去時整段劇情就沒了
  messageWrites.putMany(messages)
    .then(() => messageWrites.deleteMany(removedIds))
    .catch(() => undefined);
}

function compactProjectionText(text: string, maxLen = 160): string {
  const plain = text
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[#>*_`-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return "";
  return maxLen >= ROUND_SUMMARY_MAX ? clipAtSentence(plain, maxLen) : plain.length > maxLen ? `${plain.slice(0, maxLen)}...` : plain;
}

export function loadStoryProjectionEntries(
  characterId: string,
  options?: { afterTimestamp?: string; userName?: string; charName?: string; lateIds?: ReadonlySet<string> }
): StoryProjectionEntry[] {
  const sessions = _sessionsCache.filter((item) => {
    const participants = item.participantIds?.length ? item.participantIds : [item.characterId];
    if (!participants.includes(characterId)) return false;
    return !item.independentStory || Boolean(item.includedInMemoryAt);
  });
  if (!sessions.length) return [];
  const messages = sessions.flatMap((session) => loadStoryMessages(session.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const projections: StoryProjectionEntry[] = [];

  for (let i = 0; i < messages.length; i++) {
    const current = messages[i];
    if (current.role !== "assistant") continue;
    if (options?.afterTimestamp && compareTime(current.createdAt, options.afterTimestamp) <= 0 && !options.lateIds?.has(`story_projection_${current.id}`)) continue;

    if (!current.storySummary) continue;
    const summaryText = compactProjectionText(currentSummary(current), ROUND_SUMMARY_MAX);
    if (!summaryText) continue;

    const ts = formatChatTimestamp(current.createdAt);
    projections.push({
      id: `story_projection_${current.id}`,
      timestamp: current.createdAt,
      // 劇情 App 是一起寫的故事：標成劇情、註明不是真的發生，角色回到聊天時才不會當成真的見過面
      content: `[劇情 ${ts}] （故事情節，不是真的發生）${summaryText}`,
    });
  }

  return projections;
}
