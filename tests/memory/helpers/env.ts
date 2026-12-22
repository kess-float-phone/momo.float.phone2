// 測試用的瀏覽器替身：記憶模組會碰 window、localStorage、事件；這裡用最小的版本頂上。
// 必須在任何 lib 模組之前 import。
const g = globalThis as Record<string, unknown>;
if (!g.window) {
    g.window = globalThis;
    const events = new EventTarget();
    g.addEventListener = events.addEventListener.bind(events);
    g.removeEventListener = events.removeEventListener.bind(events);
    g.dispatchEvent = events.dispatchEvent.bind(events);
    const store = new Map<string, string>();
    g.localStorage = {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => { store.set(key, String(value)); },
        removeItem: (key: string) => { store.delete(key); },
        clear: () => store.clear(),
        key: (index: number) => [...store.keys()][index] ?? null,
        get length() { return store.size; },
    };
    // 有些模組載入時會在背景開 IndexedDB（Dexie），測試環境沒有，會冒出 MissingAPIError。
    // 只吞掉這一種，其他未處理的錯誤照常交給測試執行器。
    const emit = process.emit.bind(process) as (event: string, ...args: unknown[]) => boolean;
    (process as unknown as { emit: typeof emit }).emit = (event: string, ...args: unknown[]) => {
        if (event === "unhandledRejection" && (args[0] as { name?: string } | undefined)?.name === "MissingAPIError") return true;
        return emit(event, ...args);
    };
    // 寫不進 IndexedDB 的警告也是同一個原因，不印出來
    const warn = console.warn.bind(console);
    console.warn = (...args: unknown[]) => {
        if (typeof args[0] === "string" && args[0].startsWith("[KvDB]")) return;
        warn(...args);
    };
}

export {};
