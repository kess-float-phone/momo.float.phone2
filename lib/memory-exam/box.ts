// 記憶測驗的隔離：測驗在一個看不見的小框（同一個網站的 /memory-exam）裡跑。
// 小框一開始就把「打開資料庫、讀寫 localStorage」全部改成帶前綴的名字，所以正式的整理流程原封不動，
// 卻只碰得到自己那一份空資料；使用者真的角色、聊天、記憶在這裡打不開。清理＝刪掉有前綴的那些。
// 對外連線只准送到指定的模型 API，而且數到上限就擋下。
export const BOX_PREFIX = "floatexam__";
export const MAX_CALLS = 12;
export const CALLS_USED_UP = "這次測驗的 API 次數用完了";

type StoreLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "clear"> & { readonly length: number };

/** 把資料庫的開、刪、列名字都換成帶前綴的 */
export function boxDatabases(target: { open: IDBFactory["open"]; deleteDatabase: IDBFactory["deleteDatabase"]; databases?: IDBFactory["databases"] }): void {
    const { open, deleteDatabase, databases } = target;
    target.open = function (this: IDBFactory, name: string, version?: number) { return version === undefined ? open.call(this, BOX_PREFIX + name) : open.call(this, BOX_PREFIX + name, version); };
    target.deleteDatabase = function (this: IDBFactory, name: string) { return deleteDatabase.call(this, BOX_PREFIX + name); };
    if (databases) target.databases = async function (this: IDBFactory) {
        return (await databases.call(this)).flatMap(item => item.name?.startsWith(BOX_PREFIX) ? [{ ...item, name: item.name.slice(BOX_PREFIX.length) }] : []);
    };
}

/** localStorage、sessionStorage：只看得到、只寫得進帶前綴的 */
export function boxStorage(target: StoreLike): void {
    const { getItem, setItem, removeItem, key } = target;
    const size = Object.getOwnPropertyDescriptor(target, "length")!;
    const mine = (store: StoreLike): string[] => {
        const total = size.get ? size.get.call(store) as number : store.length, names: string[] = [];
        for (let i = 0; i < total; i++) { const name = key.call(store, i); if (name?.startsWith(BOX_PREFIX)) names.push(name); }
        return names;
    };
    target.getItem = function (this: StoreLike, name) { return getItem.call(this, BOX_PREFIX + name); };
    target.setItem = function (this: StoreLike, name, value) { setItem.call(this, BOX_PREFIX + name, value); };
    target.removeItem = function (this: StoreLike, name) { removeItem.call(this, BOX_PREFIX + name); };
    target.key = function (this: StoreLike, index) { return mine(this)[index]?.slice(BOX_PREFIX.length) ?? null; };
    target.clear = function (this: StoreLike) { for (const name of mine(this)) removeItem.call(this, name); };
    Object.defineProperty(target, "length", { configurable: true, get(this: StoreLike) { return mine(this).length; } });
}

export type CallRecord = { n: number; step: string; sent: number; got: number; cut: boolean; ok: boolean; raw: string; error?: string };

/** 從整包或串流的回應裡拿出模型寫的字、停下來的原因（OpenAI 相容、Anthropic、Gemini 都認） */
export function readModelText(body: string): { text: string; finish: string } {
    let text = "", finish = "";
    const take = (piece: unknown): void => {
        if (Array.isArray(piece)) { piece.forEach(take); return; }
        if (!piece || typeof piece !== "object") return;
        const data = piece as Record<string, any>;
        for (const choice of data.choices ?? []) { const part = choice?.delta?.content ?? choice?.message?.content; text += typeof part === "string" ? part : Array.isArray(part) ? part.map(item => item?.text ?? "").join("") : ""; if (choice?.finish_reason) finish = String(choice.finish_reason); }
        for (const item of data.candidates ?? []) { text += (item?.content?.parts ?? []).filter((part: any) => !part?.thought).map((part: any) => part?.text ?? "").join(""); if (item?.finishReason) finish = String(item.finishReason); }
        if (data.type === "message" && Array.isArray(data.content)) text += data.content.map((part: any) => part?.text ?? "").join("");
        if (data.type === "content_block_delta") text += data.delta?.text ?? "";
        const stop = data.stop_reason ?? data.delta?.stop_reason;
        if (stop) finish = String(stop);
    };
    try { take(JSON.parse(body)); } catch {
        for (const line of body.split("\n")) if (line.startsWith("data:")) try { take(JSON.parse(line.slice(5))); } catch { /* [DONE] 或斷掉的那一行 */ }
    }
    return { text, finish };
}
export const wasCut = (finish: string): boolean => /^(?:length|max_tokens|MAX_TOKENS)$/.test(finish);

/** 這次送了幾個字：只算提示詞的內容，不算包裝 */
export function promptChars(body: string): number {
    const count = (value: unknown): number => {
        if (typeof value === "string") return value.length;
        if (Array.isArray(value)) return value.reduce<number>((sum, item) => sum + count(item), 0);
        if (!value || typeof value !== "object") return 0;
        const data = value as Record<string, unknown>;
        return count(data.content) + count(data.parts) + count(data.text);
    };
    try {
        let data = JSON.parse(body) as Record<string, unknown>;
        // 有些服務經本站轉送，真正的內容包在 body 裡
        if (typeof data.body === "string") data = JSON.parse(data.body) as Record<string, unknown>;
        return count(data.messages) + count(data.system) + count(data.contents) + count(data.systemInstruction ?? data.system_instruction);
    } catch { return 0; }
}

/** 對外只准送到這幾個網址，滿了就擋；每一次（重試也算）都記下來 */
export function guardedFetch(real: typeof fetch, allowed: readonly string[], onCall: (record: CallRecord) => void): { fetch: typeof fetch; calls: CallRecord[]; step: (name: string) => void; settled: () => Promise<void> } {
    const calls: CallRecord[] = [], reading: Promise<void>[] = [];
    let step = "";
    const guarded = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (!allowed.some(base => base && url.startsWith(base))) throw new TypeError("測驗只連模型 API，其他的都擋掉");
        if (calls.length >= MAX_CALLS) throw new TypeError(CALLS_USED_UP);
        const record: CallRecord = { n: calls.length + 1, step, sent: promptChars(typeof init?.body === "string" ? init.body : ""), got: 0, cut: false, ok: false, raw: "" };
        calls.push(record); onCall(record);
        try {
            const response = await real(input, init);
            const copy = response.clone();
            reading.push(copy.text().then(body => {
                const { text, finish } = readModelText(body);
                Object.assign(record, { got: text.length, cut: wasCut(finish), ok: response.ok && Boolean(text), raw: response.ok ? text : "", ...(response.ok ? {} : { error: `API 回了 ${response.status}` }) });
            }).catch(() => { record.error = "回到一半斷線"; }));
            return response;
        } catch (error) { record.error = "連不上，或等太久"; throw error; }
    };
    return { fetch: guarded as typeof fetch, calls, step: name => { step = name; }, settled: async () => { await Promise.all(reading); } };
}

/** 假的今天：之後時間照常往前走，只是從這一刻開始算 */
export function boxClock(target: { Date: DateConstructor }): (iso: string) => void {
    const Real = target.Date;
    let shift = 0;
    class ExamDate extends Real {
        constructor(...args: unknown[]) { super(...(args.length ? args : [Real.now() + shift]) as []); }
        static now(): number { return Real.now() + shift; }
    }
    target.Date = ExamDate as unknown as DateConstructor;
    return iso => { shift = new Real(iso).getTime() - Real.now(); };
}
