"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * 行事曆共用的彈窗外框：點外面關閉、Esc 關閉、打開時焦點移進彈窗、關掉後焦點回到原本的按鈕，
 * Tab 只在彈窗裡循環。背後頁面的 inert 由 calendar-app 依「有沒有彈窗開著」統一設定。
 */
export function CalendarDialog({
  label,
  className,
  onClose,
  children,
  dataUi,
}: {
  label: string;
  className: string;
  onClose: () => void;
  children: ReactNode;
  dataUi?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // 開啟前按下的那顆按鈕：要在畫面提交前記下，提交時背後頁面設成 inert，焦點會被瀏覽器丟回 body
  const [opener] = useState<HTMLElement | null>(() =>
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null,
  );

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    // 不自動跳到輸入框，免得手機一打開彈窗就彈出鍵盤：焦點放在彈窗本身
    panel.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      const active = document.activeElement;
      // 焦點在別的彈窗裡（例如 CSS 方案視窗，掛在外層）時不接手
      const ours = !active || active === document.body || panel.contains(active);
      if (!ours) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => el.getClientRects().length > 0);
      if (!items.length) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      // 等背後頁面的 inert 拿掉後再把焦點還回去（同一輪提交裡還是 inert，focus 會失敗）
      // Strict Mode 會重跑 effect，確認框仍在畫面上時不能把焦點還給底下的編輯頁。
      if (opener) window.setTimeout(() => {
        if (!panel.isConnected && opener.isConnected) opener.focus({ preventScroll: true });
      }, 0);
    };
  }, [opener]);

  return (
    <div className="modal-overlay calendar-edit-modal-overlay" onClick={onClose}>
      <div
        ref={panelRef}
        className={className}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        data-ui={dataUi}
        onClick={e => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
