// 聊天室的天空底：使用者自己改過聊天外觀時不套用，讓她的設定照舊優先。
// 美化包（或刪掉後留下的樣式）不算使用者自己設的，照樣套天空。
// 樣式在 styles/chat-room-art.css，只認聊天室外層的 data-room-art。

/** 有動到顏色或底圖（只改字級、間距的不算） */
const CHANGES_LOOK = /(?:background|color|gradient|--(?:c|chat|ui)-)[\w-]*\s*[:(]/i;

/** 全域的樣式還要指到聊天室，或改了聊天室會用到的主題色 */
const TOUCHES_ROOM =
  /\.chat-|\.page-(?:shell|body|header)|\[data-ui=["']?(?:bubble|header|input|body)|--c-(?:header-bg|page-body-bg|card|panel|text|text-title|icon|icon-active|input|bubble-self|bubble-other)\s*:/i;

/** 主題色、全域自訂 CSS、美化包／外掛注入的樣式 */
const INJECTED = "#ai-phone-theme-overrides, #ai-phone-global-custom-css, style[data-chat-plugin]";

/** 自動主題美化包（float-dark-beautify）的每一條規則都掛在這幾個記號底下，靠它認 */
const PACK_SELECTOR = /data-float-(?:dark|theme)|float-dark-/;

/** 去掉註解、美化包留下的規則和 @media 的條件，剩下的才是使用者自己寫的 */
export function ownLookCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/([^{}]*)\{[^{}]*\}/g, (rule, selector: string) => (PACK_SELECTOR.test(selector) ? "" : rule))
    .replace(/@(?:media|supports)[^{]*/g, "@media ");
}

/** @param chatCss 這個聊天室生效的自訂 CSS（全域聊天＋這一間） */
export function chatRoomArtAllowed(chatCss: string): boolean {
  if (CHANGES_LOOK.test(ownLookCss(chatCss))) return false;
  if (typeof document === "undefined") return true;
  for (const node of document.querySelectorAll(INJECTED)) {
    const css = ownLookCss(node.textContent || "");
    if (TOUCHES_ROOM.test(css) && CHANGES_LOOK.test(css)) return false;
  }
  return true;
}

/** sky.webp 的地平線在圖高 41.5%；上面是亮天空，下面是深色雲海。交界處深字白字一樣清楚的位置再低一點 */
const HORIZON = 0.425;
const ART_RATIO = 1290 / 2795;
/** 直接壓在底圖上的小字 */
const NOTES =
  ".chat-msg-time-line > span, .chat-group-sender-name, .chat-msg-rejected-note, .chat-msg-usage-note, .chat-reasoning-trigger, .chat-offline-time, .chat-offline-empty, button.chat-monologue-heart";
/** 泡泡、卡片、日期膠囊：有底色，壓在地平線上時另外加實 */
/** 離地平線這麼近就先加實，捲很快、換色慢一格時字也讀得到 */
const NEAR = 28;
const GLASS = "[data-msg-id], .chat-sys-msg, .chat-thought-card, .chat-status-bare, .chat-offline-turn, .chat-system-instruction-card, .chat-stream-bubble";

/** 訊息在天空還是雲海，標在 data-clouds 上給 CSS 換色（中心過地平線才算）；壓在地平線附近的泡泡再標 data-horizon。
 *  用 IntersectionObserver：只有跨過去那一刻才會動，捲動時不量也不算。 */
export function trackRoomClouds(room: HTMLElement): () => void {
  const body = room.querySelector<HTMLElement>(":scope > .page-body");
  const wallpaper = room.querySelector<HTMLElement>(":scope > .chat-wallpaper");
  if (!body || !wallpaper || typeof IntersectionObserver === "undefined") return () => {};
  const all = `${NOTES}, ${GLASS}`;
  let side: IntersectionObserver | null = null;
  let near: IntersectionObserver | null = null;
  let horizon = 0;
  let key = "";

  /** 剛出現的先量一次標好，不會先用錯的顏色畫一格；之後都交給 observer */
  const watch = (root: Element) => {
    if (!side || !near) return;
    const nodes = [...(root.matches(all) ? [root] : []), ...root.querySelectorAll(all)];
    const top = body.getBoundingClientRect().top + horizon;
    const boxes = nodes.map((node) => node.getBoundingClientRect());
    nodes.forEach((node, index) => {
      const box = boxes[index];
      if (box.height) {
        node.toggleAttribute("data-clouds", box.top + box.height / 2 > top);
        if (node.matches(GLASS)) node.toggleAttribute("data-horizon", box.top < top + NEAR && box.bottom > top - NEAR);
      }
      side?.observe(node);
      if (node.matches(GLASS)) near?.observe(node);
    });
  };
  const rebuild = () => {
    const width = wallpaper.clientWidth;
    const height = wallpaper.clientHeight;
    const view = body.clientHeight;
    if (!width || !height || !view || key === `${width}/${height}/${view}`) return;
    key = `${width}/${height}/${view}`;
    // 底圖是 cover、置中
    const drawn = Math.max(height, width / ART_RATIO);
    horizon = Math.round((height - drawn) / 2 + drawn * HORIZON);
    side?.disconnect();
    near?.disconnect();
    // 上面留得很長：捲過去的一律算天空，跳到別處或往回捲都不會先閃錯色
    side = new IntersectionObserver((entries) => {
      for (const entry of entries) entry.target.toggleAttribute("data-clouds", entry.intersectionRatio < 0.5);
    }, { root: body, rootMargin: `1000000px 0px ${horizon - view}px 0px`, threshold: 0.5 });
    near = new IntersectionObserver((entries) => {
      for (const entry of entries) entry.target.toggleAttribute("data-horizon", entry.isIntersecting);
    }, { root: body, rootMargin: `${NEAR - horizon}px 0px ${horizon + NEAR - view}px 0px` });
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
    side?.disconnect();
    near?.disconnect();
  };
}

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
