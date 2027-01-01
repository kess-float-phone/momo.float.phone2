// 朋友圈查錯（MO01～MO71）：真的跑引擎（假模型），心裡想的不公開、等的時候刪掉的不寫回、看不到的不按讚、圖不掛錯
import Dexie from "dexie";
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { saveCharacters, loadCharacters } from "../../lib/character-storage";
import { saveCharacterWorldGroups } from "../../lib/character-world-storage";
import { addChatContact, loadChatMessages, saveChatContacts } from "../../lib/chat-storage";
import { clipText } from "../../lib/clip-text";
import { getChatImageFromIndexedDB } from "../../lib/chat-asset-storage";
import { kvSet } from "../../lib/kv-db";
import { beginMomentPhotoRun } from "../../lib/moment-photo-runs";
import { pickNextPostAt } from "../../lib/moments-autopost";
import { buildTwoLevelMomentThreads } from "../../lib/moments-comment-threading";
import * as engine from "../../lib/moments-engine";
import { resolveScopedComment } from "../../lib/moments-reply-target";
import * as store from "../../lib/moments-storage";
import type { MomentComment, MomentPost, PendingReaction } from "../../lib/moments-types";
import { saveApiConfigs, saveUserIdentities, loadApiConfigs, loadBindingConfig, saveBindingConfig } from "../../lib/settings-storage";
import { localFn } from "./helpers/local-fn";
import { mountFile } from "./helpers/mount-file";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("同名的兩位各用各的頭像");

// 圖片快取走 Dexie，測試環境沒有：當成裡面是空的
const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.get = async () => undefined;
table.where = () => ({ equals: () => ({ delete: async () => 0, toArray: async () => [] }) });

const H = 3_600_000, ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const until = async (done: () => boolean) => { for (let i = 0; i < 200 && !done(); i += 1) await new Promise(r => setTimeout(r, 10)); };
/** 甲乙同一個世界、都是好友；她叫小晴 */
function world() {
    const { id: a } = newChar();
    const base = loadCharacters()[0];
    const b = `${a}b`, c = `${a}c`;
    saveCharacters([{ ...base, name: "阿澈" }, { ...base, id: b, name: "許和" }, { ...base, id: c, name: "周遠" }]);
    saveChatContacts([]);
    for (const id of [a, b, c]) addChatContact(id);
    saveCharacterWorldGroups([{ id: "w", name: "同校", memberIds: [a, b], relations: [], createdAt: "", updatedAt: "" }] as never);
    saveUserIdentities([{ id: "me", name: "小晴" }] as never);
    const bind = loadBindingConfig(); bind.globalDefaults = { ...bind.globalDefaults, userIdentityId: "me" } as never; saveBindingConfig(bind);
    store.saveMomentsConfig({ ...store.DEFAULT_MOMENTS_CONFIG, likeProb: 0 });
    store.saveMomentPosts([]);
    store.savePendingReactions([]);
    return { a, b, c, all: [a, b, c] };
}
const hers = (visibility: string[], over: Partial<MomentPost> = {}) => store.addMomentPost({ authorType: "user", authorId: "user", content: "今天好冷", visibility, ...over })!;
const his = (authorId: string, visibility: string[], over: Partial<MomentPost> = {}) => { const post = { id: `p${Math.random()}`, authorType: "character", authorId, content: `在海邊${Math.random()}`, visibility, likes: [], createdAt: ago(H), ...over } as MomentPost; store.saveMomentPosts([post, ...store.loadMomentPosts()]); return post; };
const say = (postId: string, content: string, over: Partial<MomentComment> = {}) => store.addMomentComment({ postId, authorType: "user", authorId: "user", content, ...over });
/** 到期的工作真的跑一次 */
async function due(task: Omit<PendingReaction, "id" | "fireAt">, model: Parameters<typeof setModel>[0]) {
    store.savePendingReactions([]);
    setModel(model);
    store.addPendingReaction({ ...task, fireAt: Date.now() - 1 });
    engine.startMomentsService();
    engine.stopMomentsService();
    await until(() => store.loadPendingReactions().every(t => t.fireAt > Date.now()));
    await new Promise(r => setTimeout(r, 5));
}
const comments = (id: string) => store.loadMomentComments(id).map(c => c.content);
const names = (id: string) => store.loadMomentPosts().find(p => p.id === id)!.likes.map(l => l.authorId);

test("順序照實際時刻：不同時區的留言、同一刻的回覆不會排到被回覆的前面", () => {
    const { all } = world(), post = hers(all);
    say(post.id, "晚", { createdAt: "2025-12-31T23:30:00Z" }); say(post.id, "早", { createdAt: "2026-01-01T00:01:00+08:00" });
    assert.deepEqual(comments(post.id), ["早", "晚"]);
    assert.deepEqual(buildTwoLevelMomentThreads(store.loadMomentComments(post.id)).map(t => t.root.content), ["早", "晚"]);
    assert.equal(resolveScopedComment("c1", store.loadMomentComments(post.id))?.content, "早");
    const at = ago(0), row = (id: string, replyToCommentId?: string) => ({ id, createdAt: at, replyToCommentId });
    const [thread] = buildTwoLevelMomentThreads([row("r"), row("c", "p"), row("x", "r"), row("p", "r")]);
    assert.ok(thread.replies.findIndex(r => r.id === "p") < thread.replies.findIndex(r => r.id === "c"));
});

test("手機時間調過：未來那則不擋今天發文，未來的留言先不通知；平常的重複照擋、通知照出", () => {
    const { a, all } = world();
    const old = his(a, all, { content: "早安", createdAt: ago(-7 * 24 * H) });
    const today = { authorType: "character" as const, authorId: a, content: "早安", visibility: all };
    assert.ok(store.addMomentPost(today));
    assert.equal(store.addMomentPost(today), null);
    const post = hers(all);
    kvSet("ai_phone_moments_last_seen_v1", String(Date.now() - H));
    say(post.id, "明天的", { authorType: "character", authorId: a, createdAt: ago(-24 * H) });
    assert.equal(store.getUnreadMomentsNotifications().length, 0);
    say(post.id, "剛剛的", { authorType: "character", authorId: a, createdAt: ago(1000) });
    assert.deepEqual(store.getUnreadMomentsNotifications().map(n => [n.content, n.authorId]), [["剛剛的", a]]);
    assert.ok(old);
});

test("自動發文：不超過她設的最多天數；過期的排在接下來幾小時", () => {
    const now = 1e12, one = { min: 1, max: 1 };
    assert.equal(pickNextPostAt(one, now - 23 * H, now, () => 0.8), now + H);
    const late = pickNextPostAt(one, now - 30 * H, now, () => 0.8);
    assert.ok(late > now && late <= now + 6 * H);
});

test("沒設定 API：下次往後排，但不記成剛發過文；真的發了才記", async () => {
    const { a } = world(), schedule = () => store.loadAIMomentSchedule().find(s => s.characterId === a)!;
    store.saveAIMomentSchedule([{ characterId: a, lastPostTime: 0, nextPostAfter: 1 }]);
    const apis = loadApiConfigs(); saveApiConfigs([]);
    engine.triggerImmediatePost(a); await until(() => !engine.isMomentsPostGenerating());
    assert.equal(schedule().lastPostTime, 0);
    assert.ok(schedule().nextPostAfter > Date.now());
    saveApiConfigs(apis);
    setModel(() => "[朋友圈]在看書[/朋友圈]");
    engine.triggerImmediatePost(a); engine.triggerImmediatePost(a); await until(() => !engine.isMomentsPostGenerating());
    assert.equal(calls.filter(p => p).length, 1, "同一位在寫的時候再按，不多送一次");
    assert.ok(schedule().lastPostTime > 0);
});

test("他發的文、留的言：心裡想的不公開，寫在心裡的私信不送；說出口的照樣", async () => {
    const { a, all } = world();
    setModel(() => "[內心]私下想的[/內心]\n今天好冷啊");
    engine.triggerImmediatePost(a); await until(() => !engine.isMomentsPostGenerating());
    assert.equal(store.loadMomentPosts()[0].content, "今天好冷啊");
    assert.equal(engine.parseMomentPostResponse("[內心]私下想的[/內心]")?.content, undefined);
    const post = hers(all), sid = `s${a.slice(1)}`, before = loadChatMessages(sid).length;
    await due({ type: "ai_comment", postId: post.id, characterId: a }, () => "[內心][私信]不能說的事[/私信][/內心]多穿一點");
    assert.deepEqual(comments(post.id), ["多穿一點"]);
    assert.equal(loadChatMessages(sid).length, before);
    const mine = say(post.id, "謝謝");
    await due({ type: "character_reply", postId: post.id, characterId: a, triggeringCommentIds: [mine.id] }, () => "[內心][回覆 c2]不能說的事[/回覆][/內心]\n[不回覆]");
    assert.deepEqual(comments(post.id), ["多穿一點", "謝謝"]);
    await due({ type: "character_reply", postId: post.id, characterId: a, triggeringCommentIds: [mine.id] }, () => "[回覆 c2]不客氣[/回覆]");
    assert.deepEqual(comments(post.id), ["多穿一點", "謝謝", "不客氣"]);
    await due({ type: "ai_comment", postId: post.id, characterId: a }, () => "[不回覆]");
    assert.equal(comments(post.id).length, 3);
});

test("等的時候貼文、留言、角色刪掉了：不寫回來", async () => {
    const { a, b, all } = world(), post = hers(all);
    await due({ type: "ai_comment", postId: post.id, characterId: a }, () => { store.deleteMomentPost(post.id); return "好冷"; });
    assert.equal(store.loadAllMomentComments().filter(c => c.postId === post.id).length, 0);
    const second = hers(all), root = say(second.id, "在嗎");
    await due({ type: "character_reply", postId: second.id, characterId: a, triggeringCommentIds: [root.id] }, () => { store.deleteMomentCommentThread(root.id); return "[回覆 c1]在[/回覆]"; });
    assert.deepEqual(comments(second.id), []);
    const mine = his(a, all), npc = say(mine.id, "嗨", { authorType: "npc", authorId: "n1", authorName: "路人蘭" });
    const back = say(mine.id, "妳好", { replyToCommentId: npc.id, replyToAuthorType: "npc", replyToAuthorId: "n1", replyToAuthorName: "路人蘭" });
    await due({ type: "npc_reply", postId: mine.id, characterId: a, triggeringCommentIds: [back.id], targetNpcName: "路人蘭" }, () => { store.deleteMomentComment(back.id); return "妳也好"; });
    assert.deepEqual(comments(mine.id), ["嗨"]);
    await due({ type: "ai_comment", postId: second.id, characterId: b }, () => { saveCharacters(loadCharacters().filter(c => c.id !== b)); return "好冷"; });
    assert.deepEqual(comments(second.id), []);
});

test("一則貼文最多回五次；回自己、回不存在的人都不寫", async () => {
    const { a, all } = world(), post = his(a, all), root = say(post.id, "一"), two = say(post.id, "二");
    for (let i = 0; i < 4; i += 1) say(post.id, `他${i}`, { authorType: "character", authorId: a, replyToCommentId: root.id, replyToAuthorType: "user", replyToAuthorId: "user" });
    const mine = () => store.loadMomentComments(post.id).filter(c => c.authorId === a).length;
    await due({ type: "character_reply", postId: post.id, characterId: a, triggeringCommentIds: [root.id, two.id] }, () => "[回覆 c1]甲[/回覆][回覆 c2]乙[/回覆]");
    assert.equal(mine(), 5);
    const other = his(a, all), first = say(other.id, "我的", { authorType: "character", authorId: a }), q = say(other.id, "哪裡");
    for (const text of ["[回覆 阿澈] 自言自語", "[回覆 豆花] 你好"]) {
        await due({ type: "character_reply", postId: other.id, characterId: a, triggeringCommentIds: [q.id] }, () => text);
        assert.deepEqual(comments(other.id), ["我的", "哪裡"], text);
    }
    await due({ type: "character_reply", postId: other.id, characterId: a, triggeringCommentIds: [q.id] }, () => "[回覆 小晴] 學校後面");
    assert.deepEqual(comments(other.id), ["我的", "哪裡", "學校後面"]);
    assert.ok(first);
});

test("路人：夾帶的私信不送、空回覆不存、跟她同名的不算回她、看不到的人不能按讚", async () => {
    const { a, b, c, all } = world(), sid = `s${a.slice(1)}`;
    const post = his(a, [a, c]); // 許和看不到
    kvSet("ai_phone_moments_last_seen_v1", "0");
    await due({ type: "npc_reaction", postId: post.id, characterId: a }, () => "[NPC點讚]許和、路人蘭[/NPC點讚]\n[NPC評論]\n小晴: 我是別人\n小茶 回覆 小晴: 妳好\n小茶: [回覆 小晴][/回覆]\n小茶: 路過\n[/NPC評論]");
    assert.deepEqual(names(post.id).filter(id => id === b), []);
    assert.equal(names(post.id).length, 1);
    assert.deepEqual(comments(post.id), ["我是別人", "路過"]);
    assert.equal(store.getUnreadMomentsNotifications().length, 0);
    const seen = his(a, all);
    await due({ type: "npc_reaction", postId: seen.id, characterId: a }, () => "[NPC點讚]許和[/NPC點讚]");
    assert.deepEqual(names(seen.id), [b]);
    const npc = say(post.id, "妳是誰", { authorType: "npc", authorId: "n1", authorName: "路人蘭" });
    const back = say(post.id, "路過的", { replyToCommentId: npc.id, replyToAuthorType: "npc", replyToAuthorId: "n1", replyToAuthorName: "路人蘭" });
    const before = loadChatMessages(sid).length;
    await due({ type: "npc_reply", postId: post.id, characterId: a, triggeringCommentIds: [back.id], targetNpcName: "路人蘭" }, () => "[私信]偷偷說[/私信]這樣啊");
    assert.equal(comments(post.id).at(-1), "這樣啊");
    assert.equal(loadChatMessages(sid).length, before);
});

test("關掉留言、讚開著：好友照樣按讚，不問模型；重跑不會變成收回", async () => {
    const { a } = world();
    store.saveMomentsConfig({ ...store.DEFAULT_MOMENTS_CONFIG, commentProb: 0, likeProb: 1 });
    const post = hers([a]);
    engine.onUserPost(post);
    const tasks = store.loadPendingReactions();
    assert.deepEqual(tasks.map(t => [t.type, t.characterId]), [["ai_like", a]]);
    let updates = 0; const on = () => { updates += 1; }; window.addEventListener("moments-updated", on);
    for (let i = 0; i < 2; i += 1) await due({ type: "ai_like", postId: post.id, characterId: a }, () => "不該問");
    window.removeEventListener("moments-updated", on);
    assert.deepEqual([names(post.id), calls.length, updates], [[a], 0, 1]);
    store.saveMomentsConfig({ ...store.DEFAULT_MOMENTS_CONFIG, commentProb: 0, likeProb: 0 });
    store.savePendingReactions([]); engine.onUserPost(post);
    assert.equal(store.loadPendingReactions().length, 0);
});

test("沒附圖就給描述，不說「見附圖」；看不到的貼文不拼預覽", async () => {
    const { a, b, all } = world(), post = hers(all, { photoUrl: "https://x.invalid/a.jpg", photoDescription: "一座小島" });
    let seen = "";
    (globalThis as { fetch: unknown }).fetch = ((real: typeof fetch) => async (u: string, i: { body: string }) => { seen = i.body; return real(u, i as never); })(globalThis.fetch);
    await due({ type: "ai_comment", postId: post.id, characterId: a }, () => "好漂亮");
    assert.match(seen, /配圖：一座小島/);
    assert.doesNotMatch(seen, /見附圖/);
    saveApiConfigs(loadApiConfigs().map(api => ({ ...api, enableImageRecognition: true })));
    await due({ type: "ai_comment", postId: post.id, characterId: a }, () => "好漂亮");
    assert.match(seen, /見附圖/);
    const secret = hers([a]);
    await assert.rejects(engine.previewMomentsCommentPrompt(b, secret.id), /看不到/);
    await assert.rejects(engine.previewMomentsReplyPrompt(b, secret.id), /看不到/);
    assert.ok(await engine.previewMomentsCommentPrompt(a, secret.id));
});

test("晚回來的圖：貼文刪了不吵、描述改了不掛、她重畫過不蓋掉", async () => {
    const { a, all } = world();
    let failed = 0; const on = () => { failed += 1; }; window.addEventListener(engine.MOMENT_PHOTO_GENERATION_FAILED_EVENT, on);
    const wait = () => new Promise(r => setTimeout(r, 40));
    const gone = his(a, all, { photoDescription: "海", photoGenerationStatus: "pending" });
    engine.attachMomentPhotoInBackground(gone.id, "海", a, false); store.deleteMomentPost(gone.id); await wait();
    assert.equal(failed, 0);
    const edited = his(a, all, { photoDescription: "海", photoGenerationStatus: "pending" });
    engine.attachMomentPhotoInBackground(edited.id, "海", a, false); store.updateMomentPost(edited.id, { photoDescription: "山" }); await wait();
    const now = store.loadMomentPosts().find(p => p.id === edited.id)!;
    assert.deepEqual([now.photoUrl, now.photoGenerationStatus, failed], [undefined, "failed", 0]);
    const redo = his(a, all, { photoDescription: "海", photoGenerationStatus: "pending" });
    engine.attachMomentPhotoInBackground(redo.id, "海", a, false);
    beginMomentPhotoRun(redo.id); store.updateMomentPost(redo.id, { photoUrl: "asset://new", photoGenerationStatus: "generated" }); await wait();
    assert.deepEqual([store.loadMomentPosts().find(p => p.id === redo.id)!.photoGenerationStatus, failed], ["generated", 0]);
    // 平常沒做成還是要說
    const plain = his(a, all, { photoDescription: "海", photoGenerationStatus: "pending" });
    engine.attachMomentPhotoInBackground(plain.id, "海", a, false); await until(() => failed > 0);
    assert.equal(failed, 1);
    window.removeEventListener(engine.MOMENT_PHOTO_GENERATION_FAILED_EVENT, on);
});

test("她留言：交給剛留的那則，不是時間最晚的；刪一串只刪同一篇的", () => {
    const { a, all } = world(), post = his(a, all);
    say(post.id, "未來的", { authorType: "npc", authorId: "n", authorName: "路人蘭", createdAt: ago(-H) });
    const mine = say(post.id, "我來了");
    store.savePendingReactions([]);
    engine.onUserComment(post.id, mine.id);
    assert.deepEqual(store.loadPendingReactions()[0].triggeringCommentIds, [mine.id]);
    const other = hers(all); say(other.id, "別篇的", { replyToCommentId: mine.id });
    say(post.id, "同篇的", { replyToCommentId: mine.id });
    store.deleteMomentCommentThread(mine.id);
    assert.deepEqual([comments(post.id), comments(other.id)], [["未來的"], ["別篇的"]]);
});

// ── 畫面 ──
const feedTools = { clipText };
test("留言框：回覆的那則被刪了就留著字並說明；回路人記得名字；平常照送、不跳提示", () => {
    const { a, all } = world(), post = his(a, all), npc = say(post.id, "嗨", { authorType: "npc", authorId: "n1", authorName: "路人蘭" });
    const notices: string[] = [], on = (e: Event) => notices.push((e as CustomEvent).detail); window.addEventListener("global-notice", on);
    let closed = 0;
    const send = localFn("components/chat/moments-feed.tsx", { has: "這則留言已經刪掉了", inner: true }, { ...store, ...feedTools, composerText: "妳好", activeComposer: { postId: post.id, replyTo: { commentId: npc.id, authorId: "n1", authorType: "npc", name: "路人蘭" } }, closeComposer: () => { closed += 1; }, refreshPosts() {}, onUserComment() {} });
    send();
    assert.deepEqual([store.loadMomentComments(post.id).at(-1)?.replyToAuthorName, closed, notices.length], ["路人蘭", 1, 0]);
    store.deleteMomentCommentThread(npc.id); send();
    window.removeEventListener("global-notice", on);
    assert.deepEqual([comments(post.id), closed, notices.length], [[], 1, 1]);
});

test("同名的兩位各用各的頭像；昨天看日期", () => {
    const { a, b, all } = world(), post = hers(all), at = ago(1000);
    saveCharacters(loadCharacters().map(c => ({ ...c, name: "小禾", avatar: `data:頭像${c.id}` })) as never);
    store.updateMomentPost(post.id, { likes: [a, b].map(authorId => ({ authorType: "character", authorId, createdAt: at })) });
    kvSet("ai_phone_moments_last_seen_v1", "0");
    const list = localFn("components/chat/moments-feed.tsx", "describeNotifs", { ...store, loadCharacters })(store.getUnreadMomentsNotifications());
    assert.deepEqual(list.map((n: { avatar: string }) => n.avatar).sort(), [`data:頭像${a}`, `data:頭像${b}`]);
    const fixed = Date.parse("2026-01-02T00:15:00+08:00");
    class At extends Date { constructor(...v: unknown[]) { if (v.length) super(v[0] as string); else super(fixed); } static now() { return fixed; } }
    const say2 = localFn("components/chat/moment-post-card.tsx", "formatTimeAgo", { Date: At });
    assert.deepEqual(["2025-12-31T23:45:00+08:00", "2025-12-31T00:01:00+08:00", "2026-01-01T00:01:00+08:00", "2026-01-01T23:45:00+08:00", "2025-12-20T00:00:00+08:00"].map(t => say2(t)), ["2 天前", "2 天前", "昨天", "30 分鐘前", "12月20日"]);
});

test("編輯留言時那則被刪了：留著稿並說明；平常存好就關", () => {
    const { all } = world(), post = hers(all), c = say(post.id, "舊的");
    let open = true; const notices: unknown[] = [], on = (e: Event) => notices.push(e); window.addEventListener("global-notice", on);
    const save = localFn("components/chat/moment-post-card.tsx", "handleCommentEditSave", { ...store, editingComment: c, commentDraft: "新的", setEditingComment: () => { open = false; }, setCommentDraft() {}, setComments() {}, post, onUpdate() {}, dispatchMomentsUpdated() {} });
    store.deleteMomentComment(c.id); save();
    assert.deepEqual([open, notices.length], [true, 1]);
    const d = say(post.id, "舊的");
    localFn("components/chat/moment-post-card.tsx", "handleCommentEditSave", { ...store, editingComment: d, commentDraft: "新的", setEditingComment: () => { open = false; }, setCommentDraft() {}, setComments() {}, post, onUpdate() {}, dispatchMomentsUpdated() {} })();
    window.removeEventListener("global-notice", on);
    assert.deepEqual([open, notices.length, comments(post.id)], [false, 1, ["新的"]]);
});

test("圖讀不到了：改顯示描述；還在讀的時候不先閃出來", async () => {
    const { all } = world(), post = hers(all, { photoUrl: "asset://nothing", photoDescription: "一座小島" });
    const card = mountFile("components/chat/moment-post-card.tsx", "MomentPostCard", { "@/lib/moments-storage": store, "@/lib/character-storage": { loadCharacters }, "@/lib/chat-asset-storage": { getChatImageFromIndexedDB }, "@/lib/moments-comment-threading": { buildTwoLevelMomentThreads }, "@/lib/moments-engine": engine }, { document: undefined });
    const shown = () => card.render({ post, onUpdate() {} }).some(n => n.props.className === "feed-post-photo-retry-stack");
    assert.equal(shown(), false);
    await until(() => shown());
    assert.equal(shown(), true);
    card.leave();
});

test("FX06 寫留言的時候貼文刪掉了：不存一筆看不到的留言，字留著並說明", () => {
    const { a, all } = world(), post = his(a, all), notices: string[] = [], on = (e: Event) => notices.push((e as CustomEvent).detail); window.addEventListener("global-notice", on);
    let closed = 0;
    const send = localFn("components/chat/moments-feed.tsx", { has: "這則留言已經刪掉了", inner: true }, { ...store, ...feedTools, composerText: "寫到一半", activeComposer: { postId: post.id }, closeComposer: () => { closed += 1; }, refreshPosts() {}, onUserComment() {} });
    store.deleteMomentPost(post.id); send(); window.removeEventListener("global-notice", on);
    assert.deepEqual([comments(post.id), closed, notices], [[], 0, ["這則貼文已經刪掉了，留言沒有送出"]]);
});
