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

/** sky.webp 的地平線在圖高 41.5%；上面是亮天空，下面是深色雲海。交界處深字白字一樣清楚的位置再低一點 */
const HORIZON = 0.425;
const ART_RATIO = 1290 / 2795;
/** 直接壓在底圖上的小字：過半在雲海才換淺色 */
const NOTES =
  ".chat-msg-time-line > span, .chat-group-sender-name, .chat-msg-rejected-note, .chat-msg-usage-note, .chat-reasoning-trigger, .chat-offline-time, .chat-offline-empty, button.chat-monologue-heart";
/** 泡泡、卡片、日期膠囊：整個都進到雲海才變薄，只要還有一角在天空就用讀得到的那一種 */
const GLASS = "[data-msg-id], .chat-sys-msg, .chat-thought-card, .chat-status-bare, .chat-offline-turn, .chat-system-instruction-card, .chat-stream-bubble";

/** 訊息在天空還是雲海，標在 data-clouds 上給 CSS 換色。
 *  用 IntersectionObserver：只有跨過地平線那一刻才會動，捲動時不量也不算。 */
export function trackRoomClouds(room: HTMLElement): () => void {
  const body = room.querySelector<HTMLElement>(":scope > .page-body");
  const wallpaper = room.querySelector<HTMLElement>(":scope > .chat-wallpaper");
  if (!body || !wallpaper || typeof IntersectionObserver === "undefined") return () => {};
  let notes: IntersectionObserver | null = null;
  let glass: IntersectionObserver | null = null;
  let key = "";

  const watch = (root: Element) => {
    for (const [selector, observer] of [[NOTES, notes], [GLASS, glass]] as const) {
      if (root.matches(selector)) observer?.observe(root);
      root.querySelectorAll(selector).forEach((node) => observer?.observe(node));
    }
  };
  const rebuild = () => {
    const width = wallpaper.clientWidth;
    const height = wallpaper.clientHeight;
    const view = body.clientHeight;
    if (!width || !height || !view || key === `${width}/${height}/${view}`) return;
    key = `${width}/${height}/${view}`;
    // 底圖是 cover、置中
    const drawn = Math.max(height, width / ART_RATIO);
    const horizon = Math.round((height - drawn) / 2 + drawn * HORIZON);
    // 往上往下都留一大段，畫面外的先標好，捲進來才不會閃一下
    // 地平線正下方的雲還偏亮，泡泡再往下一點才變薄（下面的 +24）
    const above = (line: number) => `2000px 0px ${line - view}px 0px`;
    notes?.disconnect();
    glass?.disconnect();
    notes = new IntersectionObserver((entries) => {
      for (const entry of entries) entry.target.toggleAttribute("data-clouds", entry.intersectionRatio < 0.5);
    }, { root: body, rootMargin: above(horizon), threshold: 0.5 });
    glass = new IntersectionObserver((entries) => {
      for (const entry of entries) entry.target.toggleAttribute("data-clouds", !entry.isIntersecting);
    }, { root: body, rootMargin: above(horizon + 24) });
    watch(body);
  };

  const resize = new ResizeObserver(rebuild);
  resize.observe(body);
  resize.observe(wallpaper);
  const added = new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) if (node instanceof Element) watch(node);
  });
  added.observe(body, { childList: true, subtree: true });
  rebuild();
  return () => {
    resize.disconnect();
    added.disconnect();
    notes?.disconnect();
    glass?.disconnect();
  };
}
