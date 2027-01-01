// lib/map-rpg-engine.ts
// RPG Map Mode — LLM integration for world generation + event expansion

import { forSharedScene } from "./memory-private-scale";
import { firstChatApi } from "./chat-api-configs";
import { toneAfter, withPlainTaiwan } from "./tone-rule";
import { tidyCompanionMessages, tidyDungeonMaster, tidyWorldGen } from "./prompt-once-apps";
import { restedBlock } from "./rested-topics";
import { PLAIN_TALK_RULE, withBodyNumbers } from "./plain-talk";
import { houseProse, titledProse } from "./house-prose";
import { appStyle, appStyleRule } from "./app-styles";
import type { WorldSkeleton, WorldSkeletonInput, EventScene, GameSave, WorldNPC, QuestLine, EncounterSeed, CharacterAgent, AgentDecision, RichRegion, Declaration, CharStats } from "./map-types";
import { nextPaint } from "./next-paint";
import { usedPhrasesNote } from "./story-continuity";
import { extractJSON } from "./map-json-extract";
import { STAT_LABELS, ALL_STATS } from "./map-types";
import { simpleLLMCall } from "./api-helpers";
import { parseCompanionReply, parseDmScene, parseEnding } from "./map-dm-parse";
import { unwrapModelFence } from "./model-wrap";
import { runGenerationOnce } from "./generation-runs";
import { previewMessagesForApi, sendLLMRequest } from "./chat-engine";
import type { ApiConfig } from "./settings-types";
import { loadCharacters } from "./character-storage";
import { isCharacterGone, assertCharacterHere, isCharacterGoneError, CHARACTER_GONE_MESSAGE } from "./gone";
import { clipText } from "./clip-text";
import { resolveBinding, loadBindingConfig, loadPresets, loadWorldBooks, loadRegexes, resolveUserIdentity, loadApiConfigs } from "./settings-storage";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { ADVENTURE_DM_MEET_LINE, STORY_HABIT_LINE } from "./story-meet";
import { proseAnchor } from "./writing-habits";
import { retrieveMemoriesForPrompt, retrieveCoreMemoriesForPrompt } from "./memory-service";
import { recallForPreview } from "./prompt-preview-recall";
import { formatLongTermMemories, formatCoreMemories } from "./memory-injector";
import { loadMemoryConfig } from "./memory-storage";
import { prepareShortTermContext } from "./short-term-assembler";
import { buildRecentDaysSchedule } from "./group-schedule";
import { estimateTokens } from "./token-counter";
import { loadAdventureInteractionConfig, loadDMTokenConfig } from "./map-storage";
import { DEFAULT_ADVENTURE_BILINGUAL_PROMPT, resolveBilingualPrompt } from "./bilingual-prompt-defaults";
import { fillCardNames, normalizeUserNameToMacro, renderUserNameMacro } from "./user-macro";

// ── Debug log (set by map-view to capture prompts/responses) ──
let _debugCallback: ((type: string, content: string) => void) | null = null;
export function setDMDebugCallback(cb: ((type: string, content: string) => void) | null) { _debugCallback = cb; }
/** 送出時就記住是誰在看；等回覆的期間換成別局，也還記回原本那一局 */
function dmLogger() { const sink = _debugCallback; return (type: string, content: string) => sink?.(type, content); }
function formatDebugApiConfig(apiConfig: ApiConfig): string {
  return [
    `模型: ${apiConfig.defaultModel}`,
    `provider: ${apiConfig.provider}`,
    `baseUrl: ${apiConfig.baseUrl || "(空)"}`,
    `apiKey: ${apiConfig.apiKey ? `***${apiConfig.apiKey.slice(-4)}` : "(空)"}`,
    `id: ${apiConfig.id}`,
  ].join(" | ");
}
function formatDebugMessages(messages: Array<{ role: string; content: string }>, apiConfig?: ApiConfig): string {
  return [
    apiConfig ? `[config]\n${formatDebugApiConfig(apiConfig)}` : "",
    ...messages.map(m => `[${m.role}]\n${m.content}`),
  ].filter(Boolean).join("\n\n");
}

function buildAdventureCharacterBilingualInstruction(enabled: boolean, customPrompt?: string): string {
  return resolveBilingualPrompt(enabled, customPrompt, DEFAULT_ADVENTURE_BILINGUAL_PROMPT);
}

function formatStats(s: CharStats): string {
  return ALL_STATS.map(k => `${STAT_LABELS[k]}${s[k]}`).join("/");
}

function dmPlayerName(ctx: DMContext): string {
  return ctx.playerName?.trim() || "玩家";
}

import { loadDMPrompts } from "./map-storage";

// ── DM Prompt Defaults (exported for UI display) ──

function getActivePrompt(key: "scene" | "resolve" | "worldGen" | "ending", defaultVal: string): string {
  const custom = loadDMPrompts();
  return custom[key]?.trim() || defaultVal;
}

// ── 1. Generate World Skeleton ──

export const DEFAULT_WORLD_GEN_PROMPT = `你是RPG世界架構師兼DM。使用者描述世界觀，你設計完整世界。所有文字一律用台灣繁體中文。[英文名]、[id]、[地理]、[NPC角色]、[偶遇情緒]這類欄位照示例寫英文。

核心規則：NPC、支線任務、偶遇事件必須綁定到具體的節點（L2或L3），不是籠統的區域。

NPC創作指導：
- personality欄位要寫一段有畫面感的人物描寫（5-8句），包含外貌特徵、性格、經歷、說話方式、小習慣等，讓人一讀就能記住這個角色
- NPC中應有較多富有魅力的男性角色，但也要穿插其他類型（女性、老人等）來豐富世界
- 每個NPC的人設應該有差異，避免同質化

只輸出下面這種"標籤塊"純文本格式，不要 JSON、不要 markdown 程式碼塊、不要任何額外說明文字。

格式規則：
- 每個欄位單獨一行：[欄位名]值；值可以多行（下一行若不是新的 [欄位] 或 # 標題，就算上一欄位的續行）。
- 引用詞語/對話一律用中文引號「」，不要用英文引號。
- 區塊用單個 # 開頭：#區域1 #區域2 …、#主線、#檔案；區域內的節點用 ## 開頭：##L2節點1、##L3節點1。數字直接寫數字。

嚴格按下面示例的欄位名和層級輸出（這裡只給 2 個區域作示例）：

[世界名]示例大陸
[世界觀]一個被古老魔法籠罩的大陸

#區域1
[id]windmoor
[中文名]風語鎮
[英文名]Windmoor
[地理]plains
[河流數]1
[鄰接]darkwood
[主城NPC名]李滄海
[主城NPC性格]五十多歲的老鎮長，年輕時是遠近聞名的劍客，現在蓄了一把花白的鬍子，眼神依然銳利。說話慢悠悠的，總愛用「當年啊」開頭講古。對外來者很熱情，但會不動聲色地旁敲側擊打聽來意。書房裡掛著一幅女子畫像，從不對人提起。
[主城NPC角色]info
##L2節點1
[名稱]廢棄磨坊
[NPC名]謝長安
[NPC性格]二十出頭的賞金獵人，總戴著兜帽遮住半張臉。說話極簡，點菜都是「隨便」，但偶爾冒出的毒舌精準得讓人懷疑他一直在觀察所有人。左手無名指缺了一截，問他只會說「不小心」。
[NPC角色]quest
[任務id]sq1
[任務標題]磨坊的秘密
[任務簡介]調查磨坊地下的異響
##L2節點2
[名稱]河畔集市
[NPC名]蘇瑾年
[NPC性格]鎮上藥鋪的年輕老闆，長相清秀溫和，永遠帶著讓人放鬆的笑。其實是三年前一夜敗落的雲家大少爺，從不提過去。唯獨對流浪貓毫無抵抗力，後門永遠放著一碟魚乾。
[NPC角色]merchant
##L3節點1
[名稱]古老石碑
[偶遇id]enc1
[偶遇簡介]石碑上的文字突然發光
[偶遇情緒]mysterious

#區域2
[id]darkwood
[中文名]暗影林
[英文名]Darkwood
[地理]mountainous
[河流數]0
[鄰接]windmoor
[主城NPC名]莫老爹
[主城NPC性格]暗影林入口守林小屋的獨居老人，滿臉皺紋但眼神精亮，拄著一根比人還高的木杖。對每個進林子的人都要嘮叨一番「林子裡的規矩」，但說著說著就跑題講起自己當年的冒險故事。
[主城NPC角色]info
##L2節點1
[名稱]獵人小屋
[NPC名]嶽野
[NPC性格]常年獨居山林的獵人，曬得很黑，肩膀很寬，說話聲音低啞像是不常開口。不太懂人情世故，送人東西直接塞過來不說話。背上有道很長的舊傷疤。
[NPC角色]info
[偶遇id]enc2
[偶遇簡介]小屋附近發現可疑腳印
[偶遇情緒]tense

#主線
[id]mq
[標題]封印之謎
[梗概]調查大陸各處的古代封印，阻止黑暗力量復甦
[階段1地點]廢棄磨坊
[階段1簡介]在磨坊地下找到第一塊封印碎片
[階段1解鎖]解鎖暗影林深處
[階段2地點]獵人小屋
[階段2簡介]從獵人處獲得進入林深處的線索
[階段2解鎖]獲得森林地圖

#檔案
[隱藏真相]封印是千年前的大法師為了封鎖自己的黑暗面而設
[NPC秘密:李滄海]他其實是大法師的後裔，知道封印的真相但選擇隱瞞
[NPC秘密:謝長安]他是被封印力量吸引來的，目的不純
[伏筆1]磨坊地下的符文和石碑上的文字是同一種語言
[伏筆2]獵人提到林中有不屬於任何動物的嚎叫
[反轉]謝長安其實想利用玩家開啟封印
[結局]玩家必須選擇是徹底摧毀封印（釋放黑暗面）還是用新方法加固（犧牲某個NPC）

以上只是 2 個區域的示例。要求：
- 共 {{region_count}} 個區域，按 #區域1 #區域2 … 順序編號；[鄰接] 必須對稱（A 鄰接 B 則 B 也鄰接 A），多個用頓號、分隔
- 每個區域 2-4 個 ##L2節點、0-2 個 ##L3節點，節點也順序編號
- 每個節點最多綁 1 個 NPC + 1 個任務或偶遇；不需要的欄位整組省略即可
- 每個區域必須有主城 NPC（[主城NPC名][主城NPC性格][主城NPC角色] 不能省）
- 主線 4-5 個階段，[階段N地點] 寫具體節點名（不是區域名）
- 總共 {{npc_count}} 個 NPC 分佈在不同節點；至少 2 個在 #檔案 裡有隱藏身份（用 [NPC秘密:名字]，名字與 NPC 名完全一致）
- 總共 5-8 個偶遇分佈在不同節點
- [NPC性格] 寫一段有畫面感的人物描寫（5-8 句）
- [地理] 可選：mountainous/plains/canyon/forest/coastal/desert/swamp
- 世界風格基調：{{tone}}
- 主線型別傾向：{{main_quest_type}}
- 難度傾向：{{difficulty}}`;

// ── Tagged-block world parser (replaces fragile JSON; same shape as the old JSON.parse) ──
function parseWorldTaggedFields(block: string): Record<string, string> {
  const fields: Record<string, string> = {};
  let key = "";
  let buf: string[] = [];
  const flush = () => { if (key) fields[key] = buf.join("\n").trim(); key = ""; buf = []; };
  for (const raw of block.split("\n")) {
    const line = raw.replace(/\r$/, "");
    const m = line.match(/^\s*\[([^\]]+)\]\s*(.*)$/);
    if (m) { flush(); key = (m[1] || "").trim(); buf = [m[2] ?? ""]; }
    else if (key) { buf.push(line); }
  }
  flush();
  return fields;
}

function worldIntField(value: string | undefined): number {
  // 認全形數字；小數只取整數部分，不把小數點拿掉接成大數
  const n = Math.trunc(Number(String(value ?? "").normalize("NFKC").match(/-?\d+(?:\.\d+)?/)?.[0]));
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

function worldSplitList(value: string | undefined): string[] {
  return String(value ?? "").split(/[,，、;；\s]+/).map(s => s.trim()).filter(Boolean);
}

function parseWorldNodeBlock(body: string): Record<string, unknown> {
  const f = parseWorldTaggedFields(body);
  const node: Record<string, unknown> = { name: f["名稱"] || f["節點名"] || "" };
  if ((f["NPC名"] || "").trim()) node.npc = { name: f["NPC名"], personality: f["NPC性格"] || "", role: f["NPC角色"] || "info" };
  if ((f["任務標題"] || "").trim()) node.quest = { id: f["任務id"] || f["任務ID"] || "", title: f["任務標題"], brief: f["任務簡介"] || "" };
  if ((f["偶遇簡介"] || "").trim()) node.encounter = { id: f["偶遇id"] || f["偶遇ID"] || "", brief: f["偶遇簡介"], mood: f["偶遇情緒"] || "mysterious" };
  return node;
}

/** 沒寫名字的地點放不上地圖：什麼都沒有的拿掉，已經寫了人物或事件的補一個名字，內容不丟 */
function namedNodes(nodes: Record<string, unknown>[], place: string): Record<string, unknown>[] {
  let unnamed = 0;
  return nodes.flatMap(node => node.name ? [node]
    : node.npc || node.quest || node.encounter ? [{ ...node, name: `${place}角落${++unnamed}` }] : []);
}

function parseWorldRegionBlock(body: string): Record<string, unknown> {
  const subRe = /^##\s*(.+?)\s*$/gm;
  const subs = [...body.matchAll(subRe)];
  const l1Body = subs.length && subs[0].index !== undefined ? body.slice(0, subs[0].index) : body;
  const f = parseWorldTaggedFields(l1Body);
  const region: Record<string, unknown> = {
    id: f["id"] || f["ID"] || "",
    l1_name_cn: f["中文名"] || f["名稱"] || "",
    l1_name_en: f["英文名"] || "",
    geography: f["地理"] || "plains",
    river_count: worldIntField(f["河流數"]),
    adjacent_to: worldSplitList(f["鄰接"]),
    l2_nodes: [] as unknown[],
    l3_nodes: [] as unknown[],
  };
  if ((f["主城NPC名"] || "").trim()) region.l1_npc = { name: f["主城NPC名"], personality: f["主城NPC性格"] || "", role: f["主城NPC角色"] || "info" };
  if ((f["主城任務標題"] || "").trim()) region.l1_quest = { id: f["主城任務id"] || `q_${region.id}`, title: f["主城任務標題"], brief: f["主城任務簡介"] || "" };
  for (let i = 0; i < subs.length; i++) {
    const cur = subs[i];
    if (cur.index === undefined) continue;
    const header = (cur[1] || "").trim();
    const start = cur.index + cur[0].length;
    const end = i + 1 < subs.length && subs[i + 1].index !== undefined ? subs[i + 1].index! : body.length;
    const node = parseWorldNodeBlock(body.slice(start, end));
    if (/L3/i.test(header)) (region.l3_nodes as unknown[]).push(node);
    else (region.l2_nodes as unknown[]).push(node);
  }
  const place = String(region.l1_name_cn);
  region.l2_nodes = namedNodes(region.l2_nodes as Record<string, unknown>[], place);
  region.l3_nodes = namedNodes(region.l3_nodes as Record<string, unknown>[], `${place}野外`);
  return region;
}

/** 區域編號空白或重複時換一個沒人用的，地圖上的路和任務才分得清是哪一區 */
function uniqueRegionIds(regions: Record<string, unknown>[]): void {
  const taken = new Set(regions.map(r => String(r.id)));
  const seen = new Set<string>();
  for (const region of regions) {
    const old = String(region.id);
    if (old && !seen.has(old)) { seen.add(old); continue; }
    let n = 2;
    while (taken.has(`${old || "region"}_${n}`)) n++;
    const id = `${old || "region"}_${n}`;
    taken.add(id);
    seen.add(id);
    region.id = id;
    const quest = region.l1_quest as { id: string } | undefined;
    if (quest?.id === `q_${old}`) quest.id = `q_${id}`;
  }
}

function parseWorldTagged(text: string): Record<string, unknown> {
  const src = text.replace(/```[a-zA-Z]*\s*/g, "").replace(/```/g, "").replace(/\r/g, "")
    // 標題、欄位名被加粗（# **區域1**、**[名稱]**）也認得
    .replace(/^(\s*#+[ \t]*)\*\*(.+?)\*\*[ \t]*$/gm, "$1$2").replace(/^(\s*)\*\*(\[[^\]\n]+\])\*\*/gm, "$1$2").trim();
  const topRe = /^#(?!#)\s*(.+?)\s*$/gm;
  const heads = [...src.matchAll(topRe)];
  const preamble = heads.length && heads[0].index !== undefined ? src.slice(0, heads[0].index) : src;
  const top = parseWorldTaggedFields(preamble);

  const regions: Record<string, unknown>[] = [];
  let mainQuest: Record<string, unknown> = {};
  let dossier: Record<string, unknown> = {};

  for (let i = 0; i < heads.length; i++) {
    const cur = heads[i];
    if (cur.index === undefined) continue;
    const header = (cur[1] || "").trim();
    const start = cur.index + cur[0].length;
    const end = i + 1 < heads.length && heads[i + 1].index !== undefined ? heads[i + 1].index! : src.length;
    const body = src.slice(start, end);
    if (/^區域|^地區/.test(header)) {
      regions.push(parseWorldRegionBlock(body));
    } else if (/^主線/.test(header)) {
      // 階段01 和階段1 是同一段
      const f = Object.fromEntries(Object.entries(parseWorldTaggedFields(body)).map(([k, v]) => [k.replace(/^階段0+(?=\d)/, "階段"), v]));
      const stageIdx = [...new Set(Object.keys(f).map(k => k.match(/^階段(\d+)/)?.[1] ?? "").filter(Boolean))].map(Number).sort((a, b) => a - b);
      const stages = stageIdx.map(n => ({
        location_hint: f[`階段${n}地點`] || "",
        brief: f[`階段${n}簡介`] || "",
        unlock_hint: f[`階段${n}解鎖`] || f[`階段${n}解鎖提示`] || "",
      })).filter(s => s.location_hint || s.brief);
      mainQuest = { id: f["id"] || "mq", title: f["標題"] || "", synopsis: f["梗概"] || f["簡介"] || "", stages };
    } else if (/^檔案|^DM|^密檔/.test(header)) {
      const f = parseWorldTaggedFields(body);
      const npcSecrets: Record<string, string> = {};
      const foreshadowing: string[] = [];
      for (const [k, v] of Object.entries(f)) {
        const secret = k.match(/^NPC秘密[·:：・]\s*(.+)$/);
        if (secret) { if (v.trim()) npcSecrets[secret[1].trim()] = v; continue; }
        if (/^伏筆\d+$/.test(k) && v.trim()) foreshadowing.push(v);
      }
      dossier = {
        hidden_truth: f["隱藏真相"] || "",
        npc_secrets: npcSecrets,
        foreshadowing,
        plot_twist: f["反轉"] || "",
        endgame: f["結局"] || "",
      };
    }
  }

  uniqueRegionIds(regions);

  return {
    world: { name: top["世界名"] || "", lore: top["世界觀"] || top["世界觀設定"] || "" },
    regions,
    main_quest: mainQuest,
    dm_dossier: dossier,
  };
}

export async function generateWorldSkeleton(
  userDescription: string,
  companionDescriptions: string[],
  apiConfig: ApiConfig,
  vars?: Record<string, string>,
  /** 收到的原文（後面拼地圖失敗時，至少看得到、複製得走）；cut＝寫到長度上限就停了 */
  onRaw?: (raw: string, cut: boolean) => void,
): Promise<WorldSkeleton> {
  // Replace {{variables}} in prompt
  let prompt = tidyWorldGen(getActivePrompt("worldGen", DEFAULT_WORLD_GEN_PROMPT));
  if (vars) {
    for (const [key, val] of Object.entries(vars)) {
      prompt = prompt.replace(new RegExp(`\\{\\{${key}\\}\\}`, "g"), () => val);
    }
  }

  const party = companionDescriptions.map(name => name.trim()).filter(Boolean);
  const userMsg = `世界描述：${userDescription}${party.length ? `\n\n同行角色（玩家的隊友，不要寫成NPC）：\n${party.map((d, i) => `${i + 1}. ${d}`).join("\n")}` : ""}`;

  const result = await simpleLLMCall(apiConfig, [
    { role: "system", content: prompt },
    { role: "user", content: withPlainTaiwan(userMsg) },
  ]);

  // Failures carry the raw LLM output so the UI can show it (like the check-phone error card).
  const failWorldGen = (reason: string, raw: string): never => {
    const err = new Error(reason) as Error & { rawOutput?: string };
    err.rawOutput = raw;
    throw err;
  };

  if (!result.content) failWorldGen(result.error || "模型沒有寫出任何內容，請再試一次", "");
  if (result.wasTruncated) console.warn("[WorldGen] Output was truncated");
  const rawOutput = result.content as string;
  onRaw?.(rawOutput, result.wasTruncated === true);

  // Tagged-block format (no JSON quoting/escaping pitfalls, and far fewer output
  // tokens → shorter generation → much less likely to hit a connection timeout).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let parsed: any;
  try {
    parsed = parseWorldTagged(rawOutput);
  } catch (e) {
    console.warn("[WorldGen] parse failed", e);
    failWorldGen("這次寫出來的內容讀不懂，請再試一次", rawOutput);
  }
  if (!Array.isArray(parsed.regions) || parsed.regions.length === 0) {
    failWorldGen("缺少區域資料，請再試一次", rawOutput);
  }

  // Parse rich regions (nodes with NPC/quest/encounter bindings)
  const rawRegions = parsed.regions || [];
  const richRegions: import("./map-types").RichRegion[] = rawRegions.map((r: Record<string, unknown>) => ({
    id: r.id as string,
    l1_name_cn: (r.l1_name_cn || r.name) as string,
    l1_name_en: (r.l1_name_en || "") as string,
    geography: (r.geography || "plains") as "mountainous" | "plains" | "canyon",
    river_count: (r.river_count || 0) as number,
    adjacent_to: (r.adjacent_to || []) as string[],
    l1_npc: r.l1_npc as RichRegion["l1_npc"] || undefined,
    l1_quest: r.l1_quest as RichRegion["l1_quest"] || undefined,
    l2_nodes: ((r.l2_nodes || []) as unknown[]).map((n: unknown) =>
      typeof n === "string" ? { name: n } : (n as import("./map-types").NodeContent)
    ),
    l3_nodes: ((r.l3_nodes || []) as unknown[]).map((n: unknown) =>
      typeof n === "string" ? { name: n } : (n as import("./map-types").NodeContent)
    ),
  }));

  // Extract name-only arrays for map engine
  const mapInput: WorldSkeletonInput = {
    map_settings: parsed.map_settings || parsed.map_input?.map_settings || { header: "", title: "" },
    regions: richRegions.map(r => ({
      id: r.id,
      l1_name_cn: r.l1_name_cn,
      l1_name_en: r.l1_name_en,
      geography: r.geography,
      river_count: r.river_count,
      adjacent_to: r.adjacent_to,
      l2_nodes: r.l2_nodes.map(n => n.name),
      l3_nodes: r.l3_nodes.map(n => n.name),
    })),
  };

  // Extract flat NPC list from all nodes
  const npcs: WorldNPC[] = [];
  let npcIdx = 0;
  for (const r of richRegions) {
    if (r.l1_npc) {
      npcs.push({ id: `npc_${npcIdx++}`, name: r.l1_npc.name, personality: r.l1_npc.personality, locationRegion: r.id, locationNode: r.l1_name_cn, role: r.l1_npc.role as WorldNPC["role"], relatedQuestIds: [] });
    }
    for (const n of [...r.l2_nodes, ...r.l3_nodes]) {
      if (n.npc) {
        const questIds = n.quest ? [n.quest.id] : [];
        npcs.push({ id: `npc_${npcIdx++}`, name: n.npc.name, personality: n.npc.personality, locationRegion: r.id, locationNode: n.name, role: n.npc.role as WorldNPC["role"], relatedQuestIds: questIds });
      }
    }
  }

  // Extract flat side quest list from all nodes
  const sideQuests: QuestLine[] = [];
  for (const r of richRegions) {
    for (const n of [...r.l2_nodes, ...r.l3_nodes]) {
      if (n.quest) {
        sideQuests.push({ id: n.quest.id, title: n.quest.title, type: "side", synopsis: n.quest.brief, triggerRegion: r.id, stages: [{ locationHint: n.name, brief: n.quest.brief }] });
      }
    }
    if (r.l1_quest) {
      sideQuests.push({ id: r.l1_quest.id, title: r.l1_quest.title, type: "side", synopsis: r.l1_quest.brief, triggerRegion: r.id, stages: [{ locationHint: r.l1_name_cn, brief: r.l1_quest.brief }] });
    }
  }

  // Extract flat encounter list from all nodes
  const encounterPool: EncounterSeed[] = [];
  for (const r of richRegions) {
    for (const n of [...r.l2_nodes, ...r.l3_nodes]) {
      if (n.encounter) {
        encounterPool.push({ id: n.encounter.id, brief: n.encounter.brief, mood: (n.encounter.mood || "mysterious") as EncounterSeed["mood"], locationTypes: [r.geography], locationNode: n.name });
      }
    }
  }

  // Main quest
  const mq = parsed.main_quest || {};
  const mainQuest: QuestLine = {
    id: mq.id || "mq",
    title: mq.title || "",
    type: "main",
    synopsis: mq.synopsis || "",
    triggerRegion: mq.trigger_region || richRegions[0]?.id || "",
    stages: (mq.stages || []).map((s: Record<string, string>) => ({
      locationHint: s.location_hint || "",
      brief: s.brief || "",
      unlockHint: s.unlock_hint || "",
    })),
  };

  // DM Dossier
  const dmRaw = parsed.dm_dossier || parsed.dmDossier || {};
  const dmDossier: import("./map-types").DMDossier = {
    hiddenTruth: dmRaw.hidden_truth || dmRaw.hiddenTruth || "",
    npcSecrets: dmRaw.npc_secrets || dmRaw.npcSecrets || {},
    foreshadowing: dmRaw.foreshadowing || [],
    plotTwist: dmRaw.plot_twist || dmRaw.plotTwist || "",
    endgame: dmRaw.endgame || "",
  };

  return {
    world: parsed.world,
    mapInput,
    richRegions,
    mainQuest,
    sideQuests,
    npcs,
    encounterPool,
    partyStats: {},
    dmDossier,
  };
}

// ═══════════════════════════════════════
// 2. Split Event System: DM + Character Reactions (separate LLM calls)
// ═══════════════════════════════════════

// ── 2a. DM Scene — generates narration + NPC lines + choices (DM knows secrets) ──

export const DEFAULT_DM_SCENE_PROMPT = `你是RPG世界的DM。你控制旁白和NPC，不替隊伍成員說話。平等對待所有隊員，旁白裡所有成員都用名字稱呼。所有文字一律用台灣繁體中文。

職責：描述場景、扮演NPC、推進劇情、埋伏筆、給玩家選項。

【人稱規則·重要】
- 使用者也是隊伍成員之一，旁白必須用 {{user}} 稱呼使用者，不要用"你"或"你們"指代使用者。
- narration、choices.label、journal、world_events 這些會展示或傳給角色AI的文本，都必須使用 {{user}}。
- npc_lines.text 是NPC說出口的話：第一次見面的NPC不會知道隊員的名字，用"客人"、"旅人"、"你們"這類稱呼；認識之後才叫名字。
- stat_check.who 和 move_to 物件鍵如果指向使用者，也使用 {{user}}。
- 需要指代全隊時，寫"隊伍"、"眾人"或列出名字，不要寫"你們"。

【敘事節奏·最重要】
你是故事的導演，不只是場景描述器。你必須有意識地推進主線劇情，讓故事走向結局：
- 看[進展]判斷當前處於哪個階段：
  · 前期（1-2階段）：鋪墊世界觀，介紹關鍵NPC；整個前期只給一個線索（從密檔的伏筆中選），禁止指名是誰
  · 中期（3階段左右）：衝突升級，線索一次給一個；密檔的反轉在最後一個主線階段前，禁止說出或暗示是誰
  · 後期（最後1-2階段）：收束劇情，重要抉擇，營造緊迫感；到最後一個主線階段才觸發密檔的反轉，走向密檔的結局
- 每個場景都要有新的事發生，禁止原地打轉：新的麻煩、新的人或地點、NPC關係變化、行動帶來的後果、一個新線索，擇一就好，不必每次都給線索
- 選項設計要引導劇情前進：至少一個選項與主線相關，讓玩家有理由去探索下一個關鍵地點
- 不要讓玩家在同一個地方原地轉圈——如果當前地點的事件已經處理完，暗示他們該去哪裡
- advance=true表示當前主線階段完成，請在關鍵劇情節點（獲得重要物品/擊敗關鍵敵人/揭示重大真相）時設為true

【NPC扮演】
- NPC有自己的性格和秘密（見密檔），對話要體現性格
- 有秘密的NPC：初期正常表現，中期可以有說不清楚的地方；跟密檔反轉有關的秘密，最後一個主線階段前禁止暴露
- NPC之間也有關係和衝突，利用這些製造戲劇張力

【位置更新】如果劇情中隊伍移動到了新地點，move_to必須填寫目的地節點名（從地圖節點中選）。不填則位置不變。

【屬性檢定】選項可以帶stat_check，系統會抽一個人擲D100（≤屬性值=成功），你在下一輪根據成敗描述結果。
- 指定誰擲：stat_check裡加who欄位（只能填隊伍成員的名字），如{"stat":"cha","who":"{{user}}"}——用於只適合特定人的行動
- 不指定who：系統隨機抽一個人擲——此時選項描述必須是全隊通用的（如"小心前進"），不能寫只適合某個人的行動（如"保持名媛姿態"）

【旁白排版】
- narration 必須按自然段分段書寫。場景變化、人物動作、氣氛描寫、結果揭示之間要換段。
- 在 narration 字串內部使用 \\n\\n 表示空行換段，不要把整段旁白擠成一整塊。

【完結判定】當你覺得故事已經完美收束時，設ending:true。不要在劇情高潮時突然結束，要讓故事自然落幕。

只輸出JSON：
{"narration":"雨水沿著屋簷滴落，青石板路泛著冷光。\\n\\n酒館門口的風鈴輕輕晃動，像是在提醒來客這裡並不太平。\\n\\n櫃檯後的老闆抬起頭，看了隊伍一眼。","npc_lines":[{"speaker":"NPC名","text":"台詞"}],"situation":"角色們看到的（傳給角色AI）","choices":[{"label":"保持警惕前進","stat_check":{"stat":"per"}},{"label":"{{user}}優雅地與貴族周旋","stat_check":{"stat":"cha","who":"{{user}}"}},{"label":"用鑰匙開門","requires":"古老鑰匙"},{"label":"直接離開"}],"journal":"這輪日誌","gained":["獲得的物品"],"lost":["使用/失去的物品"],"advance":false,"ending":false,"move_to":"如果移動了則填目的地節點名，否則留空","world_events":["此刻世界各處正在發生的事件，每條包含地點和事件描述，3-5條"]}`;

export type DMSceneResult = {
  narration: string;
  npcLines: { speaker: string; text: string }[];
  situation: string;
  choices: { label: string; statCheck?: { stat: string; who?: string }; requires?: string }[];
  journal: string;
  gained: string[];
  lost: string[];
  advance: boolean;
  moveTo: string | Record<string, string>;
  worldEvents: string[];
  ending?: boolean;
};

export type DMContext = {
  worldLore: string;
  currentLocation: string;
  eventType: string;
  eventBrief: string;
  npcName?: string;
  npcPersonality?: string;
  npcSecret?: string;
  companionNames: string[];
  /** 和 companionNames 同順序；同名的角色卡靠編號分 */
  companionIds?: string[];
  playerName?: string;
  recentJournal: string[];
  keyChoices: string[];
  gameTime: string;
  dmDossier?: import("./map-types").DMDossier;
  director?: import("./map-types").StoryDirector;
  mainQuestSynopsis?: string;
  mainQuestStages?: { brief: string; result?: string }[];
  previousDialogue?: string;
  // Full world data (organized by region → node)
  richRegions?: import("./map-types").RichRegion[];
  sideQuestStatus?: Record<string, string>;
  mainQuestNodeMap?: Record<number, string>;
  // Current party status (so DM can design choices based on it)
  partyStatus?: {
    hp: number;
    maxHp: number;
    items: string[];
    playerStats?: import("./map-types").CharStats;
    companions: { name: string; affinity: number; stats: import("./map-types").CharStats; status: string }[];
  };
  declarations?: import("./map-types").Declaration[];
  pacing?: "relaxed" | "normal" | "fast";
  /** 寫法代號 */
  style?: string;
};

/** 角色卡刪掉的同伴，畫面上叫這個；他還在存檔裡，救回來就照原樣 */
export const GONE_COMPANION = "已不在的角色";

/** 這裡在場、卡也還在的同伴：旁白的名單和這一輪只算他們，存檔不動 */
export function companionsHere(save: GameSave, nameOf: (id: string) => string): CharacterAgent[] {
  return save.agents.filter(agent => agent.currentNodeId === save.currentNodeId && nameOf(agent.characterId) !== GONE_COMPANION);
}

/** 從存檔重建結局要用的世界設定：重開後補寫，也拿得到當場結稿那一份主線、密檔和成員 */
export function rebuildEndingContext(
  save: GameSave,
  skeleton: import("./map-types").WorldSkeleton,
  names: { nameOf: (id: string) => string; playerName: string; currentLocation: string; previousDialogue?: string },
): DMContext {
  const { stages, synopsis } = skeleton.mainQuest;
  const here = companionsHere(save, names.nameOf);
  const finished = new Set(save.agents.flatMap(agent => agent.completedSideQuests));
  return {
    worldLore: skeleton.world.lore,
    currentLocation: names.currentLocation,
    eventType: "main_quest",
    eventBrief: stages[stages.length - 1]?.brief ?? synopsis,
    companionNames: here.map(agent => names.nameOf(agent.characterId)),
    companionIds: here.map(agent => agent.characterId),
    playerName: names.playerName,
    recentJournal: save.journal.map(entry => entry.text),
    keyChoices: save.keyChoices,
    gameTime: formatGameTime(save.gameDay, save.gameTime),
    dmDossier: skeleton.dmDossier,
    director: save.director,
    mainQuestSynopsis: synopsis,
    mainQuestStages: stages.map((stage, i) => ({ brief: stage.brief, result: save.director.mainArc.stageResults.find(done => done.stage === i)?.outcome })),
    richRegions: skeleton.richRegions,
    sideQuestStatus: Object.fromEntries(skeleton.sideQuests.map(quest => [quest.id, finished.has(quest.id) ? "已完成" : "未觸發"])),
    mainQuestNodeMap: Object.fromEntries(stages.map((stage, i) => [i, stage.locationHint])),
    previousDialogue: names.previousDialogue,
    partyStatus: {
      hp: save.hp,
      maxHp: save.maxHp,
      items: save.director.keyItems,
      playerStats: save.playerStats,
      companions: here.map(agent => ({ name: names.nameOf(agent.characterId), affinity: agent.affinity, stats: agent.stats, status: "" })),
    },
    pacing: save.pacing,
    style: save.style,
  };
}

/** Truncate an array of strings from the oldest, keeping newest within token budget */
function truncateByTokenBudget(items: string[], budget: number): string[] {
  if (budget <= 0) return items;
  let total = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    total += estimateTokens(items[i]) + 2;
    if (total > budget) return items.slice(i + 1);
  }
  return items;
}

/**
 * 旁白與 NPC 寫過的描述不再寫。對話歷史一行一則：她和隊員說的話、宣言、擲骰結果都不算。
 * 往哪裡走照她選的，這裡只管用詞。
 */
function dmUsedNote(ctx: DMContext): string {
  const player = dmPlayerName(ctx);
  const party = [player, ...ctx.companionNames];
  const lines = (ctx.previousDialogue ?? "").split("\n").map(line => line.trim())
    .filter(line => line.length >= 12 && !/D100\s*=/.test(line) && !party.some(name => line.startsWith(name)));
  const used = usedPhrasesNote({ texts: lines.slice(-200), names: { char: "", user: player }, others: [...ctx.companionNames, ctx.npcName ?? "", ...(ctx.director?.keyNpcsMet ?? [])] });
  return used ? `\n# 旁白用詞\n${used}\n只管 narration 和 npc_lines 的文字；道具名、地名、任務名、選項與數值照常寫。` : "";
}

/** 擲骰、扣血、選項格式：寫結局用不到，只在開場與裁定送 */
function dmRulesBlock(ctx: DMContext): string {
  const mate = ctx.companionNames[0];
  return `# 規則
屬性：力量str/體質con/敏捷dex/智力int/感知per/魅力cha/運氣lck（1-100）。屬性成長由系統自動處理，DM不要在gained裡加屬性。
HP：生命值。DM根據劇情在lost裡扣HP，格式"HP-15"（玩家）${mate ? `或"${mate}:HP-10"（角色）` : ""}。
屬性扣減：受傷扣體質、驚嚇扣感知等，格式如"體質-5"${mate ? `或"${mate}:力量-3"` : ""}。

擲骰判定結果（系統自動判定，DM必須嚴格遵守）：
- 大成功：任務超額完成，獲得額外獎勵或意外發現
- 困難成功：任務勉強完成，可能有小代價
- 成功：任務正常完成
- 失敗：任務未完成，可能受傷扣HP、丟失物品、暴露位置
- 大失敗：嚴重後果——重傷（扣大量HP）、物品損壞、觸發危險
【重要】屬性檢定時，系統會隨機選隊伍中一個人擲骰，結果代表整個隊伍的判定。根據擲骰結果（成功/失敗/大成功/大失敗）描述該行動對所有人的影響。

選項設計：
- 屬性判定：stat_check，如{"stat":"dex"}
- 物品要求：requires，如{"label":"用鑰匙開門","requires":"古老鑰匙"}
journal欄位：用第三人稱記錄（用 {{user}} 而不是"我"或"你"）。
`;
}

/** 寫結局要照玩家真的做過的選擇：帶最近幾個 */
function endingChoices(ctx: DMContext): string {
  const choices = (ctx.keyChoices ?? []).filter(Boolean).slice(-20);
  return choices.length ? `玩家做過的選擇：${choices.join("；")}\n` : "";
}

/** 主持人看不到角色卡：每個同伴帶一小段（優先用簡介），不然會叫他去認自己身上的東西。能不能見面那類句子不帶，冒險裡一律見得到。 */
const COMPANION_BRIEF_MAX = 120;
/** 只認「能不能見面、只能隔著手機」的說法；光是提到手機、訊息（職業、習慣）照帶 */
function meetingLimitRe(playerName?: string): RegExp {
  const name = playerName?.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const other = `(?:她|他|妳|你|對方|使用者|兩人|彼此${name ? `|${name}` : ""})`;
  // 手機行、手機公司、維修手機這類是在講工作或東西
  const device = "(?:手機|螢幕|訊息|簡訊|私訊|通訊軟體|聊天軟體|聊天室|聊天視窗|對話框)(?![行店廠館鋪殼膜架]|公司|維修|配件|遊戲|保護)";
  const channel = "(?:唯一|僅有)的?(?:窗口|管道|方式|聯繫|聯絡|途徑|橋樑|通道|媒介|連結|交集|接觸)";
  const gap = "[^，,；;]";
  return new RegExp([
    "見面|見過面|見不到|見得到|碰不到|跨世界|另一個世界|不同世界|時空|隔著",
    // 人在另一頭、在裡面
    "(?:手機|螢幕|訊息)的?(?:那頭|那端|另一[頭端邊側]|彼端)",
    `(?:存在|活|住|困|棲身|待|生活|出現)(?:在|於)${gap}{0,6}?${device}`,
    `${device}[裡裏內中]的(?:他|她|你|人|戀人|男友|女友|角色|AI|存在)`,
    `${other}(?:只|就)?在${gap}{0,3}?(?:手機|螢幕)[裡裏內](?=$|[。！？，]|陪|等)`,
    // 只剩這一條路
    `${device}.{0,10}${channel}`,
    `${channel}.{0,8}${device}`,
    `(?:只能用|僅能用|(?:只|僅)(?:能|會)?(?:靠|在|透過|通過|藉由)|只能|僅能|僅限|只限|只有(?:在|透過|通過))(?:著)?(?:一[支部台])?(?:她的|你的|妳的|對方的)?${device}`,
    // 關係是隔著裝置維持的
    `(?:靠|用|透過|通過|藉由|藉著|以|在)${gap}{0,4}?${device}${gap}{0,6}?(?:(?:跟|和|與|同|陪著?|關心|照顧|安慰|喜歡上?|愛上|找到)${other}|交往|戀愛|相愛|相戀|相處|認識|維繫|陪伴)`,
    "(?:透過|通過)螢幕.{0,8}(?:看|望|陪|守)",
    `${device}${gap}{0,8}?(?:聯絡|聯繫|交流|相處|認識|往來|對話|戀愛|相戀|交往|陪伴)`,
  ].join("|"));
}
/** 隊友被她叫停的事，旁白和選項也不提；同名又沒帶編號的認不出是誰，就不帶 */
function partyRested(ctx: DMContext): string {
  const all = loadCharacters();
  const party = ctx.companionNames.flatMap((name, i) => {
    const id = ctx.companionIds?.[i], same = id ? all.filter(c => c.id === id) : all.filter(c => c.name === name);
    return same.length === 1 ? [{ id: same[0].id, name }] : [];
  });
  return party.length ? restedBlock(party, dmPlayerName(ctx), (ctx.declarations ?? []).filter(d => d.speaker === ctx.playerName).map(d => d.speech)) : "";
}

function companionBriefs(ctx: DMContext): string {
  if (!ctx.companionNames.length) return "";
  const characters = loadCharacters();
  const limit = meetingLimitRe(ctx.playerName);
  return ctx.companionNames.flatMap((name, i) => {
    const id = ctx.companionIds?.[i];
    // 沒帶編號又有同名的卡：認不出是哪一張，寧可不寫簡介
    const same = id ? characters.filter(c => c.id === id) : characters.filter(c => c.name === name);
    const card = same.length === 1 ? same[0] : undefined;
    const full = card ? fillCardNames(card.briefPersona?.trim() || [card.persona, card.personality].filter(Boolean).join("\n"), name, ctx.playerName) : "";
    const parts = (full.match(/[^。！？\n]+[。！？]?/g) ?? []).map(part => part.replace(/【[^】]*】/g, "").trim())
      .filter(part => part && !limit.test(part));
    let brief = "";
    for (const part of parts) {
      if ((brief + part).length > COMPANION_BRIEF_MAX) break;
      brief += /[。！？]$/.test(part) ? part : `${part}；`;
    }
    brief = (brief || (parts[0] ?? "").slice(0, COMPANION_BRIEF_MAX)).replace(/；$/, "");
    return brief ? [`\n- ${name}：${brief}`] : [];
  }).join("");
}

function buildDMUserMsg(ctx: DMContext, ending = false): string {
  const dm = ctx.dmDossier;
  const dir = ctx.director;
  const sqStatus = ctx.sideQuestStatus || {};
  const mqNodeMap = ctx.mainQuestNodeMap || {};
  const tokenConfig = loadDMTokenConfig();

  // Build map section: region → nodes with content
  let mapBlock = "";
  if (ctx.richRegions) {
    const lines: string[] = [];
    for (const r of ctx.richRegions) {
      lines.push(`\n## ${r.l1_name_cn}（${r.geography}）`);
      // L1 content
      const l1Parts: string[] = [];
      if (r.l1_npc) l1Parts.push(`NPC:${r.l1_npc.name}(${r.l1_npc.personality})`);
      if (r.l1_quest) l1Parts.push(`支線「${r.l1_quest.title}」[${sqStatus[r.l1_quest.id] || "未觸發"}]`);
      // Check if main quest stage is here
      for (const [stageIdx, nodeName] of Object.entries(mqNodeMap)) {
        if (nodeName === r.l1_name_cn) l1Parts.push(`主線第${Number(stageIdx) + 1}階段`);
      }
      if (l1Parts.length) lines.push(`- ${r.l1_name_cn}: ${l1Parts.join(" | ")}`);

      // L2 nodes
      for (const n of r.l2_nodes) {
        const parts: string[] = [];
        if (n.npc) parts.push(`NPC:${n.npc.name}(${n.npc.personality})`);
        if (n.quest) parts.push(`支線「${n.quest.title}」[${sqStatus[n.quest.id] || "未觸發"}]—${n.quest.brief}`);
        if (n.encounter) parts.push(`偶遇:${n.encounter.brief}(${n.encounter.mood})`);
        for (const [stageIdx, nodeName] of Object.entries(mqNodeMap)) {
          if (nodeName === n.name) parts.push(`主線第${Number(stageIdx) + 1}階段`);
        }
        lines.push(`- [L2]${n.name}: ${parts.join(" | ") || "無"}`);
      }
      // L3 nodes
      for (const n of r.l3_nodes) {
        const parts: string[] = [];
        if (n.npc) parts.push(`NPC:${n.npc.name}(${n.npc.personality})`);
        if (n.quest) parts.push(`支線「${n.quest.title}」[${sqStatus[n.quest.id] || "未觸發"}]`);
        if (n.encounter) parts.push(`偶遇:${n.encounter.brief}(${n.encounter.mood})`);
        for (const [stageIdx, nodeName] of Object.entries(mqNodeMap)) {
          if (nodeName === n.name) parts.push(`主線第${Number(stageIdx) + 1}階段`);
        }
        if (parts.length) lines.push(`- [L3]${n.name}: ${parts.join(" | ")}`);
      }
    }
    mapBlock = lines.join("\n");
  }

  // DM secrets
  const dmBlock = dm ? `\n[密檔]
真相：${dm.hiddenTruth}
${ctx.npcSecret ? `當前NPC秘密：${ctx.npcSecret}` : ""}
NPC秘密：${Object.entries(dm.npcSecrets).map(([k, v]) => `${k}→${v}`).join("；")}
伏筆：${dm.foreshadowing.filter(f => !dir?.plantedClues.includes(f)).join("、") || "無"}
反轉：${dm.plotTwist}
結局：${dm.endgame}` : "";

  // Story progress + narrative phase
  const totalStages = (ctx.mainQuestStages || []).length || 5;
  // 全部完成後進度會停在最後一階段之後
  const currentStageNum = dir ? Math.min(dir.mainArc.currentStage + 1, totalStages) : 1;
  const narrativePhase = currentStageNum >= totalStages ? "最後一個主線階段（反轉+走向結局）" : currentStageNum <= Math.ceil(totalStages * 0.4) ? "前期（鋪墊）" : currentStageNum <= Math.ceil(totalStages * 0.7) ? "中期（衝突升級）" : "後期（收束）";
  const journalCount = ctx.recentJournal.length;
  const completedStages = dir ? dir.mainArc.stageResults.length : 0;
  const roundsThisStage = completedStages > 0 ? Math.max(0, journalCount - Math.floor(journalCount * completedStages / Math.max(totalStages, 1))) : journalCount;
  const dirBlock = dir ? `\n[進展]
主線第${currentStageNum}階段（共${totalStages}階段）· 敘事階段：${narrativePhase} · 當前階段已進行約${roundsThisStage}輪
已完成：${dir.mainArc.stageResults.map(r => `${r.stage + 1}→${r.outcome}`).join("；") || "無"}
物品：${dir.keyItems.join("、") || "無"}
遇過NPC：${dir.keyNpcsMet.join("、") || "無"}
世界變化：${dir.worldChanges.join("、") || "無"}
已埋伏筆：${dir.plantedClues.join("、") || "無"}` : "";

  // Main quest stages
  const questBlock = ctx.mainQuestSynopsis ? `\n[主線「${ctx.mainQuestSynopsis}」]
${(ctx.mainQuestStages || []).map((s, i) => {
    const marker = s.result ? "✅" : (dir && i === dir.mainArc.currentStage ? "←當前" : "");
    return `${i + 1}. [${(ctx.mainQuestNodeMap || {})[i] || "?"}] ${s.brief}${s.result ? `→${s.result}` : ""} ${marker}`;
  }).join("\n")}` : "";

  const pacingHint = ctx.pacing === "relaxed" ? "\n敘事節奏：悠閒（多展開日常互動、支線、角色關係，不急著推主線。每個主線階段至少經過16-20輪互動後才設advance=true，充分展開劇情和角色關係再推進）"
    : ctx.pacing === "fast" ? "\n敘事節奏：緊湊（積極推進主線，每個場景都往前趕。每個主線階段經過5-6輪互動就可以advance=true）"
    : "\n敘事節奏：適中（每個主線階段經過10-12輪互動後再設advance=true，平衡推進和探索）";

  return `# 世界：${ctx.worldLore}
${mapBlock}
${dmBlock}${dirBlock}${questBlock}${ending ? "" : pacingHint}

# 當前場景
地點：${ctx.currentLocation} · ${ctx.gameTime}
事件：${ctx.eventType} — ${ctx.eventBrief}
${ctx.npcName ? `NPC：${ctx.npcName}（${ctx.npcPersonality}）` : ""}
隊伍成員：${["{{user}}", ...ctx.companionNames].join("、")}${companionBriefs(ctx)}
（{{user}}是使用者。除了NPC說出口的話，指代使用者都必須寫"{{user}}"，不要寫"你"或"你們"；其餘成員也用名字。不替任何成員說話。需要指代全隊時寫"隊伍"或"眾人"。）
${ADVENTURE_DM_MEET_LINE}
${STORY_HABIT_LINE}

# 隊伍狀態
${ctx.partyStatus ? `HP：${ctx.partyStatus.hp}/${ctx.partyStatus.maxHp}
物品欄：${ctx.partyStatus.items.join("、") || "空"}
玩家屬性：${ctx.partyStatus.playerStats ? formatStats(ctx.partyStatus.playerStats) : "?"}
${ctx.partyStatus.companions.map(c => `${c.name}：好感${c.affinity} ${formatStats(c.stats)}${c.status ? ` [${c.status}]` : ""}`).join("；")}` : "無資料"}

${ending ? endingChoices(ctx) : dmRulesBlock(ctx)}日誌：${truncateByTokenBudget(ctx.recentJournal, tokenConfig.journalTokenBudget).join("；")}
${ctx.previousDialogue ? `\n對話歷史：\n${truncateByTokenBudget(ctx.previousDialogue.split("\n"), tokenConfig.dialogueTokenBudget).join("\n")}` : ""}
${ctx.declarations?.length ? `\n# 本輪宣告\n${ctx.declarations.map(d => [`${d.speaker}：`, d.speech ? `  說：「${d.speech}」` : "", d.action ? `  做：${d.action}` : ""].filter(Boolean).join("\n")).join("\n\n")}` : ""}${dmUsedNote(ctx)}`;
}

/** 故事裡只說白話的原因；模型名稱、finish 這些留在除錯記錄 */
export function emptyReason(error?: string): string {
  const plain = error && !/finishReason|model=|provider=/i.test(error) ? error.replace(/[。.\s]+$/, "") : "這一輪沒有收到內容";
  return /再試|重試/.test(plain) ? plain : `${plain}，再試一次。`;
}

/** 內建文風夾在主持人提示詞裡：最常犯的幾條放到最後再點一次，台灣用語那段照舊收尾 */
function anchorLast<T extends { content: string }>([system, user]: T[]): T[] {
  return [system, { ...user, content: toneAfter([user.content, proseAnchor(system.content)].filter(Boolean).join("\n\n")) }];
}

export async function dmScene(ctx: DMContext, apiConfig: ApiConfig): Promise<DMSceneResult> {
  const dmLog = dmLogger();
  const { system: scenePrompt, user: userMsg } = tidyDungeonMaster(getActivePrompt("scene", DEFAULT_DM_SCENE_PROMPT), buildDMUserMsg(ctx));
  const playerName = dmPlayerName(ctx);
  const messages = anchorLast([
    { role: "system", content: `${renderUserNameMacro(scenePrompt, playerName)}\n\n${[PLAIN_TALK_RULE, partyRested(ctx), titledProse(withBodyNumbers(houseProse("base"))), appStyleRule("adventure", appStyle("adventure", ctx.style))].filter(Boolean).join("\n\n")}` },
    { role: "user", content: renderUserNameMacro(userMsg, playerName) },
  ]);
  dmLog("DM場景·傳送", formatDebugMessages(messages, apiConfig));

  const result = await simpleLLMCall(apiConfig, messages, { temperature: 0.8 });

  dmLog("DM場景·返回", result.content ? `[${result.content.length}字] ${result.content}` : `[空] model=${apiConfig.defaultModel} error=${result.error} finish=${result.finishReason} truncated=${result.wasTruncated}`);

  if (!result.content) {
    throw new Error(emptyReason(result.error));
  }

  try {
    return parseDmScene(result.content, result.wasTruncated);
  } catch (e) {
    console.error("[DM] JSON parse failed. Raw:", result.content.slice(0, 500));
    // 原文在除錯記錄裡；畫面上只說結果，不把程式碼倒出來
    throw new Error("這一輪的回覆格式不對，讀不出來，再試一次。");
  }
}

// ── 2b. Character Reaction — uses full preset system (character card + worldbook + memory) ──

export type CharacterReaction = {
  speaker: string;
  text: string;           // 角色的臺詞/反應
  emotion: string;
  action?: string;        // 角色決定做什麼（選了哪個選項或自由行動）
};

export async function characterReact(
  characterId: string,
  situation: string,
  previousDialogue: string,
  _apiConfigFallback: ApiConfig,
  options?: {
    userChoice?: string;           // 使用者剛做的選擇
    availableChoices?: string[];   // DM 給出的選項列表
  },
): Promise<CharacterReaction> {
  const allChars = loadCharacters();
  const character = allChars.find(c => c.id === characterId);
  if (!character) return { speaker: characterId, text: "……", emotion: "neutral" };

  try {
    const bindings = loadBindingConfig();
    const slot = resolveBinding(bindings, characterId, "adventure");
    const allPresets = loadPresets();
    const preset = slot.presetId ? allPresets.find(p => p.id === slot.presetId) ?? allPresets.find(p => p.builtIn) ?? null : allPresets.find(p => p.builtIn) ?? null;
    const allWorldBooks = loadWorldBooks();
    const worldBooks = (slot.worldBookIds || []).map(id => allWorldBooks.find(w => w.id === id)).filter(Boolean) as typeof allWorldBooks;
    const allRegexes = loadRegexes();
    const regexes = (slot.regexIds || []).map(id => allRegexes.find(r => r.id === id)).filter(Boolean) as typeof allRegexes;
    const userIdentity = resolveUserIdentity(characterId, "adventure");
    const apiConfigs = loadApiConfigs();
    const apiConfig = slot.apiConfigId ? apiConfigs.find(c => c.id === slot.apiConfigId) ?? _apiConfigFallback : _apiConfigFallback;
    const adventureConfig = loadAdventureInteractionConfig();

    // Build context for the character
    let historyContent = `[冒險夢境·當前場景]\n${situation}`;
    if (previousDialogue) historyContent += `\n\n${previousDialogue}`;
    if (options?.userChoice) historyContent += `\n\n{{user}}選擇了：「${options.userChoice}」`;
    if (options?.availableChoices?.length) {
      historyContent += `\n\n你也可以從以下選項中選擇，或者做別的事：\n${options.availableChoices.map((c, i) => `${i + 1}. ${c}`).join("\n")}`;
    }
    historyContent += `\n\n請以你的身份：1)對當前情況說點什麼 2)決定你要做什麼（可以選選項、做別的事、或跟隨{{user}}的選擇）`;

    const history = [{ id: "adv_scene", sessionId: "", role: "user" as const, content: historyContent, status: "sent" as const, createdAt: new Date().toISOString() }];

    const llmMessages = assemblePromptPayload({
      // 一起玩的故事：本體角色也照故事寫，不套「不寫動作、不能見面」那幾句
      imaginative: true,
      storyMeet: "adventure",
      character, history, preset, worldBooks, regexes, userIdentity, appId: "adventure",
      // 這一則是場景說明，不是她打的字；她選了什麼才算
      hers: options?.userChoice ? [options.userChoice] : [],
      chatBilingualInstruction: buildAdventureCharacterBilingualInstruction(
        adventureConfig.bilingualTranslationEnabled === true,
        adventureConfig.bilingualTranslationPrompt,
      ),
    });

    tidyCompanionMessages(llmMessages, { char: character.name, user: userIdentity?.name || "使用者" });
    const rawOutput = await sendLLMRequest(apiConfig, preset, llmMessages, regexes, { characterName: character.name }, {
      appId: "adventure",
      appTags: ["adventure"],
    });

    if (!rawOutput) return { speaker: character.name, text: "……", emotion: "neutral" };

    // Try JSON parse first, fallback to plain text
    try {
      const p = parseCompanionReply(rawOutput);
      if (!p) throw new Error("不是 JSON");
      return { speaker: character.name, text: String(p.text || "……"), emotion: String(p.emotion || "neutral"), action: p.action ? String(p.action) : undefined };
    } catch {
      // If not JSON, use raw text as dialogue
      return { speaker: character.name, text: unwrapModelFence(rawOutput).slice(0, 300), emotion: "neutral" };
    }
  } catch (e) {
    console.warn("[characterReact] Error:", e);
    return { speaker: character.name, text: "……", emotion: "neutral" };
  }
}

// ── 2c. Assemble full scene from DM + character reactions ──

/** DM-only call — returns scene without character reactions */
export async function expandEvent(
  ctx: DMContext,
  _companionIds: string[],  // kept for API compat, not used here
  apiConfig: ApiConfig,
): Promise<EventScene & { gained?: string[]; lost?: string[]; npcsInvolved?: string[]; dmSituation?: string; moveTo?: string | Record<string, string>;  worldEvents?: string[]; ending?: boolean }> {
  const dm = await dmScene(ctx, apiConfig);

  // Build dialogues from DM only (narrator + NPC)
  const dialogues: EventScene["dialogues"] = [];
  if (dm.narration) dialogues.push({ speaker: "narrator", text: dm.narration, emotion: "neutral" });
  for (const npc of dm.npcLines) dialogues.push({ ...npc, emotion: "neutral" });

  const npcsInvolved = dm.npcLines.map(n => n.speaker);

  return {
    background: "",
    dialogues,
    choices: dm.choices.map(c => ({
      label: c.label,
      ...(c.statCheck ? { statCheck: { stat: c.statCheck.stat as import("./map-types").StatKey, ...(c.statCheck.who ? { who: c.statCheck.who as string } : {}) } } : {}),
      ...(c.requires ? { requires: c.requires } : {}),
    })),
    affinityDelta: {},
    journalEntry: dm.journal,
    unlocks: [],
    advanceMainQuest: dm.advance,
    completeSideQuest: undefined,
    gained: dm.gained,
    lost: dm.lost,
    npcsInvolved,
    dmSituation: dm.situation,
    moveTo: dm.moveTo,
    worldEvents: dm.worldEvents,
    ending: dm.ending,
  };
}

/** Trigger character reactions separately (call after DM scene is displayed) */
export async function triggerCharacterReactions(
  companionIds: string[],
  situation: string,
  previousDialogue: string,
  apiConfig: ApiConfig,
): Promise<{ speaker: string; text: string; emotion: string }[]> {
  return Promise.all(
    companionIds.map(cid => characterReact(cid, situation, previousDialogue, apiConfig))
  );
}

// ── 2d. Continue after player choice ──

export async function continueEvent(
  ctx: DMContext,
  choiceLabel: string,
  companionIds: string[],
  apiConfig: ApiConfig,
): Promise<EventScene & { gained?: string[]; lost?: string[]; npcsInvolved?: string[]; moveTo?: string | Record<string, string>;  worldEvents?: string[] }> {
  const continueCtx: DMContext = {
    ...ctx,
    previousDialogue: `${ctx.previousDialogue || ""}\n玩家選擇了：「${choiceLabel}」`,
  };
  return expandEvent(continueCtx, companionIds, apiConfig);
}

// ── 2e. Companion Declaration (Collect-Resolve-Narrate loop) ──

export async function companionDeclare(
  characterId: string,
  _apiConfigFallback: ApiConfig,
  streamLog?: import("./map-types").StreamMessage[],
  overrideUserIdentity?: import("../components/settings/user-identity").UserIdentity | null,
  overrideAffinity?: number,
  options?: { instruction?: string },
): Promise<Declaration> {
  const dmLog = dmLogger();
  const allChars = loadCharacters();
  const character = allChars.find(c => c.id === characterId);
  // 不標 failed：刪掉的角色重試也回不來，標了這一輪會一直過不去
  if (!character) return goneDeclaration(characterId);

  try {
    const { apiConfig, preset, regexes, llmMessages } = await buildCompanionDeclarePromptPayload(
      characterId,
      _apiConfigFallback,
      streamLog,
      overrideUserIdentity,
      overrideAffinity,
      options,
    );

    // Debug: log the full prompt sent to character
    dmLog(`角色·${character.name}·傳送`, llmMessages.map((m, i) => `[${i}] ${m.role}: ${typeof m.content === "string" ? m.content : "(multipart)"}`).join("\n\n"));

    const rawOutput = await sendLLMRequest(apiConfig, preset, llmMessages, regexes, { characterName: character.name }, {
      appId: "adventure",
      appTags: ["adventure"],
    });

    dmLog(`角色·${character.name}·返回`, rawOutput || "(空)");
    // 等回覆的時候角色被刪了：遲到的台詞和好感都不要
    if (isCharacterGone(characterId)) return goneDeclaration(character.name);

    if (!rawOutput) return { speaker: character.name, speech: "……", action: "沉默不動", emotion: "neutral", failed: true, failReason: "模型回了空白" };

    try {
      const p = parseCompanionReply(rawOutput);
      if (!p) throw new Error("不是 JSON");
      const speech = spokenText(p.speech) || spokenText(p.text);
      const action = typeof p.action === "string" && p.action.trim() ? p.action : "";
      return {
        // 沒台詞也沒動作不算回成（呼叫端看到 failed 就不會採用其他欄位）
        ...(speech || action ? {} : EMPTY_REPLY),
        speaker: character.name,
        speech: speech || "……",
        action: action || "跟隨隊伍",
        emotion: typeof p.emotion === "string" && p.emotion ? p.emotion : "neutral",
        affinityDelta: Number.isFinite(Number(p.affinity)) ? Math.max(-3, Math.min(3, Math.round(Number(p.affinity)))) : 0,
      };
    } catch {
      // Fallback: parse RP-style "(動作)臺詞" or "*動作*臺詞" format
      // 太長時停在句尾，不切在半句
      const plain = unwrapModelFence(rawOutput);
      const head = clipText(plain, 1500);
      const end = Math.max(...["。", "！", "？", "」", "\n"].map(mark => head.lastIndexOf(mark)));
      const text = (plain.length > 1500 && end > 600 ? head.slice(0, end + 1) : head).trim();
      if (!text) return { speaker: character.name, speech: "……", action: "沉默不動", emotion: "neutral", ...EMPTY_REPLY };
      const rpMatch = text.match(/^[（(](.+?)[）)](.+)/s) || text.match(/^\*(.+?)\*(.+)/s);
      if (rpMatch) {
        return { speaker: character.name, speech: rpMatch[2].trim(), action: rpMatch[1].trim(), emotion: "neutral" };
      }
      // Pure dialogue — no action extracted
      return { speaker: character.name, speech: text, action: "跟隨隊伍", emotion: "neutral" };
    }
  } catch (e) {
    if (isCharacterGoneError(e)) return goneDeclaration(character.name);
    console.warn("[companionDeclare] Error:", e);
    return { speaker: character.name, speech: "……", action: "沉默不動", emotion: "neutral", failed: true, failReason: e instanceof Error ? e.message : String(e) };
  }
}

function goneDeclaration(speaker: string): Declaration {
  return { speaker, speech: "……", action: "沉默不動", emotion: "neutral", gone: true, failReason: CHARACTER_GONE_MESSAGE };
}

/** 模型回了東西但沒有台詞也沒有動作：讓她自己按重試 */
const EMPTY_REPLY = { failed: true, failReason: "模型沒有寫出台詞或動作" };

/** 模型偶爾把台詞寫成物件或數字 */
function spokenText(value: unknown): string {
  if (typeof value === "string") return value.trim() ? value : "";
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(spokenText).filter(Boolean).join("\n");
  return value && typeof value === "object" ? spokenText((value as { text?: unknown }).text) : "";
}

async function buildCompanionDeclarePromptPayload(
  characterId: string,
  apiConfigFallback?: ApiConfig | null,
  streamLog?: import("./map-types").StreamMessage[],
  overrideUserIdentity?: import("../components/settings/user-identity").UserIdentity | null,
  overrideAffinity?: number,
  options?: { instruction?: string },
  /** 提示詞檢視用不連線的那份 */ recall = retrieveMemoriesForPrompt,
) {
  await nextPaint(); // 先讓「生成中」畫出來
  const allChars = loadCharacters();
  const character = allChars.find(c => c.id === characterId);
  if (!character) throw new Error("角色不存在");

  const bindings = loadBindingConfig();
  const slot = resolveBinding(bindings, characterId, "adventure");
  const globalSlot = resolveBinding(bindings, undefined, "adventure");
  const allPresets = loadPresets();
  const preset = slot.presetId ? allPresets.find(p => p.id === slot.presetId) ?? allPresets.find(p => p.builtIn) ?? null : allPresets.find(p => p.builtIn) ?? null;
  const allWorldBooks = loadWorldBooks();
  const worldBooks = (slot.worldBookIds || []).map(id => allWorldBooks.find(w => w.id === id)).filter(Boolean) as typeof allWorldBooks;
  const allRegexes = loadRegexes();
  const regexes = (slot.regexIds || []).map(id => allRegexes.find(r => r.id === id)).filter(Boolean) as typeof allRegexes;
  const userIdentity = overrideUserIdentity !== undefined ? overrideUserIdentity : resolveUserIdentity(characterId, "adventure");
  const apiConfigs = loadApiConfigs();
  const globalApiConfig = globalSlot.apiConfigId ? apiConfigs.find(c => c.id === globalSlot.apiConfigId) ?? null : null;
  const fallback = apiConfigFallback ?? globalApiConfig ?? firstChatApi(apiConfigs, bindings) ?? null;
  const apiConfig = slot.apiConfigId ? apiConfigs.find(c => c.id === slot.apiConfigId) ?? fallback : fallback;
  if (!apiConfig) throw new Error("未找到可用的 API 設定");
  const adventureConfig = loadAdventureInteractionConfig();

  const filteredLog = (streamLog || []).filter(m => m.type !== "system");
  const pastHistory: import("./chat-storage").ChatMessage[] = filteredLog.map((m, i) => ({
    id: m.id || `sl_${i}`,
    sessionId: "",
    role: (m.type === "player" ? "user" : "assistant") as "user" | "assistant",
    content: m.speaker ? `${m.speaker}: ${m.text}` : m.text,
    status: "sent" as const,
    createdAt: new Date(Date.now() - (filteredLog.length - i) * 1000).toISOString(),
  }));

  const historyContent = renderUserNameMacro(
    options?.instruction?.trim() || `現在輪到你了。你會怎麼說、怎麼做？`,
    userIdentity?.name,
  );
  // 玩家做的動作在紀錄裡是「名字：動作」的旁白：送出的對話裡算他說的；想起記憶照舊只認他說的話
  const playerPrefix = `${userIdentity?.name || "你"}：`;
  const history = [
    ...pastHistory.map((m, i) => filteredLog[i].by === "player" || (filteredLog[i].type === "narration" && filteredLog[i].text.startsWith(playerPrefix)) ? { ...m, role: "user" as const } : m),
    { id: "adv_declare", sessionId: "", role: "user" as const, content: historyContent, status: "sent" as const, createdAt: new Date().toISOString() },
  ];

  // 這裡只拿想起記憶用的那段；送出用的內容等查完記憶再組，期間收回的訊息才不會照送
  const { wbActivationContext: recallContext } = prepareShortTermContext(
    characterId, "adventure", { history, userName: userIdentity?.name, activationOnly: true }
  );

  const memConfig = loadMemoryConfig();
  // 用劇情裡真的說過、發生過的內容去想起，不是「現在輪到你了」這句固定的話
  const recallSource = filteredLog.some(m => m.type === "player")
    ? { history: pastHistory }
    : pastHistory.length ? { events: pastHistory.slice(-10).map(m => m.content) } : undefined;
  const [memResults, coreResults] = await Promise.all([
    recall(characterId, recallContext, memConfig, recallSource).catch(() => null),
    retrieveCoreMemoriesForPrompt(characterId, memConfig).catch(() => null),
  ]);
  // 隊裡不只他一個（只有這時才另外給共用的身分）：別的同伴聽得到，私下親密的不帶
  const heard = overrideUserIdentity !== undefined ? forSharedScene : (list: NonNullable<typeof memResults>) => list;
  const longTermMemories = memResults ? formatLongTermMemories(heard(memResults)) : "";
  const coreMemories = coreResults ? formatCoreMemories(heard(coreResults)) : "";
  const scheduleSummary = buildRecentDaysSchedule(characterId);
  assertCharacterHere(characterId);
  const { recentBlocks, truncatedHistory, wbActivationContext, unifiedRecentItems } = prepareShortTermContext(
    characterId, "adventure", { history, userName: userIdentity?.name }
  );
  // 最後一則是「輪到你了」這句提示：有掃描深度的條目多看一則，深度才數得到真正說過的話
  const scanBooks = worldBooks.map(book => ({ ...book, entries: book.entries?.map(entry => entry.scanDepth ? { ...entry, scanDepth: entry.scanDepth + 1 } : entry) }));

  const llmMessages = assemblePromptPayload({
    // 一起玩的故事：本體角色也照故事寫，不套「不寫動作、不能見面」那幾句
    imaginative: true,
    storyMeet: "adventure",
    character, history: truncatedHistory, preset, worldBooks: scanBooks, regexes, userIdentity, appId: "adventure",
    longTermMemories, coreMemories, scheduleSummary,
    recentBlocks, unifiedRecentItems, worldBookActivationContext: wbActivationContext,
    affinity: overrideAffinity !== undefined ? String(overrideAffinity) : undefined,
    chatBilingualInstruction: buildAdventureCharacterBilingualInstruction(
      adventureConfig.bilingualTranslationEnabled === true,
      adventureConfig.bilingualTranslationPrompt,
    ),
  });

  tidyCompanionMessages(llmMessages, { char: character.name, user: userIdentity?.name || "使用者" });
  return { character, apiConfig, preset, regexes, llmMessages };
}

export async function previewAdventureCompanionPromptPayload(
  characterId: string,
  streamLog?: import("./map-types").StreamMessage[],
  overrideUserIdentity?: import("../components/settings/user-identity").UserIdentity | null,
  overrideAffinity?: number,
  options?: { instruction?: string },
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
  const { character, apiConfig, preset, llmMessages } = await buildCompanionDeclarePromptPayload(
    characterId,
    undefined,
    streamLog,
    overrideUserIdentity,
    overrideAffinity,
    options,
    recallForPreview,
  );
  return {
    messages: previewMessagesForApi(apiConfig, preset, llmMessages),
    characterName: `冒險:${character.name}`,
    model: apiConfig.defaultModel,
    presetName: preset?.name ?? "內建預設",
  };
}

// ── 2f. DM Resolve — resolves all declarations together ──

export const DEFAULT_DM_RESOLVE_PROMPT = `你是RPG世界的DM。這是裁定階段——所有隊員已宣言本輪行動。平等對待所有隊員，旁白裡所有成員都用名字稱呼。所有文字一律用台灣繁體中文。

你需要：
1. 從每個人行動的結果開始寫（成功/失敗/意外後果）。宣言畫面上已經看得到，禁止重述他們說過的話和做過的動作
2. NPC對所有角色的回應（有人說話了就要回應）
3. 角色之間的互動呼應
4. 推進主線劇情（不要讓劇情停滯！但也不要替使用者做決定，必須尊重使用者決策！）
5. 給出推動故事前進的選項

注意：每個角色的宣言只是"意圖"，實際結果由你裁定。你要把所有人行動的結果編織成一段連貫的敘事。

【人稱規則·重要】
- 使用者也是隊伍成員之一，旁白必須用 {{user}} 稱呼使用者，不要用"你"或"你們"指代使用者。
- narration、choices.label、journal、world_events 這些會展示或傳給角色AI的文本，都必須使用 {{user}}。
- npc_lines.text 是NPC說出口的話：第一次見面的NPC不會知道隊員的名字，用"客人"、"旅人"、"你們"這類稱呼；認識之後才叫名字。
- stat_check.who 和 move_to 物件鍵如果指向使用者，也使用 {{user}}。
- 需要指代全隊時，寫"隊伍"、"眾人"或列出名字，不要寫"你們"。

【敘事節奏·最重要】
裁定不只是描述"發生了什麼"，更要推動"接下來會怎樣"：
- 每次裁定都要有新的事發生，禁止原地打轉：新的麻煩、新的人或地點、NPC關係變化、行動帶來的後果、一個新線索，擇一就好，不必每次都給線索
- 看[進展]判斷節奏：整個前期只給一個線索，禁止指名是誰；中期衝突升級；密檔的反轉在最後一個主線階段前，禁止說出或暗示是誰；最後一個主線階段才觸發反轉、走向結局
- 裁定結果要有後果——選擇和行動應該影響後續劇情走向，不要每次都"安全度過"
- advance=true：在完成主線階段的關鍵事件時設為true（獲得關鍵物品/擊敗關鍵敵人/揭示重大真相）
- 選項設計：至少一個選項與主線相關，引導玩家前往下一個關鍵地點或面對關鍵抉擇

【位置更新】move_to欄位：
- 全員一起移動 → 字串："酒吧"
- 分頭行動 → 物件：{"{{user}}":"酒吧"}（使用者用 {{user}}；其他隊員照樣各寫一項，用隊員的名字）
- 沒人移動 → 留空""
- 如果隊伍分散在不同地點，narration中按地點分段描述各自的經歷。

【屬性檢定】選項可以帶stat_check，系統會抽一個人擲D100（≤屬性值=成功），你在下一輪根據成敗描述結果。
- 指定誰擲：stat_check裡加who（只能填隊伍成員的名字），如{"stat":"cha","who":"{{user}}"}——用於只適合特定人的行動
- 不指定who：隨機抽人擲——選項描述必須全隊通用

【旁白排版】
- narration 必須按自然段分段書寫。場景變化、人物動作、氣氛描寫、結果揭示之間要換段。
- 在 narration 字串內部使用 \\n\\n 表示空行換段，不要把整段旁白擠成一整塊。

【完結判定】當你覺得故事已經完美收束時，設ending:true。不要在劇情高潮時突然結束，要讓故事自然落幕。

只輸出JSON：
{"narration":"火光在牆上跳了兩下，照得每個人的神情都忽明忽暗。\\n\\n隊伍各自的行動在同一刻撞在一起，讓原本僵持的局勢突然鬆動。\\n\\n門外傳來的腳步聲，說明新的變化已經逼近。","npc_lines":[{"speaker":"NPC名","text":"台詞"}],"situation":"新局勢描述","choices":[{"label":"保持警惕前進","stat_check":{"stat":"per"}},{"label":"{{user}}優雅地周旋","stat_check":{"stat":"cha","who":"{{user}}"}},{"label":"直接離開"}],"journal":"日誌","gained":["獲得物品"],"lost":["失去物品"],"advance":false,"ending":false,"move_to":"","world_events":["世界各處事件"]}`;

async function dmResolve(ctx: DMContext, apiConfig: ApiConfig): Promise<DMSceneResult> {
  const dmLog = dmLogger();
  const { system: resolvePrompt, user: userMsg } = tidyDungeonMaster(getActivePrompt("resolve", DEFAULT_DM_RESOLVE_PROMPT), buildDMUserMsg(ctx));
  const playerName = dmPlayerName(ctx);
  const messages = anchorLast([
    { role: "system", content: `${renderUserNameMacro(resolvePrompt, playerName)}\n\n${[PLAIN_TALK_RULE, partyRested(ctx), titledProse(withBodyNumbers(houseProse("base"))), appStyleRule("adventure", appStyle("adventure", ctx.style))].filter(Boolean).join("\n\n")}` },
    { role: "user", content: renderUserNameMacro(userMsg, playerName) },
  ]);
  dmLog("DM裁決·傳送", formatDebugMessages(messages, apiConfig));

  const result = await simpleLLMCall(apiConfig, messages, { temperature: 0.8 });

  dmLog("DM裁決·返回", result.content ? `[${result.content.length}字] ${result.content}` : `[空] model=${apiConfig.defaultModel} error=${result.error} finish=${result.finishReason} truncated=${result.wasTruncated}`);

  if (!result.content) {
    throw new Error(emptyReason(result.error));
  }

  try {
    return parseDmScene(result.content, result.wasTruncated);
  } catch (e) {
    // 原文在除錯記錄裡；畫面上只說結果，不把程式碼倒出來
    throw new Error("這一輪的回覆格式不對，讀不出來，再試一次。");
  }
}

export async function resolveRound(
  ctx: DMContext,
  declarations: Declaration[],
  apiConfig: ApiConfig,
): Promise<EventScene & { gained?: string[]; lost?: string[]; npcsInvolved?: string[]; dmSituation?: string; moveTo?: string | Record<string, string>;  worldEvents?: string[]; ending?: boolean }> {
  const resolveCtx: DMContext = { ...ctx, declarations };
  const dm = await dmResolve(resolveCtx, apiConfig);

  const dialogues: EventScene["dialogues"] = [];
  if (dm.narration) dialogues.push({ speaker: "narrator", text: dm.narration, emotion: "neutral" });
  for (const npc of dm.npcLines) dialogues.push({ ...npc, emotion: "neutral" });

  return {
    background: "",
    dialogues,
    choices: dm.choices.map(c => ({
      label: c.label,
      ...(c.statCheck ? { statCheck: { stat: c.statCheck.stat as import("./map-types").StatKey, ...(c.statCheck.who ? { who: c.statCheck.who as string } : {}) } } : {}),
      ...(c.requires ? { requires: c.requires } : {}),
    })),
    affinityDelta: {},
    journalEntry: dm.journal,
    unlocks: [],
    advanceMainQuest: dm.advance,
    gained: dm.gained,
    lost: dm.lost,
    npcsInvolved: dm.npcLines.map(n => n.speaker),
    dmSituation: dm.situation,
    moveTo: dm.moveTo,
    worldEvents: dm.worldEvents,
    ending: dm.ending,
  };
}

// ── 3. Game Logic Helpers ──

/** Check if a stat check passes */
/** d100 roll against a stat value (CoC-style) */
export function rollD100(statValue: number): { roll: number; level: "crit" | "hard" | "success" | "fail" | "fumble" } {
  const roll = Math.floor(Math.random() * 100) + 1; // 1-100
  if (roll <= Math.floor(statValue / 5)) return { roll, level: "crit" };     // 極難成功（大成功）
  if (roll <= Math.floor(statValue / 2)) return { roll, level: "hard" };     // 困難成功
  if (roll <= statValue) return { roll, level: "success" };                   // 成功
  if (roll > 95) return { roll, level: "fumble" };                            // 大失敗
  return { roll, level: "fail" };                                              // 失敗
}

export const ROLL_LABELS: Record<string, string> = {
  crit: "大成功!", hard: "困難成功", success: "成功", fail: "失敗", fumble: "大失敗!",
};

/** Get adjacent nodes for a given node */
export function getAdjacentNodeIds(
  currentNodeId: string,
  renderedMap: import("./map-engine").MapGenerationOutput,
): string[] {
  const allNodes = [
    ...renderedMap.l1Nodes.map(n => n.id),
    ...renderedMap.l2Nodes.map((_, i) => `l2_${i}`),
    ...renderedMap.l3Nodes.map((_, i) => `l3_${i}`),
  ];
  // For now, adjacent = trunk + branch connections
  // This will be refined when we connect map data properly
  const edges = renderedMap.edges;
  if (!edges) return allNodes.filter(id => id !== currentNodeId);
  const linked = new Set(edges.flatMap(([a, b]) => a === currentNodeId ? [b] : b === currentNodeId ? [a] : []));
  return allNodes.filter(id => id !== currentNodeId && linked.has(id));
}

/** Determine what time period advances to after an action */
export function advanceTime(current: GameSave["gameTime"], steps: number = 1): { time: GameSave["gameTime"]; newDay: boolean } {
  const order: GameSave["gameTime"][] = ["morning", "afternoon", "evening", "night"];
  const idx = order.indexOf(current);
  const newIdx = idx + Math.trunc(steps);
  const newDay = newIdx >= order.length;
  return {
    time: order[((newIdx % order.length) + order.length) % order.length],
    newDay,
  };
}

/** Calculate AP cost for moving between nodes */
export function getMoveCost(fromType: string, toType: string): number {
  if (toType === "l1") return 1;
  if (toType === "l2") return 2;
  return 3; // l3 remote locations cost more
}

/** Check if an encounter triggers (random roll) */
export function shouldTriggerEncounter(onPath: boolean): boolean {
  const chance = onPath ? 0.15 : 0.20;
  return Math.random() < chance;
}

/** Pick a random unused encounter that fits the location */
export function pickEncounter(
  pool: EncounterSeed[],
  usedIds: string[],
  geography?: string,
): EncounterSeed | null {
  const available = pool.filter(e =>
    !usedIds.includes(e.id) &&
    (e.locationTypes.includes("any") || !geography || e.locationTypes.includes(geography))
  );
  if (available.length === 0) return null;
  return available[Math.floor(Math.random() * available.length)];
}

/** Format game time for display */
export function formatGameTime(day: number, time: GameSave["gameTime"]): string {
  const timeLabels: Record<string, string> = {
    morning: "清晨",
    afternoon: "午後",
    evening: "黃昏",
    night: "夜晚",
  };
  return `第${day}天 · ${timeLabels[time]}`;
}

// ═══════════════════════════════════════
// 4. Agent Decision Engine
// ═══════════════════════════════════════

const AGENT_DECISION_PROMPT = `你是一個RPG冒險世界中的角色。你有自己的性格，正在這個世界中自由冒險。
你需要根據當前狀況決定下一步行動。你是一個有主見的冒險者，不是NPC。

你的可用技能：
- move：移動到相鄰地點（消耗AP）
- search：搜尋當前地點（消耗1AP，可能發現物品或事件）
- rest：休息恢復體力
- accept_quest：接受當前地點的任務
- talk_npc：和當前地點的NPC交談
- contact_user：遠端聯絡使用者（發訊息告知你的發現/想法）
- join_user：前往使用者所在位置匯合
- wait：原地等待/觀察

只輸出JSON：
{"action":{"type":"move","targetNodeId":"節點id"},"reasoning":"一句話說明為什麼這麼決定"}

或：{"action":{"type":"search"},"reasoning":"想搜尋一下這裡"}
或：{"action":{"type":"contact_user","message":"你的訊息內容"},"reasoning":"想告訴使用者一些事"}
或：{"action":{"type":"join_user"},"reasoning":"想去和使用者匯合"}
等等。

決策原則：
- 基於你的性格做決定（衝動的角色更愛冒險，謹慎的更愛搜尋和觀察）
- 不要總是跟著使用者，你有自己的目標和好奇心
- 如果發現了有趣的事，主動聯絡使用者分享
- AP不足時要休息
- 偶爾想去和使用者匯合（不要一直獨自行動）`;

/** Run one decision cycle for an agent */
export async function runAgentDecision(
  agent: CharacterAgent,
  context: {
    characterName: string;
    characterPersonality: string;
    worldLore: string;
    currentLocationName: string;
    nearbyNodeNames: { id: string; name: string; type: string }[];
    availableQuests: string[];
    nearbyNpcs: string[];
    userLocationName: string;
    userNodeId: string;
    gameTime: string;
    recentAgentJournal: string[];
  },
  apiConfig: ApiConfig,
): Promise<AgentDecision> {
  const userMsg = `你是${context.characterName}（${context.characterPersonality}）
世界：${context.worldLore}
當前位置：${context.currentLocationName}
HP：${agent.hp}/${agent.maxHp}
遊戲時間：${context.gameTime}
使用者在：${context.userLocationName}${agent.currentNodeId === context.userNodeId ? "（和你同一地點）" : ""}

附近地點：${context.nearbyNodeNames.map(n => `${n.name}(${n.id})`).join("、") || "無"}
可接任務：${context.availableQuests.join("、") || "無"}
附近NPC：${context.nearbyNpcs.join("、") || "無"}
最近行動：${context.recentAgentJournal.slice(-3).join("；") || "剛開始冒險"}`;

  try {
    const result = await simpleLLMCall(apiConfig, [
      { role: "system", content: AGENT_DECISION_PROMPT },
      { role: "user", content: userMsg },
    ], { max_tokens: 500 });

    if (!result.content) return { action: { type: "wait" }, reasoning: "思考中..." };
    const parsed = JSON.parse(extractJSON(result.content));
    return {
      action: parsed.action || { type: "wait" },
      reasoning: parsed.reasoning || "",
    };
  } catch {
    return { action: { type: "wait" }, reasoning: "思考中..." };
  }
}

/** Execute an agent's decided action, return updated agent + journal entry */
export function executeAgentAction(
  agent: CharacterAgent,
  decision: AgentDecision,
  allNodes: { id: string; name: string; type: "l1" | "l2" | "l3"; regionIdx: number }[],
  gameDay: number,
  gameTime: GameSave["gameTime"],
): { agent: CharacterAgent; journalText: string; userMessage?: string } {
  const nodeName = (id: string) => allNodes.find(n => n.id === id)?.name || id;
  const now = formatGameTime(gameDay, gameTime);
  let updated = { ...agent };
  let journalText = "";
  let userMessage: string | undefined;

  switch (decision.action.type) {
    case "move": {
      const targetId = (decision.action as { type: "move"; targetNodeId: string }).targetNodeId;
      const targetNode = allNodes.find(n => n.id === targetId);
      if (targetNode && updated.hp >= 1) {
        updated.currentNodeId = targetId;
        updated.currentNodeType = targetNode.type;
        updated.hp -= targetNode.type === "l1" ? 1 : targetNode.type === "l2" ? 2 : 3;
        if (!updated.visitedNodes.includes(targetId)) updated.visitedNodes.push(targetId);
        if (!updated.discoveredNodes.includes(targetId)) updated.discoveredNodes.push(targetId);
        // Discover same-region nodes
        for (const n of allNodes) {
          if (n.regionIdx === targetNode.regionIdx && !updated.discoveredNodes.includes(n.id)) {
            updated.discoveredNodes.push(n.id);
          }
        }
        journalText = `前往了${nodeName(targetId)}`;
      } else {
        journalText = "想移動但AP不足，原地等待";
      }
      break;
    }
    case "search":
      if (updated.hp >= 1) {
        updated.hp -= 1;
        journalText = `在${nodeName(updated.currentNodeId)}搜尋了一番`;
      } else {
        journalText = "想搜尋但AP不足";
      }
      break;
    case "rest":
      updated.hp = Math.min(updated.maxHp, updated.hp + (updated.currentNodeType === "l1" ? updated.maxHp : 3));
      journalText = `在${nodeName(updated.currentNodeId)}休息了一會`;
      break;
    case "contact_user":
      userMessage = (decision.action as { type: "contact_user"; message: string }).message;
      journalText = `聯絡了使用者`;
      break;
    case "join_user":
      journalText = "決定去和使用者匯合";
      // Will be handled by move in next cycle
      break;
    case "wait":
      journalText = "在原地觀察周圍";
      break;
    default:
      journalText = decision.reasoning || "思考中";
  }

  // Add to agent journal
  updated.journal = [...updated.journal, {
    id: `aj_${Date.now()}_${Math.random().toString(36).slice(2, 4)}`,
    timestamp: now,
    realTime: new Date().toISOString(),
    locationName: nodeName(updated.currentNodeId),
    text: `${journalText}${decision.reasoning ? `（${decision.reasoning}）` : ""}`,
    type: "discovery" as const,
  }];

  return { agent: updated, journalText, userMessage };
}

// ══════════════════════════════════════════════════════════════
// Ending Generation — epilogue when main quest is completed
// ══════════════════════════════════════════════════════════════

export const DEFAULT_DM_ENDING_PROMPT = `你是RPG世界的DM。主線任務已全部完成，現在要為這個故事寫結局。所有文字一律用台灣繁體中文。

根據[密檔]中的endgame設定、玩家的選擇、NPC的關係變化，寫出一個完整的結局。

要求：
- paragraphs陣列：5-8段結局描述，按以下順序：
  1. 世界發生了什麼變化（主線結果對世界的影響）
  2. 主要NPC各自的結局（根據玩家與他們的互動和好感度）
  3. 同伴角色的結局（根據好感度和經歷寫出不同走向）
  4. 玩家自己的結局
- closing：一句簡短的收束語（詩意/感性，10-20字）
- 每段50-100字，有畫面感
- 好感度高的角色結局更溫暖，好感度低的更疏遠
- 基於玩家實際做過的選擇，不要編造沒發生過的事
- 指代玩家/使用者本人時，使用 {{user}}，不要寫"你"或"你們"

只輸出JSON：
{"paragraphs":["第一段...","第二段..."],"closing":"收束語"}`;

export type EndingResult = {
  paragraphs: string[];
  closing: string;
};

export async function generateEnding(ctx: DMContext, apiConfig: ApiConfig): Promise<EndingResult> {
  const dmLog = dmLogger();
  const { system: endingPrompt, user: userMsg } = tidyDungeonMaster(getActivePrompt("ending", DEFAULT_DM_ENDING_PROMPT), buildDMUserMsg(ctx, true));
  const playerName = dmPlayerName(ctx);
  const messages = anchorLast([
    { role: "system", content: `${renderUserNameMacro(endingPrompt, playerName)}\n\n${[PLAIN_TALK_RULE, partyRested(ctx), titledProse(withBodyNumbers(houseProse("base"))), appStyleRule("adventure", appStyle("adventure", ctx.style))].filter(Boolean).join("\n\n")}` },
    { role: "user", content: renderUserNameMacro(userMsg, playerName) },
  ]);

  dmLog("DM結局·傳送", formatDebugMessages(messages, apiConfig));

  const result = await simpleLLMCall(apiConfig, messages, { temperature: 0.8 });

  dmLog("DM結局·返回", result.content || `[空] model=${apiConfig.defaultModel} error=${result.error} finish=${result.finishReason}`);

  if (!result.content) throw new Error(`結局沒寫成：${emptyReason(result.error)}`);
  // 收束語是最後一欄；停在它前面就是沒寫完
  if (result.wasTruncated && !/"closing"\s*:\s*"(?:[^"\\]|\\.)*"/.test(result.content)) throw new Error("結局沒收完整，這次沒有存，可以再試一次。");

  try {
    return parseEnding(result.content);
  } catch (e) {
    console.error("[DM] 結局讀不出來", e);
    throw new Error("結局的格式不對，讀不出來，再試一次。");
  }
}

// ══════════════════════════════════════════════════════════════
// Adventure Summary — cumulative LLM summary of journal entries
// ══════════════════════════════════════════════════════════════

export const DEFAULT_ADVENTURE_SUMMARY_PROMPT = `你是一個故事總結助手。下面是一個跑團遊戲（劇本殺）的完整日誌記錄。請用連貫的敘事方式，全面總結這次冒險的經歷，包括：

- 故事背景和世界觀
- 主要事件和劇情轉折（按時間順序）
- 遇到的重要NPC和他們的態度/關係變化
- 做出的關鍵選擇和後果
- 角色之間的互動和關係發展
- 獲得和失去的重要物品
- 當前的局勢和懸念

要求：
- 用第三人稱敘事，凡是指代玩家/使用者本人時，一律寫成 {{user}}，不要寫具體姓名
- 保留關鍵細節，不要過於概括
- 語氣自然，像在講述一個冒險故事
- 輸出純文本，不要標題或列表`;

import { loadAdventureSummaryConfig, saveAdventureSummary, loadStoredSummary, getMapWorld, loadSavesForWorld, journalMark, abandonedSummaryPath, dropAbandonedSummary, type StoredSummary } from "./map-storage";
import { compareTime } from "./time-order";

/** 上次總結沒收完整時的日誌條數：自動總結要再多走一輪間隔才試，不會每一步都多送一次 */
const summaryCutAt = new Map<string, number>();

/** 同一個世界同時只總結一次（手動、自動、收尾都走這裡）；正在寫就丟 GenerationBusyError。別的分頁在寫時，只有她按的（ask）才問，自己跑的直接讓開。 */
export function generateAdventureSummary(save: GameSave, worldName: string, apiConfig: ApiConfig, customPrompt?: string, options: { ask?: boolean } = {}): Promise<string> {
  return runGenerationOnce(`adventure-summary:${save.worldId}`, () => writeAdventureSummary(save, worldName, apiConfig, customPrompt), undefined, options);
}

async function writeAdventureSummary(
  save: GameSave,
  worldName: string,
  apiConfig: ApiConfig,
  customPrompt?: string,
): Promise<string> {
  const config = loadAdventureSummaryConfig();
  const prompt = [
    customPrompt?.trim() || config.prompt?.trim() || DEFAULT_ADVENTURE_SUMMARY_PROMPT,
    "",
    "額外硬性要求：凡是指代玩家/使用者本人時，必須寫成 {{user}}，不要寫具體姓名。所有文字一律用台灣繁體中文。",
  ].join("\n");

  const journalText = save.journal.map(j => `[${j.timestamp}] ${j.locationName}: ${j.text}`).join("\n");
  const summaryUserName = resolveAdventureSummaryUserName(save);
  const hadWorld = !!getMapWorld(save.worldId);

  const result = await simpleLLMCall(apiConfig, [
    { role: "system", content: prompt },
    { role: "user", content: withPlainTaiwan(`世界：${worldName}\n玩家天數：第${save.gameDay}天\n\n日誌：\n${journalText}`) },
  ], { temperature: 0.5 });

  // 寫到一半世界被刪掉：不能再把總結寫回來
  if (hadWorld && !getMapWorld(save.worldId)) throw new Error("這個冒險世界已經刪掉了，總結沒有存");
  if (!result.content) throw new Error(emptyReason(result.error));
  if (result.wasTruncated) {
    summaryCutAt.set(save.worldId, save.journal.length);
    throw new Error("總結沒收完整，留著原本的，可以再按一次");
  }

  const summary = normalizeUserNameToMacro(unwrapModelFence(result.content).trim(), summaryUserName);
  if (!summary) {
    // 和沒收完整一樣：自動總結隔一輪再試
    summaryCutAt.set(save.worldId, save.journal.length);
    throw new Error("總結寫出來是空的，留著原本的，可以再按一次");
  }
  summaryCutAt.delete(save.worldId);

  // Save (overwrite previous)
  const record: StoredSummary = {
    text: summary,
    timestamp: new Date().toISOString(),
    journalCount: save.journal.length,
    userName: summaryUserName,
    lastEntry: journalMark(save, save.journal.length),
  };
  // 寫的時候回到存檔點、又走了別條路：這份講的是被捨棄的那段
  const current = loadSavesForWorld(save.worldId).find(item => item.id === save.id);
  if (current && abandonedSummaryPath(save, current, record) === "walked") throw new Error("寫的時候冒險改走別的路線了，這份總結沒有存，可以再按一次");
  saveAdventureSummary(save.worldId, record);
  // 只回到存檔點、還沒往下走：先記著，走了才清
  if (current) dropAbandonedSummary(save, current);

  return summary;
}

function resolveAdventureSummaryUserName(save: GameSave): string {
  const identity = save.agents.length === 1
    ? resolveUserIdentity(save.agents[0]?.characterId, "adventure")
    : resolveUserIdentity(undefined, "adventure");
  return identity?.name?.trim() || "玩家";
}

/** 上次總結之後有沒有新的日誌；沒有就不用再總結一次（每次離開都會問到） */
export function hasUnsummarizedJournal(save: GameSave): boolean {
  const summary: StoredSummary | null = loadStoredSummary(save.worldId);
  const count = summary?.journalCount || 0;
  // 走上別條路清掉的：要重寫
  if (summary && !summary.text) return true;
  if (save.journal.length > count) return true;
  if (!summary || save.journal.length === 0) return false;
  if (summary.lastEntry && save.journal.length === count && summary.lastEntry !== journalMark(save, count)) return true;
  // 條數沒變多，但最後一則是總結之後才寫的（舊的總結沒有記號也認得出來）
  return compareTime(save.journal[save.journal.length - 1].realTime, summary.timestamp) > 0;
}

/** Check if auto-summary should trigger (called after each DM resolve) */
export function shouldAutoSummarize(save: GameSave): boolean {
  const config = loadAdventureSummaryConfig();
  if (!config.interval || config.interval <= 0) return false;
  const existing = loadStoredSummary(save.worldId);
  const lastCount = Math.max(existing?.journalCount || 0, summaryCutAt.get(save.worldId) ?? 0);
  return save.journal.length - lastCount >= config.interval;
}
