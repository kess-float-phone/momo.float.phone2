// 漫卷的章：index 是這一章固定的編號（訊息用它認章），刪掉別的章也不變、不重複用；畫面上的「第幾章」看它排在第幾個。
import { compareTime } from "./time-order";
import type { VnChapterMeta, VnMessage, VnSession } from "./vn-types";
export { clipText } from "./clip-text";
export { compareTime };

/** 訊息的先後：照實際時刻；同一毫秒的照寫下的順序（舊資料沒記順序，維持讀出來的樣子） */
export const byVnOrder = (a: VnMessage, b: VnMessage): number =>
  compareTime(a.createdAt ?? "", b.createdAt ?? "") || (a.seq ?? 0) - (b.seq ?? 0);

export function findVnChapter(session: Pick<VnSession, "chapters">, index: number): VnChapterMeta | undefined {
  return session.chapters.find((chapter) => chapter.index === index);
}

function numberToChinese(n: number): string {
  const digits = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
  if (n <= 10) return digits[n];
  if (n < 20) return `十${digits[n - 10]}`;
  if (n >= 100) {
    const rest = n % 100;
    const tail = !rest ? "" : rest < 10 ? `零${digits[rest]}` : rest < 20 ? `一${numberToChinese(rest)}` : numberToChinese(rest);
    return `${numberToChinese(Math.floor(n / 100))}百${tail}`;
  }
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `${digits[tens]}十${ones ? digits[ones] : ""}`;
}

/** 開新章時自動取的章名 */
export const autoVnChapterTitle = (position: number) => `第${numberToChinese(position + 1)}章`;

/** 新的一章用的編號：用過的都不再用，刪掉的章晚到的訊息才不會接到新章 */
export function nextVnChapterIndex(session: VnSession, messages: Pick<VnMessage, "chapterIndex">[]): number {
  return Math.max(session.nextChapterIndex ?? 0, ...session.chapters.map((chapter) => chapter.index + 1), ...messages.map((message) => message.chapterIndex + 1));
}

/** 拿掉這幾章。後面的章不動，只有自動取的章名跟著往前；沒有要拿掉的就原樣回傳 */
export function withoutVnChapters(session: VnSession, gone: ReadonlySet<string>, messages: Pick<VnMessage, "chapterIndex">[]): VnSession {
  const kept = session.chapters.filter((chapter) => !gone.has(chapter.id));
  if (kept.length === session.chapters.length) return session;
  const chapters = kept.map((chapter, position) => {
    const before = session.chapters.indexOf(chapter);
    return before !== position && chapter.title === autoVnChapterTitle(before) ? { ...chapter, title: autoVnChapterTitle(position) } : chapter;
  });
  return {
    ...session,
    chapters,
    activeChapterIndex: findVnChapter({ chapters }, session.activeChapterIndex)?.index ?? chapters.at(-1)?.index ?? -1,
    nextChapterIndex: nextVnChapterIndex(session, messages),
  };
}
