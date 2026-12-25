"use client";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { SKY_LINE_BELOW, trackSkySides } from "@/lib/home-glass-sides";

/** 一列一列換深字、白字的東西；照片、分隔線不算 */
const ROWS = [
  ".cs-hero h2", ".cs-photo-actions button", ".cs-field-label", ".cs-field-value", ".cs-tag", ".cs-input", ".cs-mini", ".cs-btn",
  ".cs-prose :is(h3, h4, small)", ".cs-line", ".cs-choices button", ".cs-row",
  ".signature-field-label", ".signature-field-hands button", ".signature-field-actions button", ".signature-field-preview", ".signature-field-note",
].join(",");
/** 面板和小彈窗；共用的確認視窗放不了 ref，所以由 useSkyPanels 統一找 */
const PANELS = ".cs-sheet, .wt-paper, .modal-dialog, .char-punched-hole-note";
/** 面板裡會自己捲的清單 */
const LISTS = ".cs-sheet-body, .cs-found, .modal-body, .modal-body ul";
const PANEL_ROWS = [
  "h2", "h3", "p", "small", "li", "header button", ".cs-input", ".cs-btn", ".cs-row", ".char-format-choice",
  ".wt-paper-kicker", ".wt-paper-label", ".wt-paper-input", ".wt-paper-textarea", ".wt-btn", ".wt-relation-row", ".wt-paper-confirm",
  ".ui-icon-circle", ".modal-body label", ".ui-btn", ".char-punched-hole-btn", ".char-delete-memories",
].join(",");
/** 可能好幾行高的長文：整段換色會有一半讀不到，正壓在交界上時照地平線切成上深下白 */
const LONG = ":is(.cs-line, textarea, p, .modal-body li)[data-hg-near]";
/** 比這矮的（一行）跟其他列一樣整列換 */
const ONE_LINE = 34;

/** 底圖的地平線在圖高 42% 的位置，圖是 center / cover（跟 styles/character.css 的 --cs-up 同一個算法） */
const horizonOf = (sky: DOMRect) => sky.top + sky.height / 2 - Math.max(sky.height, sky.width * 2795 / 1290) * .08;

/** 背景固定不動，內容捲過地平線時一列一列換色（顏色在 styles/character.css「天空上和雲海上的字」）。
 *  top：捲動區上緣在畫面哪裡，面板還在進場位移時給的是停好的位置 */
function trackRows(body: HTMLElement, sky: Element, top: () => number, rows: (body: HTMLElement) => Element[]) {
  const horizon = () => {
    const box = sky.getBoundingClientRect();
    return box.height ? horizonOf(box) + SKY_LINE_BELOW - top() : null;
  };
  const stop = trackSkySides(body, { horizon, rows });
  let frame = 0;
  // 只量交界附近的那一兩段
  const cut = () => {
    frame = 0;
    const moved = body.getBoundingClientRect().top - top();
    const line = horizonOf(sky.getBoundingClientRect()) + moved;
    const near = rows(body).filter((element): element is HTMLElement => element instanceof HTMLElement && element.matches(LONG));
    const crossing = new Set<Element>();
    for (const { element, box } of near.map(element => ({ element, box: element.getBoundingClientRect() }))) {
      if (box.height < ONE_LINE || box.top >= line || box.bottom <= line) continue;
      crossing.add(element);
      element.style.setProperty("--cut", `${Math.round(line - box.top)}px`);
      element.setAttribute("data-cs-cut", "");
    }
    body.querySelectorAll("[data-cs-cut]").forEach(element => { if (!crossing.has(element)) element.removeAttribute("data-cs-cut"); });
  };
  const schedule = () => { frame ||= requestAnimationFrame(cut); };
  // 剛進交界、輸入框長高時也要切對
  const marked = new MutationObserver(schedule);
  marked.observe(body, { subtree: true, attributeFilter: ["data-hg-near"] });
  const resized = new ResizeObserver(schedule);
  for (const child of body.children) resized.observe(child);
  body.addEventListener("scroll", schedule, { passive: true });
  schedule();
  return () => {
    stop();
    cancelAnimationFrame(frame);
    marked.disconnect();
    resized.disconnect();
    body.removeEventListener("scroll", schedule);
  };
}

/** 角色檔案、編輯頁的捲動區 */
export function SkyFile({ editing, children }: { editing: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const body = ref.current;
    const sky = body?.closest(".char-app")?.querySelector(".art-backdrop");
    if (!body || !sky) return;
    return trackRows(body, sky, () => body.getBoundingClientRect().top, scroller => [...scroller.querySelectorAll(ROWS)]);
  }, []);
  return <div ref={ref} className="cs-file" data-editing={editing}>{children}</div>;
}

/** 長文一段一段分開，捲過地平線時只重畫正在交界上的那一段 */
export function LongText({ text }: { text: string }) {
  return <p>{text.split("\n").map((line, index) => <span key={index} className="cs-line">{line || "\u200b"}</span>)}</p>;
}

/** 面板打開時：裡面的字照位置換深字、白字；底下的大照片退淡，雲才透得過來 */
function trackPanel(panel: HTMLElement, app: HTMLElement) {
  const sky = app.querySelector(".art-backdrop");
  if (!sky) return () => {};
  // 用 offset 量，不受面板進場位移影響
  const top = () => (panel.offsetParent?.getBoundingClientRect().top ?? 0) + panel.offsetTop;
  const topOf = (body: HTMLElement) => top() + body.getBoundingClientRect().top - panel.getBoundingClientRect().top;
  const bodies = [panel, ...panel.querySelectorAll<HTMLElement>(LISTS)];
  const stops = bodies.map(body => trackRows(body, sky, () => topOf(body), () =>
    [...body.querySelectorAll(PANEL_ROWS)].filter(row => (row.parentElement?.closest(`${LISTS}, ${PANELS}`) ?? panel) === body)));

  const photo = app.querySelector<HTMLElement>(".cs-stage, .cs-hero .cs-portrait");
  const under = () => {
    if (!photo) return;
    const from = top() - photo.getBoundingClientRect().top;
    photo.style.setProperty("--under-top", `${Math.round(from)}px`);
    photo.style.setProperty("--under-end", `${Math.round(from + panel.offsetHeight)}px`);
  };
  under();
  const resized = new ResizeObserver(under);
  resized.observe(panel);
  // 一打開就是對的顏色，之後捲動才漸變
  let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => panel.setAttribute("data-cs-live", "")); });
  return () => {
    stops.forEach(stop => stop());
    resized.disconnect();
    cancelAnimationFrame(frame);
  };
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
