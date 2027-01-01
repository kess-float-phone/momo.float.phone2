// 各個 App 沒生成出來時：看得到原因、按得到「重新生成」，按一次只送一次，她寫的那則不會多一份
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { localFn } from "./helpers/local-fn";
import { mountFile } from "./helpers/mount-file";
import { againOf, fakePage, realLibs, RETRY_PARTS, settle, words } from "./helpers/real-libs";
import * as chat from "../../lib/chat-storage";
import * as letterStore from "../../lib/future-letters";
import * as peek from "../../lib/peek-phone";
import { loadXiaohongshuState, saveXiaohongshuState } from "../../lib/xiaohongshu-storage";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const CARD = { "@/components/checkphone/checkphone-debug-error-card": { CheckPhoneDebugErrorCard: "Card" } };
const DOWN = () => { throw new Error("API Error 429: too many requests"); };
/** 掛起來的畫面：看得到的節點、按鈕 */
async function open(file: string, name: string, stand: Record<string, unknown> = {}, props: Record<string, unknown> = {}) {
    const ui = mountFile(file, name, { ...await realLibs(file, stand), ...RETRY_PARTS, ...CARD }, { window: fakePage(), document: fakePage({ body: {} }), ResizeObserver: class { observe() {} disconnect() {} } });
    const draw = () => ui.render(props) as Any[];
    draw(); await settle(20); draw();
    return { draw, leave: ui.leave, find: (match: (node: Any) => boolean) => draw().find(match)?.props, button: (text: string) => draw().find(n => n.type === "button" && words(n) === text)?.props, again: () => againOf(draw()) };
}

test("查手機的失敗視窗：有「重新生成」，按了關掉視窗再要一次；沒給就照舊", async () => {
    let asked = 0;
    const file = "components/checkphone/checkphone-debug-error-card.tsx", stand = { "react-dom": { createPortal: (node: unknown) => node } };
    const props = { error: "API Error 429", onRetry: () => { asked += 1; } } as Any;
    const h = await open(file, "CheckPhoneDebugErrorCard", stand, props);
    h.button("重新生成")!.onClick();
    assert.equal(asked, 1); assert.equal(h.button("重新生成"), undefined, "視窗收起來");
    const plain = await open(file, "CheckPhoneDebugErrorCard", stand, { error: "API Error 429" });
    assert.equal(plain.button("重新生成"), undefined); assert.equal(plain.button("檢視原因")!.className, "ui-btn ui-btn-primary");
});

async function xhs(engine: Record<string, unknown>, before: Any = {}) {
    const { id } = newChar();
    saveXiaohongshuState({ ...loadXiaohongshuState(), notes: [], notifications: [], ...before });
    const file = "components/xiaohongshu/xiaohongshu-app.tsx";
    const real = await import("../../lib/xiaohongshu-engine");
    const h = await open(file, "XiaohongshuApp", { "@/lib/xiaohongshu-engine": { ...real, ...engine }, "@/components/ui/use-character-view": { useCharacterView: () => 0, useVisibleCharacters: () => [] } }, { onClose() {} });
    return { ...h, id, card: () => h.find(n => n.type === "Card"), notes: () => loadXiaohongshuState().notes };
}
const NOTE = { id: "n1", source: "npc", type: "post", authorId: "npc1", authorName: "路人", title: "海邊", body: "風很大", tags: [], comments: [], commentCount: 0, likeCount: 0, saveCount: 0, recentLikeNames: [], recentSaveNames: [], createdAt: "2026-01-02T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z" };

test("小紅書：留言後沒人回成，重新生成只再要回覆，她的留言還是一則", async () => {
    let sent = 0, down = true;
    const h = await xhs({ generateXiaohongshuNpcReplyToUserComment: async () => { sent += 1; if (down) DOWN(); return { comments: [{ authorName: "路人", text: "真的" }] }; } }, { notes: [NOTE] });
    h.find(n => typeof n.props.onOpen === "function")!.onOpen(); 
    h.find(n => n.type === "textarea" && n.props.placeholder === "說點什麼...")!.onChange({ target: { value: "想去" } });
    h.find(n => n.type === "button" && (n.props.className === "xhs-detail-send-btn" || n.props["aria-label"] === "傳送評論" || words(n) === "傳送"))!.onClick(); await settle(60);
    assert.equal(sent, 1); assert.deepEqual(h.notes()[0].comments.map(c => c.text), ["想去"]);
    down = false;
    const again = h.card()!.onRetry; again(); h.draw(); await settle(60);
    assert.equal(sent, 2);
    assert.deepEqual(h.notes()[0].comments.map(c => c.text), ["想去", "真的"]);
    assert.equal(h.card(), undefined); h.leave();
});

test("小紅書：筆記發出去了、留言沒生成出來，重新生成不再發一篇", async () => {
    let sent = 0, down = true;
    const h = await xhs({ generateXiaohongshuNpcReactionForUserPost: async () => { sent += 1; if (down) DOWN(); return { comments: [{ authorName: "路人", text: "漂亮" }], followerNames: [], likeCount: 0, saveCount: 0, recentLikeNames: [], recentSaveNames: [], directMessages: [] }; } });
    h.find(n => n.props.className === "cp-xhs-tab-publish")!.onClick();
    h.find(n => n.type === "input" && /標題/.test(n.props.placeholder ?? ""))!.onChange({ target: { value: "搬家" } });
    h.find(n => n.props.className === "xhs-publish-submit-btn")!.onClick(); await settle(60);
    assert.equal(h.notes().length, 1); down = false;
    h.card()!.onRetry(); h.draw(); await settle(60);
    assert.equal(sent, 2); assert.equal(h.notes().length, 1); assert.deepEqual(h.notes()[0].comments.map(c => c.text), ["漂亮"]);
    h.leave();
});

test("時光信首頁：回信沒寫成，首頁就按得到；原因寫在下面", async () => {
    const { id } = newChar();
    letterStore.saveFutureLetters([{ id: "l1", characterId: id, author: "user", title: "給你", body: "今天下雨", writtenAt: "2026-01-02T00:00:00.000Z", deliverOn: "2026-01-03", delivered: true, replyPending: true, replyTries: 9 } as Any]);
    let sent = 0;
    const h = await open("components/letters/letters-app.tsx", "LettersApp", { "@/lib/character-view": { visibleCharacters: (_: string, all: unknown[]) => all }, "@/components/ui/use-character-view": { useCharacterView: () => 0 },
        "@/lib/future-letters": { ...letterStore, isLetterReplyStuck: () => true, writeSlowLetterReply: async () => { sent += 1; throw new Error("請求過多，晚點再試"); } } }, { onClose() {} });
    h.button("重新生成")!.onClick(); await settle(20);
    assert.equal(sent, 1);
    assert.ok(h.draw().some(n => n.type === "ErrorText" && n.props.text === "請求過多，晚點再試")); h.leave();
});

test("偷看手機：連著沒成，私聊只留一句；原因寫在按鈕旁邊", async () => {
    const { id, sid } = newChar();
    globalThis.window ??= fakePage() as Any;
    peek.pushPeekFailure(id); peek.pushPeekFailure(id);
    assert.equal(chat.loadChatMessages(sid).length, 1);
    chat.pushChatMessage({ sessionId: sid, role: "user", content: "再看一次" }); peek.pushPeekFailure(id);
    assert.equal(chat.loadChatMessages(sid).length, 3, "中間聊過就照舊再留一句");
    const h = await open("components/chat/peek-phone-section.tsx", "PeekPhoneSection", { "@/lib/peek-phone": { ...peek, canPeek: () => true, getPeekPrefs: () => ({ enabled: true, sources: ["vocab"] }), generatePeek: async () => ({ ok: false, reason: "failed", why: "請求過多" }), pushPeekFailure() {} } }, { characterId: id, accent: "" });
    await (h.button("遞給他") ?? h.button("分享"))!.onClick();
    assert.ok(h.draw().some(n => n.type === "ErrorText" && /：請求過多$/.test(n.props.text))); h.leave();
});

test("小紅書：筆記生好了只差角色那段，重新生成不再要一批筆記；他沒回成、路人回了，只再問他", async () => {
    const asked: string[] = []; let down = true;
    const { id } = newChar(), him = { id, name: "阿澈" };
    const engine = { generateXiaohongshuNpcFeed: async () => { asked.push("feed"); return [{ ...NOTE, id: "n2", source: "character", authorId: id }]; }, generateXiaohongshuCharacterActivity: async () => { asked.push("act"); if (down) DOWN(); return null; },
        generateXiaohongshuCharacterReplyToUserComment: async () => { asked.push("him"); if (down) DOWN(); return { comment: "好", liked: false, saved: false, thread: [] }; }, generateXiaohongshuNpcReplyToUserComment: async () => { asked.push("npc"); return { comments: [] }; } };
    const state = loadXiaohongshuState();
    saveXiaohongshuState({ ...state, notes: [], notifications: [], settings: { ...state.settings, participantCharacterIds: [id] } });
    const file = "components/xiaohongshu/xiaohongshu-app.tsx", real = await import("../../lib/xiaohongshu-engine");
    const h = await open(file, "XiaohongshuApp", { "@/lib/xiaohongshu-engine": { ...real, ...engine }, "@/lib/character-storage": { loadCharacters: () => [him] }, "@/components/ui/use-character-view": { useCharacterView: () => 0, useVisibleCharacters: () => [him] } }, { onClose() {} });
    const card = () => h.find(n => n.type === "Card");
    h.draw().find(n => n.type === "button" && String(n.props.onClick).includes("handleGenerateHomeContent()"))!.props.onClick(); await settle(60);
    assert.deepEqual(asked, ["feed", "act"]); down = false;
    card()!.onRetry(); h.draw(); await settle(60);
    assert.deepEqual(asked, ["feed", "act", "act"]); assert.equal(card(), undefined);
    asked.length = 0; down = true;
    h.find(n => typeof n.props.onOpen === "function")!.onOpen();
    h.find(n => n.type === "textarea" && n.props.placeholder === "說點什麼...")!.onChange({ target: { value: "想去" } });
    h.find(n => n.type === "button" && words(n) === "傳送")!.onClick(); await settle(60);
    assert.deepEqual(asked, ["him", "npc"]); down = false;
    card()!.onRetry(); h.draw(); await settle(60);
    assert.deepEqual(asked, ["him", "npc", "him"]);
    assert.deepEqual(loadXiaohongshuState().notes[0].comments.map(c => c.text), ["想去", "好"]); h.leave();
});

test("冒險：裁決沒成再按一次，失敗那行收掉、「裁決中」不多一行", async () => {
    const file = "components/map/map-view.tsx"; let stream: Any[] = [], asked = 0, down = true, n = 0;
    const streamRef = { get current() { return stream; }, set current(next: Any[]) { stream = next; } };
    const isResolveFailure = (m: Any) => m?.type === "system" && m.text.startsWith("裁決失敗：");
    const run = () => localFn(file, { has: "—— DM 裁決中 ——", inner: true }, { inEvent: true, eventContinueLoading: false, actionRunningRef: { current: false }, freeReplyRef: { current: false }, epochRef: { current: 0 }, isStale: () => false, logHere() {}, autoSummarize() {}, setEventContinueLoading() {}, setFreeMode() {}, setLoadingPhase() {}, streamRef, isResolveFailure, RESOLVE_FAILED: "裁決失敗：", mkId: () => `m${n++}`,
        setStreamMessages: (f: Any) => { stream = f(stream); }, pushMessages: (...m: Any[]) => { stream = [...stream, ...m]; }, loadApiConfigs: () => [{ id: "a", apiKey: "k" }], loadBindingConfig: () => ({}), resolveBinding: () => ({ apiConfigId: "a" }), save: { agents: [] }, NO_API_MESSAGE: "", userIdentity: null,
        freeModeDeclarations: () => [{ speech: "走吧", action: "" }], companionsHere: () => [], charName: () => "", roundContext: () => ({}), joinPlayerAction: () => "", resolveRound: async () => { asked += 1; if (down) DOWN(); return {}; }, finishRound: () => { stream = [...stream, { type: "narration", text: "門開了" }]; }, explainRequestFailure: () => "請求過多" })();
    await run(); await run();
    assert.deepEqual(stream.map(m => m.text), ["—— DM 裁決中 ——", "裁決失敗：請求過多"]);
    down = false; await run();
    assert.deepEqual(stream.map(m => m.text), ["—— DM 裁決中 ——", "門開了"]); assert.equal(asked, 3);
    const src = readFileSync(file, "utf8");
    assert.match(src, /isResolveFailure\(lastMessage\) && \(\s*<button type="button" className="adv-retry" onClick=\{handleDirectResolve\}>/);
});

test("查手機每一頁的失敗視窗都接上那一頁的重新整理", () => {
    const dir = "components/checkphone/", pages = readdirSync(dir).filter(f => /-page\.tsx$/.test(f)).map(f => readFileSync(dir + f, "utf8")).filter(src => src.includes("<CheckPhoneDebugErrorCard"));
    assert.ok(pages.length >= 20);
    for (const src of pages) assert.match(src, /<CheckPhoneDebugErrorCard\s+onRetry=\{handleRefresh\}/);
});

test("便籤牆：沒寫成的說是誰、為什麼，重新生成只再要沒成的那位", async () => {
    const { id } = newChar(); const asked: string[] = []; let down = true;
    const h = await open("components/diary/note-wall-app.tsx", "NoteWallApp", {
        "@/lib/notewall-client": { fetchNoteWall: async () => ({ board: { width: 100, height: 100 }, notes: [] }), fetchNoteWallComments: async () => [],  subscribeNoteWallChanges: () => () => {}, createNoteWallNote: async (n: Any) => ({ ...n, id: "x", createdAt: "2026-01-02T00:00:00.000Z" }) },
        "@/lib/account-context": { useAccount: () => ({ account: { id: "me", displayName: "小滿" } }) },
        "@/lib/notewall-engine": { noteWallTimerStopped: () => false, generateNoteWallCharacterNote: async (who: string) => { asked.push(who); if (down) DOWN(); return { summary: "a", body: "b" }; } },
        "@/lib/character-view": { visibleCharacters: (_: string, all: unknown[]) => all, hiddenIdsIn: () => new Set() }, "@/components/ui/use-character-view": { useCharacterView: () => 0, useVisibleCharacters: () => [] },
    }, { onBack() {}, onNotice() {} });
    h.find(n => n.props["aria-label"] === "設定")!.onClick();
    const panel = () => h.find(n => Boolean(n.props.onGenerateMany))!;
    await panel().onGenerateMany([id], "manual");
    assert.match(panel().failedRuns.post[0].reason, /429|請求過多|太多/);
    await panel().onGenerateMany([id], "timer"); assert.equal(panel().failedRuns.post.length, 1);
    down = false; await panel().onGenerateMany(panel().failedRuns.post.map((f: Any) => f.id), "manual");
    assert.deepEqual(asked, [id, id, id]); assert.equal(panel().failedRuns.post, undefined); h.leave();
});
