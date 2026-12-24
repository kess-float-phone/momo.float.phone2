import type { CalendarColorKey, CalendarOwnerType, CalendarScheduleItem, CalendarWeekPlan, CalendarAvailability } from "./calendar-types";
import {
  formatIsoDate,
  getOwnerStorageKey,
  getWeekDates,
  getWeekStartIso,
  getWeekdayLabel,
  isCalendarColorKey,
  isCalendarTimeRangeAllowed,
  normalizeTime,
  pickScheduleColorKey,
  sanitizeScheduleEmoji,
  sortScheduleItems,
  timeToMinutes,
  CALENDAR_MEETUP_LABEL,
} from "./calendar-utils";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadCharacters } from "./character-storage";
import { formatScheduleChangeLines, loadScheduleChanges, noteScheduleChange } from "./schedule-changes";
import { isUnagreedUserPlan, isUserPromise, loadUserPlanContext, NO_USER_PLAN_CONTEXT, planTitle, USER_PLAN_NOTE, USER_PLAN_TAG, type UserPlanContext } from "./schedule-user-plan";

const STORAGE_KEY = "ai_phone_calendar_plans_v1";
const CALENDAR_CONFIG_KEY = "ai_phone_calendar_config_v1";
/** 日程有任何變動（手動、聊天、自動排、自訂 App）：開著的畫面照這個重讀 */
export const CALENDAR_UPDATED_EVENT = "calendar-updated";
registerKvMigration(STORAGE_KEY);
registerKvMigration(CALENDAR_CONFIG_KEY);

type PersistedCalendarStore = {
  plans: CalendarWeekPlan[];
};

export type CalendarConfig = {
  autoGenerateEnabled: boolean;
  theme: string;
  /** 詳情頁時間軸一頁顯示的天數（1/2/3/5/7），預設 2 */
  daysPerPage: number;
};

const DEFAULT_CALENDAR_CONFIG: CalendarConfig = {
  autoGenerateEnabled: false,
  theme: "light",
  daysPerPage: 2,
};

export const CALENDAR_DAYS_PER_PAGE_OPTIONS = [1, 2, 3, 5, 7] as const;

export function normalizeCalendarDaysPerPage(value: unknown): number {
  const num = typeof value === "number" ? Math.round(value) : NaN;
  return (CALENDAR_DAYS_PER_PAGE_OPTIONS as readonly number[]).includes(num)
    ? num
    : DEFAULT_CALENDAR_CONFIG.daysPerPage;
}

/** 舊版主題 id → 新版主題 id（v2 改版後主題全部重定義） */
const LEGACY_THEME_MAP: Record<string, string> = {
  ocean: "light",
  orange: "cream",
  honey: "cream",
  melon: "mint",
};

export const CALENDAR_THEME_IDS = ["light", "dark", "cream", "mint", "mist", "sakura"] as const;

export function normalizeCalendarTheme(theme: unknown): string {
  if (typeof theme !== "string" || !theme) return DEFAULT_CALENDAR_CONFIG.theme;
  const mapped = LEGACY_THEME_MAP[theme] ?? theme;
  return (CALENDAR_THEME_IDS as readonly string[]).includes(mapped) ? mapped : DEFAULT_CALENDAR_CONFIG.theme;
}

/** 上次解析的結果：日程累積一年有好幾 MB，內容沒變就不重複解析。內容一變（字串不同）就重新解析。 */
let parsedStore: { raw: string; store: PersistedCalendarStore } | null = null;

/** 回傳的物件是共用的，只能讀；要改、要交出去的都先複製（下面各函式都是這樣做）。 */
function loadStore(): PersistedCalendarStore {
  if (typeof window === "undefined") return { plans: [] };
  try {
    const raw = kvGet(STORAGE_KEY);
    if (!raw) return { plans: [] };
    if (parsedStore?.raw === raw) return parsedStore.store;
    const parsed = JSON.parse(raw) as Partial<PersistedCalendarStore>;
    const store = { plans: Array.isArray(parsed.plans) ? parsed.plans : [] };
    parsedStore = { raw, store };
    return store;
  } catch {
    return { plans: [] };
  }
}

function saveStore(store: PersistedCalendarStore): void {
  if (typeof window === "undefined") return;
  const raw = JSON.stringify(store);
  // 存完畫面馬上會再讀：沒動到的週沿用，只有新的那幾週重新解析，不必整份重來
  const known = new Set(parsedStore?.store.plans);
  parsedStore = { raw, store: { plans: store.plans.map(plan => known.has(plan) ? plan : JSON.parse(JSON.stringify(plan))) } };
  kvSet(STORAGE_KEY, raw);
}

export function loadCalendarConfig(): CalendarConfig {
  if (typeof window === "undefined") return { ...DEFAULT_CALENDAR_CONFIG };
  try {
    const raw = kvGet(CALENDAR_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_CALENDAR_CONFIG };
    const parsed = { ...DEFAULT_CALENDAR_CONFIG, ...JSON.parse(raw) } as CalendarConfig;
    parsed.theme = normalizeCalendarTheme(parsed.theme);
    parsed.daysPerPage = normalizeCalendarDaysPerPage(parsed.daysPerPage);
    return parsed;
  } catch {
    return { ...DEFAULT_CALENDAR_CONFIG };
  }
}

export function saveCalendarConfig(config: CalendarConfig): void {
  if (typeof window === "undefined") return;
  kvSet(CALENDAR_CONFIG_KEY, JSON.stringify(config));
}

export function loadCalendarWeekPlan(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
): CalendarWeekPlan | null {
  const store = loadStore();
  const plan = store.plans.find(
    entry => entry.ownerType === ownerType && entry.ownerId === ownerId && entry.weekStart === weekStart,
  );
  if (!plan) return null;
  return {
    ...plan,
    items: sortScheduleItems((plan.items || [])
      .filter(item => isCalendarTimeRangeAllowed(item.startTime, item.endTime))
      .map(item => ({
        ...item,
        title: cleanScheduleTitle(item.title),
        weekday: item.weekday || getWeekdayLabel(item.date),
        colorKey: item.colorKey || pickScheduleColorKey(item.startTime),
      }))),
  };
}

export function loadOwnerCalendarPlans(
  ownerType: CalendarOwnerType,
  ownerId: string,
): CalendarWeekPlan[] {
  const store = loadStore();
  return store.plans
    .filter(entry => entry.ownerType === ownerType && entry.ownerId === ownerId)
    .map(entry => ({
      ...entry,
      items: sortScheduleItems((entry.items || [])
        .filter(item => isCalendarTimeRangeAllowed(item.startTime, item.endTime))
        .map(item => ({ ...item, title: cleanScheduleTitle(item.title) }))),
    }))
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}

export function saveCalendarWeekPlan(plan: CalendarWeekPlan): CalendarWeekPlan {
  const store = loadStore();
  const normalized: CalendarWeekPlan = {
    ...plan,
    updatedAt: new Date().toISOString(),
    items: sortScheduleItems(plan.items.map(item => ({
      ...item,
      weekday: item.weekday || getWeekdayLabel(item.date),
      colorKey: item.colorKey || pickScheduleColorKey(item.startTime),
    }))),
  };
  const nextPlans = store.plans.filter(
    entry => !(entry.ownerType === plan.ownerType && entry.ownerId === plan.ownerId && entry.weekStart === plan.weekStart),
  );
  nextPlans.push(normalized);
  saveStore({ plans: nextPlans });
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CALENDAR_UPDATED_EVENT));
  return normalized;
}

export function replaceCalendarWeekItems(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  items: CalendarScheduleItem[],
): CalendarWeekPlan {
  const existing = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
  const plan: CalendarWeekPlan = {
    id: existing?.id ?? `calendar_week_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    ownerType,
    ownerId,
    weekStart,
    items,
    updatedAt: new Date().toISOString(),
  };
  return saveCalendarWeekPlan(plan);
}

/**
 * 改時間、地點時沒帶到的欄位照舊：事情沒換，忙不忙、約好的標記就不能不見（狀態、晚點回覆都看它）。
 * 地點也沒換時細節才留，免得細節還寫著舊地方。
 */
export function carryScheduleExtras(
  prev: CalendarScheduleItem | undefined,
  next: Pick<CalendarScheduleItem, "title" | "location">,
): Partial<Pick<CalendarScheduleItem, "availability" | "agreed" | "detail">> {
  if (!prev || prev.title.trim() !== next.title.trim()) return {};
  return {
    ...(prev.availability ? { availability: prev.availability } : {}),
    ...(prev.agreed ? { agreed: true } : {}),
    ...(prev.detail && prev.location.trim() === next.location.trim() ? { detail: prev.detail } : {}),
  };
}

export function upsertCalendarScheduleItem(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  item: Omit<CalendarScheduleItem, "id" | "weekday" | "colorKey" | "createdAt" | "updatedAt"> & Partial<Pick<CalendarScheduleItem, "id" | "weekday" | "colorKey" | "createdAt" | "updatedAt">>,
): CalendarWeekPlan {
  const plan = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
  const existingItems = plan?.items ?? [];
  const now = new Date().toISOString();
  const prev = item.id ? existingItems.find(entry => entry.id === item.id) : undefined;
  const normalized: CalendarScheduleItem = {
    id: item.id ?? `calendar_item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    date: item.date,
    weekday: item.weekday || getWeekdayLabel(item.date),
    startTime: item.startTime,
    endTime: item.endTime,
    location: item.location.trim(),
    title: item.title.trim(),
    emoji: sanitizeScheduleEmoji(item.emoji),
    colorKey: item.colorKey || pickScheduleColorKey(item.startTime),
    source: item.source,
    ...(item.kind === "meetup" ? { kind: "meetup" as const } : {}),
    ...carryScheduleExtras(prev, item),
    ...(item.availability ? { availability: item.availability } : {}),
    ...(item.agreed ? { agreed: true } : {}),
    ...(item.detail?.trim() ? { detail: item.detail.trim().slice(0, 80) } : {}),
    createdAt: item.createdAt ?? prev?.createdAt ?? now,
    updatedAt: now,
  };
  const nextItems = existingItems.filter(entry => entry.id !== normalized.id);
  nextItems.push(normalized);
  if (ownerType === "character") noteScheduleChange(ownerId, normalized.id, prev, normalized);
  return replaceCalendarWeekItems(ownerType, ownerId, weekStart, nextItems);
}

export function deleteCalendarScheduleItem(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  itemId: string,
): CalendarWeekPlan {
  const plan = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
  const prev = plan?.items.find(item => item.id === itemId);
  if (ownerType === "character" && prev) noteScheduleChange(ownerId, itemId, prev, null);
  return replaceCalendarWeekItems(ownerType, ownerId, weekStart, (plan?.items ?? []).filter(item => item.id !== itemId));
}

export function formatCalendarScheduleForPrompt(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  /** 正要重排的那幾天：先不給舊的 AI 條目看，免得被原樣照抄 */
  hideGenerated?: ScheduleDateScope,
): string {
  const context = ownerType === "character" ? loadUserPlanContext(ownerId) : NO_USER_PLAN_CONTEXT;
  const aside = ownerType === "character" ? asideLines(ownerId, weekStart, context) : [];
  const stored = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
  const plan = stored && hideGenerated !== undefined
    ? { ...stored, items: stored.items.filter(item => item.source === "manual" || !inScope(item.date, hideGenerated)) }
    : stored;
  if (!plan || plan.items.length === 0) {
    return ["本週暫無明確日程安排。", ...aside].join("\n");
  }

  const grouped = new Map<string, CalendarScheduleItem[]>();
  for (const item of plan.items) {
    const arr = grouped.get(item.date) || [];
    arr.push(item);
    grouped.set(item.date, arr);
  }

  const lines = getWeekDates(weekStart)
    .map(date => {
      const items = sortScheduleItems(grouped.get(date) || []);
      if (items.length === 0) {
        return `${date} ${getWeekdayLabel(date)}：暫無明確安排`;
      }
      const summary = items
        .map(item => `${item.startTime}-${item.endTime} @${item.location || "未定"} ${item.kind === "meetup" && isUserPromise(item, context) ? `【${CALENDAR_MEETUP_LABEL}】` : ""}${planTitle(item, context)}${isUnagreedUserPlan(item, context) ? USER_PLAN_TAG : ""}`)
        .join("；");
      return `${date} ${getWeekdayLabel(date)}：${summary}`;
    });
  if (plan.items.some(item => isUnagreedUserPlan(item, context))) lines.push(USER_PLAN_NOTE);
  return [...lines, ...aside].join("\n");
}

const MAX_LATER_PROMISES = 4;
const LATER_DAYS = 14;

/**
 * 接在一週日程後面、日曆本身看不出來的三件事：這週以後已經約好的、改過或取消的、約好的時間已經過了。
 * 只有看這週或之後的週才寫；看舊的週不用。
 */
function asideLines(ownerId: string, weekStart: string, context: UserPlanContext): string[] {
  const timeZone = normalizeTimeZone(loadCharacters().find(character => character.id === ownerId)?.timeZone) ?? getSystemTimeZone();
  const wall = zonedWallClock(new Date(), timeZone);
  const today = formatIsoDate(wall);
  if (weekStart < getWeekStartIso(wall)) return [];
  const items = loadOwnerCalendarPlans("character", ownerId).flatMap(plan => plan.items);
  const promised = items.filter(item => (item.kind === "meetup" || item.agreed) && isUserPromise(item, context));
  const weekEnd = getWeekDates(weekStart)[6];
  const last = formatIsoDate(new Date(wall.getFullYear(), wall.getMonth(), wall.getDate() + LATER_DAYS));
  const later = promised.filter(item => item.date > weekEnd && item.date <= last).slice(0, MAX_LATER_PROMISES);
  const nowClock = `${String(wall.getHours()).padStart(2, "0")}:${String(wall.getMinutes()).padStart(2, "0")}`;
  const over = promised.some(item => item.date >= weekStart && item.date <= weekEnd
    && (item.date < today || (item.date === today && item.endTime <= nowClock)));
  return [
    ...(later.length ? [`之後已經約好的：${later.map(item => `${item.date} ${getWeekdayLabel(item.date)} ${item.startTime}-${item.endTime} @${item.location || "未定"} ${planTitle(item, context)}`).join("；")}`] : []),
    ...formatScheduleChangeLines(loadScheduleChanges(ownerId, today, items), (title, id) => planTitle({ id, title }, context)),
    ...(over ? ["約好的時間已經過了的：有沒有真的做，看聊天和線下紀錄；沒提過就禁止說成已經一起做過，可以問對方。"] : []),
  ];
}

const AVAILABILITY_PROMPT: Record<string, string> = { free: "空閒", busy: "忙碌，抽空看手機", dnd: "繁忙，沒辦法看手機" };

export function formatCalendarScheduleItemForPrompt(item: Pick<CalendarScheduleItem, "startTime" | "endTime" | "location" | "title"> & Partial<Pick<CalendarScheduleItem, "id" | "availability" | "detail" | "source" | "kind" | "agreed">>, context: UserPlanContext = NO_USER_PLAN_CONTEXT): string {
  const extra = [item.detail?.trim(), item.availability ? AVAILABILITY_PROMPT[item.availability] : ""].filter(Boolean).join("；");
  return `${item.startTime}-${item.endTime} @${item.location || "未定"} ${planTitle(item, context)}${isUnagreedUserPlan(item, context) ? USER_PLAN_TAG : ""}${extra ? `（${extra}）` : ""}`;
}

/** 把某時區的牆上時間轉成本機 Date（年月日時分相同），讓既有以本機時間計算的函式照那個時區算 */
export function zonedWallClock(date: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
  return new Date(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
}

export function getCurrentCalendarScheduleForPrompt(
  ownerType: CalendarOwnerType,
  ownerId: string,
  now = new Date(),
  /** 角色設了自己的時區時，照他那邊的日期和鐘點判斷「現在進行中」（沒給就用裝置時區） */
  timeZone?: string | null,
): string {
  const tz = normalizeTimeZone(timeZone);
  if (tz) now = zonedWallClock(now, tz);
  const date = formatIsoDate(now);
  const weekStart = getWeekStartIso(now);
  const currentMinute = now.getHours() * 60 + now.getMinutes();
  const plan = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
  if (!plan) return "無";

  const activeItems = sortScheduleItems(plan.items).filter(item => {
    if (item.date !== date) return false;
    const start = timeToMinutes(item.startTime);
    const end = timeToMinutes(item.endTime);
    if (Number.isNaN(start) || Number.isNaN(end)) return false;
    return start <= currentMinute && currentMinute < end;
  });

  if (activeItems.length === 0) return "無";
  const context = ownerType === "character" ? loadUserPlanContext(ownerId) : NO_USER_PLAN_CONTEXT;
  return activeItems.map(item => formatCalendarScheduleItemForPrompt(item, context)).join("；");
}

/** 要處理哪幾天：沒給＝整週，單一日期，或好幾天 */
export type ScheduleDateScope = string | readonly string[] | undefined;

function inScope(date: string, scope: ScheduleDateScope): boolean {
  if (scope === undefined) return true;
  return typeof scope === "string" ? date === scope : scope.includes(date);
}

/**
 * 以前模型在 emoji 那段填了文字（例如「某某|去開會」）時會整段併進標題：顯示時拿掉分隔線前面那小段。
 */
export function cleanScheduleTitle(title: string): string {
  if (!title.includes("|")) return title;
  const parts = title.split("|").map(part => part.trim()).filter(Boolean);
  if (parts.length > 1 && Array.from(parts[0]).length <= 4) parts.shift();
  return parts.join("，") || title.replace(/\|/g, "").trim();
}

export function buildCalendarScheduleMarker(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  hideGenerated?: ScheduleDateScope,
): string {
  const ownerLabel = ownerType === "user" ? "使用者" : "角色";
  return [
    `當前檢視周起始日期：${weekStart}`,
    `${ownerLabel}本週日程：`,
    formatCalendarScheduleForPrompt(ownerType, ownerId, weekStart, hideGenerated),
  ].join("\n");
}

export function normalizeGeneratedScheduleItems(
  rawItems: Array<{
    date: string;
    startTime: string;
    endTime: string;
    location: string;
    title: string;
    emoji?: string;
    colorKey?: CalendarColorKey;
    kind?: "meetup";
    agreed?: boolean;
    availability?: CalendarAvailability;
    detail?: string;
  }>,
): CalendarScheduleItem[] {
  const now = new Date().toISOString();
  return sortScheduleItems(
    rawItems
      .map(item => ({
        id: `calendar_item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        date: item.date,
        weekday: getWeekdayLabel(item.date),
        startTime: normalizeTime(item.startTime) || item.startTime,
        endTime: normalizeTime(item.endTime) || item.endTime,
        location: item.location.trim(),
        title: item.title.trim(),
        emoji: sanitizeScheduleEmoji(item.emoji),
        colorKey: isCalendarColorKey(item.colorKey) ? item.colorKey : pickScheduleColorKey(item.startTime),
        source: "generated" as const,
        ...(item.kind === "meetup" ? { kind: "meetup" as const } : {}),
        ...(item.agreed ? { agreed: true } : {}),
        ...(item.availability ? { availability: item.availability } : {}),
        ...(item.detail?.trim() ? { detail: item.detail.trim().slice(0, 80) } : {}),
        createdAt: now,
        updatedAt: now,
      }))
      .filter(item => isCalendarTimeRangeAllowed(item.startTime, item.endTime)),
  );
}

export function cloneWeekPlanWithManualEdits(
  ownerType: CalendarOwnerType,
  ownerId: string,
  weekStart: string,
  generatedItems: CalendarScheduleItem[],
  scope?: ScheduleDateScope,
): CalendarWeekPlan {
  const existing = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
  const existingItems = existing?.items ?? [];
  // 只換其中幾天時：其他日期的條目原樣保留，只有那幾天的手動條目參與去重
  const manualItems = existingItems.filter(item => item.source === "manual" && inScope(item.date, scope));
  const nextItems = generatedItems.filter(item => item.source !== "manual" && inScope(item.date, scope));
  nextItems.push(...existingItems.filter(item => !inScope(item.date, scope)));
  for (const item of manualItems) {
    const collides = nextItems.find(
      entry =>
        entry.date === item.date &&
        entry.startTime === item.startTime &&
        entry.endTime === item.endTime &&
        entry.title === item.title,
    );
    if (!collides) {
      nextItems.push(item);
    }
  }
  return replaceCalendarWeekItems(ownerType, ownerId, weekStart, nextItems);
}

export function validateScheduleDraft(item: {
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  title: string;
}): string | null {
  const start = normalizeTime(item.startTime);
  const end = normalizeTime(item.endTime);
  if (!item.date || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) return "請選擇日期";
  if (!start || !end) return "請輸入正確的時間格式";
  if (start >= end) return "結束時間需要晚於開始時間";
  if (!item.title.trim()) return "請輸入事項";
  return null;
}

export function getCalendarOwnerLabel(ownerType: CalendarOwnerType, ownerName: string): string {
  return ownerType === "user" ? `${ownerName}的日程` : `${ownerName}的日程`;
}

export function getCalendarOwnerKey(ownerType: CalendarOwnerType, ownerId: string): string {
  return getOwnerStorageKey(ownerType, ownerId);
}
