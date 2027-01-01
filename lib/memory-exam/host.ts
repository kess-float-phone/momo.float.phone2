// 記憶測驗外面這一側：開小框、收進度、停止、清理、留著上一次的結果。
// 只讀 API 設定（整理、私聊各一組），使用者的角色、聊天、記憶都不讀不寫。
import { determineBaseUrl } from "../api-helpers";
import { kvGet, kvSetAsync, registerKvMigration } from "../kv-db";
import { loadMemoryConfig } from "../memory-storage";
import { BUILTIN, PROMPT_FIELD, matchPrompt, promptSay, type PromptKind } from "../memory-prompts";
import { loadApiConfigs, loadBindingConfig, resolveAuxiliaryApiConfig } from "../settings-storage";
import { setExamRunning } from "./active";
import { BOX_PREFIX, MAX_CALLS } from "./box";
import { examText } from "./text";
import type { ExamMessage, ExamReport, ExamSetup } from "./types";

const LAST_KEY = "float_memory_exam_last_v1";
registerKvMigration(LAST_KEY);
/** 有這個記號＝上次的臨時資料可能還沒清完 */
const OPEN_KEY = "float_memory_exam_open";
const LOCK = "float_memory_exam";
export const EXAM_PATH = "/memory-exam";

export type ExamState = { running: boolean; stopping?: boolean; name: string; done: number; total: number; calls: number; notice?: string };
let state: ExamState = { running: false, name: "", done: 0, total: 6, calls: 0 };
const listeners = new Set<() => void>();
const update = (patch: Partial<ExamState>) => { state = { ...state, ...patch }; listeners.forEach(tell => tell()); };
export const examState = (): ExamState => state;
export const onExam = (tell: () => void): (() => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };

type Last = { report: ExamReport; text: string };
export function lastExam(): Last | null {
    try { const data = JSON.parse(kvGet(LAST_KEY) ?? "null") as Last | null; return data?.report && typeof data.text === "string" ? data : null; } catch { return null; }
}

/** 平常用的整理提示詞是不是自己寫的 */
export const ownPrompts = (): boolean => { const config = loadMemoryConfig(); return (["summary", "core"] as const).some(kind => matchPrompt(kind, config[PROMPT_FIELD[kind]] || BUILTIN[kind]).kind !== "now"); };

/** 還沒設定好就說缺什麼。builtin：自己寫過提示詞的，這次改考內建的 */
export function examSetup({ builtin = false } = {}): { setup: ExamSetup } | { problem: string } {
    const memoryApi = resolveAuxiliaryApiConfig("memorySummaryApiConfigId"), chatApi = loadApiConfigs().find(item => item.id === loadBindingConfig().globalDefaults.apiConfigId) ?? memoryApi;
    if (!memoryApi || !chatApi) return { problem: "還沒設定記憶整理用的 API，先到 API 設定填好。" };
    const config = loadMemoryConfig(), used = (kind: PromptKind) => {
        const text = config[PROMPT_FIELD[kind]] || BUILTIN[kind], usual = promptSay(config, kind), own = text.trim() !== BUILTIN[kind].trim() && !builtin;
        return { usual, sent: own ? usual : "內建的", ...(own ? { text } : {}) };
    };
    return { setup: { memoryApi, chatApi, prompts: { summary: used("summary"), core: used("core") } } };
}

/** 對外准連的網址：只有這兩組 API，和本站替它們轉送的那一個 */
export function allowedUrls(setup: ExamSetup, here: string): string[] {
    const bases = [setup.memoryApi, setup.chatApi].flatMap(config => {
        const base = determineBaseUrl(config);
        if (!base) return [];
        try { const url = new URL(base, here); return [url.origin === new URL(here).origin ? base : `${url.origin}/`]; } catch { return [base]; }
    });
    return [...new Set([...bases, "/api/llm-proxy"])];
}

function removeDatabase(name: string): Promise<boolean> {
    return new Promise(resolve => {
        const request = indexedDB.deleteDatabase(name), timer = setTimeout(() => resolve(false), 5000);
        const end = (ok: boolean) => { clearTimeout(timer); resolve(ok); };
        // 小框剛拿掉、連線還沒放開時會先擋一下，放開後照樣會刪
        request.onsuccess = () => end(true); request.onerror = () => end(false);
    });
}

const DATABASES_KEY = "float_memory_exam_dbs";
/** 只刪名字有測驗前綴的；使用者自己的碰不到。回傳有沒有清乾淨 */
export async function clearExamData(): Promise<boolean> {
    for (const store of [localStorage, sessionStorage]) for (const name of Array.from({ length: store.length }, (_, i) => store.key(i) ?? "").filter(name => name.startsWith(BOX_PREFIX))) store.removeItem(name);
    let names: string[] = [];
    try { names = JSON.parse(localStorage.getItem(DATABASES_KEY) ?? "[]") as string[]; } catch { /* 壞了就靠列出來的 */ }
    const listed = async () => (await indexedDB.databases?.().catch(() => []) ?? []).flatMap(item => item.name?.startsWith(BOX_PREFIX) ? [item.name] : []);
    const all = [...new Set([...names.filter(name => name.startsWith(BOX_PREFIX)), ...await listed()])];
    const gone = (await Promise.all(all.map(removeDatabase))).every(Boolean) && !(await listed()).length;
    if (gone) { localStorage.removeItem(DATABASES_KEY); localStorage.removeItem(OPEN_KEY); }
    return gone;
}

const withExamLock = async (run: () => Promise<void>): Promise<boolean> => {
    if (!navigator.locks) { await run(); return true; }
    return navigator.locks.request(LOCK, { ifAvailable: true }, async lock => { if (!lock) return false; await run(); return true; });
};

/** 開 App 時叫一次：上次測到一半被關掉的，把臨時資料清掉。沒有記號就什麼都不做 */
export async function clearLeftoverExam(): Promise<void> {
    if (state.running || !localStorage.getItem(OPEN_KEY)) return;
    await withExamLock(async () => { await clearExamData(); });
}

let stop: (() => void) | null = null;
export function stopExam(): void { if (stop) { update({ stopping: true }); stop(); } }

export async function startExam(options: { builtin?: boolean } = {}): Promise<void> {
    if (state.running) return;
    const ready = examSetup(options);
    if ("problem" in ready) { update({ notice: ready.problem }); return; }
    const { setup } = ready;
    update({ running: true, stopping: false, name: "準備中", done: 0, calls: 0, notice: undefined });
    setExamRunning(true);
    let notice: string | undefined, clean = true;
    try {
        const ran = await withExamLock(async () => {
            if (!(await clearExamData())) { clean = false; return; }
            // 離線或登入過期時，這個網址會變成 App 本身；那樣不能打開，會碰到真的資料
            const page = await fetch(EXAM_PATH, { cache: "no-store" }).catch(() => null);
            if (!page?.ok || new URL(page.url).pathname !== EXAM_PATH) throw new Error("測驗打不開，確認有網路、還登入著再試一次。");
            localStorage.setItem(OPEN_KEY, "1");
            const frame = document.createElement("iframe");
            frame.src = EXAM_PATH; frame.title = "記憶測驗"; frame.setAttribute("aria-hidden", "true"); frame.tabIndex = -1;
            frame.style.cssText = "position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none";
            try {
                const report = await new Promise<ExamReport | null>((resolve, reject) => {
                    stop = () => resolve(null);
                    const slow = setTimeout(() => reject(new Error("測驗打不開，重新整理再試一次。")), 60_000);
                    const hear = (event: MessageEvent<ExamMessage>) => {
                        if (event.source !== frame.contentWindow || event.origin !== location.origin) return;
                        const message = event.data;
                        if (message.type === "ready") { clearTimeout(slow); frame.contentWindow!.postMessage({ setup, allowed: allowedUrls(setup, location.href) }, location.origin); }
                        else if (message.type === "progress") update({ name: message.name, done: message.done, total: message.total, calls: message.calls });
                        else if (message.type === "calls") update({ calls: message.calls });
                        else if (message.type === "done") resolve(message.report);
                        else if (message.type === "error") { update({ calls: message.calls }); reject(new Error(message.message)); }
                    };
                    window.addEventListener("message", hear);
                    cleanup = () => { clearTimeout(slow); window.removeEventListener("message", hear); };
                    document.body.appendChild(frame);
                });
                if (report) {
                    const finished = { ...report, at: new Date().toLocaleString("zh-TW", { dateStyle: "medium", timeStyle: "short" }) };
                    const last: Last = { report: finished, text: examText(finished, [setup.memoryApi.apiKey, setup.chatApi.apiKey]) };
                    // 全文已經在 text 裡，報告那份不再放一次模型回覆
                    await kvSetAsync(LAST_KEY, JSON.stringify({ text: last.text, report: { ...finished, calls: finished.calls.map(call => ({ ...call, raw: "" })), questions: finished.questions.map(({ proof: _proof, ...item }) => item) } }));
                    update({ calls: report.calls.length });
                } else notice = `已經停止，用了 ${state.calls} 次 API。這次沒有結果。`;
            } finally {
                cleanup?.(); cleanup = null; stop = null;
                // 拿掉小框：裡面還在等的請求、還沒寫完的都跟著停
                frame.remove();
                clean = await clearExamData() || await clearExamData();
            }
        });
        if (!ran) notice = "另一個分頁正在測驗。";
    } catch (error) {
        notice = `測驗中斷：${error instanceof Error ? error.message : String(error)}（用了 ${state.calls} 次 API）`;
    } finally {
        setExamRunning(false);
        update({ running: false, stopping: false, notice: [notice, clean ? "" : "臨時資料還沒清完，下次打開 Float 會再清一次。"].filter(Boolean).join("") || undefined });
    }
}
let cleanup: (() => void) | null = null;
export { DATABASES_KEY, MAX_CALLS };
