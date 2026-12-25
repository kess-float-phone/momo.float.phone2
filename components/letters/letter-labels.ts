// components/letters/letter-labels.ts — 時光信畫面上的字：日期、標題、這封信現在在哪。只讀資料，不改。
import { formatWrittenDate, isUserLetter, type FutureLetter } from "@/lib/future-letters";

export type ReadKind = "letter" | "reply" | "sent";

/** 寄到了還沒拆：他寄來的信，或慢信的回信（和桌面信封同一個判斷，舊信算看過） */
export function isUnread(letter: FutureLetter): boolean {
  return isUserLetter(letter) ? !!letter.reply && letter.replyOpened === false : letter.delivered && letter.opened === false;
}

/** 他寫的信還在路上 */
export const isSealed = (letter: FutureLetter) => !isUserLetter(letter) && !letter.delivered;

/** 待開啟：還沒到日子的信、寄到了還沒拆的信和回信 */
export const isWaiting = (letter: FutureLetter) => isSealed(letter) || isUnread(letter);

/** 已拆封：看過的信，和看過的回信 */
export const isOpened = (letter: FutureLetter) =>
  !isWaiting(letter) && (isUserLetter(letter) ? !!letter.reply : letter.delivered);

const HAN = ["零", "一", "兩", "三", "四", "五", "六", "七", "八", "九", "十"];

function daysBetween(letter: FutureLetter): number {
  const from = Date.parse(formatWrittenDate(letter.writtenAt));
  const to = Date.parse(letter.deliverOn);
  return Number.isNaN(from) || Number.isNaN(to) ? 0 : Math.round((to - from) / 86_400_000);
}

/** 「三天後」：信封上看得到的只有寄信日和寄達日，用它當還封著的信的標題 */
function later(letter: FutureLetter): string {
  const days = daysBetween(letter);
  return days > 0 ? `${HAN[days] ?? ` ${days} `}天後` : "未來";
}

export function letterTitle(letter: FutureLetter, name: string): string {
  if (isUserLetter(letter)) return `寫給${later(letter)}的${name}`;
  // 還沒到、也沒偷看過：不先露出標題
  if (!letter.delivered && !letter.peeked) return `寫給${later(letter)}的你`;
  return letter.title || "寄來的信";
}

/** 2026-12-28 → 12 月 28 日（不是今年的寫上年） */
export function zhDate(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return value;
  const year = Number(m[1]) === new Date().getFullYear() ? "" : `${m[1]} 年 `;
  return `${year}${Number(m[2])} 月 ${Number(m[3])} 日`;
}

/** 信封、信紙上手寫的日期：2026.12.25 */
export const penDate = (iso: string) => formatWrittenDate(iso).replace(/-/g, ".");
