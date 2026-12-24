export type CalendarOwnerType = "user" | "character";

export type CalendarColorKey =
  | "blue"
  | "green"
  | "amber"
  | "rose"
  | "violet"
  | "teal"
  | "slate"
  | "lilac";

export type CalendarAvailability = "free" | "busy" | "dnd";

export type CalendarScheduleItem = {
  id: string;
  date: string;       // YYYY-MM-DD
  weekday: string;    // 週一 ~ 週日
  startTime: string;  // HH:MM
  endTime: string;    // HH:MM
  location: string;
  title: string;
  /** 事項 emoji 圖示（可選，一個 emoji） */
  emoji?: string;
  colorKey: CalendarColorKey;
  source: "manual" | "generated";
  /** 類別：meetup = 見面約定（與使用者約好的安排）；缺省為一般日程 */
  kind?: "meetup";
  /** 跟使用者一起做的事（線上遊戲、通話、看片），聊天裡真的約好的 */
  agreed?: boolean;
  /** 這段時間方不方便回訊息：free 空閒、busy 忙碌（照常回，抽空看手機）、dnd 繁忙（先不回，忙完再回）。舊條目沒有這欄。 */
  availability?: CalendarAvailability;
  /** 一小段細節：在做什麼、怎麼去（交通方式）。舊條目沒有這欄。 */
  detail?: string;
  createdAt: string;
  updatedAt: string;
};

export type CalendarWeekPlan = {
  id: string;
  ownerType: CalendarOwnerType;
  ownerId: string;
  weekStart: string; // YYYY-MM-DD, Monday
  items: CalendarScheduleItem[];
  updatedAt: string;
};
