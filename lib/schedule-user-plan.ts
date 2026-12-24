// lib/schedule-user-plan.ts — 日程裡「跟使用者一起做的事」是不是真的約好的。
// 角色的日程由模型排：沒約過的只能算他自己的打算，不能被私聊、此刻、日記當成已經約好或一起做過的事實。
// 只看標記與字面，不改存好的日程；舊條目（沒有標記）讀的時候一樣判斷。
import type { CalendarScheduleItem } from "./calendar-types";
import { resolveUserIdentity } from "./settings-storage";
import { loadCharacters } from "./character-storage";
import { meetingInviteAllowed } from "./world-setting-priority";

/** 判斷一條日程是不是跟使用者的約定要看的東西 */
export type UserPlanContext = {
  /** 使用者的名字（含只叫後兩個字） */
  names: readonly string[];
  /** 其他角色的名字：寫著跟他們的事、又沒提到使用者，就不是跟使用者約的 */
  others: readonly string[];
  /** 世界觀能不能實際見面；跨世界時【見面約定】不成立 */
  canMeet: boolean;
};
export const NO_USER_PLAN_CONTEXT: UserPlanContext = { names: [], others: [], canMeet: true };

/** 模型排日程時，聊天裡真的約好的線上活動在事項開頭加這個（見面用原本的【見面約定】） */
export const CALENDAR_AGREED_LABEL = "約好";
export const USER_PLAN_TAG = "【只是他的打算，沒約好】";

export function loadUserPlanContext(characterId: string): UserPlanContext {
  const names = scheduleUserNames(characterId);
  let others: string[] = [];
  try {
    others = loadCharacters().filter(character => character.id !== characterId).map(character => character.name?.trim() ?? "").filter(name => name.length >= 2 && !names.includes(name));
  } catch { /* 讀不到就只看使用者的名字 */ }
  return { names, others, canMeet: meetingInviteAllowed(characterId) };
}

/** 角色日程裡會用來稱呼使用者的名字 */
function scheduleUserNames(characterId: string): string[] {
  const names = new Set<string>(["使用者"]);
  try {
    for (const app of ["calendar", "chat"] as const) {
      const name = resolveUserIdentity(characterId, app)?.name?.trim();
      if (!name) continue;
      names.add(name);
      // 三個字的名字常只叫後兩個字
      if (/^[\u4e00-\u9fff]{3}$/.test(name)) names.add(name.slice(1));
    }
  } catch { /* 讀不到身份就只認通用稱呼 */ }
  return [...names].filter(name => name.length >= 2);
}

/** 答應邀約時存的標題是「和你出門」（從他的角度寫）；給模型看要換成她的名字，不然「你」會被當成他自己 */
export function planTitle(item: { id?: string; title: string }, context: UserPlanContext): string {
  if (!item.id?.startsWith("calendar_item_invite_")) return item.title;
  const name = context.names.find(entry => entry !== "使用者") ?? "使用者";
  return item.title.replace(/^和你/, `和${name}`).replace(/^線上相約$/, `和${name}線上相約`);
}

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 需要使用者一起參與的寫法（跟她打遊戲、和她通話）；「買東西給她」「傳訊息給她」不算。 */
export function mentionsJointActivity(text: string, names: readonly string[]): boolean {
  if (names.length === 0) return false;
  const who = `(?:${names.map(escapeRe).join("|")})`;
  return new RegExp(`(?:跟|和|與|陪|約|找|帶)\\s*${who}|${who}.{0,6}(?:一起|連線|通話|視訊|見面|碰面|約會)`).test(text);
}

type PlanItem = Pick<CalendarScheduleItem, "title"> & Partial<Pick<CalendarScheduleItem, "detail" | "source" | "kind" | "agreed">>;

/** 沒寫名字、但明顯是跟別人的事 */
const OTHER_PEOPLE_RE = /舊友|老友|朋友們|同事|同僚|副手|副官|下屬|部下|隊友|上司|長官|客戶|學生們/;

/**
 * 是不是真的跟使用者約好的。手動新增的一律算；AI 排的要有約好標記，而且：
 * 跨世界的【見面約定】不成立；寫著跟別人的事、又沒提到使用者的是標錯。判斷不了就相信標記。
 */
export function isUserPromise(item: PlanItem, context: UserPlanContext): boolean {
  if (item.source !== "generated") return true;
  if (item.kind !== "meetup" && !item.agreed) return false;
  if (item.kind === "meetup" && !context.canMeet) return false;
  const text = `${item.title} ${item.detail ?? ""}`;
  if (context.names.some(name => text.includes(name))) return true;
  return !(OTHER_PEOPLE_RE.test(text) || context.others.some(name => text.includes(name)));
}

/** AI 排的、要使用者一起參與、卻沒真的約好的條目（標錯的約定也算）。 */
export function isUnagreedUserPlan(item: PlanItem, context: UserPlanContext): boolean {
  if (isUserPromise(item, context)) return false;
  return mentionsJointActivity(item.title, context.names) || mentionsJointActivity(item.detail ?? "", context.names);
}

/** 剛排好的日程：標錯的約定拿掉標記，行程本身留著當日常。 */
export function dropFalsePromises(items: readonly CalendarScheduleItem[], context: UserPlanContext): CalendarScheduleItem[] {
  return items.map(item => {
    if ((item.kind !== "meetup" && !item.agreed) || isUserPromise(item, context)) return item;
    const { kind: _kind, agreed: _agreed, ...rest } = item;
    return rest;
  });
}

export const USER_PLAN_NOTE = `標${USER_PLAN_TAG}的事還沒跟使用者約：不能說成已經約好、對方答應了，或一起做過；想做就先問對方。`;
