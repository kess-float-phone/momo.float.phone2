// 聊天室的天空底：使用者自己改過聊天外觀時不套用，讓她的設定照舊優先。
// 樣式在 styles/chat-room-art.css，只認聊天室外層的 data-room-art。

/** 有動到顏色或底圖（只改字級、間距的不算） */
const CHANGES_LOOK = /background|color|gradient|--(?:c|chat|ui)-[\w-]+\s*:/i;

/** 全域的樣式還要指到聊天室，或改了聊天室會用到的主題色 */
const TOUCHES_ROOM =
  /\.chat-|\.page-(?:shell|body|header)|\[data-ui=["']?(?:bubble|header|input|body)|--c-(?:header-bg|page-body-bg|card|panel|text|text-title|icon|icon-active|input|bubble-self|bubble-other)\s*:/i;

/** 主題色、全域自訂 CSS、美化包／外掛注入的樣式 */
const INJECTED = "#ai-phone-theme-overrides, #ai-phone-global-custom-css, style[data-chat-plugin]";

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** @param chatCss 這個聊天室生效的自訂 CSS（全域聊天＋這一間） */
export function chatRoomArtAllowed(chatCss: string): boolean {
  if (CHANGES_LOOK.test(stripComments(chatCss))) return false;
  if (typeof document === "undefined") return true;
  for (const node of document.querySelectorAll(INJECTED)) {
    const css = stripComments(node.textContent || "");
    if (TOUCHES_ROOM.test(css) && CHANGES_LOOK.test(css)) return false;
  }
  return true;
}
