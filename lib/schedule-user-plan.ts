// lib/schedule-user-plan.ts — 日程裡「跟使用者一起做的事」是不是真的約好的。
// 角色的日程由模型排：沒約過的只能算他自己的打算，不能被私聊、此刻、日記當成已經約好或一起做過的事實。
// 只看標記與字面，不改存好的日程；舊條目（沒有標記）讀的時候一樣判斷。
import type { CalendarScheduleItem } from "./calendar-types";
import { resolveUserIdentity } from "./settings-storage";

/** 模型排日程時，聊天裡真的約好的線上活動在事項開頭加這個（見面用原本的【見面約定】） */
export const CALENDAR_AGREED_LABEL = "約好";
export const USER_PLAN_TAG = "【只是他的打算，沒約好】";

/** 角色日程裡會用來稱呼使用者的名字 */
export function scheduleUserNames(characterId: string): string[] {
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

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 需要使用者一起參與的寫法（跟她打遊戲、和她通話）；「買東西給她」「傳訊息給她」不算。 */
export function mentionsJointActivity(text: string, names: readonly string[]): boolean {
  if (names.length === 0) return false;
  const who = `(?:${names.map(escapeRe).join("|")})`;
  return new RegExp(`(?:跟|和|與|陪|約|找|帶)\\s*${who}|${who}.{0,6}(?:一起|連線|通話|視訊|見面|碰面|約會)`).test(text);
}

/** AI 排的、要使用者一起參與、卻沒有約好標記的條目。手動新增的一律算約好。 */
export function isUnagreedUserPlan(
  item: Pick<CalendarScheduleItem, "title"> & Partial<Pick<CalendarScheduleItem, "detail" | "source" | "kind" | "agreed">>,
  names: readonly string[],
): boolean {
  if (item.source !== "generated" || item.kind === "meetup" || item.agreed) return false;
  return mentionsJointActivity(item.title, names) || mentionsJointActivity(item.detail ?? "", names);
}

export const USER_PLAN_NOTE = `標${USER_PLAN_TAG}的事還沒跟使用者約：不能說成已經約好、對方答應了，或一起做過；想做就先問對方。`;
