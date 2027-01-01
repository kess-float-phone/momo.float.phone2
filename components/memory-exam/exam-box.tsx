"use client";

import { useEffect } from "react";
import { BOX_PREFIX, boxClock, boxDatabases, boxStorage, guardedFetch } from "@/lib/memory-exam/box";
import type { ExamMessage, ExamSetup } from "@/lib/memory-exam/types";

let started = false;

/** 先把資料庫、localStorage、連線都隔開，才載入整理流程；順序不能換 */
function start(): void {
  if (started || window.parent === window) return;
  started = true;
  const tell = (message: ExamMessage) => window.parent.postMessage(message, location.origin);
  const realGet = Storage.prototype.getItem, realSet = Storage.prototype.setItem;
  const open = IDBFactory.prototype.open;
  // 開過哪些庫先記下來：有的瀏覽器列不出資料庫名字，清理時要靠這份
  const opened = new Set<string>();
  IDBFactory.prototype.open = function (name: string, version?: number) {
    if (!name.startsWith(BOX_PREFIX)) throw new Error("測驗只能開自己的資料庫");
    if (!opened.has(name)) { opened.add(name); realSet.call(localStorage, "float_memory_exam_dbs", JSON.stringify([...new Set([...JSON.parse(realGet.call(localStorage, "float_memory_exam_dbs") ?? "[]") as string[], ...opened])])); }
    return version === undefined ? open.call(this, name) : open.call(this, name, version);
  };
  boxDatabases(IDBFactory.prototype);
  boxStorage(Storage.prototype);
  // App 那邊改設定時的通知帶著真的內容，不收
  window.addEventListener("storage", event => event.stopImmediatePropagation(), true);
  navigator.sendBeacon = () => false;
  XMLHttpRequest.prototype.open = () => { throw new Error("測驗只連模型 API"); };
  const clock = boxClock(window as unknown as { Date: DateConstructor });
  let calls = 0;
  window.addEventListener("message", (event: MessageEvent<{ setup: ExamSetup; allowed: string[] }>) => {
    if (event.source !== window.parent || event.origin !== location.origin || !event.data?.setup) return;
    void (async () => {
      const guard = guardedFetch(window.fetch.bind(window), event.data.allowed, record => { calls = record.n; tell({ type: "calls", calls }); });
      window.fetch = guard.fetch;
      const { openExamStores, runExam } = await import("@/lib/memory-exam/run");
      await openExamStores();
      tell({ type: "done", report: await runExam(event.data.setup, { calls: guard.calls, step: guard.step, settled: guard.settled, clock, tell }) });
    })().catch((error: unknown) => tell({ type: "error", message: error instanceof Error ? error.message : String(error), calls }));
  }, { once: true });
  tell({ type: "ready" });
}

export function ExamBox() {
  useEffect(start, []);
  return null;
}
