// lib/generation-runs.ts — 正在生成的事記在畫面外面：離開畫面照樣收完，回來看得到「正在寫」，
// 同一件事不會重複送出（API 按次計費）。同時開兩個分頁時也只有一邊會送。

export const GENERATION_BUSY_MESSAGE = "上一次還在寫，等它寫完再按";
export const GENERATION_OTHER_TAB_MESSAGE = "另一個分頁正在寫這則，等它寫完就好";

/** 沒有真的送出（這裡或別的分頁已經在寫）：只需要說一聲，不是生成失敗。 */
export class GenerationBusyError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "GenerationBusyError";
    }
}

/** 生成開始後這段時間內的「停止」當成連點的第二下：按鈕剛從「傳送」變成「停止」，真的要停不會這麼快。 */
export const STOP_GUARD_MS = 600;
export function isAccidentalStop(startedAt: number | undefined, now = Date.now()): boolean {
    return startedAt !== undefined && now - startedAt >= 0 && now - startedAt < STOP_GUARD_MS;
}

/** 他這次要回的那幾句：最後面連著的、她說的（中間夾著的系統提示不算）。他自己開口的沒有起因，是空的 */
export function askedMessageIds(rows: readonly { id: string; role: string }[]): string[] {
    const ids: string[] = [];
    for (let i = rows.length - 1; i >= 0 && rows[i].role !== "assistant"; i -= 1) if (rows[i].role === "user") ids.push(rows[i].id);
    return ids;
}
/** 起因全被她刪掉了：還沒寫完的就不寫了。還留著一句就照樣回 */
export const isCauseDeleted = (asked: readonly string[] | undefined, rows: readonly { id: string }[]): boolean =>
    Boolean(asked?.length) && !rows.some(row => asked!.includes(row.id));

type Run = { token: number; startedAt: number; note?: string };

const runs = new Map<string, Run>();
const failures = new Map<string, string>();
const listeners = new Set<() => void>();
let tokenSeq = 0;

function emit(): void {
    for (const listener of [...listeners]) listener();
}

export function subscribeGenerationRuns(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function isGenerationRunning(key: string): boolean {
    return runs.has(key);
}

/** 有任何一件還在寫（日程、夢、信、聊天）：這時不能自動重新整理 */
export function hasGenerationRunning(): boolean {
    return runs.size > 0;
}

/** 這次生成附帶的說明（例如正在寫哪一場夢），回到畫面時接得上。 */
export function getGenerationNote(key: string): string | undefined {
    return runs.get(key)?.note;
}

/** 記下「開始了」；回傳的函式收尾，可重複呼叫，只收自己那一次。 */
export function beginGenerationRun(key: string, note?: string): () => void {
    const token = ++tokenSeq;
    runs.set(key, { token, startedAt: Date.now(), note });
    failures.delete(key);
    emit();
    return () => {
        if (runs.get(key)?.token !== token) return;
        runs.delete(key);
        emit();
    };
}

/** 某一類（鍵名開頭相同）正在跑的事：清單畫面回來時接得上每一列的狀態 */
export function listGenerationRuns(prefix: string): { key: string; note?: string }[] {
    return [...runs].filter(([key]) => key.startsWith(prefix)).map(([key, run]) => ({ key, note: run.note }));
}

/** 離開畫面時失敗的原因，回來拿一次就清掉。 */
export function takeGenerationFailure(key: string): string | null {
    const message = failures.get(key) ?? null;
    failures.delete(key);
    return message;
}

// ── 跨分頁：瀏覽器的鎖在分頁關掉、當掉、重新整理時會自動放開，不會留下卡死的標記 ──

type LockManagerLike = {
    request: (name: string, options: { ifAvailable: boolean }, callback: (lock: unknown) => Promise<void> | void) => Promise<unknown>;
};

/** 這個分頁自己拿著的鎖：按了停止又馬上重送時，前一次可能還沒收尾，不能把自己當成別的分頁擋掉 */
const held = new Map<string, { count: number; unlock: () => void }>();

function hold(key: string): () => void {
    const item = held.get(key)!;
    item.count += 1;
    let released = false;
    return () => {
        if (released) return;
        released = true;
        item.count -= 1;
        if (item.count > 0) return;
        if (held.get(key) === item) held.delete(key);
        item.unlock();
    };
}

/**
 * 別的分頁正在寫時問她要等還是另外送一次。回 true 才會重送；按幾次、等多久都不會自己放行。
 * 視窗由 components/other-tab-prompt.tsx 畫；它還沒掛上時一律當成「等它寫完」。
 */
export type OtherTabPrompt = (key: string) => Promise<boolean>;
let otherTabPrompt: OtherTabPrompt | null = null;
export function setOtherTabPrompt(prompt: OtherTabPrompt | null): void {
    otherTabPrompt = prompt;
}

function getLocks(): LockManagerLike | null {
    const locks = typeof navigator === "undefined" ? undefined : (navigator as { locks?: LockManagerLike }).locks;
    return locks && typeof locks.request === "function" ? locks : null;
}

/** 拿得到鎖就回放開的函式，別的分頁拿著回 null。瀏覽器沒有鎖或鎖壞了就不擋。 */
function requestLock(key: string): Promise<(() => void) | null> {
    if (held.has(key)) return Promise.resolve(hold(key));
    const locks = getLocks();
    if (!locks) return Promise.resolve(() => undefined);
    return new Promise(resolve => {
        try {
            locks.request(`float-generation:${key}`, { ifAvailable: true }, lock => {
                if (!lock) {
                    resolve(null);
                    return;
                }
                return new Promise<void>(done => {
                    held.set(key, { count: 0, unlock: () => done() });
                    resolve(hold(key));
                });
            }).catch(() => resolve(() => undefined));
        } catch {
            resolve(() => undefined);
        }
    });
}

/** 別的分頁還在寫這件事嗎？只看一下，不送出任何東西。 */
export async function isOtherTabWriting(key: string): Promise<boolean> {
    const release = await requestLock(key);
    release?.();
    return !release;
}

/**
 * 取得這件事的跨分頁鎖。回傳放開的函式；別的分頁正在做就回傳 null，再按幾次都一樣。
 * ask：使用者自己按的才帶。會跳視窗讓她選，明確按下「再送一次」才放行。背景自己跑的不帶，直接讓開。
 */
export async function claimAcrossTabs(key: string, options: { ask?: boolean } = {}): Promise<(() => void) | null> {
    const release = await requestLock(key);
    if (release || !options.ask || !otherTabPrompt) return release;
    if (!await otherTabPrompt(key)) return null;
    // 問的時候那邊可能剛好寫完：拿得到就照常拿著鎖，不然這次就不經過鎖
    return await requestLock(key) ?? (() => undefined);
}

/**
 * 同一件事一次只跑一個：已經在跑（這裡或別的分頁）就丟 GenerationBusyError，不會再送。
 * 使用者按的（預設）遇到別的分頁在寫會先問；背景自己跑的帶 { ask: false }。
 * 跑的過程不跟畫面綁在一起；失敗原因留著，畫面回來時用 takeGenerationFailure 拿。
 */
export async function runGenerationOnce<T>(key: string, work: () => Promise<T>, note?: string, options: { ask?: boolean } = { ask: true }): Promise<T> {
    if (runs.has(key)) throw new GenerationBusyError(GENERATION_BUSY_MESSAGE);
    const end = beginGenerationRun(key, note);
    let release: (() => void) | null = null;
    try {
        release = await claimAcrossTabs(key, options);
        if (!release) throw new GenerationBusyError(GENERATION_OTHER_TAB_MESSAGE);
        return await work();
    } catch (error) {
        if (!(error instanceof GenerationBusyError)) failures.set(key, error instanceof Error ? error.message : String(error));
        throw error;
    } finally {
        release?.();
        end();
    }
}
