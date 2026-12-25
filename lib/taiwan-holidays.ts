/**
 * 台灣國定假日（行政院人事行政總處核定之政府行政機關辦公日曆表）。
 * 資料來源：行政院人事行政總處公布之 115 年（2026 年）與 116 年（2027 年）辦公日曆表。
 * 2026、2027 年皆為「只補假、不補班」，全年無補班日。
 * 資料驅動：新增年份時，只要在 TAIWAN_HOLIDAY_PERIODS 追加該年的連假即可。
 */

import { formatIsoDate, parseIsoDate } from "./calendar-utils";

export type TaiwanHolidayPeriod = {
  /** 連假名稱（完整），如「元旦」「春節」「和平紀念日」「兒童節、清明節」 */
  name: string;
  /** 月曆格子顯示的短名，如「元旦」「春節」「228」「光復節」 */
  shortName: string;
  /** 主要節日日期（ISO，YYYY-MM-DD），如春節的初一 */
  mainDate: string;
  /** 連假起日（ISO，含週末） */
  start: string;
  /** 連假迄日（ISO，含週末） */
  end: string;
  /** 補假日期（ISO 陣列）：國定假日逢週末，於前一／後一上班日補假 */
  makeupDates: string[];
  /** 連假內特定日期的顯示名稱（如小年夜、除夕、初一、初二、初三） */
  dayNames?: Record<string, string>;
};

export type TaiwanHolidayInfo = {
  /** 當日顯示的節日名稱（月曆格子用） */
  name: string;
  /** 所屬連假名稱（完整） */
  periodName: string;
  /** 連假區間文字，如「1月1日～1月3日，共3天」；單日為「6月9日」 */
  periodLabel: string;
  /** 當日是否為主要節日 */
  isMain: boolean;
  /** 當日是否為補假 */
  isMakeup: boolean;
};

/** 「M月D日」，如「1月1日」「2月10日」 */
function formatMonthDayZh(iso: string): string {
  const d = parseIsoDate(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function dayCount(start: string, end: string): number {
  const ms = parseIsoDate(end).getTime() - parseIsoDate(start).getTime();
  return Math.round(ms / 86400000) + 1;
}

function holidayPeriodLabel(period: TaiwanHolidayPeriod): string {
  if (period.start === period.end) return formatMonthDayZh(period.start);
  return `${formatMonthDayZh(period.start)}～${formatMonthDayZh(period.end)}，共${dayCount(period.start, period.end)}天`;
}

export const TAIWAN_HOLIDAY_PERIODS: TaiwanHolidayPeriod[] = [
  // ── 2026 年（民國 115 年）──
  { name: "元旦", shortName: "元旦", mainDate: "2026-01-01", start: "2026-01-01", end: "2026-01-01", makeupDates: [] },
  {
    name: "春節", shortName: "春節", mainDate: "2026-02-17",
    start: "2026-02-14", end: "2026-02-22", makeupDates: ["2026-02-20"],
    dayNames: {
      "2026-02-15": "小年夜", "2026-02-16": "除夕",
      "2026-02-17": "春節", "2026-02-18": "春節", "2026-02-19": "春節",
    },
  },
  { name: "和平紀念日", shortName: "228", mainDate: "2026-02-28", start: "2026-02-27", end: "2026-03-01", makeupDates: ["2026-02-27"] },
  {
    name: "兒童節、清明節", shortName: "兒童節", mainDate: "2026-04-04",
    start: "2026-04-03", end: "2026-04-06", makeupDates: ["2026-04-03", "2026-04-06"],
    dayNames: { "2026-04-04": "兒童節", "2026-04-05": "清明節" },
  },
  { name: "勞動節", shortName: "勞動節", mainDate: "2026-05-01", start: "2026-05-01", end: "2026-05-03", makeupDates: [] },
  { name: "端午節", shortName: "端午節", mainDate: "2026-06-19", start: "2026-06-19", end: "2026-06-21", makeupDates: [] },
  {
    name: "中秋節、教師節", shortName: "中秋節", mainDate: "2026-09-25",
    start: "2026-09-25", end: "2026-09-28", makeupDates: [],
    dayNames: { "2026-09-25": "中秋節", "2026-09-28": "教師節" },
  },
  { name: "國慶日", shortName: "國慶日", mainDate: "2026-10-10", start: "2026-10-09", end: "2026-10-11", makeupDates: ["2026-10-09"] },
  { name: "臺灣光復暨金門古寧頭大捷紀念日", shortName: "光復節", mainDate: "2026-10-25", start: "2026-10-24", end: "2026-10-26", makeupDates: ["2026-10-26"] },
  { name: "行憲紀念日", shortName: "行憲紀念日", mainDate: "2026-12-25", start: "2026-12-25", end: "2026-12-27", makeupDates: [] },

  // ── 2027 年（民國 116 年）──
  { name: "元旦", shortName: "元旦", mainDate: "2027-01-01", start: "2027-01-01", end: "2027-01-03", makeupDates: [] },
  {
    name: "春節", shortName: "春節", mainDate: "2027-02-06",
    start: "2027-02-04", end: "2027-02-10", makeupDates: ["2027-02-09", "2027-02-10"],
    dayNames: {
      "2027-02-04": "小年夜", "2027-02-05": "除夕",
      "2027-02-06": "春節", "2027-02-07": "春節", "2027-02-08": "春節",
    },
  },
  { name: "和平紀念日", shortName: "228", mainDate: "2027-02-28", start: "2027-02-27", end: "2027-03-01", makeupDates: ["2027-03-01"] },
  {
    name: "兒童節、清明節", shortName: "兒童節", mainDate: "2027-04-04",
    start: "2027-04-03", end: "2027-04-06", makeupDates: ["2027-04-06"],
    dayNames: { "2027-04-04": "兒童節", "2027-04-05": "清明節" },
  },
  { name: "勞動節", shortName: "勞動節", mainDate: "2027-05-01", start: "2027-04-30", end: "2027-05-02", makeupDates: ["2027-04-30"] },
  { name: "端午節", shortName: "端午節", mainDate: "2027-06-09", start: "2027-06-09", end: "2027-06-09", makeupDates: [] },
  { name: "中秋節", shortName: "中秋節", mainDate: "2027-09-15", start: "2027-09-15", end: "2027-09-15", makeupDates: [] },
  { name: "教師節", shortName: "教師節", mainDate: "2027-09-28", start: "2027-09-28", end: "2027-09-28", makeupDates: [] },
  { name: "國慶日", shortName: "國慶日", mainDate: "2027-10-10", start: "2027-10-09", end: "2027-10-11", makeupDates: ["2027-10-11"] },
  { name: "臺灣光復暨金門古寧頭大捷紀念日", shortName: "光復節", mainDate: "2027-10-25", start: "2027-10-23", end: "2027-10-25", makeupDates: [] },
  { name: "行憲紀念日", shortName: "行憲紀念日", mainDate: "2027-12-25", start: "2027-12-24", end: "2027-12-26", makeupDates: ["2027-12-24"] },
  // 2028 年元旦（連假落在 2027 年底）
  { name: "元旦", shortName: "元旦", mainDate: "2028-01-01", start: "2027-12-31", end: "2028-01-02", makeupDates: ["2027-12-31"] },
];

/** 以日期（ISO）查國定假日；非假日回傳 null。 */
const holidayByDate = new Map<string, TaiwanHolidayInfo>();
for (const period of TAIWAN_HOLIDAY_PERIODS) {
  const label = holidayPeriodLabel(period);
  const count = dayCount(period.start, period.end);
  const base = parseIsoDate(period.start);
  for (let i = 0; i < count; i++) {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    const iso = formatIsoDate(d);
    const isMakeup = period.makeupDates.includes(iso);
    const dayName = period.dayNames?.[iso];
    holidayByDate.set(iso, {
      // 只有節日當天顯示節名；連假裡的週末等其他日子顯示「連假」
      name: dayName ?? (isMakeup ? "補假" : iso === period.mainDate ? period.shortName : "連假"),
      periodName: period.name,
      periodLabel: label,
      isMain: iso === period.mainDate,
      isMakeup,
    });
  }
}

/** 日期圓圈裡放不下的長名稱去掉「紀念日」（完整名稱寫在下方橫幅與讀屏文字） */
export function shortHolidayName(name: string): string {
  return name.length > 4 ? name.replace(/紀念日$/, "") : name;
}

export function getTaiwanHoliday(iso: string): TaiwanHolidayInfo | null {
  return holidayByDate.get(iso) ?? null;
}
