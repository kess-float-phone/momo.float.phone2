import { useEffect, type RefObject } from "react";
import { noteStep } from "@/lib/last-stop";

/** 手記的動效：翻頁、面板離場。資料和按鈕不等它們。 */

export function motionOff(): boolean {
  if (typeof window === "undefined") return true;
  return matchMedia("(prefers-reduced-motion: reduce)").matches || Boolean(document.querySelector('.phone-shell[data-ui-motion="off"]'));
}

const turning = new WeakMap<HTMLElement, Animation>();

/** 攤開的本子換內容：新的一頁從右邊輕輕淡入。不疊舊頁、不做 3D（整本的影子加圓角裁切一起翻，iPhone 上太吃記憶體）；連點只留最後一次 */
export function turnSpread(wrap: HTMLElement | null): void {
  noteStep("翻頁");
  const spread = wrap?.querySelector<HTMLElement>(":scope > .diary-spread");
  if (!wrap || !spread || motionOff()) return;
  turning.get(wrap)?.cancel();
  turning.set(wrap, spread.animate([{ opacity: 0, transform: "translateX(8px)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "ease-out" }));
  wrap.toggleAttribute("data-turned-in", true);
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
