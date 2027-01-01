// lib/auto-api.ts — 「主動功能」頁：把不用她按就會呼叫模型的功能列在一起。
// 只讀寫各功能原本的設定，不另存一份；這裡只多記一件事：是不是全部暫停中。
import { INVITE_INTERVAL_MAX, canInvite, getInviteInterval, setInviteInterval } from "./float-invites";
import { canAutoSchedule, isAutoScheduleEnabled, setAutoScheduleEnabled } from "./auto-schedule";
import { loadCharacters } from "./character-storage";
import { isCharCallOn, setCharCallOn } from "./char-calls";
import { loadCharWallet, setCharWalletEnabled } from "./char-wallet";
import { isCompanionSayOn, setCompanionSayOn } from "./companion-line";
import { loadCustomAppTasks } from "./custom-app-host-api";
import { loadDiaryEntryTimerSettings, saveDiaryEntryTimerSettings } from "./diary-entry-storage";
import { applyDiaryTimerPatch, resolveDiaryTimerIds } from "./diary-entry-timer-plan";
import { AFTERTALK_CAP_MAX, aftertalkUsedLately, getAftertalkCap, isAftertalkOn, setAftertalkCap, setAftertalkOn } from "./group-aftertalk";
import { HIS_LETTER_DAYS, HIS_LETTER_DAYS_MAX, getHisLetterDays, isHisLettersOn, setHisLetterDays, setHisLettersOn } from "./his-letters";
import { loadIdleReconnectRules } from "./idle-reconnect-storage";
import { loadCalendarConfig, saveCalendarConfig } from "./calendar-storage";
import { loadMemoryConfig, saveMemoryConfig } from "./memory-storage";
import { loadMenstrualConfig, saveMenstrualConfig } from "./menstrual-storage";
import { MOMENTS_POST_DAYS_MAX, commonPostDays, getAutoPostDays, isAutoPostEnabled, type MomentsPostDays } from "./moments-autopost";
import { loadMomentsConfig, saveAutoPostDays, saveAutoPostEnabled } from "./moments-storage";
import { getMoodState, setMoodTrackEnabled } from "./mood-tracker";
import { loadCloudDailyCap, saveCloudDailyCap } from "./push-cloud-cap";
import { isAiSelfCharacter } from "./real-world/prompt";
import { loadNoteWallTimerSettings, saveNoteWallTimerSettings } from "./notewall-local";
import { bridgeConnection, loadBridgeRules, loadBridgeSettings, usesModel } from "./reality-bridge/storage";
import { loadFollowUpConfig, loadImageGenerationSettings, saveImageGenerationSettings } from "./settings-storage";
import { resolveVoiceConfig } from "./tts-service";
import { isSaidWakeOn, setSaidWakeOn } from "./said-wake-store";
import { setRandomVisit, visitHint } from "./random-visits";
import { isRandomVisitOn, visitPrefs } from "./random-visits-store";
import { loadTimedWakeSchedules } from "./timed-wake-storage";
import { isVoiceSometimesOn, setVoiceSometimesFor, setVoiceSometimesOn } from "./voice-sometimes";

export { isAutoApiPaused, setAutoApiPaused } from "./auto-api-pause";

export type AutoApiPerson = { id: string; name: string; /** 0＝關；天數那種是至少隔幾天，其他是 1 */ value: number };
export type AutoApiFeature = {
  id: string;
  group: "reach" | "life" | "reply";
  name: string;
  /** 一句白話說明 */
  desc: string;
  /** 照現在的設定大概多久用一次；算不準的寫什麼情況會用 */
  cost: string;
  on: boolean;
  /** 列上右邊的狀態 */
  status: string;
  /** 每個角色各自的設定 */
  people?: AutoApiPerson[];
  setPerson?: (id: string, value: number) => void;
  /** 全部打開、關掉時一次改完；沒給就一位位用 setPerson */
  setPeople?: (ids: string[], value: number) => void;
  /** 開的時候填至少隔幾天。keep：關掉再打開時接回他原本的天數 */
  days?: { max: number; preset: number; keep?: (id: string) => number };
  /** 開的時候填最少、最多隔幾天 */
  range?: { max: number; of: (id: string) => MomentsPostDays; common: MomentsPostDays; set: (ids: string[], days: MomentsPostDays) => boolean };
  /** 一個數字的設定 */
  number?: { label: string; unit: string; value: number; min: number; max: number; set: (value: number) => void };
  /** 整個開關；沒有就是看每個角色 */
  toggle?: (on: boolean) => void;
  /** 名字旁邊的小字 */
  note?: (id: string) => string;
  /** 誰還缺設定；action 是旁邊那顆小按鈕。平常只看開著的人，always：關著的也寫 */
  lacks?: { text: string; action: string; of: (id: string) => boolean; always?: boolean };
  /** 點開就放原本那一頁的設定，或每個角色自己的時段和次數 */
  body?: "followup" | "timed" | "visit";
  /** 設定在別的 App 裡：按了直接過去，返回時回到這頁 */
  go?: { label: string; app: "appmarket" | "realitybridge" };
  /** 全部暫停不管這一項 */
  ignoresPause?: boolean;
};

const DAY_HOURS = 24;
/** 不到一週一次的改用月說，不然 30 天一次也會寫成每週 1 次 */
const perWeek = (times: number) => times >= 1 ? `最多約每週 ${Math.ceil(times)} 次` : `最多約每月 ${Math.max(1, Math.ceil(times * 30 / 7))} 次`;
const none = "目前不會用";

export function listAutoApiFeatures(): AutoApiFeature[] {
  const characters = loadCharacters();
  const people = (value: (id: string) => number, keep: (id: string) => boolean = () => true): AutoApiPerson[] =>
    characters.filter(c => keep(c.id)).map(c => ({ id: c.id, name: c.name, value: value(c.id) }));
  const each = (list: AutoApiPerson[]) => {
    const on = list.filter(person => person.value > 0).length;
    return { on: on > 0, status: !list.length ? "沒有角色" : on === list.length ? "全部開" : on ? `${on} 位開` : "關" };
  };

  const invites = people(getInviteInterval, canInvite);
  const letters = people(id => isHisLettersOn(id) ? getHisLetterDays(id) : 0);
  const schedules = people(id => isAutoScheduleEnabled(id) ? 1 : 0, canAutoSchedule);
  const moods = people(id => getMoodState(id).enabled ? 1 : 0);
  const wallets = people(id => loadCharWallet(id).enabled ? 1 : 0, id => !isAiSelfCharacter(id));
  const moments = loadMomentsConfig();
  const posts = people(id => isAutoPostEnabled(moments, id) ? 1 : 0);
  const postTimes = posts.filter(p => p.value).reduce((sum, p) => sum + 7 / getAutoPostDays(moments, p.id).min, 0);
  const diary = loadDiaryEntryTimerSettings();
  const allIds = characters.map(c => c.id);
  const diaryIds = diary.enabled ? resolveDiaryTimerIds(diary, allIds) : [];
  const diaries = people(id => diaryIds.includes(id) ? 1 : 0);
  const care = loadMenstrualConfig();
  const cares = people(id => care.periodCareEnabled && care.periodCareCharacterIds.includes(id) ? 1 : 0);
  const aftertalks = people(id => isAftertalkOn(id) ? 1 : 0), aftertalkCap = getAftertalkCap(), aftertalkUsed = aftertalkUsedLately(7);
  const calendar = loadCalendarConfig();
  const reminders = loadIdleReconnectRules().length + loadTimedWakeSchedules().filter(item => !item.cancelled && item.source !== "said" && item.source !== "random").length;
  const saids = people(id => isSaidWakeOn(id) ? 1 : 0);
  const visits = people(id => isRandomVisitOn(id) ? 1 : 0), visitCap = visits.reduce((sum, p) => sum + (p.value ? visitPrefs(p.id).cap : 0), 0);
  // 取消、做完的不會再執行，不算
  const tasks = loadCustomAppTasks().filter(task => task.status === "pending" || task.status === "running").length;
  const callers = people(id => isCharCallOn(id) ? 1 : 0);
  const voices = people(id => isVoiceSometimesOn(id) ? 1 : 0);
  const wall = loadNoteWallTimerSettings(), photos = loadImageGenerationSettings().enabled;
  // 沒打開自動接收、雲端沒設好都不會自己跑
  const signals = loadBridgeSettings().enabled && bridgeConnection().ready ? loadBridgeRules().filter(rule => rule.enabled && usesModel(rule)).length : 0;
  const says = isCompanionSayOn();
  const cap = loadCloudDailyCap();
  const followUp = loadFollowUpConfig();
  const inviteTimes = invites.reduce((sum, p) => sum + (p.value ? 7 / p.value : 0), 0);
  const scheduleOn = schedules.filter(p => p.value).length;

  return [
    { id: "invite", group: "reach", name: "主動約你", desc: "約你出門，或約線上的事", ...each(invites), cost: inviteTimes ? perWeek(inviteTimes) : none, people: invites, setPerson: setInviteInterval, days: { max: INVITE_INTERVAL_MAX, preset: 5 } },
    { id: "letter", group: "reach", name: "主動寫信", desc: "想寫的時候，跟著回覆一起寫", ...each(letters), cost: "不多用，算在那則回覆裡", people: letters, setPerson: (id, value) => { if (value > 0) setHisLetterDays(id, value); setHisLettersOn(id, value > 0); }, days: { max: HIS_LETTER_DAYS_MAX, preset: HIS_LETTER_DAYS, keep: getHisLetterDays } },
    { id: "followup", group: "reach", name: "沒回時追著傳", desc: `他的「${followUp.anxietyFieldName}」到 ${followUp.anxietyThreshold} 才會追`, on: true, status: "看心情", cost: "來一次用 1 次 API", body: "followup" },
    { id: "calls", group: "reach", name: "主動打電話", desc: "想打就真的打來，語音和視訊", ...each(callers), cost: callers.some(p => p.value) ? "打來不多用，接了每說一次用 1 次" : none, people: callers, setPerson: (id, value) => setCharCallOn(id, value > 0), lacks: { text: "還沒設語音，接起來只有字幕", action: "去設定", of: id => !resolveVoiceConfig(id) } },
    { id: "voice", group: "reach", name: "自己傳語音", desc: "你沒開口，他偶爾也會傳語音條", ...each(voices), cost: "每條多用 1 次 API，你點開聽才算", people: voices, setPerson: (id, value) => setVoiceSometimesOn(id, value > 0), setPeople: (ids, value) => setVoiceSometimesFor(ids, value > 0), lacks: { text: "還沒設語音", action: "去設定", of: id => !resolveVoiceConfig(id)?.enableTTS, always: true } },
    { id: "reminder", group: "reach", name: "冷場和定時訊息", desc: "你排好他什麼時候來", on: reminders > 0, status: reminders ? `${reminders} 個` : "沒有", cost: reminders ? "來一次用 1 次 API" : none, body: "timed" },
    { id: "said", group: "reach", name: "說了晚點就會來", desc: "他說忙完再找你，時間到真的來", ...each(saids), cost: saids.some(p => p.value) ? "來一次用 1 次 API" : none, people: saids, setPerson: (id, value) => { setSaidWakeOn(id, value > 0); if (!value) void import("./said-wake").then(mod => mod.dropSaidWakesOf(id)).catch(() => undefined); } },
    { id: "random", group: "reach", name: "隨機找你", desc: "不一定哪天、幾點", ...each(visits), cost: visitCap ? `來一次 1 次 API，一天最多 ${visitCap} 次；他傳照片時多 1 次生圖` : none, people: visits, setPerson: (id, value) => setRandomVisit(id, { on: value > 0 }), note: visitHint, body: "visit" },
    { id: "aftertalk", group: "reach", name: "群聊完私下找你", desc: "群裡聊得夠多，停下來後才可能", ...each(aftertalks), cost: `${aftertalks.some(p => p.value) ? `一次用 1 次，一天最多 ${aftertalkCap} 次` : none}。最近 7 天用了 ${aftertalkUsed} 次`, people: aftertalks, setPerson: (id, value) => setAftertalkOn(id, value > 0), number: { label: "一天最多", unit: "次", value: aftertalkCap, min: 1, max: AFTERTALK_CAP_MAX, set: setAftertalkCap } },
    { id: "care", group: "reach", name: "經期關心", desc: "快來、正在來、結束時問候你", ...each(cares), cost: cares.some(p => p.value) ? "每次週期每位最多 3 次" : none, people: cares, setPerson: (id, value) => {
      const now = loadMenstrualConfig();
      const ids = now.periodCareEnabled ? now.periodCareCharacterIds.filter(item => item !== id) : [];
      const next = value ? [...ids, id] : ids;
      saveMenstrualConfig({ ...now, periodCareEnabled: next.length > 0, periodCareCharacterIds: next });
    } },
    { id: "company", group: "reach", name: "專注、背單字時說話", desc: "關掉改用內建的句子", on: says, status: says ? "開" : "關", cost: says ? "專注一輪最多 3 次，背完單字 1 次" : none, toggle: setCompanionSayOn },
    { id: "cloud", group: "reach", name: "關著 App 時的上限", desc: "到上限，當天就不再傳", on: true, status: `${cap} 次`, cost: `一天最多 ${cap} 次`, number: { label: "一天最多", unit: "次", value: cap, min: 10, max: 2000, set: value => { saveCloudDailyCap(value); } } },

    { id: "moments", group: "life", name: "自動發朋友圈", desc: "隔一陣子自己發一則動態", ...each(posts), cost: postTimes ? `${perWeek(postTimes)}，底下的留言另外算` : "只有你發文時，留言會用", people: posts, setPerson: (id, value) => saveAutoPostEnabled(id, value > 0), range: { max: MOMENTS_POST_DAYS_MAX, of: id => getAutoPostDays(moments, id), common: commonPostDays(posts.map(p => getAutoPostDays(moments, p.id))), set: saveAutoPostDays } },
    { id: "diary", group: "life", name: "定時寫日記", desc: `每 ${diary.intervalHours} 小時寫一篇`, ...each(diaries), cost: diaryIds.length ? perWeek(diaryIds.length * 7 * DAY_HOURS / diary.intervalHours) : none, people: diaries, setPerson: (id, value) => {
      const now = loadDiaryEntryTimerSettings();
      const ids = now.enabled ? resolveDiaryTimerIds(now, allIds).filter(item => item !== id) : [];
      const next = value ? [...ids, id] : ids;
      // 空名單會被當成全部角色：最後一位關掉時只停排程
      saveDiaryEntryTimerSettings(applyDiaryTimerPatch(now, next.length ? { enabled: true, characterIds: next } : { enabled: false }, allIds, Date.now()));
    }, number: { label: "隔多久寫一篇", unit: "小時", value: diary.intervalHours, min: 1, max: 720, set: value => saveDiaryEntryTimerSettings(applyDiaryTimerPatch(loadDiaryEntryTimerSettings(), { intervalHours: value }, allIds, Date.now())) } },
    { id: "schedule", group: "life", name: "自動排行程", desc: "這週還沒排的日子一次排完", ...each(schedules), cost: scheduleOn ? `約每週 ${scheduleOn} 次` : none, people: schedules, setPerson: (id, value) => setAutoScheduleEnabled(id, value > 0) },
    { id: "calendar", group: "life", name: "打開日曆時排行程", desc: "打開日曆，那週空著就排", on: calendar.autoGenerateEnabled, status: calendar.autoGenerateEnabled ? "開" : "關", cost: calendar.autoGenerateEnabled ? "看到空的那週用 1 次" : none, toggle: on => saveCalendarConfig({ ...loadCalendarConfig(), autoGenerateEnabled: on }) },
    { id: "wall", group: "life", name: "便籤牆定時寫", desc: "開著牆時寫，也會回", on: wall.enabled, status: wall.enabled ? "開" : "關", cost: wall.enabled ? "時間到，每位角色最多用 2 次" : none, toggle: on => saveNoteWallTimerSettings({ ...loadNoteWallTimerSettings(), enabled: on }), number: { label: "隔多久一次", unit: "分鐘", value: wall.intervalMinutes, min: 5, max: 10080, set: value => saveNoteWallTimerSettings({ ...loadNoteWallTimerSettings(), intervalMinutes: value }) } },
    { id: "bridge", group: "life", name: "現實橋收到訊號", desc: "你設的規則，收到就讓他回話", on: signals > 0, status: signals ? `${signals} 條` : "沒有", cost: signals ? "收到一次，每條規則最多用 2 次" : none, go: { label: "打開現實橋", app: "realitybridge" } },
    { id: "apps", group: "life", name: "安裝的 App 定時工作", desc: "從應用市場裝的 App 自己排的", on: tasks > 0, status: tasks ? `${tasks} 個` : "沒有", cost: tasks ? "看那個 App 怎麼寫，算不準" : none, go: { label: "打開應用市場", app: "appmarket" } },

    { id: "mood", group: "reply", name: "心情評估", desc: "回完再想一次他現在的心情", ...each(moods), cost: moods.some(p => p.value) ? "開著的角色，每次回覆多 1 次" : none, people: moods, setPerson: (id, value) => setMoodTrackEnabled(id, value > 0) },
    { id: "photo", group: "reply", name: "照片自動生圖", desc: "他傳照片時畫出來，不隨暫停停", on: photos, status: photos ? "開" : "關", cost: photos ? "一張用 1 次生圖 API" : none, toggle: on => saveImageGenerationSettings({ ...loadImageGenerationSettings(), enabled: on }), ignoresPause: true },
    { id: "wallet", group: "reply", name: "錢包記帳", desc: "照他做完的行程估花了多少", ...each(wallets), cost: wallets.some(p => p.value) ? "有行程做完時多 1 次，最快隔 30 分鐘" : none, people: wallets, setPerson: (id, value) => setCharWalletEnabled(id, value > 0) },
  ];
}

export type AutoMemory = { on: boolean; every: number };
export const loadAutoMemory = (): AutoMemory => { const config = loadMemoryConfig(); return { on: config.autoSummarizeEnabled, every: config.summarizationEventInterval }; };
export const saveAutoMemory = (on: boolean): void => { saveMemoryConfig({ ...loadMemoryConfig(), autoSummarizeEnabled: on }); };

/** 大部分角色用的那個值 */
export function commonValue(people: readonly AutoApiPerson[]): number {
  const count = new Map<number, number>();
  for (const { value } of people) count.set(value, (count.get(value) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}
