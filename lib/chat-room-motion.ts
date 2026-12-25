// 聊天室的動效：新訊息進場、送出、面板打開。樣式在 styles/chat-room-motion.css。
// 只看剛加進來的那幾塊，不掃全部訊息；開房間、往上載入舊訊息、串流預覽換成正式訊息時都不動。

/** 一次加進來超過這麼多就當成載入，不逐條動 */
const MAX_BATCH = 3;
const ROW = ".chat-msg-wrapper[id^='message-']";

type RowNode = Pick<Element, "matches" | "querySelector" | "nextElementSibling">;

const holds = (node: RowNode, selector: string) => node.matches(selector) || !!node.querySelector(selector);

/** 這次新增的裡面，哪幾塊是接在最後面的新訊息 */
export function freshRows<T extends RowNode>(added: T[], removed: RowNode[]): T[] {
  // 串流預覽（沒有 message- 編號）收掉、正式訊息補上：字已經在畫面上，不再進場一次
  if (removed.some((node) => holds(node, ".chat-msg-wrapper:not([id])"))) return [];
  const rows = added.filter((node) => holds(node, ROW));
  if (!rows.length || rows.length > MAX_BATCH) return [];
  const fresh = new Set<unknown>(rows);
  return rows.filter((node) => {
    for (let next = node.nextElementSibling; next; next = next.nextElementSibling) {
      if (holds(next, ROW) && !fresh.has(next)) return false;
    }
    return true;
  });
}

export function motionAllowed(): boolean {
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    && document.querySelector(".phone-shell")?.getAttribute("data-ui-motion") !== "off";
}

export function trackRoomMotion(room: HTMLElement): () => void {
  const body = room.querySelector<HTMLElement>(":scope > .page-body");
  if (!body || !motionAllowed()) return () => {};
  room.setAttribute("data-motion", "");
  // 剛打開時第一批訊息還在進來，先不動
  const readyAt = performance.now() + 600;
  const isElement = (node: Node): node is HTMLElement => node instanceof HTMLElement;

  const observer = new MutationObserver((records) => {
    if (performance.now() < readyAt || !motionAllowed()) return;
    const added = records.flatMap((record) => [...record.addedNodes].filter(isElement)).filter((node) => node.parentNode === body);
    const removed = records.flatMap((record) => [...record.removedNodes].filter(isElement));
    freshRows(added, removed).forEach((row, index) => {
      const mine = !!row.querySelector(".chat-msg-wrapper[data-role='user']");
      row.style.setProperty("--enter-delay", `${index * 70}ms`);
      row.setAttribute("data-enter", mine ? "sent" : "received");
      if (!mine) return;
      const send = room.querySelector<HTMLElement>(".chat-input-bar [data-key='send']");
      send?.setAttribute("data-sent", "");
    });
  });
  observer.observe(body, { childList: true });

  const onEnd = (event: AnimationEvent) => {
    const target = event.target as Element;
    if (event.animationName === "room-send") target.closest("[data-sent]")?.removeAttribute("data-sent");
    else if (event.animationName === "room-sent" || event.animationName === "room-received") target.closest("[data-enter]")?.removeAttribute("data-enter");
  };
  room.addEventListener("animationend", onEnd);
  return () => {
    observer.disconnect();
    room.removeEventListener("animationend", onEnd);
    room.removeAttribute("data-motion");
  };
}
