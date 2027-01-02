// 讓 kv-db 這類 Dexie 資料庫跑在照規格做的 IndexedDB 上：交易會排隊、失敗整筆退回、兩個分頁共用同一份。
// 要最先 import：Dexie 載入時就記下當時的 indexedDB；記憶庫照舊用 fake-idb 那份（它後來才裝上）。
import { createRequire } from "node:module";
import { sep } from "node:path";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";

Object.assign(globalThis, { indexedDB, IDBKeyRange });
// 有的 Node 版本自己帶了 Web Locks：拿掉，測的是沒有它也不會重複
Object.defineProperty(globalThis, "navigator", { value: { ...globalThis.navigator, locks: undefined }, configurable: true, writable: true });

const load = createRequire(__filename);
const closing: Array<() => void> = [];
/** 關掉開過的分頁：那一頁載入時掛的監聽跟著消失，跟真的關掉一樣 */
export const closeTabs = () => { for (const close of closing.splice(0)) close(); };
/** 另一個分頁：lib 的模組全部重新載入一份，快取各自獨立，資料庫是同一個 */
export async function openTab() {
    const page = globalThis as unknown as EventTarget, listen = page.addEventListener;
    page.addEventListener = (...args: Parameters<typeof listen>) => { listen(...args); closing.push(() => page.removeEventListener(...args)); };
    const mine = Object.entries(load.cache).filter(([file]) => file.includes(`${sep}lib${sep}`) && !file.includes("node_modules"));
    for (const [file] of mine) delete load.cache[file];
    try {
        const kv = load("../../../lib/kv-db") as typeof import("../../../lib/kv-db");
        const notes = load("../../../lib/my-notes-storage") as typeof import("../../../lib/my-notes-storage");
        const peek = load("../../../lib/note-peek") as typeof import("../../../lib/note-peek");
        const data = load("../../../lib/data-management/idb") as typeof import("../../../lib/data-management/idb");
        const pause = load("../../../lib/auto-api-pause") as typeof import("../../../lib/auto-api-pause");
        (load("../../../lib/save-gate") as typeof import("../../../lib/save-gate")).turnOffSaveGateForTest();
        page.addEventListener = listen;
        await kv.hydrateKvDb();
        return { ...kv, ...notes, ...peek, ...pause, ...data };
    } finally {
        page.addEventListener = listen;
        for (const file of Object.keys(load.cache)) if (file.includes(`${sep}lib${sep}`) && !file.includes("node_modules")) delete load.cache[file];
        for (const [file, module] of mine) load.cache[file] = module;
    }
}
