// lib/memory-days.ts — 近況過了幾天：只發生一次的事過了 7 天就不再當近況，送出時寫明是幾天前。
/** 只發生一次的事：過了就是以前的事 */
const ONCE = /換了|換(?:成)?新|搬(?:了)?家|搬到|搬去|剛|第一次|買了|收到|考完|看了|去了|參加了|開始|結束|完成|辦了|到貨/;
/** 還在進行、要等結束的 */
const ONGOING = /正在|還在|出差|生病|感冒|發燒|住院|養傷|復健|準備|計畫|打算|要去|等待|在等|考試|忙|趕|旅行中|期間|直到|每天|一直|這陣子|持續|還沒/;
export const isOneTime = (text: string): boolean => ONCE.test(text) && !ONGOING.test(text);
export const ONE_TIME_DAYS = 7;
export const daysSince = (day: string, today: string): number => Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
/** 一次性的事過了 7 天：不再當近況 */
export const isStale = (text: string, day: string | undefined, today: string): boolean => Boolean(day) && isOneTime(text) && daysSince(day!, today) > ONE_TIME_DAYS;
/** 送給模型時接在後面：幾天前的事 */
export function agoNote(text: string, day: string | undefined, today: string): string {
  if (!day) return isOneTime(text) ? "（哪一天的事不確定，禁止說成剛發生）" : "";
  const days = daysSince(day, today);
  if (!Number.isFinite(days) || days < 0) return "";
  return `（${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} 的事，${days === 0 ? "今天" : `${days} 天前`}）`;
}
