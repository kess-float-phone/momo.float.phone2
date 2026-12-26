// 天空聊天室開著時，美化包的聊天樣式先停手。樣式在 styles/chat-room-art.css，只認聊天室外層的 data-room-art；
// 使用者自己的樣式另外加權蓋上去（components/chat/room-own-css.tsx）。

const PACK_CHAT = "chat";

/** 美化包的聊天樣式都認 <html data-float-dark~="chat">，又全是 !important。
 *  天空聊天室開著時先把這個字拿掉，離開就放回去；只動畫面上的記號，外掛和資料都不碰。 */
export function muteBeautyPackChat(root: HTMLElement = document.documentElement): () => void {
  let muted = false;
  const mute = () => {
    const parts = (root.getAttribute("data-float-dark") ?? "").split(/\s+/);
    if (!parts.includes(PACK_CHAT)) return;
    muted = true;
    root.setAttribute("data-float-dark", parts.filter((part) => part && part !== PACK_CHAT).join(" "));
  };
  mute();
  // 美化包改設定時會重寫這個屬性
  const observer = new MutationObserver(mute);
  observer.observe(root, { attributes: true, attributeFilter: ["data-float-dark"] });
  return () => {
    observer.disconnect();
    const now = root.getAttribute("data-float-dark");
    if (muted && now !== null && now !== "app") root.setAttribute("data-float-dark", `${PACK_CHAT} ${now}`.trim());
  };
}
