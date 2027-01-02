"use client";

import { BackIcon } from "@/components/ui/back-icon";
import { isAutoApiPaused } from "@/lib/auto-api-pause";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, Check, HeartPulse, Plus, Trash2, Users, Wand2, X } from "lucide-react";
import { Avatar } from "./ui/primitives";
import { SessionCustomCSS } from "@/components/ui/session-custom-css";
import { ContentDialog } from "@/components/ui/modal";
import { CalendarDayMemories } from "@/components/calendar/day-memories";
import { DAY_MEMORY_SOURCES, loadMilestones, setMilestone, type DayMemory } from "@/lib/day-memories";
import CSSSchemeBar from "@/components/ui/css-scheme-picker";
import { CALENDAR_CSS_EXAMPLE } from "@/lib/css-examples";
import { kvGet, kvSet, kvRemove } from "@/lib/kv-db";
import { Input } from "./ui/form";
import type { CalendarOwnerType, CalendarScheduleItem, CalendarWeekPlan } from "@/lib/calendar-types";
import {
  CALENDAR_DAYS_PER_PAGE_OPTIONS,
  CALENDAR_THEME_IDS,
  carryScheduleExtras,
  deleteCalendarScheduleItem,
  loadCalendarConfig,
  loadOwnerCalendarPlans,
  saveCalendarConfig,
  upsertCalendarScheduleItem,
  validateScheduleDraft,
  zonedWallClock,
} from "@/lib/calendar-storage";
import { createDefaultScheduleDraft, generateTodayCalendarSchedule, generateWeeklyCalendarSchedule, remainingWeekDates } from "@/lib/calendar-engine";
import { loadCharacters } from "@/lib/character-storage";
import { allHiddenIn, hasCustomOrder, orderByCharacter, visibleCharacters } from "@/lib/character-view";
import { useCharacterView } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import { loadChatSessions } from "@/lib/chat-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import {
  CALENDAR_MEETUP_LABEL,
  formatIsoDate,
  formatMonthDay,
  getWeekdayLabel,
  getWeekStartIso,
  parseIsoDate,
  timeToMinutes,
  pickScheduleColorKey,
  sanitizeScheduleEmoji,
} from "@/lib/calendar-utils";
import { readNumber } from "@/lib/number-draft";
import {
  buildMenstrualDayMap,
  cancelFinishCurrentPeriod,
  cancelCurrentPeriodStart,
  finishCurrentPeriod,
  deleteMenstrualRecord,
  getMenstrualSummary,
  loadMenstrualConfig,
  loadMenstrualRecords,
  saveMenstrualConfig,
  startCurrentPeriod,
  validateMenstrualSettings,
  type MenstrualRecord,
} from "@/lib/menstrual-storage";
import { scheduleTimeZoneOf } from "@/lib/char-routine";
import { clearScheduleFailures, noteScheduleFailure, scheduleFailureOn } from "@/lib/calendar-failures";
import { settleCancelledPlans } from "@/lib/cancelled-plans";
import { isUserPromise, loadUserPlanContext, NO_USER_PLAN_CONTEXT } from "@/lib/schedule-user-plan";
import { findUnsureCompanions, syncSharedSchedule } from "@/lib/schedule-relations";
import { CalendarMonthPage } from "./calendar/month-page";
import { CalendarDetailPage } from "./calendar/detail-page";
import { CalendarEventEditModal, type CalendarEventDraft } from "./calendar/event-edit-modal";
import { CalendarDialog } from "./calendar/calendar-dialog";
import { CalendarBatchDialog } from "./calendar/batch-dialog";
import { useGenerationRunning } from "@/lib/use-generation-running";
import { hasAutoAttemptedToday, noteAutoAttempt } from "@/lib/calendar-auto-attempt";

/** 整週排完的提示；有幾天沒排到就講清楚是哪幾天 */
/** 只排今天、寫到一半：說清楚排到幾點 */
function describeTodayResult(result: { items?: { endTime: string }[]; missingDates?: string[] }): string {
  if (!result.missingDates?.length) return "今天的行程已生成";
  const last = (result.items ?? []).map(item => item.endTime).sort().at(-1);
  return `今天的行程${last ? `只排到 ${last}` : "沒排完"}，可以再按一次`;
}

function describeWeekResult(missingDates: string[] | undefined, done: string): string {
  if (!missingDates?.length) return done;
  return `其他天排好了，${missingDates.map(date => `${formatMonthDay(date)} ${getWeekdayLabel(date)}`).join("、")}沒排完，可以再按一次`;
}

type OwnerOption = {
  key: string;
  ownerType: CalendarOwnerType;
  ownerId: string;
  name: string;
  avatar?: string | null;
};

const CALENDAR_THEMES: Array<{ id: (typeof CALENDAR_THEME_IDS)[number]; name: string }> = [
  { id: "light", name: "預設" },
  { id: "dark", name: "深色" },
  { id: "cream", name: "奶油" },
  { id: "mint", name: "薄荷" },
  { id: "mist", name: "霧紫" },
  { id: "sakura", name: "櫻粉" },
];

function buildOwnerOptions(): OwnerOption[] {
  const options: OwnerOption[] = [];
  const identity = resolveUserIdentity(undefined, "calendar") ?? resolveUserIdentity() ?? null;
  options.push({
    key: "user:me",
    ownerType: "user",
    ownerId: "self",
    name: identity?.name?.trim() || "我",
    avatar: identity?.avatarUrl || null,
  });
  for (const char of visibleCharacters("calendar", loadCharacters())) {
    options.push({
      key: `character:${char.id}`,
      ownerType: "character",
      ownerId: char.id,
      name: char.name,
      avatar: char.avatar,
    });
  }
  return options;
}

type PeriodCareCharacterOption = {
  characterId: string;
  name: string;
  avatar?: string | null;
};

function buildPeriodCareCharacterOptions(): PeriodCareCharacterOption[] {
  const characters = loadCharacters();
  const characterById = new Map(characters.map(char => [char.id, char]));
  // 照真正的時刻比：同一刻在不同時區寫出來的字不一樣
  const at = (time: string) => Date.parse(time) || 0;
  const latestSessionByCharacter = new Map<string, ReturnType<typeof loadChatSessions>[number]>();
  for (const session of loadChatSessions()) {
    if (session.isGroup) continue;
    const character = characterById.get(session.contactId);
    if (!character) continue;
    const existing = latestSessionByCharacter.get(session.contactId);
    if (!existing || at(session.updatedAt) > at(existing.updatedAt)) {
      latestSessionByCharacter.set(session.contactId, session);
    }
  }
  // 經期關心是自動的設定：在日曆隱藏的人也列，才關得掉
  const recentFirst = Array.from(latestSessionByCharacter.values()).sort((a, b) => at(b.updatedAt) - at(a.updatedAt));
  return (hasCustomOrder() ? orderByCharacter(recentFirst, session => session.contactId) : recentFirst)
    .map(session => {
      const character = characterById.get(session.contactId)!;
      return {
        characterId: character.id,
        name: session.alias || character.name,
        avatar: character.avatar,
      };
    });
}

function formatSimpleDate(dateText: string | null): string {
  if (!dateText) return "待記錄";
  const date = parseIsoDate(dateText);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

export function PhoneCalendarApp({
  onClose,
  onNotice,
}: {
  onClose: () => void;
  onNotice?: (text: string) => void;
}) {
  const [owners, setOwners] = useState<OwnerOption[]>(() => buildOwnerOptions());
  const [selectedKey, setSelectedKey] = useState<string>(() => owners[0]?.key ?? "user:me");
  const [view, setView] = useState<"month" | "detail">("month");
  const [selectedDate, setSelectedDate] = useState<string>(() => formatIsoDate(new Date()));
  const [detailKey, setDetailKey] = useState(0);
  const [ownerPlans, setOwnerPlans] = useState<CalendarWeekPlan[]>([]);
  const [config, setConfig] = useState(() => loadCalendarConfig());
  const [menstrualConfig, setMenstrualConfig] = useState(() => loadMenstrualConfig());
  const [menstrualRecords, setMenstrualRecords] = useState<MenstrualRecord[]>(() => loadMenstrualRecords());
  const [deleteRequest, setDeleteRequest] = useState<{ label: string; confirm: () => void } | null>(null);
  const [showThemePanel, setShowThemePanel] = useState(false);
  const [showDaysPanel, setShowDaysPanel] = useState(false);
  const [showMenstrualSettings, setShowMenstrualSettings] = useState(false);
  const [isRunning, setIsGenerating] = useState(false);
  // 離開日曆時他的行程還在排：回來照樣顯示排程中，不會再送一次
  const ownerRunning = useGenerationRunning(`calendar:${owners.find(owner => owner.key === selectedKey)?.ownerId ?? ""}`);
  const isGenerating = isRunning || ownerRunning;
  const [showGenerateConfirm, setShowGenerateConfirm] = useState(false);
  const [generateScope, setGenerateScope] = useState<"week" | "today">("week");
  const [showAutoConfirm, setShowAutoConfirm] = useState(false);
  const [fabMenuOpen, setFabMenuOpen] = useState(false);
  const autoAttemptedRef = useRef<Set<string>>(new Set());
  const [editingItem, setEditingItem] = useState<(CalendarEventDraft & { originalDate?: string; /** 打開時別週已經有同一個編號的：那是另一筆，不能動到 */ twinWeeks?: string[] }) | null>(null);
  const autoGenerateEnabled = config.autoGenerateEnabled;

  const [menstrualDraft, setMenstrualDraft] = useState<{
    cycleLength: string;
    periodLength: string;
    periodCareEnabled: boolean;
    periodCareCharacterIds: string[];
    periodCareLeadDays: "1" | "2" | "3";
  }>(() => {
    const initial = loadMenstrualConfig();
    return {
      cycleLength: String(initial.cycleLength),
      periodLength: String(initial.periodLength),
      periodCareEnabled: initial.periodCareEnabled,
      periodCareCharacterIds: initial.periodCareCharacterIds,
      periodCareLeadDays: String(initial.periodCareLeadDays) as "1" | "2" | "3",
    };
  });

  const [calendarCustomCss, setCalendarCustomCss] = useState(() =>
    typeof window !== "undefined" ? kvGet("calendar-custom-css") || "" : ""
  );
  const [appliedCalendarCss, setAppliedCalendarCss] = useState(() =>
    typeof window !== "undefined" ? kvGet("calendar-custom-css") || "" : ""
  );
  const handleApplyCalendarCss = () => {
    const trimmed = calendarCustomCss.trim();
    if (trimmed) kvSet("calendar-custom-css", trimmed);
    else kvRemove("calendar-custom-css");
    setAppliedCalendarCss(trimmed);
    window.dispatchEvent(new CustomEvent("calendar-css-updated", { detail: trimmed }));
    onNotice?.(trimmed ? "已套用自訂 CSS" : "已清除自訂 CSS");
  };
  // 小卷等外部來源即時更新日曆自訂 CSS
  useEffect(() => {
    const onCSSUpdate = (e: Event) => {
      const css = (e as CustomEvent).detail || "";
      setAppliedCalendarCss(css);
      setCalendarCustomCss(css);
    };
    window.addEventListener("calendar-css-updated", onCSSUpdate);
    return () => window.removeEventListener("calendar-css-updated", onCSSUpdate);
  }, []);

  const selectedOwner = useMemo(
    () => owners.find(owner => owner.key === selectedKey) ?? owners[0] ?? null,
    [owners, selectedKey],
  );
  // 角色照他自己的時區，「今天」「現在」才標得對
  const ownerNow = () => {
    const wall = selectedOwner?.ownerType === "character" ? zonedWallClock(new Date(), scheduleTimeZoneOf(selectedOwner.ownerId)) : new Date();
    return { date: formatIsoDate(wall), minute: wall.getHours() * 60 + wall.getMinutes() };
  };
  const todayIso = ownerNow().date;
  // 等回覆的時候可能切到別人：回來時讀現在看著的那位
  const shownOwnerRef = useRef(selectedOwner);
  shownOwnerRef.current = selectedOwner;
  const weekStart = useMemo(() => getWeekStartIso(parseIsoDate(selectedDate)), [selectedDate]);
  // 有彈窗開著時，背後的月曆／行程頁設 inert：點不到、Tab 也跳不進去
  const [showBatch, setShowBatch] = useState(false);
  const [openMemory, setOpenMemory] = useState<{ memory: DayMemory; name: string } | null>(null);
  const [milestones, setMilestones] = useState(() => loadMilestones());
  const modalOpen =
    showBatch ||
    !!openMemory ||
    showThemePanel ||
    showDaysPanel ||
    showMenstrualSettings ||
    !!editingItem ||
    (showGenerateConfirm && !!selectedOwner) ||
    (showAutoConfirm && !!selectedOwner);
  // 右下角行程選單：Esc 也能收起
  useEffect(() => {
    if (!fabMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFabMenuOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [fabMenuOpen]);

  const itemsByDate = useMemo(() => {
    const map = new Map<string, CalendarScheduleItem[]>();
    for (const plan of ownerPlans) {
      for (const item of plan.items) {
        const list = map.get(item.date) || [];
        list.push(item);
        map.set(item.date, list);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.startTime.localeCompare(b.startTime));
    }
    return map;
  }, [ownerPlans]);

  // 經期標註：覆蓋月曆頁 ±1 年範圍
  const cycleMap = useMemo(() => {
    if (selectedOwner?.ownerType !== "user") return null;
    const today = parseIsoDate(todayIso);
    const start = formatIsoDate(new Date(today.getFullYear() - 1, today.getMonth(), 1));
    const end = formatIsoDate(new Date(today.getFullYear() + 1, today.getMonth() + 1, 0));
    return buildMenstrualDayMap(start, end, menstrualRecords, menstrualConfig);
  }, [selectedOwner, todayIso, menstrualRecords, menstrualConfig]);

  const menstrualSummary = useMemo(
    () => getMenstrualSummary(menstrualRecords, menstrualConfig, selectedDate),
    [menstrualRecords, menstrualConfig, selectedDate],
  );
  const periodCareCharacterOptions = useMemo(
    () => (showMenstrualSettings ? buildPeriodCareCharacterOptions() : []),
    [showMenstrualSettings],
  );

  const characterView = useCharacterView();
  useEffect(() => {
    setOwners(buildOwnerOptions());
  }, [characterView]);
  const allHidden = useMemo(() => allHiddenIn("calendar", loadCharacters().map(item => item.id)), [owners]);

  /** 排完（或沒排成）記一下：沒排成的原因留在那幾天的卡片上。只是排隊、還沒真的去排的不記 */
  const noteScheduleResult = (owner: OwnerOption, dates: readonly string[], scope: "week" | "today", result: { success: boolean; error?: string; calls?: number }) => {
    if (result.success) clearScheduleFailures(owner.key, dates);
    else if (result.calls !== undefined) {
      const items = loadOwnerCalendarPlans(owner.ownerType, owner.ownerId).flatMap(plan => plan.items);
      noteScheduleFailure(owner.key, dates, { text: result.error || "這次沒排成", scope }, date => items.filter(item => item.date === date));
    }
  };

  const refreshPlans = () => {
    const shown = shownOwnerRef.current;
    if (shown) setOwnerPlans(loadOwnerCalendarPlans(shown.ownerType, shown.ownerId));
  };

  useEffect(() => {
    if (!selectedOwner) return;
    // 她剛說取消、他還沒回的先標上再讀
    if (selectedOwner.ownerType === "character") settleCancelledPlans(selectedOwner.ownerId);
    setOwnerPlans(loadOwnerCalendarPlans(selectedOwner.ownerType, selectedOwner.ownerId));
  }, [selectedOwner]);

  // 聊天/工具呼叫改動行程後重新整理
  useEffect(() => {
    const handler = () => {
      if (!selectedOwner) return;
      setOwnerPlans(loadOwnerCalendarPlans(selectedOwner.ownerType, selectedOwner.ownerId));
    };
    window.addEventListener("calendar-updated", handler);
    return () => window.removeEventListener("calendar-updated", handler);
  }, [selectedOwner]);

  // 離開期間排完的：回到這頁時更新
  useEffect(() => {
    if (!ownerRunning) refreshPlans();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerRunning]);

  // 每週自動生成（僅角色）
  useEffect(() => {
    if (isAutoApiPaused() || !selectedOwner || !autoGenerateEnabled || selectedOwner.ownerType !== "character" || isGenerating) return;
    const autoKey = `${selectedOwner.ownerType}:${selectedOwner.ownerId}:${weekStart}`;
    // 今天自動排過這一週（成功或失敗）就不再自動送：重新打開日曆不會每次都多扣一次，要重排按「排這一週」
    if (autoAttemptedRef.current.has(autoKey) || hasAutoAttemptedToday(autoKey)) return;
    // 月曆頁只自動排這一週：翻月、點日期看看時不能順便花呼叫；要排別週請打開那週的時間軸或按「排這一週」
    if (view === "month" && weekStart !== getWeekStartIso(parseIsoDate(todayIso))) return;
    const existing = loadOwnerCalendarPlans(selectedOwner.ownerType, selectedOwner.ownerId)
      .find(plan => plan.weekStart === weekStart);
    if (existing && existing.items.length > 0) return;
    // 翻到已經過完的週：不補排
    if (remainingWeekDates(weekStart, todayIso).length === 0) return;
    void (async () => {
      autoAttemptedRef.current.add(autoKey);
      noteAutoAttempt(autoKey);
      setIsGenerating(true);
      const result = await generateWeeklyCalendarSchedule(selectedOwner.ownerType, selectedOwner.ownerId, weekStart);
      noteScheduleResult(selectedOwner, remainingWeekDates(weekStart, todayIso), "week", result);
      setIsGenerating(false);
      if (!result.success) {
        onNotice?.(result.error || "自動生成失敗");
        return;
      }
      refreshPlans();
      onNotice?.(describeWeekResult(result.missingDates, "已自動排好這週的行程"));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoGenerateEnabled, isGenerating, selectedOwner, view, weekStart]);

  // ── 事件編輯 ──
  const openNewDraft = (date: string) => {
    const base = createDefaultScheduleDraft(date);
    setEditingItem({
      ownerKey: selectedOwner?.key,
      date: base.date,
      startTime: base.startTime,
      endTime: base.endTime,
      location: base.location,
      title: base.title,
      emoji: base.emoji,
    });
  };

  const copiesOf = (itemId: string) => selectedOwner
    ? loadOwnerCalendarPlans(selectedOwner.ownerType, selectedOwner.ownerId).flatMap(plan => plan.items.filter(item => item.id === itemId).map(item => ({ weekStart: plan.weekStart, item })))
    : [];

  /** 打開的那一筆現在存著的樣子：先看它原本那一週，不在了再看是不是搬到別週；同編號的另一筆不算 */
  const findEditing = () => {
    if (!editingItem?.id) return undefined;
    const openedWeek = getWeekStartIso(parseIsoDate(editingItem.originalDate || editingItem.date));
    const copies = copiesOf(editingItem.id);
    return copies.find(copy => copy.weekStart === openedWeek) ?? copies.find(copy => !editingItem.twinWeeks?.includes(copy.weekStart));
  };

  const openEditItem = (item: CalendarScheduleItem) => {
    const itemWeek = getWeekStartIso(parseIsoDate(item.date));
    setEditingItem({
      twinWeeks: copiesOf(item.id).map(copy => copy.weekStart).filter(week => week !== itemWeek),
      id: item.id,
      ownerKey: selectedOwner?.key,
      date: item.date,
      endDate: item.date,
      originalDate: item.date,
      startTime: item.startTime,
      endTime: item.endTime,
      location: item.location,
      title: item.title,
      emoji: item.emoji || "",
      colorKey: item.colorKey,
      kind: item.kind,
    });
  };

  const handleSaveDraft = () => {
    if (!selectedOwner || !editingItem) return;
    if (editingItem.ownerKey !== selectedOwner.key) {
      onNotice?.("這個角色現在不在日曆裡，沒有儲存");
      return;
    }
    // 照現在存著的那筆改：打開之後可能在別處改過、刪掉了
    const saved = findEditing(), original = saved?.item;
    if (editingItem.id && !original) {
      onNotice?.("這筆行程已經在別處刪掉了，沒有儲存；要留的話請另外新增");
      return;
    }
    const error = validateScheduleDraft(editingItem);
    if (error) {
      onNotice?.(error);
      return;
    }
    const startDate = editingItem.date;
    const endDate = editingItem.endDate || editingItem.date;
    if (endDate < startDate) {
      onNotice?.("結束日期不能早於開始日期");
      return;
    }
    const dayCount = Math.round((parseIsoDate(endDate).getTime() - parseIsoDate(startDate).getTime()) / 86400000) + 1;
    if (dayCount > 31) {
      onNotice?.("一次最多建立 31 天的行程");
      return;
    }
    const firstWeekStart = getWeekStartIso(parseIsoDate(startDate));
    // 跨周移動：先從原來的周刪除
    let keepId = editingItem.id;
    if (editingItem.id && saved && saved.weekStart !== firstWeekStart) {
      // 要搬去的那一週已經有同編號的另一筆：這筆換新編號，兩筆都留著
      if (copiesOf(editingItem.id).some(copy => copy.weekStart === firstWeekStart)) keepId = undefined;
      deleteCalendarScheduleItem(selectedOwner.ownerType, selectedOwner.ownerId, saved.weekStart, editingItem.id);
    }
    // 她只改了時間或地點：忙不忙、約好的標記、細節要跟著留下（狀態和晚點回覆都看它）
    const extras = carryScheduleExtras(original, editingItem);
    // 多天：第一天沿用原 id（編輯場景），其餘每天各生成一條獨立行程
    for (let offset = 0; offset < dayCount; offset++) {
      const day = parseIsoDate(startDate);
      day.setDate(day.getDate() + offset);
      const dayIso = formatIsoDate(day);
      upsertCalendarScheduleItem(selectedOwner.ownerType, selectedOwner.ownerId, getWeekStartIso(parseIsoDate(dayIso)), {
        id: offset === 0 ? keepId : undefined,
        date: dayIso,
        startTime: editingItem.startTime,
        endTime: editingItem.endTime,
        location: editingItem.location,
        title: editingItem.title,
        emoji: sanitizeScheduleEmoji(editingItem.emoji),
        source: "manual",
        kind: editingItem.kind,
        colorKey: editingItem.colorKey ?? pickScheduleColorKey(editingItem.startTime),
        createdAt: offset === 0 ? original?.createdAt : undefined,
        ...extras,
      });
    }
    // 兩個角色一起的事：另一個人的行程也改到同一個時間地點
    const together = original && selectedOwner.ownerType === "character"
      ? syncSharedSchedule(selectedOwner.ownerId, original, { date: startDate, startTime: editingItem.startTime, endTime: editingItem.endTime, location: editingItem.location.trim() })
      : [];
    const moved = original && (original.date !== startDate || original.startTime !== editingItem.startTime || original.endTime !== editingItem.endTime || original.location !== editingItem.location.trim());
    const unsure = moved && selectedOwner.ownerType === "character" ? findUnsureCompanions(selectedOwner.ownerId, original) : [];
    setEditingItem(null);
    refreshPlans();
    onNotice?.(together.length > 0 ? `行程已儲存，${together.join("、")}那邊也一起改了` : unsure.length > 0 ? `行程已儲存。${unsure.join("、")}那邊可能是同一件事，沒有跟著改` : dayCount > 1 ? `已建立 ${dayCount} 天的行程` : "行程已儲存");
  };

  const handleDeleteItem = () => {
    if (!selectedOwner || !editingItem?.id) return;
    if (editingItem.ownerKey !== selectedOwner.key) {
      onNotice?.("這個角色現在不在日曆裡，沒有刪除");
      return;
    }
    const saved = findEditing(), original = saved?.item;
    if (saved) deleteCalendarScheduleItem(selectedOwner.ownerType, selectedOwner.ownerId, saved.weekStart, editingItem.id);
    const together = original && selectedOwner.ownerType === "character" ? syncSharedSchedule(selectedOwner.ownerId, original, null) : [];
    const unsure = original && selectedOwner.ownerType === "character" ? findUnsureCompanions(selectedOwner.ownerId, original) : [];
    setEditingItem(null);
    refreshPlans();
    onNotice?.(together.length > 0 ? `行程已刪除，${together.join("、")}那邊也一起取消了` : unsure.length > 0 ? `行程已刪除。${unsure.join("、")}那邊可能是同一件事，沒有跟著刪` : "行程已刪除");
  };

  const handleGenerate = async () => {
    if (!selectedOwner || isGenerating || selectedOwner.ownerType !== "character") return;
    setShowGenerateConfirm(false);
    setIsGenerating(true);
    const result = generateScope === "today"
      ? await generateTodayCalendarSchedule(selectedOwner.ownerType, selectedOwner.ownerId, { ask: true })
      : await generateWeeklyCalendarSchedule(selectedOwner.ownerType, selectedOwner.ownerId, weekStart, undefined, { ask: true });
    noteScheduleResult(selectedOwner, generateScope === "today" ? [todayIso] : remainingWeekDates(weekStart, todayIso), generateScope, result);
    setIsGenerating(false);
    if (!result.success) {
      onNotice?.(result.error || "生成失敗");
      return;
    }
    refreshPlans();
    onNotice?.(generateScope === "today" ? describeTodayResult(result) : describeWeekResult(result.missingDates, "這週的行程排好了，每天都有細節"));
  };

  // ── 經期 ──
  const refreshMenstrual = () => {
    setMenstrualConfig(loadMenstrualConfig());
    setMenstrualRecords(loadMenstrualRecords());
  };

  const openMenstrualSettings = () => {
    setMenstrualDraft({
      cycleLength: String(menstrualConfig.cycleLength),
      periodLength: String(menstrualConfig.periodLength),
      periodCareEnabled: menstrualConfig.periodCareEnabled,
      periodCareCharacterIds: menstrualConfig.periodCareCharacterIds,
      periodCareLeadDays: String(menstrualConfig.periodCareLeadDays) as "1" | "2" | "3",
    });
    setShowMenstrualSettings(true);
  };

  const togglePeriodCareCharacter = (characterId: string) => {
    setMenstrualDraft(prev => {
      const selected = new Set(prev.periodCareCharacterIds);
      if (selected.has(characterId)) selected.delete(characterId);
      else selected.add(characterId);
      return { ...prev, periodCareCharacterIds: Array.from(selected) };
    });
  };

  const handleSaveMenstrualSettings = () => {
    const cycleLength = readNumber(menstrualDraft.cycleLength) ?? Number.NaN;
    const periodLength = readNumber(menstrualDraft.periodLength) ?? Number.NaN;
    const error = validateMenstrualSettings({ cycleLength, periodLength });
    if (error) {
      onNotice?.(error);
      return;
    }
    const availableCharacterIds = new Set(periodCareCharacterOptions.map(option => option.characterId));
    const periodCareCharacterIds = menstrualDraft.periodCareCharacterIds.filter(id => availableCharacterIds.has(id));
    if (menstrualDraft.periodCareEnabled && periodCareCharacterIds.length === 0) {
      onNotice?.("請選擇至少一個已有聊天角色");
      return;
    }
    const savedConfig = saveMenstrualConfig({
      ...loadMenstrualConfig(),
      cycleLength,
      periodLength,
      periodCareEnabled: menstrualDraft.periodCareEnabled,
      periodCareCharacterIds,
      periodCareLeadDays: Number(menstrualDraft.periodCareLeadDays) as 1 | 2 | 3,
    });
    setMenstrualConfig(savedConfig);
    window.dispatchEvent(new CustomEvent("menstrual-period-care-updated"));
    setShowMenstrualSettings(false);
    onNotice?.("經期設定已儲存");
  };

  const canCancelSelectedStart = menstrualSummary.currentPeriodStartDate === selectedDate && !menstrualSummary.todayFinished;
  const canStartSelected = !menstrualSummary.todayStarted && !menstrualSummary.isOngoing && !menstrualSummary.inRecord;
  const canCancelSelectedFinish = menstrualSummary.todayFinished;
  const canFinishSelected =
    menstrualSummary.isPeriodActive &&
    !!menstrualSummary.currentPeriodStartDate &&
    selectedDate >= menstrualSummary.currentPeriodStartDate &&
    !menstrualSummary.todayFinished;

  const cycleStateForSelected = cycleMap?.get(selectedDate) ?? null;
  const cycleSummaryLine = cycleStateForSelected
    ? cycleStateForSelected.label || cycleStateForSelected.shortLabel
    : menstrualSummary.isPeriodActive && menstrualSummary.currentPeriodStartDate
      ? `${formatSimpleDate(menstrualSummary.currentPeriodStartDate)}開始`
      : menstrualSummary.latest
        ? null
        : "還沒有記錄";

  // 詳情頁經期打卡行（僅使用者檢視）
  const cyclePanel = selectedOwner?.ownerType === "user" ? (
    <div className="calendar-cycle-line">
      <i className="calendar-cycle-dot" data-type={cycleStateForSelected?.type ?? "period"} aria-hidden="true" />
      <span className="calendar-cycle-line-text">{cycleSummaryLine ?? "週期記錄"}</span>
      {/* 只放現在用得到的：剛記錄的可以撤銷，沒在經期是「來了」，經期中是「走了」 */}
      {canCancelSelectedStart ? (
        <button type="button" className="calendar-cycle-undo" aria-label="撤銷經期來了" onClick={() => {
          setMenstrualConfig(cancelCurrentPeriodStart(selectedDate));
          setMenstrualRecords(loadMenstrualRecords());
          onNotice?.("已取消這一天的經期來了");
        }}>撤銷</button>
      ) : null}
      {canCancelSelectedFinish ? (
        <button type="button" className="calendar-cycle-undo" aria-label="撤銷經期走了" onClick={() => {
          const result = cancelFinishCurrentPeriod(selectedDate);
          if (!result.restored) {
            onNotice?.(result.blocked ? "後來已經記了新的經期，要先撤銷新的那筆" : "這一天還沒有記錄經期走了");
            return;
          }
          setMenstrualConfig(result.config);
          setMenstrualRecords(result.records);
          onNotice?.("已取消這一天的經期走了");
        }}>撤銷</button>
      ) : null}
      {canStartSelected ? (
        <button type="button" className="calendar-agenda-timeline calendar-cycle-btn" onClick={() => {
          setMenstrualConfig(startCurrentPeriod(selectedDate));
          setMenstrualRecords(loadMenstrualRecords());
          onNotice?.("已記錄經期來了");
        }}>經期來了</button>
      ) : null}
      {canFinishSelected ? (
        <button type="button" className="calendar-agenda-timeline calendar-cycle-btn" onClick={() => {
          const result = finishCurrentPeriod(selectedDate);
          if (!result.saved) {
            onNotice?.("請先記錄經期來了");
            return;
          }
          setMenstrualConfig(result.config);
          setMenstrualRecords(result.records);
          onNotice?.("已記錄經期走了");
        }}>經期走了</button>
      ) : null}
    </div>
  ) : null;

  // 主頁「最近一條行程」：只讀本機資料，進行中的優先，其次是之後最近的一條
  const ownerStrip = (
    <>
    <section className="calendar-owner-strip hide-scrollbar">
      {owners.map(owner => (
        <button
          key={owner.key}
          type="button"
          className="calendar-owner-chip"
          data-active={owner.key === selectedKey ? "true" : undefined}
          aria-label={owner.name}
          aria-pressed={owner.key === selectedKey}
          onClick={() => {
            setFabMenuOpen(false);
            setSelectedKey(owner.key);
          }}
        >
          <Avatar src={owner.avatar || undefined} name={owner.name} size="md" />
          <span>{owner.name}</span>
        </button>
      ))}
    </section>
    {allHidden ? <p className="calendar-all-hidden"><NoOneHere hidden /></p> : null}
    </>
  );

  const planContext = useMemo(
    () => (selectedOwner?.ownerType === "character" ? loadUserPlanContext(selectedOwner.ownerId) : NO_USER_PLAN_CONTEXT),
    [selectedOwner],
  );
  const isPromise = (item: CalendarScheduleItem) => isUserPromise(item, planContext);
  const emptyAction = selectedOwner?.ownerType === "character" && selectedDate >= todayIso
    ? { label: isGenerating ? "排程中…" : "排這一週", run: () => { if (isGenerating) return; setGenerateScope("week"); setShowGenerateConfirm(true); } }
    : { label: "新增行程", run: () => openNewDraft(selectedDate) };

  const failure = selectedOwner ? scheduleFailureOn(selectedOwner.key, selectedDate, itemsByDate.get(selectedDate) ?? []) : null;
  const scheduleFailure = failure && !isGenerating
    ? { text: failure.text, retry: () => { setGenerateScope(failure.scope); setShowGenerateConfirm(true); } }
    : null;

  const openDetail = (date: string) => {
    setSelectedDate(date);
    setDetailKey(k => k + 1);
    setView("detail");
  };

  return (
    <div className="calendar-app-shell" data-calendar-theme={config.theme}>
      {appliedCalendarCss && <SessionCustomCSS css={appliedCalendarCss} scope=".calendar-app-shell" />}
      <div className="calendar-app" inert={modalOpen}>
        {view === "month" ? (
          <CalendarMonthPage
            key={selectedKey}
            todayIso={todayIso}
            selectedIso={selectedDate}
            ownerName={selectedOwner?.name ?? ""}
            itemsByDate={itemsByDate}
            cycleMap={cycleMap}
            cyclePanel={cyclePanel}
            dayMemories={selectedOwner ? (
              <CalendarDayMemories
                characters={owners.filter(owner => owner.ownerType === "character" && (selectedOwner.ownerType === "user" || owner.key === selectedOwner.key)).map(owner => ({ id: owner.ownerId, name: owner.name }))}
                date={selectedDate}
                showNames={selectedOwner.ownerType === "user"}
                milestones={milestones}
                onOpen={(memory, name) => setOpenMemory({ memory, name })}
              />
            ) : null}
            ownerStrip={ownerStrip}
            ownerNow={ownerNow}
            isPromise={isPromise}
            emptyAction={emptyAction}
            scheduleFailure={scheduleFailure}
            onSelectDay={setSelectedDate}
            onOpenTimeline={() => openDetail(selectedDate)}
            onEditItem={openEditItem}
            onClose={onClose}
            onOpenTheme={() => setShowThemePanel(true)}
          />
        ) : (
          <CalendarDetailPage
            key={detailKey}
            initialDate={selectedDate}
            todayIso={todayIso}
            itemsByDate={itemsByDate}
            cycleMap={cycleMap}
            cyclePanel={cyclePanel}
            daysPerPage={config.daysPerPage}
            onOpenDaysPicker={() => setShowDaysPanel(true)}
            onOpenCycleSettings={selectedOwner?.ownerType === "user" ? openMenstrualSettings : null}
            onBack={() => setView("month")}
            onSelectedChange={setSelectedDate}
            onAdd={openNewDraft}
            onEditItem={openEditItem}
            isPromise={isPromise}
            ownerNow={ownerNow}
          />
        )}

        {fabMenuOpen ? <div className="calendar-fab-backdrop" onClick={() => setFabMenuOpen(false)} /> : null}
        <div className="calendar-fab-stack">
          {fabMenuOpen && selectedOwner?.ownerType === "character" ? (
            <div className="calendar-fab-menu" role="menu">
              <button
                type="button"
                className="calendar-fab-menu-item"
                onClick={() => {
                  setFabMenuOpen(false);
                  openNewDraft(selectedDate);
                }}
              >
                <Plus size={15} />
                新增行程
              </button>
              <button
                type="button"
                className="calendar-fab-menu-item"
                disabled={isGenerating}
                onClick={() => {
                  setFabMenuOpen(false);
                  setGenerateScope("week");
                  setShowGenerateConfirm(true);
                }}
              >
                <Wand2 size={15} />
                {isGenerating ? "生成中…" : "AI 生成本週"}
              </button>
              <button
                type="button"
                className="calendar-fab-menu-item"
                disabled={isGenerating}
                onClick={() => {
                  setFabMenuOpen(false);
                  setGenerateScope("today");
                  setShowGenerateConfirm(true);
                }}
              >
                <Wand2 size={15} />
                只生成今天
              </button>
              <button
                type="button"
                className="calendar-fab-menu-item"
                disabled={isGenerating}
                onClick={() => {
                  setFabMenuOpen(false);
                  setShowBatch(true);
                }}
              >
                <Users size={15} />
                一起排多個角色
              </button>
              <button
                type="button"
                className="calendar-fab-menu-item"
                data-on={autoGenerateEnabled ? "true" : undefined}
                onClick={() => {
                  setFabMenuOpen(false);
                  setShowAutoConfirm(true);
                }}
              >
                <Bot size={15} />
                每週自動生成
                <i className="calendar-fab-menu-state">{autoGenerateEnabled ? "已開" : "已關"}</i>
              </button>
            </div>
          ) : null}
          <button
            type="button"
            className="calendar-fab calendar-fab-primary"
            data-loading={isGenerating ? "true" : undefined}
            onClick={() => {
              if (selectedOwner?.ownerType === "character") {
                setFabMenuOpen(prev => !prev);
              } else {
                openNewDraft(selectedDate);
              }
            }}
            aria-label={selectedOwner?.ownerType === "character" ? "行程操作選單" : "新增事項"}
            aria-expanded={selectedOwner?.ownerType === "character" ? fabMenuOpen : undefined}
          >
            <Plus size={20} style={{ transform: fabMenuOpen ? "rotate(45deg)" : undefined, transition: "transform 0.2s" }} />
          </button>
        </div>
      </div>

      {openMemory && (
        <ContentDialog
          title="那天的回憶"
          cancelLabel="關閉"
          confirmLabel={milestones.has(openMemory.memory.id) ? "取消重要經歷" : "標為重要經歷"}
          onCancel={() => setOpenMemory(null)}
          onConfirm={() => setMilestones(setMilestone(openMemory.memory.id, !milestones.has(openMemory.memory.id)))}
        >
          <div className="calendar-memory-full">
            <small>{openMemory.name}・{DAY_MEMORY_SOURCES.find(source => source.id === openMemory.memory.source)?.label}・{formatMonthDay(openMemory.memory.date)}</small>
            <p>{openMemory.memory.content}</p>
          </div>
        </ContentDialog>
      )}

      {showThemePanel && (
        <CalendarDialog label="主題" className="calendar-edit-modal calendar-theme-modal" onClose={() => setShowThemePanel(false)}>
            <div className="calendar-theme-modal-head">
              <strong>主題</strong>
              <button type="button" onClick={() => setShowThemePanel(false)} className="calendar-icon-btn" aria-label="關閉">
                <X size={16} />
              </button>
            </div>
            <div className="calendar-theme-grid">
              {CALENDAR_THEMES.map(theme => (
                <button
                  key={theme.id}
                  type="button"
                  className="calendar-theme-option"
                  data-active={config.theme === theme.id ? "true" : undefined}
                  onClick={() => {
                    const nextConfig = { ...loadCalendarConfig(), theme: theme.id };
                    setConfig(nextConfig);
                    saveCalendarConfig(nextConfig);
                  }}
                >
                  <span className="calendar-theme-swatch" data-theme-id={theme.id} aria-hidden="true" />
                  <span>{theme.name}</span>
                </button>
              ))}
            </div>

            <div className="calendar-theme-css-label">自訂 CSS</div>
            <textarea
              className="calendar-css-textarea"
              value={calendarCustomCss}
              onChange={e => setCalendarCustomCss(e.target.value)}
              placeholder="/* 輸入 CSS 覆蓋日曆樣式... */"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
            />
            <div className="calendar-theme-css-actions">
              <CSSSchemeBar
                target="calendar"
                overlayHost=".calendar-app-shell"
                currentCSS={calendarCustomCss}
                onLoad={setCalendarCustomCss}
                btnStyle={{
                  width: 30,
                  height: 30,
                  border: "none",
                  background: "var(--c-calendar-surface)",
                  color: "var(--c-calendar-ink)",
                }}
                modalVars={{
                  panel: "var(--cal-modal)",
                  border: "var(--c-calendar-surface-2)",
                  text: "var(--c-calendar-ink)",
                  textDim: "var(--c-calendar-sub)",
                  input: "var(--c-calendar-surface)",
                  inputBorder: "var(--c-calendar-surface-2)",
                  accent: "var(--cal-focus)",
                  accentText: "var(--c-calendar-sel-fg)",
                  scrim: "var(--cal-scrim)",
                }}
              />
              <button type="button" className="calendar-block-btn" data-variant="ghost" onClick={() => setCalendarCustomCss(CALENDAR_CSS_EXAMPLE)}>範例</button>
              <button type="button" className="calendar-block-btn" data-variant="ghost" onClick={() => setCalendarCustomCss("")}>清空</button>
              <button type="button" className="calendar-block-btn" data-variant="primary" onClick={handleApplyCalendarCss}>套用</button>
            </div>
        </CalendarDialog>
      )}

      {showDaysPanel && (
        <CalendarDialog label="每頁天數" className="calendar-edit-modal calendar-days-modal" onClose={() => setShowDaysPanel(false)}>
            <div className="calendar-theme-modal-head">
              <strong>每頁天數</strong>
              <button type="button" onClick={() => setShowDaysPanel(false)} className="calendar-icon-btn" aria-label="關閉">
                <X size={16} />
              </button>
            </div>
            <div className="calendar-days-options">
              {CALENDAR_DAYS_PER_PAGE_OPTIONS.map(n => (
                <button
                  key={n}
                  type="button"
                  className="calendar-days-option"
                  data-active={config.daysPerPage === n ? "true" : undefined}
                  onClick={() => {
                    const nextConfig = { ...loadCalendarConfig(), daysPerPage: n };
                    setConfig(nextConfig);
                    saveCalendarConfig(nextConfig);
                    setShowDaysPanel(false);
                  }}
                >
                  <b>{n}</b>
                  <span>{n === 1 ? "單日" : `${n} 天`}</span>
                </button>
              ))}
            </div>
        </CalendarDialog>
      )}

      {editingItem && (
        <CalendarEventEditModal
          draft={editingItem}
          mine={selectedOwner?.ownerType === "user"}
          onChange={next => setEditingItem(prev => (prev ? { ...prev, ...next } : next))}
          onSave={handleSaveDraft}
          onDelete={() => setDeleteRequest({ label: "刪除該事項", confirm: handleDeleteItem })}
          onClose={() => setEditingItem(null)}
        />
      )}

      {showMenstrualSettings && (
        <CalendarDialog label="經期設定" className="calendar-edit-modal calendar-menstrual-modal" onClose={() => setShowMenstrualSettings(false)}>
            <div className="modal-header" data-ui="modal-header">
              <button onClick={() => setShowMenstrualSettings(false)} className="modal-header-btn modal-header-btn-muted" aria-label="返回">
                <BackIcon />
              </button>
              <span className="modal-header-title">經期設定</span>
              <button onClick={handleSaveMenstrualSettings} className="modal-header-btn modal-header-btn-action" aria-label="儲存">
                <Check size={18} />
              </button>
            </div>

            <div className="modal-body hide-scrollbar flex flex-col gap-3 pb-10" data-ui="modal-body">
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label className="menu-desc ml-1">週期長度（21～60 天）</label>
                  <Input
                    type="number"
                    className="num-field"
                    min={21}
                    max={60}
                    value={menstrualDraft.cycleLength}
                    onChange={e => setMenstrualDraft(prev => ({ ...prev, cycleLength: e.target.value }))}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="menu-desc ml-1">經期天數（2～10 天）</label>
                  <Input
                    type="number"
                    className="num-field"
                    min={2}
                    max={10}
                    value={menstrualDraft.periodLength}
                    onChange={e => setMenstrualDraft(prev => ({ ...prev, periodLength: e.target.value }))}
                  />
                </div>
              </div>

              <div className="calendar-menstrual-care-panel">
                <button
                  type="button"
                  className="calendar-menstrual-care-toggle"
                  data-active={menstrualDraft.periodCareEnabled ? "true" : undefined}
                  onClick={() => setMenstrualDraft(prev => ({ ...prev, periodCareEnabled: !prev.periodCareEnabled }))}
                >
                  <span className="calendar-menstrual-care-toggle-icon">
                    <HeartPulse size={16} />
                  </span>
                  <span className="calendar-menstrual-care-toggle-copy">
                    <strong>讓TA關心我的經期</strong>
                    <span>只顯示聊過天的角色</span>
                  </span>
                  <span className="calendar-menstrual-pill-switch" aria-hidden="true">
                    <span className="calendar-menstrual-pill-switch-thumb" />
                  </span>
                </button>

                {menstrualDraft.periodCareEnabled ? (
                  <div className="calendar-menstrual-care-body">
                    <div className="calendar-menstrual-care-section">
                      <label className="menu-desc ml-1">提前多久關心</label>
                      <div className="calendar-period-care-lead-row">
                        {(["1", "2", "3"] as const).map(value => (
                          <button
                            key={value}
                            type="button"
                            className="calendar-period-care-lead"
                            data-active={menstrualDraft.periodCareLeadDays === value ? "true" : undefined}
                            onClick={() => setMenstrualDraft(prev => ({ ...prev, periodCareLeadDays: value }))}
                          >
                            {value}天
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="calendar-menstrual-care-section">
                      <label className="menu-desc ml-1">選擇角色</label>
                      {periodCareCharacterOptions.length > 0 ? (
                        <div className="calendar-period-care-avatars">
                          {periodCareCharacterOptions.map(option => {
                            const selected = menstrualDraft.periodCareCharacterIds.includes(option.characterId);
                            return (
                              <button
                                key={option.characterId}
                                type="button"
                                className="calendar-period-care-avatar"
                                data-active={selected ? "true" : undefined}
                                onClick={() => togglePeriodCareCharacter(option.characterId)}
                              >
                                <Avatar src={option.avatar || undefined} name={option.name} size="md" />
                                <span>{option.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="calendar-menstrual-empty">聊過天的角色會顯示在這裡。</div>
                      )}
                    </div>
                  </div>
                ) : null}
              </div>

              {menstrualRecords.length > 0 ? (
                <div className="calendar-menstrual-modal-history">
                  <label className="menu-desc ml-1">最近完成的經期</label>
                  <div className="calendar-menstrual-modal-list">
                    {menstrualRecords.slice(0, 4).map(record => (
                      <div key={record.id} className="calendar-menstrual-modal-item">
                        <div>
                          <strong>{formatSimpleDate(record.startDate)} - {formatSimpleDate(record.endDate)}</strong>
                          <span>{record.startDate} 至 {record.endDate}</span>
                        </div>
                        <button
                          type="button"
                          className="calendar-menstrual-modal-delete"
                          onClick={() => setDeleteRequest({
                            label: "刪除這筆經期記錄",
                            confirm: () => {
                              setMenstrualRecords(deleteMenstrualRecord(record.id));
                              refreshMenstrual();
                              onNotice?.("經期記錄已刪除");
                            },
                          })}
                          aria-label="刪除記錄"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="calendar-menstrual-empty">還沒有完成的經期記錄。先在行程頁點「經期來了」，結束時再點「經期走了」。</div>
              )}
            </div>
        </CalendarDialog>
      )}

      {deleteRequest && (
        <CalendarDialog label={deleteRequest.label} className="calendar-edit-modal calendar-confirm-dialog" onClose={() => setDeleteRequest(null)}>
          <div className="calendar-confirm-title">確定要{deleteRequest.label}嗎？</div>
          <div className="calendar-confirm-desc">刪除後無法復原。</div>
          <div className="calendar-confirm-footer">
            <button type="button" className="calendar-block-btn" data-variant="ghost" onClick={() => setDeleteRequest(null)}>取消</button>
            <button type="button" className="calendar-block-btn" data-variant="delete" onClick={() => {
              setDeleteRequest(null);
              deleteRequest.confirm();
            }}>確認刪除</button>
          </div>
        </CalendarDialog>
      )}

      {showBatch && (
        <CalendarBatchDialog
          weekStart={weekStart}
          isCurrentWeek={weekStart === getWeekStartIso(new Date())}
          onClose={() => setShowBatch(false)}
          onSaved={refreshPlans}
          onNotice={onNotice}
        />
      )}

      {showGenerateConfirm && selectedOwner && (
        <CalendarDialog label="確認生成行程" className="calendar-edit-modal calendar-confirm-dialog" onClose={() => setShowGenerateConfirm(false)}>
            <Wand2 size={26} className="calendar-confirm-icon" />
            <div className="calendar-confirm-title">確認生成行程？</div>
            <div className="calendar-confirm-desc">
              將為 <strong>{selectedOwner.name}</strong> {generateScope === "today" ? "重新排今天" : `把${weekStart > getWeekStartIso(new Date()) ? "這一週" : "今天到週日"}每天都排細`}，換掉這幾天原本 AI 排的。{generateScope === "today" ? "" : "過完的日子不動，"}手動新增的會保留。{generateScope === "today" ? "會用 1 次 API。" : "大約要等一兩分鐘。會用 1 次 API，沒排完會再用 1 次補。"}
            </div>
            <div className="calendar-confirm-footer">
              <button type="button" className="calendar-block-btn" data-variant="ghost" onClick={() => setShowGenerateConfirm(false)}>取消</button>
              <button
                type="button"
                className="calendar-block-btn"
                data-variant="primary"
                data-loading={isGenerating ? "true" : undefined}
                onClick={handleGenerate}
                disabled={isGenerating}
                aria-busy={isGenerating}
              >
                {isGenerating ? "生成中…" : "確認"}
              </button>
            </div>
        </CalendarDialog>
      )}

      {showAutoConfirm && selectedOwner && (
        <CalendarDialog label="每週自動生成" className="calendar-edit-modal calendar-confirm-dialog" onClose={() => setShowAutoConfirm(false)}>
            <Bot size={26} className="calendar-confirm-icon" />
            <div className="calendar-confirm-title">
              {autoGenerateEnabled ? "關閉自動生成？" : "開啟自動生成？"}
            </div>
            <div className="calendar-confirm-desc">
              {autoGenerateEnabled
                ? "這個開關所有角色共用。關閉後，打開誰的日曆都不會自動排這一週。角色自己的「自動排他的每一天」是另一個開關，在現實世界 › 角色，要另外關。"
                : "這個開關所有角色共用。開啟後，打開哪位角色的日曆、那一週還沒有行程，就會自動排，每次都會用到 API。同一位的同一週，一天最多自動排一次。角色自己的「自動排他的每一天」在現實世界 › 角色，兩個分開算。"}
            </div>
            <div className="calendar-confirm-footer">
              <button type="button" className="calendar-block-btn" data-variant="ghost" onClick={() => setShowAutoConfirm(false)}>取消</button>
              <button
                type="button"
                className="calendar-block-btn"
                data-variant="primary"
                onClick={() => {
                  const next = !autoGenerateEnabled;
                  const nextConfig = { ...loadCalendarConfig(), autoGenerateEnabled: next };
                  setConfig(nextConfig);
                  saveCalendarConfig(nextConfig);
                  setShowAutoConfirm(false);
                  onNotice?.(next ? "已開啟每週自動生成" : "已關閉每週自動生成");
                }}
              >
                確認
              </button>
            </div>
        </CalendarDialog>
      )}
    </div>
  );
}
