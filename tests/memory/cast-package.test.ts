// 角色包：一個 zip 裡的角色卡、共用世界書、同世界關係一次匯入（2027-01-01）
import "./helpers/env";
import Dexie from "dexie";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as store from "../../lib/character-storage";
import type { Character } from "../../lib/character-types";
import * as transfer from "../../lib/character-worldbook-transfer";
import * as versions from "../../lib/character-version-storage";
import * as settings from "../../lib/settings-storage";
import * as batch from "../../lib/batch-import";
import * as cardNotes from "../../lib/character-card-notes";
import * as view from "../../lib/character-board-view";
import * as rw from "../../lib/real-world/types";
import * as cards from "../../lib/real-world/card";
import * as worlds from "../../lib/character-world-storage";
import * as cast from "../../lib/cast-package";
import JSZip from "jszip";

import { mountFile } from "./helpers/mount-file";

type Rec = Record<string, any>;
const make = (name: string): Character => ({ ...store.createCharacter({ name, persona: "原本的", avatar: null }), canvasX: 10, canvasY: 34 });
const cardOf = (name: string, realWorld?: unknown, over: Rec = {}) => ({ schema: "ai_phone_character", schema_version: "1.0", name, description: `${name}的人設`, ...(realWorld === undefined ? {} : { realWorld }), ...over });
const jsonFile = (card: Rec, name = "角色.json") => new File([JSON.stringify(card)], name);
/** 只有檔頭和文字區塊的 PNG，夠匯入讀 */
function pngFile(card: Rec) {
  const part = (type: string, data: Buffer) => { const size = Buffer.alloc(4); size.writeUInt32BE(data.length); return Buffer.concat([size, Buffer.from(type), data, Buffer.alloc(4)]); };
  const text = Buffer.concat([Buffer.from("ai_phone_character\0"), Buffer.from(Buffer.from(JSON.stringify(card)).toString("base64"))]);
  return new File([Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", Buffer.alloc(13)), part("tEXt", text), part("IEND", Buffer.alloc(0))])], "角色.png", { type: "image/png" });
}
// 測試環境沒有資料庫：資源集市匯入前的補水讀到空表，寫入一律成功
const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.toArray = async () => [];
for (const name of ["put", "bulkPut", "delete", "bulkDelete", "clear"]) table[name] = async () => undefined;
(Dexie.prototype as unknown as Record<string, unknown>).transaction = async (...args: unknown[]) => (args.at(-1) as () => unknown)();
const book = (name: string, content: string) => ({ name, entries: [{ uid: 1, key: "", content, comment: "一條", constant: true, position: 0 }] });
const FULL = { worldView: "parallel", worldNote: "抽到卡才算見面", meetMode: "special", meetNote: "打開遊戲時才見得到" } as const;
beforeEach(() => { store.saveCharacters([]); worlds.saveCharacterWorldGroups([]); settings.saveWorldBooks([]); settings.saveBindingConfig({ ...settings.loadBindingConfig(), characterBindings: [] }); rw.saveRealWorldSettings(rw.defaultRealWorldSettings()); });

/** 角色 App 的匯入：真的解析、真的存檔，只有對話框的回答是給的 */
async function run(files: unknown[], answers: Partial<batch.ConflictAnswer>[] = [], over: { failChars?: boolean; failWorld?: boolean } = {}) {
  let rows: batch.BatchResultRow[] = []; const asked: { name: string; said?: string }[] = [], start = store.loadCharacters();
  const screen = mountFile("components/phone-character-app.tsx", "CharListView", {
    "@/lib/character-storage": { ...store, hasSavedBackgroundItems: () => true }, "@/lib/character-view": { orderCharacters: (list: unknown) => list }, "@/lib/character-board-view": view,
    "@/lib/character-world-storage": worlds, "@/lib/batch-import": batch, "@/lib/character-card-notes": cardNotes, "@/lib/kv-db": { kvGet: () => null }, "@/lib/character-version-storage": versions,
    "@/lib/canvas-encode": {}, "@/lib/character-worldbook-transfer": transfer, "@/lib/real-world/types": rw, "@/lib/cast-package": cast, "@/lib/settings-storage": settings,
    "@/lib/real-world/card": { ...cards, applyCardRealWorld: over.failWorld ? () => ["世界觀沒有存進去，角色有匯入"] : cards.applyCardRealWorld },
    "@/components/ui/batch-import-dialogs": { useBatchImportUi: () => ({ begin() { }, setProgress() { }, setResults: (got: batch.BatchResultRow[]) => { rows = got; }, askConflict: async (req: batch.ConflictRequest) => { asked.push({ name: req.itemName, said: req.overwriteNote?.() }); return { choice: "overwrite", applyAll: false, ...answers[asked.length - 1] }; } }) },
  }, { window, console: { ...console, error() { } } });
  const done = screen.render({ characters: start, bgItems: [], currentWorldId: worlds.DEFAULT_CHARACTER_WORLD_ID, worldGroups: [{ id: worlds.DEFAULT_CHARACTER_WORLD_ID, name: "預設世界", memberIds: start.map(c => c.id) }], onNotice() { }, onUpdateChars: (next: Character[]) => { if (over.failChars) throw new Error("滿了"); store.saveCharacters(next); } })
    .find(node => node.type === "input")!.props.onChange({ target: { files } }) as Promise<void>;
  await done.catch(error => { if (!over.failChars) throw error; });
  return { rows, asked };
}


const idOf = (name: string) => store.loadCharacters().find(c => c.name === name)!.id;
const booksOf = (name: string) => { const ids = settings.loadBindingConfig().characterBindings.find(b => b.characterId === idOf(name))?.defaults?.worldBookIds ?? []; return ids.map(id => settings.loadWorldBooks().find(b => b.id === id)!.name); };
const lines = () => { const names = new Map(store.loadCharacters().map(c => [c.id, c.name])); return worlds.loadCharacterWorldGroups().flatMap(g => g.relations.map(r => `${names.get(r.fromCharacterId)}是${names.get(r.toCharacterId)}的${r.label}`)); };
async function pack(files: Record<string, string | ArrayBuffer>, name = "一包.zip") { const zip = new JSZip(); for (const [path, data] of Object.entries(files)) zip.file(path, data); return new File([await zip.generateAsync({ type: "arraybuffer" })], name); }
const two = async () => pack({
  "1.png": await pngFile(cardOf("周遠", FULL, { worldBooks: [{ ...book("周遠的書", "修船"), bind: { defaults: true, apps: [] } }] })).arrayBuffer(), "資料夾/2.json": JSON.stringify(cardOf("林澄")),
  "共用.json": JSON.stringify(book("共用規則", "不走樣")), "角色關係.json": JSON.stringify({ schema: "float_cast", world: "河口鎮", relations: [{ from: "林澄", to: "周遠", label: "室友" }, { from: "沒有的人", to: "周遠", label: "同事" }] }), "說明.md": "看這裡", "__MACOSX/._1.png": "x",
});

test("一包：角色、各自的書、共用的書、現實世界、關係都好了；再匯一次不會多一份", async () => {
  const first = await run([await two()]);
  assert.deepEqual(first.rows.map(row => [row.name, row.outcome]), [["周遠", "success"], ["林澄", "success"]]);
  assert.deepEqual(booksOf("周遠"), ["周遠的書", "共用規則"]); assert.deepEqual(booksOf("林澄"), ["共用規則"]); assert.equal(settings.loadWorldBooks().length, 2);
  assert.equal(rw.loadRealWorldSettings().characters[idOf("周遠")].worldNote, FULL.worldNote);
  assert.deepEqual(lines(), ["林澄是周遠的室友"]);
  await run([await two()]);
  assert.deepEqual(worlds.loadCharacterWorldGroups().map(g => [g.name, g.memberIds.length]), [["預設世界", 0], ["河口鎮", 2]]);
  assert.equal(store.loadCharacters().length, 2); assert.equal(settings.loadWorldBooks().length, 2); assert.deepEqual(lines(), ["林澄是周遠的室友"]);
});

test("壞的 zip、裡面沒有角色卡：說原因，同時選的其他卡照樣匯入", async () => {
  const { rows } = await run([new File(["壞的"], "壞.zip"), await pack({ "共用.json": JSON.stringify(book("共用規則", "不走樣")) }, "沒卡.zip"), jsonFile(cardOf("許和"))]);
  assert.deepEqual(rows.map(row => [row.file, row.outcome]), [["壞.zip", "fail"], ["沒卡.zip", "fail"], ["角色.json", "success"]]);
  assert.match(rows[1].reason!, /沒有角色卡/); assert.equal(settings.loadWorldBooks().length, 0);
});

test("匯入單張、整包：新角色的主動功能全關，舊設定是「全部」也一樣；覆蓋照原本那位", async () => {
  const { listAutoApiFeatures } = await import("../../lib/auto-api"), { PROACTIVE_SWITCH_KEYS: keys } = await import("../../lib/proactive-defaults"), { kvRemove, kvSet } = await import("../../lib/kv-db");
  const on = (id: string) => (listAutoApiFeatures() as Rec[]).filter(item => item.people?.find((person: Rec) => person.id === id)?.value > 0).map(item => item.id).sort();
  for (const key of Object.values(keys)) kvRemove(key);
  kvSet(keys.moments, JSON.stringify({ autoPostDefaultOn: true })); kvSet(keys.diary, JSON.stringify({ enabled: true, intervalHours: 24, characterIds: [] }));
  const old = make("小禾"); kvSet("ai_phone_characters_v1", JSON.stringify([old])); store.saveCharacters([old]); // 早就在的人
  const own = on(old.id); assert.deepEqual(own, ["diary", "letter", "moments", "said", "voice"]);
  await run([jsonFile(cardOf("許和"))]); assert.deepEqual(on(idOf("許和")), [], "單張");
  await run([await two()]); for (const name of ["周遠", "林澄"]) assert.deepEqual(on(idOf(name)), [], `整包 ${name}`);
  const again = await run([jsonFile(cardOf("小禾"))]);
  assert.equal(again.rows[0].outcome, "overwrite"); assert.equal(idOf("小禾"), old.id); assert.deepEqual(on(old.id), own, "覆蓋的不變");
});
