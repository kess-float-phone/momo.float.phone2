// 真的跑一遍整理流程用的替身：假模型、假資料庫、每個測試一個新角色
process.env.TZ ||= "Asia/Taipei";
import "./env";
import { kvSet } from "../../../lib/kv-db";
import { saveCharacters, createCharacter } from "../../../lib/character-storage";
import { saveApiConfigs, loadBindingConfig, saveBindingConfig } from "../../../lib/settings-storage";
import { saveChatSessions } from "../../../lib/chat-storage";
import { saveMemoryConfig, loadMemoryConfig, saveMemoryEntry } from "../../../lib/memory-storage";
import type { MemoryEntry } from "../../../lib/memory-types";
import { idbFaults } from "./fake-idb";
import Dexie from "dexie";

// 進度、備份這些小資料走 Dexie，測試環境沒有資料庫會一律寫失敗；換成寫得進去（快取裡看得到），要壞時照 idbFaults 壞
const probe = new Dexie("kit_probe"); probe.version(1).stores({ entries: "key" });
let proto = Object.getPrototypeOf(probe.table("entries"));
while (!Object.prototype.hasOwnProperty.call(proto, "put")) proto = Object.getPrototypeOf(proto);
const realPut = proto.put;
/** 裝了真的會存的資料庫（helpers/dexie-db）的測試自己打開：照樣寫進去。Dexie 手上有沒有 indexedDB 不準，可能是 fake-idb 那份 */
export const kvStore = { real: false };
proto.put = async function (this: unknown, row: { key?: string }) { idbFaults.kv?.(String(row?.key ?? "")); return kvStore.real ? realPut.call(this, row) : row?.key; };

export type Reply = string | { status: number } | { truncated: string };
export const calls: string[] = [];
let handler: (prompt: string) => Reply | Promise<Reply> = () => "[]";
export const setModel = (fn: typeof handler) => { handler = fn; calls.length = 0; };
(globalThis as { fetch: unknown }).fetch = async (_u: string, init: { body: string }) => {
    const prompt = JSON.parse(init.body).messages[0].content as string;
    calls.push(prompt);
    const r = await handler(prompt);
    if (typeof r === "object" && "status" in r) return new Response("err", { status: r.status });
    const content = typeof r === "string" ? r : r.truncated;
    return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: typeof r === "string" ? "stop" : "length" }] }), { status: 200 });
};
if (!process.env.KIT_LOG) console.log = () => {}; console.info = () => {}; console.warn = () => {};
export const kind = (p: string) => p.includes("核心記憶整理助手") ? "core" : p.includes("隨時記在心上的認知清單") ? "cog" : p.includes("回頭看看最近記下的事") ? "digest" : p.includes("寫成一段完整的經過") ? "box" : "sum";
let n = 0;
/** 每個測試一個新角色 */
export function newChar(over: Record<string, unknown> = {}, cfg: Record<string, unknown> = {}) {
    const id = `z${++n}`, sid = `s${n}`;
    const people = [{ ...createCharacter({ name: "阿澈", persona: "站長", avatar: null, tags: [] } as never), id, ...over } as never];
    // 當成早就在的角色：先直接寫進名單，主動功能才不會被當新來的全關
    kvSet("ai_phone_characters_v1", JSON.stringify(people)); saveCharacters(people);
    saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" } as never]);
    const b = loadBindingConfig(); b.globalDefaults = { ...b.globalDefaults, apiConfigId: "api1" }; saveBindingConfig(b);
    saveChatSessions([{ id: sid, contactId: id, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
    saveMemoryConfig({ ...loadMemoryConfig(), autoBuildCoreEnabled: false, digestEnabled: false, ...cfg });
    return { id, sid };
}
export async function put(characterId: string, id: string, content: string, over: Partial<MemoryEntry> = {}) {
    const at = over.createdAt ?? new Date(Date.now() - 3 * 86400000).toISOString();
    const e = { id, characterId, sourceApp: "chat", type: "long_term", content, importance: 0.25, createdAt: at, updatedAt: at, ...over } as MemoryEntry;
    await saveMemoryEntry(e); return e;
}
