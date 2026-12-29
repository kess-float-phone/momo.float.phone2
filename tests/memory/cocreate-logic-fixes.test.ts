// 共創：動作不刪錯、不解開暗線、不靜靜丟稿；討論不改稿；讀檔遇到壞資料不清空作品庫。
import "./helpers/env";
import "./helpers/fake-idb";
import test from "node:test";
import assert from "node:assert/strict";
import * as db from "../../lib/cocreate-storage";
import * as t from "../../lib/cocreate-tools";
import { settleCoCreateMessages } from "../../lib/cocreate-keep";
import { recordCoCreateProjectionEvent } from "../../lib/cocreate-memory";
import { kvGet, kvSet } from "../../lib/kv-db";

const make = (content = "正文") => {
    const s = db.ensureActiveCoCreateChapter(db.createDefaultCoCreateSession("A", "書"));
    s.chapters[0].content = content; s.writerNotebook = "筆記"; s.relationshipDossier = "關係";
    return s;
};
const body = "章節/01/正文";
const go = (s: any, name: string, path: string, args: any = {}, autoAccept = true) => t.executeCoCreateToolCalls(s, [{ name, args: { path, ...args } }], 1, [], { autoAccept });
const apply = (s: any) => t.applyCoCreatePendingMutation(s, s.pendingMutations[0].id);
const member = { id: "p", name: "甲", nameEn: "A", desc: "原始公開", role: "作者", label: "標籤", major: "家", color: "#d4c5a0", secret: "戒指藏在小島", secretHidden: true, tags: [] };
const library = "ai_phone_cocreate_library_v1";

test("章節編號亂寫不會刪到別章，也不會另建；多出來的子路徑不清空上層", () => {
    for (const input of ["-1", "1.2", "1,2"]) assert.equal(go(make(), "刪除", "章節/" + input).session.chapters.length, 1, input);
    for (const input of ["０１", "001", "0", "abc"]) assert.equal(go(make(), "編輯", "章節/" + input, { new: "另一章" }).session.chapters.length, 1, input);
    assert.equal(go(make(), "刪除", body + "/附錄").session.chapters[0].content, "正文");
    assert.equal(go(make(), "刪除", "章節/第1章").session.chapters.length, 0);
});

test("一次回覆裡連刪兩章，刪的是當時指的那兩章", () => {
    const s = make("甲章");
    for (const content of ["乙章", "丙章"]) s.chapters.push({ ...db.createNextCoCreateChapter(s.chapters), content });
    const out = t.executeCoCreateToolCalls(s, ["章節/01", "章節/02"].map(path => ({ name: "刪除", args: { path } })), 1);
    assert.deepEqual(out.session.chapters.map(c => c.content), ["丙章"]);
});

test("編輯沒給新內容或型別不對，不清空；定位替換照原字比對", () => {
    for (const args of [{}, { new: null }, { new: { a: 1 } }]) {
        const r = go(make(), "編輯", body, args);
        assert.equal(r.results[0].success, false, JSON.stringify(args)); assert.equal(r.session.chapters[0].content, "正文");
    }
    for (const [source, old, next, expected] of [["天\n\n藍", "\n\n", "，", "天，藍"], ["甲 乙", " ", "的", "甲的乙"], ["哈哈哈", "哈哈", "呀", "哈哈哈"], ["甲叫乙", "叫", " and ", "甲 and 乙"], ["甲乙", "甲\n", "丙", "丙乙"]])
        assert.equal(go(make(source), "編輯", body, { old, new: next }).session.chapters[0].content, expected, source);
    const long = go(make(), "追加", body, { content: "字".repeat(60001) });
    assert.equal(long.results[0].success, false); assert.equal(long.session.chapters[0].content, "正文");
});

test("改角色公開設定不解開暗線；新角色的暗線預設隱藏", () => {
    const s = make(); s.cast = [{ ...member }];
    const auto = go(s, "編輯", "角色/甲", { old: "原始公開", new: "新公開" }).session;
    const asked = apply(go(s, "編輯", "角色/甲", { old: "原始公開", new: "新公開" }, false).session).session;
    for (const x of [auto, asked]) assert.deepEqual([x.cast[0].desc, x.cast[0].secretHidden], ["新公開", true]);
    for (const extra of ["", "\n暗線隱藏：１"]) assert.equal(go(make(), "編輯", "角色/乙", { new: "暗線設定：密室" + extra }).session.cast[0].secretHidden, true);
    const quoted = go(make(), "編輯", "角色/丙", { new: "身份：\n位置/背景：小屋\n暗線設定：隱藏身份是哥哥" }).session.cast[0];
    assert.deepEqual([quoted.role, quoted.secret], ["未設定身份", "隱藏身份是哥哥"]);
});

test("角色名字優先於代號；同名不任刪", () => {
    const s = make(); s.cast = [{ ...member }, { ...member, id: "q", name: "A", nameEn: "B" }];
    assert.deepEqual(go(s, "刪除", "角色/A").session.cast.map(x => x.id), ["p"]);
    s.cast = [{ ...member }, { ...member, id: "q", nameEn: "B" }];
    assert.equal(go(s, "刪除", "角色/甲").session.cast.length, 2);
});

test("待確認的修改：兩次追加、兩次改角色都留得住；滿了就明講；套不上不丟稿", () => {
    let s: any = make();
    for (const content of ["第一稿", "第二稿"]) s = go(s, "追加", body, { content }, false).session;
    s = apply(apply(s).session).session;
    assert.equal(s.chapters[0].content, "正文\n\n第一稿\n\n第二稿"); assert.equal(s.revisions[0].toolName, "追加");
    s = make(); s.cast = [{ ...member }];
    for (const next of ["身份：歌手", "位置/背景：教室"]) s = go(s, "編輯", "角色/甲", { new: next }, false).session;
    s = apply(apply(s).session).session;
    assert.deepEqual([s.cast[0].role, s.cast[0].major], ["歌手", "教室"]);
    s = make();
    for (let i = 0; i < 12; i++) s = go(s, "追加", "筆記本", { content: "稿" + i }, false).session;
    const full = go(s, "追加", "筆記本", { content: "十三" }, false);
    assert.equal(full.results[0].success, false); assert.equal(full.session.pendingMutations.length, 12);
    s = make();
    for (const content of ["上篇", "下篇"]) s = go(s, "編輯", "章節/02", { new: content }, false).session;
    const clash = apply(apply(s).session);
    assert.equal(clash.success, false); assert.equal(clash.session.pendingMutations.length, 1);
});

test("第一次寫的稿、只改摘要都退得回去", () => {
    const empty = db.ensureActiveCoCreateChapter(db.createDefaultCoCreateSession("A", "書"));
    const written = go(empty, "追加", body, { content: "初稿" }).session;
    assert.equal(t.rollbackCoCreateRevision(written, written.revisions[0].id).session.chapters[0].content, "");
    const s: any = make(); s.chapters[0].summary = "新摘要";
    s.revisions = [{ id: "r", chapterId: s.chapters[0].id, toolName: "手動編輯章節", beforeSummary: "原摘要", afterSummary: "新摘要", summary: "改摘要", createdAt: "" }];
    assert.equal(t.rollbackCoCreateRevision(s, "r").session.chapters[0].summary, "原摘要");
});

test("刪除的結果叫刪除；檢索看得到已揭示的暗線、找不到目標會說；正文含指令字樣照樣解得開；超長結果結尾還在", () => {
    for (const path of [body, "筆記本", "人物關係"]) assert.equal(go(make(), "刪除", path).results[0].name, "刪除");
    const s = make(); s.cast = [{ ...member, secretHidden: false }];
    assert.match(go(s, "檢視", "角色/甲", { keyword: "戒指" }).results[0].notice!, /命中 1/);
    for (const path of ["角色/不存在", "章節/99"]) assert.equal(go(make(), "檢視", path, { keyword: "松樹" }).results[0].success, false);
    assert.equal(t.parseCoCreateToolCalls("[執行動作:追加(" + JSON.stringify({ path: body, content: "工具呼叫" }) + ")]").toolCalls[0]?.name, "追加");
    assert.ok(go(make("原".repeat(120001)), "檢視", body).resultContent.includes("</cocreate_action_results>"));
});

test("重寫存檔：她在別處改過的句子、隱藏狀態都不被舊稿蓋回或刪掉", () => {
    const m = (id: string, content: string, more = {}) => ({ id, content, ...more }) as any;
    const sent = [m("1", "提議")];
    const stored = [m("1", "不同意", { promptHidden: true }), m("2", "另一頁剛寫完")];
    const out = settleCoCreateMessages(stored, sent, new Set(["2"]), [m("3", "新回應")], { edited: new Set(), original: [m("1", "提議"), m("2", "老回應")] });
    assert.deepEqual(out.map(x => x.content), ["不同意", "新回應", "另一頁剛寫完"]);
    assert.equal(out[0].promptHidden, true);
});

test("讀檔遇到壞掉的訊息、缺欄位：其他作品和內文都在", () => {
    const good = make("完好"), words: any = make("兩字"); delete words.chapters[0].words;
    kvSet(library, JSON.stringify({ activeSessionId: good.id, settings: db.createDefaultCoCreateSettings(), sessions: [good, { ...make("其他"), messages: [null] }, { ...make("沒訊息"), messages: undefined }, { ...words, activeChapterId: "gone", pendingMutations: [{ id: "i", toolName: "編輯", summary: "改", operation: null }] }] }));
    const loaded = db.loadCoCreateLibrary().sessions;
    assert.equal(loaded.length, 4); assert.equal(loaded[3].chapters[0].words, 2); assert.ok(db.getActiveCoCreateChapter(loaded[3])); assert.equal(loaded[3].pendingMutations.length, 0);
    for (const word of ["完好", "其他", "沒訊息"]) assert.ok(kvGet(library)!.includes(word));
    kvSet(library, "{壞掉");
    db.loadCoCreateLibrary();
    assert.equal(kvGet(library), "{壞掉", "讀不出來不拿空的蓋掉");
});

test("記憶動態截字不切半個字", () => {
    const entry = recordCoCreateProjectionEvent({ characterId: "c", sessionId: "s", title: "書", partnerName: "甲", userName: "乙", memory: "字".repeat(1199) + "🍎結尾" })!;
    assert.ok((entry.memory as any).isWellFormed());
});

test("模型刪章重排的時候，同時手動改別章：改的字留著，章號不重複", async () => {
    const { mergeCoCreateInBackground } = await import("../../lib/cocreate-keep");
    const sent = make("一");
    for (const num of ["02", "03"]) sent.chapters.push({ ...sent.chapters[0], id: `c${num}`, num, title: num, content: num });
    const written = go(sent, "刪除", "章節/01").session;
    assert.deepEqual(written.chapters.map(c => c.num), ["01", "02"]);
    const stored = { ...sent, chapters: sent.chapters.map((c, i) => i === 1 ? { ...c, content: "手動改的" } : c) };
    const out = mergeCoCreateInBackground(stored, sent, written);
    assert.deepEqual(out.chapters.map(c => [c.num, c.content]), [["01", "手動改的"], ["02", "03"]]);
});

const three = () => {
    const s = make("甲");
    for (const content of ["乙", "丙"]) s.chapters.push({ ...db.createNextCoCreateChapter(s.chapters), content });
    return s;
};
const drop = (s: any, i: number) => ({ ...s, chapters: db.reindexCoCreateChapters(s.chapters.filter((_: any, at: number) => at !== i)) });
const seen = (s: any) => s.chapters.map((c: any) => `${c.num} ${c.content}`);

test("等搭檔寫的時候刪掉前面的章，搭檔追加的字留著，章號照現在的", async () => {
    const { mergeCoCreateInBackground: merge } = await import("../../lib/cocreate-keep");
    const sent = three();
    const written = go(sent, "追加", "章節/02/正文", { content: "新" }).session;
    assert.match(written.chapters[1].content ?? "", /新/);
    assert.deepEqual(seen(merge(drop(sent, 0), sent, written)), [`01 ${written.chapters[1].content}`, "02 丙"]);
    // 兩邊各刪一章，剩下的照順序接
    assert.deepEqual(seen(merge(drop(sent, 1), sent, go(sent, "刪除", "章節/01").session)), ["01 丙"]);
});

test("搭檔刪的那章同時被手動改過：留著，後面的章號往後排，不重複", async () => {
    const { mergeCoCreateInBackground: merge } = await import("../../lib/cocreate-keep");
    const sent = three();
    const stored = { ...sent, chapters: sent.chapters.map((c, i) => i ? c : { ...c, content: "甲改過" }) };
    const out = merge(stored, sent, go(sent, "刪除", "章節/01").session);
    assert.deepEqual(seen(out), ["01 甲改過", "02 乙", "03 丙"]);
    assert.deepEqual(out.chapters.map(c => c.titleEn), sent.chapters.map(c => c.titleEn));
    // 兩邊同時各加一章，也不同號
    const add = (s: any, content: string) => ({ ...s, chapters: [...s.chapters, { ...db.createNextCoCreateChapter(s.chapters), content }] });
    assert.deepEqual(seen(merge(add(sent, "她的"), sent, add(sent, "搭檔的"))).slice(3), ["04 她的", "05 搭檔的"]);
});
