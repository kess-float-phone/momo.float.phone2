// lib/chat-tag-display.ts
// 記憶庫畫面用：把聊天紀錄裡的紅包、轉帳標記換成看得懂的字。只用在顯示，存的內容和提示詞照舊。

const C = "\\s*[：:]\\s*";
const RED_PACKET = new RegExp(`\\[(?:紅包|红包)${C}(\\d+(?:\\.\\d+)?)(?:${C}(\\d+)(?=${C}))?${C}([^\\]]*)\\]`, "g");
const TRANSFER = /\[(?:轉賬|轉帳|转账)[：:](\d+(?:\.\d+)?)[：:]([^\]：:]*)(?:[：:]([^\]：:]*)[：:]([^\]]*))?\]/g;

export function readableMoneyTags(text: string): string {
  return text
    .replace(RED_PACKET, (_, amount: string, count: string | undefined, note: string) =>
      `紅包 ${amount}${count && Number(count) > 1 ? `（${count} 個）` : ""}${note.trim() ? `：${note.trim()}` : ""}`)
    .replace(TRANSFER, (_, amount: string, note: string, from?: string, to?: string) => {
      const label = note.trim() && !/^(?:轉賬|轉帳|转账)$/.test(note.trim()) ? `：${note.trim()}` : "";
      return `轉帳 ${amount}${label}${from?.trim() && to?.trim() ? `（${from.trim()} → ${to.trim()}）` : ""}`;
    });
}
