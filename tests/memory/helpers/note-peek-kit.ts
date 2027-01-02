// 偷看手記的測試共用：真的會存的資料庫、數得到每一次對外連線、兩位角色（阿澈、小禾）
import { closeTabs, openTab } from "./dexie-db";
import { kvStore, newChar, setModel } from "./memory-kit";
import { idbFaults } from "./fake-idb";
import Dexie from "dexie";
import { indexedDB as specIdb } from "fake-indexeddb";
import { kvSet, kvTransaction } from "../../../lib/kv-db";
import { AUTO_API_PAUSED_KEY } from "../../../lib/auto-api-pause";
import { MY_NOTES_KEY, PEEK_RECORD_PREFIX, PEEK_SETTINGS_KEY, loadPeekSettings, readPeekState, saveMyNote, updatePeekSettings, type MyNote, type NoteText } from "../../../lib/my-notes-storage";
import { waitForWrites } from "../../../lib/durable-table";

kvStore.real = true;
// 備份直接開 AiPhoneKvDB：要跟 Dexie 是同一個；記憶庫照舊用 fake-idb 那份
const memoryIdb = globalThis.indexedDB;
Object.assign(globalThis, { indexedDB: { open: (name: string, version?: number) => (name === "AiPhoneKvDB" ? specIdb : memoryIdb).open(name, version) } });
export { openTab, idbFaults, setModel };
export const MIN = 60_000, ago = (minutes: number) => Date.now() - minutes * MIN;
/** 每一次對外連線：哪個網址、送了什麼 */
export const sent: Array<{ url: string; text: string }> = [];
const model = globalThis.fetch as never as (url: string, init: { body: string }) => Promise<Response>;
type Answer = (url: string, text: string) => Response | undefined | Promise<Response | undefined>;
let answer: Answer = () => undefined;
/** 這一次連線怎麼回；回 undefined 就照 setModel */
export const onFetch = (fn: Answer) => { answer = fn; };
globalThis.fetch = (async (url: string, init: { body: string }) => {
  const body = JSON.parse(init.body) as { system?: unknown; messages?: Array<{ content: unknown }> };
  const text = JSON.stringify(body);
  sent.push({ url: String(url), text });
  return await answer(String(url), text) ?? model(url, init);
}) as never;

/** 資料庫讀不到 */
export const broken = { kv: false };
const probe = new Dexie("peek_probe"); probe.version(1).stores({ entries: "key" });
let proto = Object.getPrototypeOf(probe.table("entries"));
while (!Object.prototype.hasOwnProperty.call(proto, "get")) proto = Object.getPrototypeOf(proto);
const realGet = proto.get;
proto.get = function (this: unknown, ...args: unknown[]) { if (broken.kv) return Promise.reject(Object.assign(new Error("讀不到"), { name: "UnknownError" })); return realGet.apply(this, args); };

export async function reset() {
  closeTabs();
  broken.kv = false; idbFaults.kv = undefined; idbFaults.op = undefined; idbFaults.open = undefined;
  answer = () => undefined;
  await waitForWrites();
  await kvTransaction(async tx => {
    for (const key of [MY_NOTES_KEY, PEEK_SETTINGS_KEY, AUTO_API_PAUSED_KEY]) { await tx.get(key); tx.set(key, null); }
    for (const { key } of await tx.withPrefix(PEEK_RECORD_PREFIX)) tx.set(key, null);
  });
  sent.length = 0;
  setModel(() => "原來你還惦記著那盆草。");
}

export async function pair() {
  const a = newChar({ name: "阿澈" }), b = newChar();
  kvSet("ai_phone_characters_v1", JSON.stringify([a, b].map((one, i) => ({ id: one.id, name: i ? "小禾" : "阿澈", persona: i ? "花店老闆" : "站長", avatar: null, tags: [] }))));
  await waitForWrites();
  return { a: a.id, b: b.id };
}
export async function enable(ids: string[], delayMinutes = 60, at = ago(600)) {
  await updatePeekSettings({ enabled: true, delayMinutes }, at);
  for (const id of ids) await updatePeekSettings({ character: { id, on: true } }, at);
  return loadPeekSettings();
}
export const write = async (minutesAgo: number, body = "窗台那盆薄荷又活過來了", title = "薄荷") => (await saveMyNote({ title, body }, ago(minutesAgo)))!;
/** 打開 note 來改：沒寫到的那一欄就是沒動 */
export const edited = (note: MyNote, text: Partial<NoteText>) => ({ title: note.title, body: note.body, ...text, id: note.id, base: { title: note.title, body: note.body } });
export const storedNote = async (id: string) => (await readPeekState()).notes.find(note => note.id === id);
