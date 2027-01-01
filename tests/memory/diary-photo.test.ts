// 日記上的照片：每篇各自記住、舊日記照常、換掉或刪掉不留孤兒也不動別處的圖、不進提示詞、生成的描述在本機整理
import "./helpers/env";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { XIA, setupHer } from "./helpers/her-setup";
import { previewDiaryEntryPromptPayload } from "../../lib/diary-entry-engine";
import { deleteDiaryEntry, loadDiaryEntries, normalizeDiaryEntry, saveDiaryEntries, setDiaryEntryPhoto } from "../../lib/diary-entry-storage";
import type { DiaryEntry } from "../../lib/diary-entry-types";
import { buildDiaryPhotoPrompt, isDiaryImageReady, pickDiarySubject } from "../../lib/diary-photo";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { formatDiaryEntryContext } from "../../lib/diary-entry-utils";
import { kvGet, kvSet } from "../../lib/kv-db";

const KEY = "ai_phone_diary_entries_v1";
const make = (id: string, extra: Partial<DiaryEntry> = {}): DiaryEntry => ({
    id, characterId: XIA, characterName: "測試", title: "河堤", dateLabel: "", mood: "平靜", weather: "晴", tags: [],
    body: "今天沿著河走。", blocks: [{ type: "paragraph", text: "今天沿著河走。" }], trigger: "manual",
    createdAt: `2026-12-2${id.length}T10:00:00.000Z`, updatedAt: "2026-12-25T10:00:00.000Z", ...extra,
});
const photo = (name: string, source: "upload" | "generated" = "upload") => ({ source, assetId: `diary_photo_${name}` });

/** 只記下「叫資料庫刪了哪些圖」的替身 */
async function deletedDuring(run: () => void): Promise<string[]> {
    const deleted: string[] = [];
    const later = (target: Record<string, unknown>, event: string) => { setTimeout(() => (target[event] as (() => void) | undefined)?.(), 0); return target; };
    const database = {
        objectStoreNames: { contains: () => true },
        transaction: () => later({ objectStore: () => ({ delete: (id: string) => { deleted.push(id); } }) }, "oncomplete"),
        close: () => undefined,
        addEventListener: () => undefined,
    };
    const g = globalThis as { indexedDB?: unknown };
    const before = g.indexedDB;
    g.indexedDB = { open: () => later({ result: database }, "onsuccess") };
    try {
        run();
        await new Promise(resolve => setTimeout(resolve, 60));
    } finally {
        g.indexedDB = before;
    }
    return deleted.sort();
}

test("沒有照片欄位的舊日記原樣打開，存回去也不會多欄位", () => {
    kvSet(KEY, JSON.stringify([make("a")]));
    assert.ok(!("photo" in loadDiaryEntries()[0]));
    saveDiaryEntries(loadDiaryEntries());
    assert.ok(!kvGet(KEY)!.includes("photo"));
    // 壞掉的、指到別處圖片的編號都當作沒有
    for (const bad of [null, "x", {}, { assetId: 3 }, { source: "upload", assetId: "wallpaper_1" }]) {
        assert.ok(!("photo" in normalizeDiaryEntry({ ...make("a"), photo: bad })!));
    }
});

test("每篇各自記住；換掉、換回頭像、刪日記時只刪沒人用的那張", async () => {
    kvSet(KEY, JSON.stringify([make("a"), make("bb"), make("ccc", { photo: photo("shared") }), make("dddd", { photo: photo("shared") })]));
    assert.deepEqual(await deletedDuring(() => { setDiaryEntryPhoto("a", photo("one")); setDiaryEntryPhoto("bb", photo("two", "generated")); }), []);
    const of = (id: string) => loadDiaryEntries().find(entry => entry.id === id)?.photo;
    assert.deepEqual([of("a"), of("bb")], [photo("one"), photo("two", "generated")]);
    assert.deepEqual(await deletedDuring(() => setDiaryEntryPhoto("a", photo("three"))), ["diary_photo_one"]);
    assert.deepEqual(await deletedDuring(() => setDiaryEntryPhoto("a", null)), ["diary_photo_three"]);
    assert.equal(of("a"), undefined);
    assert.deepEqual(await deletedDuring(() => deleteDiaryEntry("bb")), ["diary_photo_two"]);
    // 還有另一篇在用就不刪
    assert.deepEqual(await deletedDuring(() => deleteDiaryEntry("ccc")), []);
    assert.deepEqual(await deletedDuring(() => deleteDiaryEntry("dddd")), ["diary_photo_shared"]);
    // 生成到一半日記被刪：不寫回去
    assert.equal(setDiaryEntryPhoto("bb", photo("late")), false);
});

test("備份：日記和照片所在的素材庫都在備份範圍裡", () => {
    const sources = DATA_MODULES.flatMap(module => module.sources);
    assert.ok(sources.some(source => source.type === "kv" && source.keys?.includes(KEY)));
    assert.ok(sources.some(source => source.type === "indexeddb" && source.dbName === "ai_phone_theme_db_v1"));
});

test("畫面描述：角色寫了畫面就用那個；沒有就送標題、天氣、氣氛，正文只挑一個明確的地點或物件", () => {
    const drawn = buildDiaryPhotoPrompt(make("a", { blocks: [{ type: "paragraph", text: "很多字" }, { type: "image", description: "橋下的水面", caption: "第三座橋" }] }));
    assert.match(drawn, /^橋下的水面。第三座橋。/);
    assert.ok(!drawn.includes("很多字"));
    const plain = buildDiaryPhotoPrompt(make("a", { body: "河".repeat(900) }));
    assert.match(plain, /河堤.*晴.*平靜/);
    assert.ok(!plain.includes("河河") && !plain.includes("畫面主體"));
    for (const [body, subject] of [["早上去了海邊，風很大。", "海邊"], ["在咖啡店坐到打烊。", "咖啡店"], ["沒去公園，在家抱著貓。", "貓"], ["想去海邊。", ""], ["先去超市，再去公園。", ""], ["泡了咖啡，看晚霞。", ""], ["今天什麼都沒做。", ""]]) assert.equal(pickDiarySubject(body), subject, body);
    assert.equal(isDiaryImageReady(XIA), false, "沒設定生圖");
});

test("照片不進提示詞：寫日記、前情都一樣", async () => {
    const NOW = new Date("2026-12-25T12:00:00.000Z").getTime();
    mock.method(globalThis, "fetch", async () => { throw new Error("不連網"); });
    mock.method(Math, "random", () => 0.42);
    mock.timers.enable({ apis: ["Date"], now: NOW });
    try {
        await setupHer(NOW);
        const build = async () => {
            const entries = loadDiaryEntries();
            return JSON.stringify([(await previewDiaryEntryPromptPayload(XIA, entries)).messages, formatDiaryEntryContext(entries)]);
        };
        saveDiaryEntries([make("a")]);
        await build();
        const before = await build();
        assert.ok(before.includes("今天沿著河走"));
        saveDiaryEntries([make("a", { photo: photo("secret") })]);
        assert.equal(await build(), before);
    } finally {
        mock.timers.reset();
        mock.restoreAll();
    }
});
