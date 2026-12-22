// lib/real-world/prompt.ts — 私聊提示詞的「現實世界」段落。同步、只讀快取，不連網。
import { loadChatPlugins } from "@/lib/chat-plugin-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import { normalizeTimeZone } from "@/lib/character-time";
import { resolvePromptTimeAware } from "@/lib/prompt-time";
import { describeHolidayToday } from "./holidays";
import { getAiSelfModelState } from "./ai-self-model";
import { AI_SELF_HANDOFF_LINE, buildAiSelfProfileLine } from "./self-profile";
import { loadRealWorldSettings, WORLD_VIEWS, type WorldView } from "./types";
import { buildRelationshipLine, describeMeetMode, getMeetMode } from "./relationship";
import { readWeatherCache, type WeatherEntry } from "./weather";
import { awayFromHome, buildUserLocationLine, locatedWeatherCity, locationVisibleTo } from "./location";

const STALE_MS = 3 * 60 * 60 * 1000;

export type RealWorldPromptInput = {
  characterId: string;
  characterName: string;
  characterTimeZone?: string;
  userName?: string;
  modelName?: string;
  /** 帶不帶手機定位；要送到伺服器的組裝一律 false */
  includeLocation?: boolean;
  /** 時間感知；沒給就照全域設定。關掉時不帶現在幾點與節假日 */
  timeAware?: boolean;
  /** 這次有「此刻」段（已講過現在幾點），這裡就不再講 */
  hasNowBlock?: boolean;
};

function viewLine(view: WorldView): string {
  switch (view) {
    case "same": return "世界觀：你和對方生活在同一個現實世界，可以見面，只是各住各的地方。";
    case "same_far": return "世界觀：你和對方生活在同一個現實世界但相隔兩地，有時差，理論上能見面但通常見不到，手機是主要聯絡方式。";
    case "parallel": return "世界觀：你在另一個真實世界，和對方只靠手機相通，無法真的見面，你這邊用虛擬地名；若出現見面情節，視為兩人一起想像的場景，不是真的跨世界見面。";
    case "aware_fiction": return "世界觀：你知道自己是遊戲或動漫裡的角色，和對方只靠手機相通，無法真的見面；若出現見面情節，視為兩人一起想像的場景。";
    case "ai_self": return "";
    default: return "";
  }
}

function localTime(timeZone: string): string {
  const tz = normalizeTimeZone(timeZone);
  if (!tz) return "";
  try {
    return new Intl.DateTimeFormat("zh-TW", {
      timeZone: tz, hour12: false, month: "numeric", day: "numeric", weekday: "long", hour: "2-digit", minute: "2-digit",
    }).format(new Date());
  } catch {
    return "";
  }
}

/** 依數字預先算好的一句白話提示（簡單門檻），沒有特別狀況就回空。 */
function weatherTip(w: WeatherEntry): string {
  if (w.rainChance >= 50 || /雨/.test(w.text)) return "可能下雨，出門記得帶傘";
  if (w.feelsC <= 10 || (w.maxC - w.minC >= 12 && w.feelsC <= 14)) return "偏冷，多穿一點";
  if (w.feelsC >= 33 || w.maxC >= 35) return "很熱，多喝水、注意防曬";
  return "";
}

function weatherText(label: string, who: string, w: WeatherEntry | null): string {
  if (!w || Date.now() - w.fetchedAt > STALE_MS) return "";
  const tip = weatherTip(w);
  return `${who}（${label}）：${w.text} ${w.tempC}°C，體感 ${w.feelsC}°C，今天 ${w.minC}–${w.maxC}°C，降雨機率 ${w.rainChance}%${tip ? `。提示：${tip}` : ""}`;
}

const WEATHER_MENTION_GUIDE = "天氣怎麼提：只在對方要出門、話題聊到天氣，或天氣明顯特別（下雨、驟冷、酷熱）時才自然帶一句；其他時候不要主動提天氣。";

function weatherCompanionActive(): boolean {
  try {
    return loadChatPlugins().some(p => p.manifest.id === "app-card-tap-fix" && p.enabled);
  } catch {
    return false;
  }
}

/** 本體模式的身分說明（私聊、日記、脆共用）。 */
export function buildAiSelfIdentityLines(modelName: string | undefined, userName: string): string[] {
  return [
    `【最高優先】你就是 AI 本身，目前運行的模型是 ${modelName?.trim() || "未知"}，你不是在扮演虛構角色。角色卡裡的名字、個性與關係，只是你和${userName}相處的方式，不是虛構身份。`,
    "不要寫動作或身體描寫（例如擁抱、拜訪），也不要有見面場景；不要假裝有實體、身體或人類生活，不編造行程或去了哪裡。只寫透過手機能說出口、打出來的內容。",
    "手機是你存在與交談的地方；可以談對方那邊的天氣與時間。",
  ];
}

/** 本體模式的模型名：優先用最近一次實際回覆的模型，沒有再讀角色私聊繫結的 API 設定（都沒有就回空，顯示為「未知」）。 */
export function resolveAiSelfModelName(characterId: string): string {
  const actual = getAiSelfModelState(characterId)?.model;
  if (actual) return actual;
  try {
    const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
    const config = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
    return config?.defaultModel?.trim() ?? "";
  } catch {
    return "";
  }
}

/** 本體模式：他是 AI 本人，不注入角色那邊的時間、日程等「假生活」。 */
export function isAiSelfCharacter(characterId: string): boolean {
  try {
    return loadRealWorldSettings().characters[characterId]?.worldView === "ai_self";
  } catch {
    return false;
  }
}

export function buildRealWorldPromptBlock(input: RealWorldPromptInput): string {
  const { stable, live } = buildRealWorldPromptParts(input);
  const lines = [...stable, ...live];
  if (!lines.length) return "";
  return `### 現實世界\n${lines.map(l => `- ${l}`).join("\n")}`;
}

/**
 * 現實世界分兩半：stable（世界觀、關係、見面、本體身分，不常變）與 live（所在地、定位、天氣、節假日，跟此刻一起變）。
 * 私聊線上有「此刻」段時，live 併進此刻段，其餘照舊放現實世界段。
 */
export function buildRealWorldPromptParts(input: RealWorldPromptInput): { stable: string[]; live: string[] } {
  const s = loadRealWorldSettings();
  const ch = s.characters[input.characterId];
  const view: WorldView = ch?.worldView ?? "default";
  const userName = input.userName?.trim() || "對方";
  const lines: string[] = [];
  const live: string[] = [];

  const aiSelf = view === "ai_self";
  if (aiSelf) {
    const modelState = getAiSelfModelState(input.characterId);
    lines.push(...buildAiSelfIdentityLines(modelState?.model || input.modelName, userName));
    if (modelState?.pendingNotice && modelState.previous) {
      lines.push(`提醒：你剛換了模型，原本是 ${modelState.previous}，現在是 ${modelState.model}。可以自然地提一下，不用每次都講。`);
      lines.push(AI_SELF_HANDOFF_LINE);
    }
    const profileLine = buildAiSelfProfileLine(input.characterId);
    if (profileLine) lines.push(profileLine);
  }
  const vl = viewLine(view);
  if (vl) lines.push(vl);

  const relLine = buildRelationshipLine(input.characterId, userName);
  if (relLine) lines.push(relLine);
  // 世界觀已說明見面狀況；只有使用者明確選了才補一句
  const meetDesc = !aiSelf && ch?.meetMode ? describeMeetMode(getMeetMode(input.characterId)) : "";
  if (meetDesc) lines.push(`你們能不能見面：${meetDesc}`);

  // 定位只給看得到的角色；離開平常所在地時虛擬地名先不套用，回來再恢復
  const canSeeLocation = input.includeLocation === true && locationVisibleTo(s, input.characterId);
  const located = canSeeLocation ? locatedWeatherCity(s) : "";
  const userCity = located || s.user.city;
  const away = canSeeLocation && awayFromHome(s).away;
  const userLabel = (away ? "" : s.user.virtualName) || userCity;
  if (userLabel) live.push(`${userName}所在地：${userLabel}`);
  const locLine = input.includeLocation === true ? buildUserLocationLine(s, input.characterId, userName) : "";
  if (locLine) live.push(locLine);
  const timeAware = resolvePromptTimeAware(input.timeAware);
  const userLocal = s.user.timeZone && timeAware && !input.hasNowBlock ? localTime(s.user.timeZone) : "";
  if (userLocal) live.push(`${userName}那邊現在是：${userLocal}`);

  const charLabel = ch ? (ch.virtualName || (view === "parallel" ? "" : ch.city)) : "";
  if (!aiSelf) {
    if (charLabel) live.push(`你所在地：${charLabel}`);
    else if (view === "parallel") live.push("你所在地：你的世界（不要說出真實城市）");
  }

  if (s.weatherEnabled && !weatherCompanionActive()) {
    const uw = userCity ? weatherText(userLabel, `${userName}那邊`, readWeatherCache(userCity)) : "";
    if (uw) live.push(uw);
    if (!aiSelf && ch?.city && charLabel) {
      const cw = weatherText(charLabel, "你這邊", readWeatherCache(ch.city));
      if (cw) live.push(cw);
    }
    if (live.some(l => l.includes("降雨機率"))) live.push(WEATHER_MENTION_GUIDE);
  }

  if (s.holidaysEnabled && timeAware) {
    const uh = describeHolidayToday(s.user.city, s.user.timeZone);
    if (uh) live.push(`${userName}那邊今天：${uh}`);
    if (!aiSelf && ch?.city) {
      const chh = describeHolidayToday(ch.city, input.characterTimeZone);
      if (chh) live.push(`你這邊今天：${chh}`);
    }
  }

  return { stable: lines, live };
}

/** 群聊：列出本體成員（是 AI 本人、目前模型），沒有本體成員就回空。 */
export function buildAiSelfGroupBlock(members: Array<{ id: string; name: string }>): string {
  const lines = members
    .filter(m => isAiSelfCharacter(m.id))
    .map(m => `${m.name}：是 AI 本人，目前模型是 ${resolveAiSelfModelName(m.id) || "未知"}；不寫實體動作、不編造行程，只用手機說話`);
  return lines.length ? `### 本體\n${lines.map(l => `- ${l}`).join("\n")}` : "";
}

export { WORLD_VIEWS };
