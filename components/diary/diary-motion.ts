import { useEffect, type RefObject } from "react";
import { noteStep } from "@/lib/last-stop";

/** 手記的動效：翻頁、面板離場。都是蓋在畫面上的影子，資料和按鈕不等它們。 */

export function motionOff(): boolean {
  if (typeof window === "undefined") return true;
  return matchMedia("(prefers-reduced-motion: reduce)").matches || Boolean(document.querySelector('.phone-shell[data-ui-motion="off"]'));
}

/** 攤開的本子現在的樣子；換內容之前先留一份，翻頁時當舊的那頁 */
export type SpreadShot = { node: HTMLElement; left: number };

const VIEW = ".diary-spread-view";

export function shootSpread(wrap: HTMLElement | null): SpreadShot | null {
  const spread = wrap?.querySelector<HTMLElement>(":scope > .diary-spread");
  if (!spread || motionOff()) return null;
  const node = spread.cloneNode(true) as HTMLElement;
  node.setAttribute("inert", "");
  return { node, left: spread.querySelector(VIEW)?.scrollLeft ?? 0 };
}

function copyShot(shot: SpreadShot): SpreadShot {
  return { node: shot.node.cloneNode(true) as HTMLElement, left: shot.left };
}

/** 半邊書頁：外框只露出紙面，裡面放整本的影子 */
function half(side: "left" | "right", shot: SpreadShot, className: string): HTMLElement {
  const box = document.createElement("div");
  box.className = `diary-flip-half ${className}`;
  box.dataset.side = side;
  box.append(shot.node);
  return box;
}

const running = new WeakMap<HTMLElement, () => void>();

/** 右頁掀起來翻到左邊。畫面已經是新內容，舊的左頁先蓋著，等這張紙落下 */
export function playFlip(wrap: HTMLElement | null, before: SpreadShot | null, delay = 0): void {
  if (!wrap) return;
  noteStep("翻頁");
  running.get(wrap)?.();
  const after = before && shootSpread(wrap);
  if (!before || !after) return;

  const layer = document.createElement("div");
  layer.className = "diary-flip";
  layer.setAttribute("aria-hidden", "true");
  const resting = half("left", copyShot(before), "diary-flip-rest");
  const front = half("right", before, "diary-flip-front");
  const back = half("left", after, "diary-flip-back");
  const shade = document.createElement("div");
  shade.className = "diary-flip-shade";
  // 照片和迴紋針比紙面高一點，不能被半頁的框切掉：單獨一層跟著右頁一起掀
  const photo = half("right", copyShot(before), "diary-flip-front diary-flip-photo");
  layer.append(resting, shade, front, photo, back);
  wrap.append(layer);
  // 捲動位置要放進畫面後才設得上
  for (const [box, left] of [[resting, before.left], [front, before.left], [back, after.left]] as const) {
    const view = box.querySelector(VIEW);
    if (view) view.scrollLeft = left;
  }

  // 正反面分開轉，在立起來的那一刻交接：不靠 3D 圖層，每種瀏覽器都一樣
  const pose = (deg: number) => ({ transform: `perspective(1500px) rotateY(${deg}deg)` });
  const up = 300;
  const down = 380;
  for (const box of [front, photo]) box.animate([pose(0), pose(-90)], { duration: up, delay, easing: "cubic-bezier(.45, .05, .8, .6)", fill: "both" });
  // 立起來的一瞬間另一面完全看不到，有些瀏覽器會漏出一條邊，直接收掉
  back.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1, delay: delay + up, fill: "both" });
  for (const box of [front, photo]) box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1, delay: delay + up, fill: "both" });
  const turn = back.animate([pose(90), pose(0)], { duration: down, delay: delay + up, easing: "cubic-bezier(.2, .4, .25, 1)", fill: "both" });
  shade.animate([{ opacity: 0.5 }, { opacity: 0 }], { duration: up + down, delay, easing: "ease-out", fill: "both" });
  wrap.toggleAttribute("data-flipped", true);

  const finish = () => {
    if (running.get(wrap) !== finish) return;
    running.delete(wrap);
    turn.cancel();
    layer.remove();
  };
  running.set(wrap, finish);
  turn.finished.then(finish, () => undefined);
  // 切到背景時動畫可能停住，回來不留影子
  window.setTimeout(finish, 1600);
}

const LEAVING = ".nw-modal-backdrop, .modal-overlay, .diary-reader";

/** 面板和讀全文關掉時：React 已經拿掉的節點放回來淡出一下再丟，不擋任何操作 */
export function useLeaveMotion(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const scrolls = new WeakMap<Element, number>();
    const onScroll = (event: Event) => {
      if (event.target instanceof Element) scrolls.set(event.target, event.target.scrollTop);
    };
    const gone = new Set<HTMLElement>();
    const observer = new MutationObserver(records => {
      for (const node of records.flatMap(record => [...record.removedNodes])) {
        if (!(node instanceof HTMLElement) || !node.matches(LEAVING) || gone.has(node) || node.isConnected || motionOff()) continue;
        gone.add(node);
        node.setAttribute("inert", "");
        node.setAttribute("aria-hidden", "true");
        node.dataset.leaving = "";
        root.append(node);
        for (const inner of node.querySelectorAll("*")) {
          const top = scrolls.get(inner);
          if (top) inner.scrollTop = top;
        }
        window.setTimeout(() => node.remove(), 260);
      }
    });
    observer.observe(root, { childList: true });
    root.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      observer.disconnect();
      root.removeEventListener("scroll", onScroll, { capture: true });
      for (const node of gone) node.remove();
    };
  }, [rootRef]);
}
