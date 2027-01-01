// 遊戲大廳與創作工坊：草稿不重複、發布不送錯、慢回應不蓋掉新畫面、房間與記憶不串局
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mountFile } from "./helpers/mount-file";
import * as db from "../../lib/game-storage";
import * as access from "../../lib/game-access";
import * as builtins from "../../lib/game-builtins";
import * as leave from "../../lib/game-leave";
import * as limit from "../../lib/app-call-limiter";
import * as clip from "../../lib/clip-text";
import * as slotId from "../../lib/game-slot-id";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("送模型的訊息、縮寫和時間");

// 畫面裡的處理函式沒有匯出：在暫存副本插一個探針拿出來
const HOOK = "const hallShowing =";
const probed = join(mkdtempSync(join(tmpdir(), "game-hub-")), "hub.tsx");
writeFileSync(probed, readFileSync("components/game/game-hub-app.tsx", "utf8").replace(HOOK, `probe({
  parseBridgeMessages, formatGameRelativeTime, initials, saveDraft, editDraft, deleteDraft, localTestDraft, publishDraft, updateDraft,
  openCreatorPage, closeCreatorPage, creatorPageOpen, draft, drafts, notice, publishAnonymously, uploadGameHtmlFile, importDraftIntoForm,
  toggleLike, loadCommunityGames, communityGames, syncCloudInstalledTemplates, libraryCollections, requestDeleteCollectionFolder,
  confirmDeleteCollectionFolder, deleteCollectionTarget, createCollectionFolder, setNewCollectionName, openRuntime, closeRuntime,
  confirmAdvancedPermission, activeKey, handleBridgeRequest, gameRoomRef, setNewCollectionOpen,
}); ${HOOK}`));

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const later = () => { let done!: (value?: unknown) => void; const pending = new Promise<any>(resolve => { done = resolve; }); return { done, pending }; };
const tmpl = (id = "a", more: Record<string, unknown> = {}) =>
  db.normalizeGameTemplate({ id, title: id, gameHtml: `<p>${id}</p>`, pickerHtml: "<p>選</p>", authorId: "me", authorName: "匿名", ...more })!;
const draft = (id = "a", more: Record<string, unknown> = {}) =>
  ({ id, title: id, draft: { ...db.createDefaultGameDraft(), title: id, gameHtml: `<p>${id}</p>` }, createdAt: "2024", updatedAt: "2024", ...more }) as never;
const slot = (more: Record<string, unknown> = {}) => ({ id: "位", label: "位", min: 1, max: 1, required: true, ...more });

test.beforeEach(() => {
  db.deleteAllGameData();
  db.saveGameHallProfile({ displayName: "小滿", avatarUrl: "avatar.png" });
});

async function hub(hall: Record<string, unknown> = {}, room: Record<string, unknown> = {}) {
  let api: any;
  const sent: [string, any][] = [];
  const chars = [{ id: "甲", name: "甲" }, { id: "乙", name: "乙" }];
  const app = mountFile(probed, "GameHubApp", {
    "@/lib/game-storage": db, "@/lib/game-access": access, "@/lib/game-builtins": builtins, "@/lib/game-leave": leave,
    "@/lib/app-call-limiter": limit, "@/lib/clip-text": clip, "@/lib/game-slot-id": slotId,
    "@/lib/account-context": { useAccount: () => ({ account: { id: "me" } }) },
    "@/lib/game-hall-client": {
      fetchGameHallTemplates: async () => [], fetchInstalledGameHallTemplates: async () => [],
      fetchGameHallTemplate: async (id: string) => tmpl(id), setGameFavorite: async () => ({ favoriteCount: 0 }),
      publishGameTemplate: async (item: any) => { sent.push(["POST", item]); return item; },
      updateGameTemplate: async (item: any) => { sent.push(["PUT", item]); return item; },
      ...hall,
    },
    "@/lib/online-room-client": { OnlineRoomConnection: room },
    "@/lib/character-storage": { loadCharacters: () => chars },
    "@/lib/character-view": { visibleCharacters: (_: unknown, list: unknown[]) => list.slice(0, 1) },
    "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: "我" }) },
    "@/lib/generation-runs": { beginGenerationRun: () => () => undefined },
    "@/lib/memory-storage": { incrementEventCounter: () => 1 },
    "@/lib/memory-summarizer": { maybeRunSummarization: async () => undefined },
  }, {
    window: Object.assign(new EventTarget(), { setInterval: () => 1, clearInterval: () => undefined, setTimeout: () => 1, clearTimeout: () => undefined }),
    document: new EventTarget(),
    probe: (value: unknown) => { api = value; },
  });
  let nodes: any[] = [];
  const render = () => { nodes = app.render({ onClose: () => undefined }); return api; };
  render(); await tick(); render();
  const open = (more: Record<string, unknown> = {}, id = "a") => {
    const item = db.installGameTemplate(tmpl(id, more)).installedGame!;
    render().openRuntime(item);
    render().confirmAdvancedPermission();
    render();
    return item;
  };
  return {
    render, open, sent,
    nodes: () => { render(); return nodes; },
    bridge: (action: string, payload: unknown = {}) => api.handleBridgeRequest(api.activeKey, action, payload, () => undefined),
  };
}

test("新建的遊戲一直是同一份草稿：連存、試玩、發布", async () => {
  const r = await hub();
  r.render().openCreatorPage();
  const save = r.render().saveDraft;
  save(); save();
  r.render().updateDraft("title", "  ");
  r.render().saveDraft();
  assert.equal(db.loadGameDrafts().length, 1);
  assert.equal(db.loadGameDrafts()[0].title, db.loadGameDrafts()[0].draft.title);
  r.render().localTestDraft();
  r.render().closeRuntime();
  await r.render().publishDraft();
  assert.equal(db.loadGameDrafts().length, 1);
  assert.equal(db.loadGameDrafts()[0].publishedTemplateId, r.sent[0][1].id);
  // 對照：另開新遊戲是另一份
  r.render().openCreatorPage();
  r.render().saveDraft();
  assert.equal(db.loadGameDrafts().length, 2);
});

test("草稿箱滿了：說明原因，畫面與舊草稿照舊", async () => {
  db.saveGameDrafts(Array.from({ length: 80 }, (_, i) => draft(`d${i}`)));
  const r = await hub();
  r.render().openCreatorPage();
  r.render().saveDraft();
  assert.equal(r.render().notice.tone, "error");
  assert.equal(db.loadGameDrafts().length, 80);
  assert.equal(r.render().creatorPageOpen, true);
});

test("匿名原作從草稿更新仍然匿名；讀不到原作不改成新增、也不換關聯", async () => {
  db.saveGameDrafts([draft("a", { publishedTemplateId: "old" })]);
  let offline = true;
  const r = await hub({ fetchGameHallTemplate: async (id: string) => { if (offline) throw new Error("網路斷線"); return tmpl(id); } });
  r.render().editDraft(r.render().drafts[0]);
  await r.render().publishDraft();
  assert.equal(r.sent.length, 0);
  assert.equal(db.loadGameDrafts()[0].publishedTemplateId, "old");
  assert.match(r.render().notice.text, /再試一次/);
  offline = false;
  await r.render().publishDraft();
  assert.deepEqual(r.sent.map(([method, t]) => [method, t.authorName, t.authorAvatar]), [["PUT", "匿名", ""]]);
  // 對照：具名原作照舊帶暱稱
  db.saveGameDrafts([draft("b", { publishedTemplateId: "named" })]);
  const named = await hub({ fetchGameHallTemplate: async (id: string) => tmpl(id, { authorName: "小滿", authorAvatar: "avatar.png" }) });
  named.render().editDraft(named.render().drafts[0]);
  await named.render().publishDraft();
  assert.equal(named.sent[0][1].authorName, "小滿");
});

test("發布中：連按只送一次，期間存的內容和另開的編輯頁都留著", async () => {
  db.saveGameDrafts([draft("a", { publishedTemplateId: "old" })]);
  const gate = later();
  let calls = 0;
  const r = await hub({ updateGameTemplate: () => { calls += 1; return gate.pending; } });
  r.render().editDraft(r.render().drafts[0]);
  const publish = r.render().publishDraft;
  const running = [publish(), publish()];
  await tick();
  r.render().updateDraft("title", "新版");
  r.render().saveDraft();
  r.render().closeCreatorPage();
  r.render().openCreatorPage();
  r.render();
  gate.done(tmpl("old"));
  await Promise.all(running);
  assert.equal(calls, 1);
  assert.equal(db.loadGameDrafts()[0].draft.title, "新版");
  assert.equal(db.loadGameDrafts()[0].hasUnpublishedChanges, true);
  assert.equal(r.render().creatorPageOpen, true);
});

test("慢讀完的檔案不寫進另一份；空白的草稿檔不蓋掉內容", async () => {
  const r = await hub();
  for (const name of ["舊.html", "舊.json"]) {
    const gate = later();
    r.render().editDraft(draft("a"));
    const reading = r.render().uploadGameHtmlFile({ name, text: () => gate.pending });
    r.render().closeCreatorPage();
    r.render().editDraft(draft("b"));
    r.render();
    gate.done(name.endsWith("json") ? JSON.stringify({ type: "ai-phone-game-draft", draft: (draft("c") as any).draft }) : "<p>舊</p>");
    await reading;
    assert.equal(r.render().draft.gameHtml, "<p>b</p>");
  }
  for (const value of [{}, []]) {
    await r.render().importDraftIntoForm({ text: async () => JSON.stringify({ type: "ai-phone-game-draft", draft: value }) });
    assert.equal(r.render().notice.tone, "error");
    assert.equal(r.render().draft.gameHtml, "<p>b</p>");
  }
  // 對照：正常的檔案照樣匯入
  await r.render().uploadGameHtmlFile({ name: "新.html", text: async () => "<p>新</p>" });
  assert.equal(r.render().draft.gameHtml, "<p>新</p>");
});

test("槽位寫壞：欄位留著、有提示、不送出；超過上限與撞號也擋", async () => {
  const r = await hub();
  r.render().editDraft(draft("a", { draft: { ...(draft("a") as any).draft, roleSlotsText: JSON.stringify([slot()]), pickerHtml: "選" } }));
  const slotsBox = () => r.nodes().find((node: any) => node.type === "textarea" && node.props.rows === 10);
  for (const text of ["[{", "[]", JSON.stringify(Array.from({ length: 13 }, (_, i) => slot({ id: `s${i}` }))), JSON.stringify([slot({ id: "a b" }), slot({ id: "a_b" })])]) {
    slotsBox().props.onChange({ target: { value: text } });
    assert.ok(slotsBox(), "改到一半欄位不能消失");
    if (text === "[]") continue;
    assert.ok(r.nodes().some((node: any) => node.props.role === "alert"));
    await r.render().publishDraft();
    assert.equal(r.sent.length, 0);
  }
  slotsBox().props.onChange({ target: { value: JSON.stringify([slot()]) } });
  await r.render().publishDraft();
  assert.equal(r.sent.length, 1);
});

test("收藏櫃：同名不重建、只刪確認過的遊戲、不刪到零個", async () => {
  db.installGameTemplate(tmpl("a"));
  const r = await hub();
  r.render().setNewCollectionName(" 角色互動 ");
  r.render().createCollectionFolder();
  assert.equal(r.render().libraryCollections.length, 1);
  r.render().setNewCollectionName("自訂");
  r.render().createCollectionFolder();
  const all = r.render().libraryCollections.find((item: any) => item.name === "角色互動");
  r.render().requestDeleteCollectionFolder(all);
  r.render();
  db.installGameTemplate(tmpl("b"));
  r.render().confirmDeleteCollectionFolder();
  assert.equal(db.loadGameState().installedGames.length, 2);
  assert.equal(r.render().deleteCollectionTarget.games.length, 2);
  r.render().confirmDeleteCollectionFolder();
  assert.equal(db.loadGameState().installedGames.length, 0);
  r.render().requestDeleteCollectionFolder(r.render().libraryCollections[0]);
  r.render();
  assert.equal(r.render().libraryCollections.length, 1);
});

test("大廳同步：慢回應、舊版本、剛移除的都不倒退；按讚只動自己那款", async () => {
  const old = db.installGameTemplate(tmpl("a", { version: 2 })).installedGame!;
  const gone = db.installGameTemplate(tmpl("g")).installedGame!;
  const list = later(), installed = later(), like = later();
  let count = 0;
  const r = await hub({
    fetchGameHallTemplates: () => (count++ ? Promise.resolve([tmpl("b")]) : list.pending),
    fetchInstalledGameHallTemplates: () => installed.pending,
    toggleGameLike: ({ gameId }: { gameId: string }) => (gameId === "a" ? like.pending : Promise.resolve({ liked: true, likeCount: 1 })),
  });
  const fresh = r.render().loadCommunityGames();
  await tick();
  db.deleteInstalledGame(gone.localId);
  installed.done([tmpl("a", { version: 1 }), tmpl("g"), tmpl("n")]);
  await fresh;
  list.done([tmpl("舊")]);
  await tick();
  assert.equal(r.render().communityGames[0].id, "b");
  const games = db.loadGameState().installedGames;
  assert.deepEqual(games.map(item => item.remoteTemplateId).sort(), ["a", "n"]);
  assert.equal(games.find(item => item.localId === old.localId)!.templateSnapshot.version, 2);
  const first = r.render().toggleLike(tmpl("a"));
  await r.render().toggleLike(tmpl("b"));
  like.done(Promise.reject(new Error("斷線")));
  await first;
  assert.deepEqual(db.loadGameState().likedGameIds, ["b"]);
});

test("離開後才連上的房間馬上退掉，下一款看不到，事件也不送過去", async () => {
  const gate = later();
  let left = 0;
  const connection = { info: { id: "r" }, players: () => [], state: () => ({}), isClosed: false, leave: () => { left += 1; } };
  let join = () => gate.pending;
  const r = await hub({}, { join: () => join() });
  r.open();
  const joining = r.bridge("room.join", { code: "aa" });
  r.render().closeRuntime();
  r.open({}, "b");
  gate.done(connection);
  await joining;
  assert.equal(left, 1);
  assert.equal(await r.bridge("room.current"), null);
  // 對照：人還在就照常加入
  join = async () => connection;
  await r.bridge("room.join", { code: "bb" });
  assert.equal((await r.bridge("room.current")).id, "r");
});

test("選角：次數只算一次、不收已隱藏或超量的人選", async () => {
  const r = await hub();
  r.open({ roleSlots: [slot({ min: 0 })] });
  for (const chosen of [["乙"], ["甲", "乙"]]) await assert.rejects(r.bridge("submitRoleAssignments", { 位: chosen }));
  await r.bridge("submitRoleAssignments", { 位: ["甲"] });
  await r.bridge("submitRoleAssignments", { 位: ["甲"] });
  r.render().confirmAdvancedPermission();
  assert.equal(db.loadGameState().installedGames[0].playCount, 1);
});

test("以前裝好、存成必選＋下限 0 的位置可以不選；下限 1 以上照樣擋", async () => {
  const r = await hub();
  r.open({ roleSlots: [slot({ required: true, min: 0 })] });
  await r.bridge("submitRoleAssignments", { 位: [] });
  assert.deepEqual(db.loadGameState().installedGames[0].roleAssignments.map(item => item.characterIds), [[]]);
  const b = await hub();
  b.open({ roleSlots: [slot({ required: true, min: 1 })] }, "b");
  await assert.rejects(b.bridge("submitRoleAssignments", { 位: [] }), /至少需要選擇 1/);
});

test("記憶事件：長編號不重記也不誤判，表情不切半，上限按局算", async () => {
  const r = await hub();
  const game = db.upsertLocalTestGame("d".repeat(60), tmpl("a", { allowExternalControl: true })).installedGame!;
  r.render().openRuntime(game);
  r.render().confirmAdvancedPermission();
  r.render();
  const record = (eventId: string, summary = "平手") => r.bridge("recordGameEvent", { summary, eventId, characterIds: ["甲"] });
  const count = () => db.loadGameState().gameEvents.length;
  const long = "e".repeat(80);
  await record(`${long}1`, `${"字".repeat(1499)}🦊`);
  await record(`${long}1`);
  await record(`${long}2`);
  assert.equal(count(), 2);
  assert.ok(db.loadGameState().gameEvents.every(item => !/\p{Surrogate}/u.test(item.summary)));
  for (let i = 0; i < 18; i += 1) await record(`x${i}`);
  await assert.rejects(record("滿"), /記憶/);
  r.render().closeRuntime();
  r.render().openRuntime(game);
  r.render().confirmAdvancedPermission();
  r.render();
  await record("新局");
  assert.equal(count(), 21);
});

test("送模型的訊息、縮寫和時間", async () => {
  const r = await hub();
  const { parseBridgeMessages, initials, formatGameRelativeTime } = r.render();
  const many = [{ role: "system", content: "規則" }, ...Array(160).fill({ role: "user", content: "同意" }), { role: "user", content: "取消" }];
  const kept = parseBridgeMessages(many);
  assert.deepEqual([kept.length, kept[0].content, kept.at(-1).content], [160, "規則", "取消"]);
  assert.ok(!/\p{Surrogate}/u.test(parseBridgeMessages([{ role: "user", content: `${"a".repeat(119999)}🦊` }])[0].content));
  assert.ok(!/\p{Surrogate}/u.test(initials("甲🦊")));
  const now = Date.parse("2024-03-01T00:00:00+08:00");
  assert.equal(formatGameRelativeTime(new Date(now + 86_400_000).toISOString(), now), "3月2日");
  assert.equal(formatGameRelativeTime(new Date(now - 60_000).toISOString(), now), "1分鐘前");
});

test("組字中的 Enter 不建立收藏夾", async () => {
  const r = await hub();
  r.render().setNewCollectionName("打到一半");
  r.render().setNewCollectionOpen(true);
  const press = (isComposing: boolean) => r.nodes().find((node: any) => node.type === "input" && node.props.maxLength === 40)
    .props.onKeyDown({ key: "Enter", nativeEvent: { isComposing } });
  press(true);
  assert.equal(db.loadGameState().collectionFolders.length, 0);
  press(false);
  assert.equal(db.loadGameState().collectionFolders.length, 1);
});
