// 只讓 kv-db 跑在照規格做的 IndexedDB 上（手記的授權要真的查得到資料庫），其他 Dexie 資料庫照舊「沒有資料庫」。
// 要比其他 lib 先 import：kv-db 建立時就記下當時的 indexedDB。
import "./env";
import { createRequire } from "node:module";
import Dexie from "dexie";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";

const before = { ...Dexie.dependencies };
Object.assign(Dexie.dependencies, { indexedDB, IDBKeyRange });
createRequire(__filename)("../../../lib/kv-db");
Object.assign(Dexie.dependencies, { indexedDB: before.indexedDB, IDBKeyRange: before.IDBKeyRange });
