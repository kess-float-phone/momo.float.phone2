// lib/last-stop.ts — 當掉前停在哪：頁面整個被系統關掉時程式來不及報錯，所以平常就把「在哪個 App、剛做什麼」寫在本機，
// 下次打開發現上次沒有正常收尾，就把那幾步留下來。只記 App 名稱和動作種類，禁止記按鈕上的字、輸入的內容、角色或聊天的名字。
// 放 localStorage：程序被關掉的前一刻只有它已經寫下去了；不進備份。

const TRAIL_KEY = "float_last_stop_v1";
const CRASH_KEY = "float_last_crashes_v1";
const MAX_STEPS = 8;
const MAX_CRASHES = 5;

export type LastStep = { at: number; app: string; act: string };
type Trail = { /** 畫面正開著；切到背景、關頁、重新整理都會改成 false */ open: boolean; startedAt: number; steps: LastStep[] };
export type CrashNote = { at: number; startedAt: number; steps: LastStep[] };

let trail: Trail | null = null;
let app = "開場";

function read<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") as T | null; } catch { return null; }
}
function saveTrail(): void {
  try { localStorage.setItem(TRAIL_KEY, JSON.stringify(trail)); } catch { /* 空間滿了：少記一步，不影響使用 */ }
}

/** 剛做了什麼。act 只能寫固定的字，禁止帶入任何內容。同一個 App 連續做同一件事只更新時間 */
export function noteStep(act: string): void {
  if (!trail) return;
  const last = trail.steps.at(-1), at = Date.now();
  if (last?.app === app && last.act === act) {
    // 滑動、打字會一直來：一秒最多寫一次
    if (at - last.at < 1000) return;
    last.at = at;
  } else trail.steps = [...trail.steps, { at, app, act }].slice(-MAX_STEPS);
  saveTrail();
}

export function noteApp(name: string): void {
  if (name === app) return;
  app = name;
  noteStep("打開");
}

export function loadCrashNotes(): CrashNote[] {
  const list = read<CrashNote[]>(CRASH_KEY);
  return Array.isArray(list) ? list : [];
}

/** 開機時叫一次：上次畫面還開著就斷掉的，收進紀錄；再開始記這一次 */
export function startLastStop(): void {
  if (trail || typeof window === "undefined" || typeof document === "undefined") return;
  const before = read<Trail>(TRAIL_KEY), last = before?.open ? before.steps?.at(-1) : undefined;
  if (before && last) try { localStorage.setItem(CRASH_KEY, JSON.stringify([{ at: last.at, startedAt: before.startedAt, steps: before.steps }, ...loadCrashNotes()].slice(0, MAX_CRASHES))); } catch { /* 空間滿了：這次不留 */ }
  trail = { open: document.visibilityState !== "hidden", startedAt: Date.now(), steps: [{ at: Date.now(), app, act: "打開" }] };
  saveTrail();
  const setOpen = (open: boolean) => {
    if (!trail || trail.open === open) return;
    trail.open = open;
    saveTrail();
  };
  document.addEventListener("visibilitychange", () => setOpen(document.visibilityState !== "hidden"));
  window.addEventListener("pagehide", () => setOpen(false));
  window.addEventListener("pageshow", () => setOpen(document.visibilityState !== "hidden"));
  const on = (type: string, act: string) => document.addEventListener(type, () => noteStep(act), { capture: true, passive: true });
  on("click", "點了一下");
  // 用手指的動作認，不聽 scroll：程式自己捲的不算她做的
  on("touchmove", "滑動");
  on("input", "輸入");
}

const clock = (at: number, seconds = false) => new Date(at).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), hour12: false });

/** 給設定頁看的：停在哪、什麼時候、前面幾步 */
export function crashLines(notes = loadCrashNotes()): Array<{ id: string; where: string; when: string; before: string }> {
  return notes.map(note => {
    const last = note.steps.at(-1)!;
    const minutes = Math.round((note.at - note.startedAt) / 60_000);
    return {
      id: `${note.at}-${note.startedAt}`,
      where: `${last.app}・${last.act}`,
      when: `${clock(note.at, true)}，打開 Float ${minutes ? `${minutes} 分鐘後` : "不到一分鐘"}`,
      before: note.steps.slice(0, -1).map(step => `${step.app}・${step.act}`).join(" → "),
    };
  });
}
