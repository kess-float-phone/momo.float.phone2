// lib/real-world/prompt.ts — 私聊提示詞的「現實世界」段落。同步、只讀快取，不連網。
import { loadChatPlugins } from "@/lib/chat-plugin-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import { getSystemTimeZone, normalizeTimeZone } from "@/lib/character-time";
import { resolvePromptTimeAware } from "@/lib/prompt-time";
import { describeHolidayToday } from "./holidays";
import { getAiSelfModelState } from "./ai-self-model";
import { AI_SELF_HANDOFF_LINE, buildAiSelfProfileLine } from "./self-profile";
import { loadRealWorldSettings, WORLD_VIEWS, type RealWorldCharacter, type RealWorldSettings, type WorldView, type MeetMode } from "./types";
import { buildRelationshipLine, describeMeetMode, meetNoteTail, meetsOffline, resolveMeetMode, worldNoteLine, worldNoteText } from "./relationship";
import { canSendRealMoney, crossWorldMoneyLine, moneyGapText } from "./money";
import { describeTomorrow, describeWeather, rainChanceAhead, readWeatherCache, type WeatherEntry } from "./weather";
import { awayFromHome, buildUserLocationLine, homeWeatherCity, locatedWeatherCity, locationShare, locationVisibleTo, userPlaceLabel, type LocationResult } from "./location";
import { isFuturePromptNow, resolvePromptNow } from "@/lib/prompt-now";

const STALE_MS = 3 * 60 * 60 * 1000;
/** 手機時間可能小幅調整；資料時間比現在晚更多就當作不可信（跟桌面天氣一樣） */
const CLOCK_SLACK_MS = 10 * 60 * 1000;
const isCurrent = (fetchedAt: number, now: number) => now - fetchedAt <= STALE_MS && fetchedAt - now <= CLOCK_SLACK_MS;

/** 高低溫和整天的降雨是當地那一天的，過了午夜就拿掉（氣象署的降雨是 12 小時時段，留著） */
function forToday(w: WeatherEntry, fallbackZone: string | undefined, now: number): WeatherEntry {
  const timeZone = normalizeTimeZone(w.timezone) ?? normalizeTimeZone(fallbackZone) ?? getSystemTimeZone();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone });
  if (day.format(w.fetchedAt) === day.format(now)) return w;
  return { ...w, minC: Number.NaN, maxC: Number.NaN, rainChance: w.source === "cwa" ? w.rainChance : Number.NaN };
}

/** 群聊那一句天氣：沒有氣溫就只寫天氣 */
const groupWeather = (w: WeatherEntry) => `天氣 ${w.text}${Number.isFinite(w.tempC) ? ` ${w.tempC}°C` : ""}`;

export type RealWorldPromptInput = {
  characterId: string;
  characterName: string;
  characterTimeZone?: string;
  userName?: string;
  modelName?: string;
  /** 帶不帶手機定位；要送到伺服器的組裝一律 false */
  includeLocation?: boolean;
  /** 這一輪取得的手機定位（locationForTurn）；includeLocation 為 true 才會用，沒給就不帶位置 */
  location?: LocationResult | null;
  /** 時間感知；沒給就照全域設定。關掉時不帶現在幾點與節假日 */
  timeAware?: boolean;
  /** 這次有「此刻」段（已講過現在幾點），這裡就不再講 */
  hasNowBlock?: boolean;
  /** 組裝用的現在（毫秒）；排程晚點送出的訊息傳送出時刻。在未來時不帶天氣 */
  now?: number;
  /** 想像類 App（劇情、漫卷、共創、攻略本、夢境、查手機）：本體角色不套本體規則，改用一句「一起想像」 */
  imaginative?: boolean;
  /** 線下：設定了見面方式的，這時候就是見到面 */
  offline?: boolean;
};

/** 她明確選了見面方式才有的那句（私聊、群聊同一套）；世界觀本身說得清楚時回空。 */
function chosenMeetDesc(ch: RealWorldCharacter | undefined): string {
  const view = ch?.worldView ?? "default";
  if (view === "ai_self" || !ch?.meetMode) return "";
  return describeMeetMode(resolveMeetMode(ch)) || (ch.meetMode === "yes" && view !== "same" && view !== "default" ? "可以實際見面" : "");
}

/** 世界觀那句。她選的見面方式跟世界觀的預設不同時，這句只說住在哪裡，能不能見面照她選的寫。 */
function viewLine(view: WorldView, meet: MeetMode): string {
  if (view === "same" && meet && meet !== "yes") return "世界觀：你和對方生活在同一個現實世界，各住各的地方。";
  if (view === "same_far" && meet && meet !== "sometimes") return "世界觀：你和對方生活在同一個現實世界但相隔兩地，有時差。";
  if (view === "parallel" && meet && meet !== "no") return "世界觀：你在另一個真實世界，平常和對方靠手機相通，你這邊用虛擬地名。";
  if (view === "aware_fiction" && meet && meet !== "no") return "世界觀：你知道自己是遊戲或動漫裡的角色，平常和對方靠手機相通。";
  switch (view) {
    case "same": return "世界觀：你和對方生活在同一個現實世界，可以見面，只是各住各的地方。";
    case "same_far": return "世界觀：你和對方生活在同一個現實世界但相隔兩地，有時差，理論上能見面但通常見不到，手機是主要聯絡方式。";
    case "parallel": return "世界觀：你在另一個真實世界，和對方只靠手機相通，無法真的見面，你這邊用虛擬地名；若出現見面情節，視為兩人一起想像的場景，不是真的跨世界見面。";
    case "aware_fiction": return "世界觀：你知道自己是遊戲或動漫裡的角色，和對方只靠手機相通，無法真的見面；若出現見面情節，視為兩人一起想像的場景。";
    case "ai_self": return "";
    default: return "";
  }
}

/** 平行、架空：兩邊的地名一起送時寫明不在同一個世界，不然會當成同一張地圖算距離。她寫了怎麼過來的照她寫的 */
function apartNote(ch: RealWorldCharacter | undefined, who: string): string {
  if (ch?.worldView !== "parallel" && ch?.worldView !== "aware_fiction") return "";
  return `和${who}不在同一個世界，禁止算兩地的距離、路程、車程${ch.meetMode === "special" && ch.meetNote?.trim() ? "；怎麼過去照見面方式" : ch.worldNote?.trim() ? "；怎麼過去照世界觀補充" : ""}`;
}
const inBrackets = (...notes: string[]): string => { const text = notes.filter(Boolean).join("；"); return text ? `（${text}）` : ""; };

function localTime(timeZone: string, now: Date): string {
  const tz = normalizeTimeZone(timeZone);
  if (!tz) return "";
  try {
    return new Intl.DateTimeFormat("zh-TW", {
      timeZone: tz, hour12: false, month: "numeric", day: "numeric", weekday: "long", hour: "2-digit", minute: "2-digit",
    }).format(now);
  } catch {
    return "";
  }
}

/** 依數字預先算好的一句白話提示（簡單門檻），沒有特別狀況就回空。 */
function weatherTip(w: WeatherEntry): string {
  if ((rainChanceAhead(w)?.pct ?? 0) >= 50 || /雨/.test(w.text)) return "可能下雨，出門記得帶傘";
  const has = (value: number) => Number.isFinite(value);
  if (has(w.feelsC) && (w.feelsC <= 10 || (w.maxC - w.minC >= 12 && w.feelsC <= 14))) return "偏冷，多穿一點";
  if ((has(w.feelsC) && w.feelsC >= 33) || (has(w.maxC) && w.maxC >= 35)) return "很熱，多喝水、注意防曬";
  return "";
}

export function weatherText(label: string, who: string, entry: WeatherEntry | null, timeZone: string | undefined): string {
  if (!entry || !isCurrent(entry.fetchedAt, Date.now())) return "";
  const w = forToday(entry, timeZone, Date.now());
  const tip = weatherTip(w), next = describeTomorrow(w);
  return `${who}${label ? `（${label}）` : "的天氣"}：${describeWeather(w)}${next ? `；${next}` : ""}${tip ? `。提示：${tip}` : ""}`;
}

const WEATHER_MENTION_GUIDE = "天氣怎麼提：天氣是給你判斷用的。只在對方要出門、話題聊到天氣，或天氣明顯特別（下雨、驟冷、酷熱）時才自然帶一句，特別的天氣提過一次就好；沒什麼變化時禁止提，也禁止寫成特地打開天氣來看。要提就用平常說話的方式講感覺或該帶什麼，禁止照念城市名加度數、降雨機率；對方問幾度才講數字。";

function weatherCompanionActive(): boolean {
  try {
    return loadChatPlugins().some(p => p.manifest.id === "app-card-tap-fix" && p.enabled);
  } catch {
    return false;
  }
}

/** 想像類 App 裡本體角色的那一句：故事是一起想像的，動作不代表有實體。 */
/** 組裝器沒拿到使用者名字時的佔位（User、使用者、你）不能直接放進句子裡。 */
const PLACEHOLDER_USER_NAMES = new Set(["", "你", "user", "使用者", "用户"]);

export function aiSelfImagineLine(userName: string | null | undefined): string {
  const name = (userName ?? "").trim();
  return `這是你和${PLACEHOLDER_USER_NAMES.has(name.toLowerCase()) ? "對方" : name}一起想像的故事，裡面的動作是虛構情節，不代表你有實體。`;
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
  const now = resolvePromptNow(input.now);
  // 替未來組裝（排程送出）時，快取裡是現在的天氣，不準就不帶
  const future = isFuturePromptNow(input.now);

  const aiSelf = view === "ai_self";
  if (aiSelf && input.imaginative) {
    lines.push(aiSelfImagineLine(userName));
  } else if (aiSelf) {
    const modelState = getAiSelfModelState(input.characterId);
    lines.push(...buildAiSelfIdentityLines(modelState?.model || input.modelName, userName));
    if (modelState?.pendingNotice && modelState.previous) {
      lines.push(`提醒：你剛換了模型，原本是 ${modelState.previous}，現在是 ${modelState.model}。可以自然地提一下，不用每次都講。`);
      if (buildAiSelfProfileLine(input.characterId)) lines.push(AI_SELF_HANDOFF_LINE);
    }
    const profileLine = buildAiSelfProfileLine(input.characterId);
    if (profileLine) lines.push(profileLine);
  }
  const met = input.offline === true && meetsOffline(input.characterId, ch);
  const vl = viewLine(view, ch?.meetMode ?? "");
  if (vl) lines.push(met ? vl.replace("平常和對方靠手機相通", "線上聊天時和對方靠手機相通") : vl);
  const note = worldNoteLine(input.characterId, input.characterName, userName, met);
  if (note) lines.push(note);

  const relLine = buildRelationshipLine(input.characterId, userName);
  if (relLine) lines.push(relLine);
  // 世界觀已說明見面狀況；只有使用者明確選了才補一句
  const meetDesc = chosenMeetDesc(ch);
  if (meetDesc) lines.push(`你們能不能見面：${meetDesc}${met ? "" : meetNoteTail(ch)}`);
  // 隔著世界給不了真的錢（想像類 App 不套）
  if (!input.imaginative && !canSendRealMoney(input.characterId, s)) lines.push(crossWorldMoneyLine(userName, moneyGapText(input.characterId, s)));

  // 定位只給看得到的角色；離開平常所在地時虛擬地名先不套用，回來再恢復
  const canSeeLocation = input.includeLocation === true && locationVisibleTo(s, input.characterId);
  // 只用這一輪取得的位置（chat-engine 每輪重新定位），不讀記憶體裡可能過時的結果
  const turnLocation = canSeeLocation ? input.location ?? null : null;
  const located = canSeeLocation ? locatedWeatherCity(s, turnLocation) : "";
  const userCity = located || (canSeeLocation ? homeWeatherCity(s) : s.user.city);
  // 定位到的城市只有開了「現在在哪裡」、又不在隱藏地點時才寫得出來；有虛擬地名時，離開平常的城市才寫
  const showLocated = !!located && turnLocation?.kind === "place" && locationShare(s).where && (!s.user.virtualName || awayFromHome(s, turnLocation).away);
  const userLabel = showLocated ? located : userPlaceLabel(s);
  // 天氣照查，不能寫的城市就不寫是哪裡
  const weatherLabel = showLocated ? located : s.user.virtualName || (userCity === s.user.city ? userPlaceLabel(s) : "");
  const locLine = canSeeLocation ? buildUserLocationLine(s, input.characterId, userName, turnLocation, now.getTime()) : "";
  // 這一輪寫得出她在別的城市時，填的那個是平常住的地方，不是現在所在地
  const userElsewhere = !showLocated && turnLocation?.kind === "place" && locationShare(s).where && awayFromHome(s, turnLocation).away;
  // 定位已經寫了「在○○一帶」（同一個地方）就不再另寫一行所在地
  if (userLabel && !(locLine && locLine.startsWith(`${userName}現在的定位：在${userLabel}`))) live.push(`${userName}${userElsewhere ? "平常住在" : "所在地"}：${userLabel}`);
  if (locLine) live.push(locLine);
  const timeAware = resolvePromptTimeAware(input.timeAware);
  const userLocal = s.user.timeZone && timeAware && !input.hasNowBlock ? localTime(s.user.timeZone, now) : "";
  if (userLocal) live.push(`${userName}那邊現在是：${userLocal}`);

  const charLabel = ch ? (ch.virtualName || (view === "parallel" ? "" : ch.city)) : "";
  if (!aiSelf) {
    if (charLabel) live.push(`你所在地：${charLabel}${inBrackets(apartNote(ch, userName))}`);
    else if (view === "parallel") live.push(`你所在地：你的世界${inBrackets("不要說出真實城市", apartNote(ch, userName))}`);
  }

  const beforeWeather = live.length;
  if (s.weatherEnabled && !future && !weatherCompanionActive()) {
    const uw = userCity ? weatherText(weatherLabel, `${userName}那邊`, readWeatherCache(userCity), s.user.timeZone) : "";
    if (uw) live.push(uw);
    if (!aiSelf && ch?.city && charLabel) {
      const cw = weatherText(charLabel, "你這邊", readWeatherCache(ch.city), input.characterTimeZone);
      if (cw) live.push(cw);
    }
    if (live.length > beforeWeather) live.push(WEATHER_MENTION_GUIDE);
  }

  if (s.holidaysEnabled && timeAware) {
    const uh = describeHolidayToday(s.user.city, s.user.timeZone, now);
    if (uh) live.push(`${userName}那邊今天：${uh}`);
    if (!aiSelf && ch?.city) {
      const chh = describeHolidayToday(ch.city, input.characterTimeZone, now);
      if (chh) live.push(`你這邊今天：${chh}`);
    }
  }

  return { stable: lines, live };
}

/**
 * 只有本體角色才有的那段（不帶所在地、天氣、節假日這些此刻的資訊）：
 * 一般 App 是本體身分說明；想像類 App 改成「一起想像」那一句。不是本體角色回空。
 */
export function buildAiSelfStableBlock(input: { characterId: string; userName?: string; modelName?: string; imaginative?: boolean }): string {
  if (!isAiSelfCharacter(input.characterId)) return "";
  const userName = input.userName?.trim() || "對方";
  const modelState = input.imaginative ? null : getAiSelfModelState(input.characterId);
  const lines = input.imaginative
    ? [aiSelfImagineLine(userName)]
    : buildAiSelfIdentityLines(modelState?.model || resolveAiSelfModelName(input.characterId) || input.modelName, userName);
  if (!input.imaginative) {
    // 剛換模型的提醒跟完整現實世界段同一句（只在換模型後的下一輪帶）
    if (modelState?.pendingNotice && modelState.previous) {
      lines.push(`提醒：你剛換了模型，原本是 ${modelState.previous}，現在是 ${modelState.model}。可以自然地提一下，不用每次都講。`);
      if (buildAiSelfProfileLine(input.characterId)) lines.push(AI_SELF_HANDOFF_LINE);
    }
    const profileLine = buildAiSelfProfileLine(input.characterId);
    if (profileLine) lines.push(profileLine);
  }
  return `### 本體\n${lines.map(l => `- ${l}`).join("\n")}`;
}

/**
 * 私聊以外、跟現實此刻有關的 App（脆回覆、時光信、邀約）用的現實世界段：不帶手機定位，
 * 本體角色的身分說明也在裡面。想像類 App（夢境、攻略本）只帶本體那段，不帶所在地與天氣。
 * 讀不到設定就回空，不擋生成。
 */
export function buildAppRealWorldBlock(input: { characterId: string; characterName: string; characterTimeZone?: string; userName?: string; modelName?: string; imaginative?: boolean; /** 組裝用的現在（毫秒），沒給就是此刻 */ now?: number }): string {
  try {
    if (input.imaginative) return buildAiSelfStableBlock(input);
    return buildRealWorldPromptBlock({ ...input, includeLocation: false });
  } catch {
    return "";
  }
}

/**
 * 想像類 App 不帶現實世界段，這裡只給兩個人平常各自住哪裡，免得把他住的地方寫成她的。
 * 天氣、時間、見面都不帶；兩邊都沒填、本體角色回空。
 */
export function buildHomesLine(characterId: string, characterName: string, userName: string): string {
  try {
    const s = loadRealWorldSettings(), ch = s.characters[characterId];
    if (ch?.worldView === "ai_self") return "";
    const his = ch ? ch.virtualName || (ch.worldView === "parallel" ? "" : ch.city) : "", hers = userPlaceLabel(s);
    return [his ? `${characterName}住在${his}` : "", hers ? `${userName}住在${hers}` : "", his && hers ? apartNote(ch, userName).replace(/^和.+?不在/, "兩地不在") : ""].filter(Boolean).join("；");
  } catch {
    return "";
  }
}

function groupViewText(view: WorldView, userName: string, meet: MeetMode): string {
  switch (view) {
    case "same": return `同世界，和${userName}在同一個現實世界`;
    case "same_far": return `遠距離，和${userName}同一個世界但分隔兩地`;
    case "parallel": return `平行，在另一個真實世界，${meet && meet !== "no" ? "平常" : "只"}靠手機和${userName}相通`;
    case "aware_fiction": return "架空，知道自己出自遊戲或動畫";
    default: return "";
  }
}

/** 群聊裡一位成員的世界觀補充：寫明只用在他自己身上 */
export function memberWorldNote(member: { id: string; name: string }, userName: string, cfg?: RealWorldCharacter, met = false): string {
  const note = worldNoteText(member.id, member.name, userName, cfg);
  return note ? `世界觀補充（${userName}寫的，只用在${member.name}身上；跟其他規則寫的不同時，${met ? "都照這段，只有見面照見面方式；裡面說的平常怎麼聯絡，是線上聊天的時候" : "包含能不能見面、怎樣算見面，都照這段"}）：${note}` : "";
}

export type GroupRealWorldDeps = {
  settings?: RealWorldSettings;
  readWeather?: (city: string) => WeatherEntry | null;
  /** 組裝用的現在（毫秒）；在未來時不帶天氣 */
  now?: number;
  realNow?: number;
  /** 群聊線下：沒選見面方式的不另外寫「不能見面」 */
  offline?: boolean;
};

/**
 * 群聊：每位成員一行所在地／天氣／世界觀／能不能見面。只讀設定與天氣快取，不連網；
 * 本體成員由本體段說明，這裡略過；什麼都沒設的成員不列。
 */
export function buildRealWorldGroupBlock(members: Array<{ id: string; name: string }>, userName: string, deps: GroupRealWorldDeps = {}): string {
  const s = deps.settings ?? loadRealWorldSettings();
  const readWeather = deps.readWeather ?? readWeatherCache;
  const realNow = deps.realNow ?? Date.now();
  const future = isFuturePromptNow(deps.now, realNow);
  const who = userName.trim() || "對方";
  const lines: string[] = [];
  for (const m of members) {
    const ch = s.characters[m.id];
    if (!ch) continue;
    const view: WorldView = ch.worldView ?? "default";
    if (view === "ai_self") continue;
    const parts: string[] = [];
    const place = ch.virtualName || (view === "parallel" ? "" : ch.city);
    if (place) parts.push(`所在地 ${place}${inBrackets(apartNote(ch, who))}`);
    else if (view === "parallel") parts.push(`所在地 他的世界${inBrackets("不說真實城市", apartNote(ch, who))}`);
    if (s.weatherEnabled && !future && !weatherCompanionActive() && ch.city && place) {
      const w = readWeather(ch.city);
      if (w && isCurrent(w.fetchedAt, realNow)) parts.push(groupWeather(w));
    }
    const viewText = groupViewText(view, who, ch.meetMode);
    const met = deps.offline === true && meetsOffline(m.id, ch);
    if (viewText) parts.push(`世界觀 ${met ? viewText.replace("平常靠手機", "線上聊天時靠手機") : viewText}`);
    // 平行、架空沒選：線上聊天當作不能見面（線下照舊見得到）
    const unchosenApart = !deps.offline && !ch.meetMode && (view === "parallel" || view === "aware_fiction");
    const meetDesc = unchosenApart ? describeMeetMode({ mode: "no", note: "" }) : chosenMeetDesc(ch);
    if (meetDesc) parts.push(`能不能見面 ${meetDesc}${met ? "" : meetNoteTail(ch)}`);
    if (!canSendRealMoney(m.id, s)) parts.push(`${moneyGapText(m.id, s)}，不能轉帳、發紅包或代付請求給${who}`);
    // 她寫的補充放這位成員的最後：可能有好幾行，前面幾項才不會被隔開
    const note = memberWorldNote(m, who, ch, met);
    if (note) parts.push(note);
    if (parts.length) lines.push(`${m.name}：${parts.join("；")}`);
  }
  // 使用者自己的所在地與天氣（私聊一直有，群聊以前只列成員）；群聊不帶即時定位，只用設定的城市
  if (lines.length) {
    const userPlace = s.location ? userPlaceLabel(s) : s.user?.virtualName || s.user?.city || "";
    const userParts: string[] = [];
    if (userPlace) userParts.push(`所在地 ${userPlace}`);
    if (s.weatherEnabled && !future && !weatherCompanionActive() && s.user?.city && userPlace) {
      const w = readWeather(s.user.city);
      if (w && isCurrent(w.fetchedAt, realNow)) userParts.push(groupWeather(w));
    }
    if (userParts.length) lines.push(`${who}（使用者）：${userParts.join("；")}`);
    if (lines.some(line => line.includes("天氣 "))) lines.push(WEATHER_MENTION_GUIDE.replaceAll("對方", who));
  }
  return lines.length ? `### 現實世界（成員）\n${lines.map(l => `- ${l}`).join("\n")}` : "";
}

/** 群聊：列出本體成員（是 AI 本人、目前模型），沒有本體成員就回空。 */
export function buildAiSelfGroupBlock(members: Array<{ id: string; name: string }>, userName = "對方"): string {
  const lines = members
    .filter(m => isAiSelfCharacter(m.id))
    .map(m => ({ ...m, note: memberWorldNote(m, userName.trim() || "對方") }))
    .map(m => `${m.name}：是 AI 本人，目前模型是 ${resolveAiSelfModelName(m.id) || "未知"}；不寫實體動作、不編造行程，只用手機說話；給不了真的錢，不轉帳、不發紅包${m.note ? `；${m.note}` : ""}`);
  return lines.length ? `### 本體\n${lines.map(l => `- ${l}`).join("\n")}` : "";
}

export { WORLD_VIEWS };

/** 接在其他規則後面用：前面空一行、自成一段（有標題）；沒有內容回空字串。 */
export function appRealWorldSection(input: Parameters<typeof buildAppRealWorldBlock>[0]): string {
  const block = buildAppRealWorldBlock(input);
  return block ? `\n${block}` : "";
}
