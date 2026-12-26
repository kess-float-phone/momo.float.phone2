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

/** 自己放了背景圖時更保守：只要還寫了別的樣式（字級、間距也算）就照舊，因為新版面的字級、間距會蓋過使用者的
 *  @param chatCss 這個聊天室生效的自訂 CSS（全域聊天＋這一間） */
export function chatPhotoArtAllowed(chatCss: string): boolean {
  if (!chatRoomArtAllowed(chatCss) || /\{[^{}]*:[^{}]*\}/.test(ownLookCss(chatCss))) return false;
  if (typeof document === "undefined") return true;
  return ![...document.querySelectorAll(INJECTED)].some((node) => TOUCHES_ROOM.test(ownLookCss(node.textContent || "")));
}

/** sky.webp 的地平線在圖高 41.5%；上面是亮天空，下面是深色雲海。交界處深字白字一樣清楚的位置再低一點 */
const HORIZON = 0.425;
const ART_RATIO = 1290 / 2795;
/** 壓在地平線附近的也先加實，捲很快、換色慢一格時字也讀得到 */
const NEAR = 10;
/** 每格都換色會掉格：一格捲超過 FAST_PX 隔幾格才換一次；超過 FLING_PX（甩出去、字本來就看不清）先不換，慢下來馬上補齊 */
const FAST_PX = 22;
const FLING_PX = 60;

/** 夜空的亮度分段，都是離地平線多遠（以 874 高的畫面量，跟著底圖放大縮小）。
 *  GLOW：直接壓在天空上的小字要換深色；其餘三段由外往內越來越亮，淡玻璃底下要補的灰也越厚 */
const GLOW = 74;
const HAZE = [120, 130];
const BRIGHT = [66, 12];
const HOT = [38, 10];
const ART_HEIGHT = 874;

/** 一塊訊息相對地平線的位置：時間在最下面、名字在最上面，泡泡看中心。全在天空是空字串。
 *  note：時間那幾個字的中線離底部多遠（自己的有「已讀」，兩行比較高）；scale：底圖放大的倍數 */
export function cloudMarks(top: number, bottom: number, horizon: number, note = 12, scale = 1): string {
  const inGlow = (y: number) => y > horizon - GLOW * scale && y < horizon - 2;
  const touches = ([above, below]: number[]) => bottom > horizon - above * scale && top < horizon + below * scale;
  const marks: string[] = [];
  if (bottom - note > horizon) marks.push("note");
  if ((top + bottom) / 2 > horizon) marks.push("glass");
  if (top + 8 > horizon) marks.push("name");
  if (top < horizon + NEAR && bottom > horizon - NEAR) marks.push("cross");
  // 深色的夜空只有地平線上緣這一條是亮的，壓在上面的時間和名字要換深字
  if (inGlow(bottom - note)) marks.push("dusk");
  if (inGlow(top + 8)) marks.push("dawn");
  // 深色的淡玻璃：碰到最亮的那一段是哪一段就標哪一個
  if (touches(HOT)) marks.push("hot");
  else if (touches(BRIGHT)) marks.push("bright");
  else if (touches(HAZE)) marks.push("haze");
  return marks.join(" ");
}

/** 訊息在天空還是雲海，標在每一塊的 data-at 上，CSS 靠繼承的變數換色。
 *  捲動時從上次的位置往旁邊找，只看畫面附近二、三十塊；記號沒變就不寫，載入再多則也一樣快。 */
export function trackRoomClouds(room: HTMLElement): () => void {
  const body = room.querySelector<HTMLElement>(":scope > .page-body");
  const wallpaper = room.querySelector<HTMLElement>(":scope > .chat-wallpaper");
  if (!body || !wallpaper) return () => {};
  let units: Element[] = [];
  let stale = true;
  let at = 0;
  let last = body.scrollTop;
  let skipped = 0;
  let settle = 0;

  /** 訊息列裡一塊一塊的東西：日期、訊息、內心獨白、提示小字 */
  const collect = () => {
    stale = false;
    units = [];
    for (const row of body.children) {
      if (row.matches(".chat-sys-msg")) units.push(row);
      else units.push(...row.children);
    }
    at = Math.min(at, Math.max(0, units.length - 1));
  };
  const update = () => {
    window.clearTimeout(settle);
    skipped = 0;
    if (stale) collect();
    const width = wallpaper.clientWidth;
    const height = wallpaper.clientHeight;
    if (!units.length || !width || !height) return;
    // 底圖是 cover、置中
    const drawn = Math.max(height, width / ART_RATIO);
    const frame = body.getBoundingClientRect();
    const horizon = frame.top + (height - drawn) / 2 + drawn * HORIZON;
    const boxes = new Map<number, DOMRect>();
    const box = (index: number) => {
      let rect = boxes.get(index);
      if (!rect) boxes.set(index, (rect = units[index].getBoundingClientRect()));
      return rect;
    };
    // 跳得遠用二分，平常往旁邊走一兩塊就到
    let low = 0;
    let high = units.length - 1;
    for (let step = 0; step < 6 && low < high; step++) {
      if (box(at).bottom < horizon) at = Math.min(high, (low = Math.min(high, at + 1)));
      else if (at > 0 && box(at - 1).bottom >= horizon) at = high = at - 1;
      else low = high = at;
    }
    while (low < high) {
      const middle = (low + high) >> 1;
      if (box(middle).bottom < horizon) low = middle + 1;
      else high = middle;
    }
    at = low;
    const writes: [Element, string][] = [];
    const look = (index: number) => {
      const rect = box(index);
      // 藏起來的訊息量不到位置，跳過
      if (rect.height) {
        const marks = cloudMarks(rect.top, rect.bottom, horizon, units[index].getAttribute("data-role") === "user" ? 20 : 9, drawn / ART_HEIGHT);
        if ((units[index].getAttribute("data-at") ?? "") !== marks) writes.push([units[index], marks]);
      }
      return rect;
    };
    for (let i = at; i < units.length; i++) if (look(i).top > frame.bottom + 500) break;
    for (let i = at - 1; i >= 0; i--) {
      const rect = look(i);
      if (rect.height && rect.bottom < frame.top - 500) break;
    }
    for (const [unit, marks] of writes) {
      if (marks) unit.setAttribute("data-at", marks);
      else unit.removeAttribute("data-at");
    }
  };

  const onScroll = () => {
    const moved = Math.abs(body.scrollTop - last);
    last = body.scrollTop;
    if (moved > FAST_PX && moved < body.clientHeight && (++skipped < 10 || moved > FLING_PX)) {
      window.clearTimeout(settle);
      settle = window.setTimeout(update, 60);
    } else update();
  };
  const resize = new ResizeObserver(update);
  resize.observe(body);
  resize.observe(wallpaper);
  // 只管整塊的增減；串流時泡泡裡的文字一直變，不用理
  const added = new MutationObserver((records) => {
    if (!records.some(({ target }) => target === body || target.parentNode === body)) return;
    stale = true;
    update();
  });
  added.observe(body, { childList: true, subtree: true });
  body.addEventListener("scroll", onScroll, { passive: true });
  // 圖片載入、點開翻譯或內心獨白會把後面推開
  const nudge = () => requestAnimationFrame(update);
  body.addEventListener("load", nudge, true);
  body.addEventListener("click", nudge, true);
  update();
  return () => {
    window.clearTimeout(settle);
    resize.disconnect();
    added.disconnect();
    body.removeEventListener("scroll", onScroll);
    body.removeEventListener("load", nudge, true);
    body.removeEventListener("click", nudge, true);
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
