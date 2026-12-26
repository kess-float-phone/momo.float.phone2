"use client";
import { useEffect, type RefObject } from "react";

/** 面板和小彈窗；共用的確認視窗放不了 ref，所以由 useSkyPanels 統一找 */
const PANELS = ".cs-sheet, .wt-paper, .modal-dialog, .char-punched-hole-note";

/** 面板打開時，底下的大照片只有被蓋住的那一段退淡（樣式在 styles/character.css 的 --under-top、--under-end） */
function trackPanel(panel: HTMLElement, app: HTMLElement) {
  const photo = app.querySelector<HTMLElement>(".cs-stage, .cs-hero .cs-portrait");
  if (!photo) return () => {};
  const under = () => {
    // 用 offset 量，不受面板進場位移影響
    const top = (panel.offsetParent?.getBoundingClientRect().top ?? 0) + panel.offsetTop;
    const from = top - photo.getBoundingClientRect().top;
    photo.style.setProperty("--under-top", `${Math.round(from)}px`);
    photo.style.setProperty("--under-end", `${Math.round(from + panel.offsetHeight)}px`);
  };
  under();
  const resized = new ResizeObserver(under);
  resized.observe(panel);
  return () => resized.disconnect();
}

export function useSkyPanels(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const app = ref.current;
    if (!app) return;
    const open = new Map<HTMLElement, () => void>();
    const look = () => {
      for (const [panel, stop] of open) if (!panel.isConnected) { stop(); open.delete(panel); }
      for (const panel of app.querySelectorAll<HTMLElement>(PANELS)) if (!open.has(panel)) open.set(panel, trackPanel(panel, app));
    };
    const changed = new MutationObserver(look);
    changed.observe(app, { childList: true, subtree: true });
    look();
    return () => { changed.disconnect(); open.forEach(stop => stop()); };
  }, [ref]);
}
