// 購物、黑市查錯（高）：沒有訂單不扣角色的錢、清空後不寫回、單子和草稿不會被擠掉、小劇場的結果只寫進原本那一場（假模型、假雲端）
import { newChar } from "./helpers/memory-kit";
import { readerOf } from "./helpers/fake-reader";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as toneRule from "../../lib/tone-rule";
import * as engine from "../../lib/black-market-scene-engine";
import * as bm from "../../lib/black-market-storage";
import * as client from "../../lib/black-market-client";
import * as builtins from "../../lib/black-market-builtins";
import * as chat from "../../lib/chat-storage";
import * as clip from "../../lib/clip-text";
import * as charWallet from "../../lib/char-wallet";
import * as characters from "../../lib/character-storage";
import * as characterView from "../../lib/character-view";
import * as gone from "../../lib/gone";
import * as kv from "../../lib/kv-db";
import * as money from "../../lib/chat-money";
import * as numbers from "../../lib/number-draft";
import * as gifts from "../../lib/shopping-gift-utils";
import * as pay from "../../lib/shopping-payment-request";
import * as price from "../../lib/shopping-price-display";
import * as shop from "../../lib/shopping-storage";
import * as currency from "../../lib/shopping-currency";
import * as shopEngine from "../../lib/shopping-engine";
import * as wallet from "../../lib/wallet-storage";
import { cleanupDeletedCharacter } from "../../lib/character-delete";
import { localFn } from "./helpers/local-fn";
import { mountFile } from "./helpers/mount-file";
import type { ShoppingOrder } from "../../lib/shopping-types";

type El = { type: unknown; props: Record<string, any> };
const walk = (x: any): El[] => Array.isArray(x) ? x.flatMap(walk) : x?.props ? [x, ...walk(x.props.children), ...walk(x.props.rightAction), ...walk(x.props.footer)] : [];
const text = (x: any): string => Array.isArray(x) ? x.map(text).join("") : x?.props ? text(x.props.children) : typeof x === "string" || typeof x === "number" ? String(x) : "";
const settle = () => new Promise(resolve => setTimeout(resolve, 5));
const held = <T,>() => { let finish!: (value: T) => void, fail!: (error: Error) => void; const wait = new Promise<T>((yes, no) => { finish = yes; fail = no; }); return { finish, fail, wait }; };
const ev = { stopPropagation() {}, preventDefault() {}, currentTarget: { closest: () => null } };
function screen(app: ReturnType<typeof mountFile>, props: object = {}) {
  const all = () => { app.render({ onClose() {}, ...props }); return walk(app.render({ onClose() {}, ...props })[0]); };
  const button = (label: string) => all().find(n => n.type === "button" && (text(n).trim() === label || n.props["aria-label"] === label))?.props;
  const press = (label: string) => { const b = button(label); assert.ok(b && !b.disabled, `沒有可按的「${label}」`); b.onClick(ev); };
  all();
  return { all, button, press, shows: (words: string) => all().some(n => text(n).includes(words)) };
}

let id = "", sid = "";
beforeEach(() => {
  ({ id, sid } = newChar({ name: "周遠" }));
  for (const key of kv.kvKeysWithPrefix("ai_phone_black_market_")) kv.kvRemove(key);
  shop.saveShoppingState(shop.createDefaultShoppingState()); wallet.saveWalletState({ ...wallet.createDefaultWalletState(), balance: 1000 });
  charWallet.setCharWalletEnabled(id, true); charWallet.setCharWalletBalance(id, 100);
});

// ── 購物 ──
const item = (name = "杯子", priceLabel = "NT$10", quantityLabel = "x 1") => ({ id: `i_${name}`, title: name, priceLabel, quantityLabel, merchantLabel: "商家", subtitle: "藍", detail: "商品", previewIcon: "杯", tone: "mist" as const, tagLabel: "商品" });
const order = (n: number | string, over: object = {}) => ({ id: `o${n}`, items: [item()], totalLabel: "NT$10", summary: "杯子", merchantLabel: "商家", note: "x", statusLabel: "待代付", timeLabel: "12/31", paymentStatus: "payment_requested", paymentRequestId: `r${n}`, ...over }) as ShoppingOrder;
function store(cartItems = [item()], ai: object = {}, over: object = {}) {
  shop.saveShoppingState({ ...shop.createDefaultShoppingState(), cartItems, ...over });
  const win = new Proxy(window, { get: (o: any, k) => k === "setInterval" ? () => 0 : k === "clearInterval" ? () => {} : typeof o[k] === "function" ? o[k].bind(o) : o[k] });
  const ui = screen(mountFile("components/shopping/shopping-app.tsx", "ShoppingApp", {
    "@/lib/shopping-storage": shop, "@/lib/shopping-payment-request": pay, "@/lib/shopping-engine": { ...shopEngine, ...ai }, "@/lib/wallet-storage": wallet, "@/lib/chat-storage": chat,
    "@/lib/character-storage": characters, "@/lib/character-view": characterView, "@/lib/gone": gone, "@/lib/shopping-price-display": price,
    "@/components/checkphone/checkphone-bilingual-text": { normalizeCheckPhoneText: (t: string) => t }, "@/components/shopping/shopping-art": { mergeShoppingProducts: (...lists: unknown[][]) => lists.flat(), buildShoppingArtIndex: () => ({}), findShoppingArt: () => ({}) },
  }, { window: win, setTimeout: () => 0, clearTimeout() {} }));
  const cart = () => ui.all().find(n => n.props.className === "shop-nav")!.props.children[2].props.onClick();
  return { ...ui, buy() { cart(); ui.press("結帳"); ui.press("確認付款"); }, ask() { cart(); ui.press("請TA代付"); ui.press("傳送請求"); }, open: () => { cart(); ui.press("請TA代付"); },
    clear() { ui.press("更多"); ui.press("清空購物痕跡"); ui.all().find(n => n.props.confirmLabel === "確認清空")!.props.onConfirm(); },
    search(q: string) { ui.all().find(n => n.props["aria-label"] === "搜尋商品")!.props.onChange({ target: { value: q } }); return ui.all().find(n => n.props.className === "shop-search")!.props.onSubmit(ev) as Promise<void>; } };
}
const orders = () => shop.loadShoppingState().orders, mine = () => wallet.loadWalletState().balance, his = () => charWallet.loadCharWallet(id).balance, cards = () => chat.loadChatMessages(sid).filter(m => m.mediaType === "payment_request");
const answers = {
  room: (yes: boolean, seen = chat.loadChatMessages(sid)) => localFn("components/chat/chat-room.tsx", "handleAIMediaAction", { session: { id: sid, contactId: id }, ...chat, ...money, ...pay, ...charWallet, setMessages() {}, messages: [], buildAssistantActionEditMeta: () => ({}) })(yes ? "accept_payment_request" : "decline_payment_request", "周遠", "我", seen),
  background: (yes: boolean, seen = chat.loadChatMessages(sid)) => localFn("lib/follow-up-service.ts", "handleFollowUpMediaAction", { ...chat, ...money, ...pay, ...charWallet, resolveFollowUpSenderName: () => "周遠" })(yes ? "accept_payment_request" : "decline_payment_request", sid, seen),
};

test("請他代付：平常答應扣一次、標已付；訂單清掉了就不扣他的錢，也不標已付（聊天室和背景都一樣）", () => {
  for (const answer of [answers.room, answers.background]) {
    charWallet.setCharWalletBalance(id, 100);
    const ui = store(); ui.ask(); const seen = chat.loadChatMessages(sid);
    answer(true); assert.equal(his(), 90); assert.equal(orders()[0].paymentStatus, "paid_by_character"); assert.equal(cards().at(-1)!.mediaData?.status, "paid");
    answer(true, seen); assert.equal(his(), 90, "晚到的同一句不再扣");
    const again = store(); again.ask(); again.clear(); assert.equal(orders().length, 0);
    answer(true); assert.equal(his(), 90); assert.equal(cards().at(-1)!.mediaData?.status, "pending");
  }
});

test("訂單超過 80 筆：最早還沒付的還在，他答應時照樣付得到", () => {
  const ui = store(); ui.ask(); const waiting = orders()[0];
  shop.saveShoppingState({ ...shop.loadShoppingState(), cartItems: [item()], orders: [...Array.from({ length: 80 }, (_, i) => order(i)), waiting] });
  assert.equal(orders().length, 81); answers.room(true);
  assert.equal(orders().find(o => o.id === waiting.id)!.paymentStatus, "paid_by_character"); assert.equal(his(), 90);
});

test("沒寫價格、負的價格：結帳和代付都擋下並說是哪一件；免費和一般的照買", () => {
  for (const bad of [item("神祕箱", "價格洽詢"), item("折抵", "NT$-8"), item("折抵", "-NT$8")]) {
    const ui = store([item(), bad]); ui.buy(); assert.equal(mine(), 1000, bad.priceLabel); assert.equal(orders().length, 0); assert.ok(ui.shows(`「${bad.title}」`));
    const ask = store([bad]); ask.ask(); assert.equal(cards().length, 0); assert.ok(ask.shows(`「${bad.title}」`));
  }
  store([item(), item("貼紙", "免費"), item("提袋", "0 元")]).buy(); assert.equal(mine(), 990); assert.equal(orders()[0].items.length, 3);
});

test("等的時候清空：晚到的搜尋和推薦都不寫回來；沒清空的照常寫", async () => {
  const late = held<object>(), ui = store([], { generateShoppingSearchResults: () => late.wait }); const p = ui.search("項鍊"); ui.clear();
  late.finish({ result: { query: "項鍊", items: [item()], generatedAt: "x" } }); await p; assert.equal(shop.loadShoppingState().searchResult, undefined); assert.equal(ui.button("更多")!.disabled ?? false, false);
  const cat = held<object>(), home = store([], { generateShoppingCatalog: () => cat.wait }); const refresh = () => { home.press("重新整理首頁推薦"); home.all().find(n => n.props.confirmLabel === "重新整理")?.props.onConfirm(); };
  refresh(); home.clear(); cat.finish({ catalog: { categories: [], recommendations: [item()] } }); await settle(); assert.equal(shop.loadShoppingState().catalog.recommendations.length, 0);
  const ok = store([], { generateShoppingSearchResults: async () => ({ result: { query: "茶", items: [item("茶")], generatedAt: "x" } }) }); await ok.search("茶"); assert.equal(shop.loadShoppingState().searchResult?.items.length, 1);
});

test("代付選單開著時角色被刪了：不送、不重開他的私聊", async () => {
  const ui = store(); ui.open(); await cleanupDeletedCharacter(characters.loadCharacters()[0], false, { cleanup: async () => chat.saveChatSessions([]) } as never); characters.saveCharacters([]);
  ui.press("傳送請求"); assert.equal(orders().length, 0); assert.ok(!chat.loadChatSessions().some(s => s.contactId === id)); assert.ok(ui.shows("已經刪掉了"));
});

// ── 黑市 ──
const DRAFTS = "ai_phone_black_market_studio_drafts_v1";
const play = (key = "play", over: object = {}) => ({ ...builtins.BLACK_MARKET_BUILTIN_THEATERS[0], source: "community" as const, id: key, title: `作品${key}`, authorId: "seller", price: 120, ...over });
const credits = { userId: "me", displayName: "帳號名", balance: 1000, transactions: [], updatedAt: "2026-01-01T00:00:00Z" };
const scene = (who = id, theater = bm.copyBlackMarketTheaterToVault(play()).ownedTheater!) => bm.startBlackMarketSceneSession({ localTheaterId: theater.localId, characterId: who, characterName: "周遠", userName: "小滿" }).session!;
const say = (scene: string, content: string, role: "user" | "assistant" = "user") => bm.appendBlackMarketSceneMessage(scene, role, content)!;
const lines = (scene: string) => bm.getBlackMarketSceneSession(scene)?.messages.map(m => m.content);
const records = () => bm.loadAllBlackMarketTheaterProjectionEntries().length;
/** 真的場次引擎，只換掉提示詞組裝和模型 */
function theater(ai: { reply?: () => unknown; summary?: () => unknown; recall?: Promise<unknown>; macro?: (char: string, user: string) => (t: string) => string; seen?: (t: string) => void } = {}) {
  const count = { reply: 0, summary: 0 };
  const out = mountFile("lib/black-market-scene-engine.ts", "generateBlackMarketSceneReply", {
    "./black-market-storage": bm, "./black-market-builtins": builtins, "./gone": gone, "./tone-rule": toneRule, "./character-storage": characters, "./next-paint": { nextPaint: async () => {} },
    "./macro-engine": { MacroEngine: class { constructor(readonly char: string, readonly user: string) {} expand(t: string) { return ai.macro ? ai.macro(this.char, this.user)(t) : t; } }, postProcessTrim: (t: string) => t }, "./model-wrap": { unwrapModelFence: (t: string) => t },
    "./settings-storage": { loadBindingConfig: () => ({}), resolveAppBinding: () => ({ apiConfigId: "a" }), loadApiConfigs: () => [{ id: "a" }], loadPresets: () => [], loadRegexes: () => [], loadWorldBooks: () => [], resolveUserIdentity: () => ({ name: "小滿" }) },
    "./memory-access": readerOf({ retrieveMemoriesForPrompt: async () => ai.recall ?? null, retrieveCoreMemoriesForPrompt: async () => null }), "./memory-storage": { loadMemoryConfig: () => ({}), incrementEventCounter() {} }, "./memory-summarizer": { maybeRunSummarization: async () => {} },
    "./short-term-assembler": { prepareShortTermContext: (_a: unknown, _b: unknown, o: { history: unknown[] }) => ({ truncatedHistory: o.history }) }, "./llm-prompt-assembler": { assemblePromptPayload: (o: { history: unknown[] }) => [...o.history] },
    "./chat-engine": { ChatEngineError: Error, sendLLMRequest: async (...args: unknown[]) => { count.reply++; ai.seen?.(JSON.stringify(args)); return ai.reply ? ai.reply() : "新的回覆"; } }, "./api-helpers": { simpleLLMCall: async (...args: unknown[]) => { count.summary++; ai.seen?.(JSON.stringify(args)); return ai.summary ? ai.summary() : { content: "記得" }; } },
  }).out as typeof engine;
  return { out, count };
}

test("小劇場重試：失敗時原本的回覆和後面的劇情都在；成功才換掉", async () => {
  const s = scene(); for (const [t, r] of [["甲", "user"], ["一", "assistant"], ["乙", "user"], ["二", "assistant"]] as const) say(s.id, t, r);
  const target = bm.getBlackMarketSceneSession(s.id)!.messages[1].id;
  await assert.rejects(theater({ reply: () => { throw new Error("斷線"); } }).out.generateBlackMarketSceneReply(s.id, "甲", { replaceFrom: target }), /斷線/); assert.deepEqual(lines(s.id), ["甲", "一", "乙", "二"]);
  await theater().out.generateBlackMarketSceneReply(s.id, "甲", { replaceFrom: target }); assert.deepEqual(lines(s.id), ["甲", "新的回覆"]);
  await theater().out.generateBlackMarketSceneReply(s.id, "接著說"); assert.deepEqual(lines(s.id), ["甲", "新的回覆", "接著說", "新的回覆"]);
});

test("等的時候丟棄、改劇情、刪角色：回覆不送或不寫，總結也不寫進記憶；平常只寫一次", async () => {
  const s = scene(); say(s.id, "甲");
  const recall = held<null>(), early = theater({ recall: recall.wait }), p1 = early.out.generateBlackMarketSceneReply(s.id, "甲"); await settle(); bm.discardBlackMarketSceneSession(s.id); recall.finish(null);
  await assert.rejects(p1, /丟棄/); assert.equal(early.count.reply, 0);
  const b = scene(); say(b.id, "選甲"); const r = held<string>(), p2 = theater({ reply: () => r.wait }).out.generateBlackMarketSceneReply(b.id, "選甲"); await settle();
  bm.updateBlackMarketSceneMessageAndTrimAfter(b.id, bm.getBlackMarketSceneSession(b.id)!.messages[0].id, "選乙"); r.finish("答甲"); await assert.rejects(p2, /變動/); assert.deepEqual(lines(b.id), ["選乙"]);
  const late = async (change: () => unknown) => { const sum = held<object>(), p = theater({ summary: () => sum.wait }).out.summarizeAndRecordBlackMarketScene(b.id); await change(); sum.finish({ content: "舊事" }); await assert.rejects(p); assert.equal(records(), 0); };
  await late(() => say(b.id, "又說了一句")); assert.equal(bm.getBlackMarketSceneSession(b.id)!.status, "active");
  const ok = theater(); await Promise.all([ok.out.summarizeAndRecordBlackMarketScene(b.id), ok.out.summarizeAndRecordBlackMarketScene(b.id)]); assert.equal(records(), 1);
  const c = scene(); say(c.id, "甲"); const sum = held<object>(), p3 = theater({ summary: () => sum.wait }).out.summarizeAndRecordBlackMarketScene(c.id); bm.discardBlackMarketSceneSession(c.id); sum.finish({ content: "x" }); await assert.rejects(p3, /丟棄/);
  const d = scene(); say(d.id, "甲"); const last = held<object>(), p4 = theater({ summary: () => last.wait }).out.summarizeAndRecordBlackMarketScene(d.id);
  await cleanupDeletedCharacter(characters.loadCharacters()[0], false, { cleanup: async () => {} } as never); characters.saveCharacters([]); last.finish({ content: "x" }); await assert.rejects(p4, /刪掉/); assert.equal(records(), 1);
});

test("場次超過 80：沒演完的都留著，只收掉最舊的已結束", () => {
  const waiting = scene(); for (let i = 0; i < 82; i++) { const s = scene(); bm.endBlackMarketSceneSession(s.id, "完"); }
  const all = bm.loadBlackMarketSceneSessions(); assert.ok(all.some(s => s.id === waiting.id)); assert.equal(all.length, 81);
});

async function market(cloud: object = {}, over: { ai?: Parameters<typeof theater>[0]; auto?: string } = {}) {
  const sent = { publish: [] as any[], update: [] as any[] };
  const ui = screen(mountFile("components/shopping/black-market-app.tsx", "BlackMarketApp", {
    "@/lib/account-context": { useAccount: () => ({ account: { id: "me", displayName: "帳號名" } }) }, "@/lib/kv-db": kv, "@/lib/black-market-storage": bm, "@/lib/black-market-builtins": builtins, "@/lib/number-draft": numbers, "@/lib/black-market-scene-engine": theater(over.ai).out,
    "@/lib/connection-error-text": { connectionErrorText: () => null }, "@/lib/character-storage": characters, "@/lib/character-view": characterView, "@/components/ui/use-character-view": { useVisibleCharacters: characterView.visibleCharacters },
    "@/lib/recent-character": { pickDefaultCharacterId: (l: { id: string }[]) => l[0]?.id ?? "" }, "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: "小滿" }) },
    "@/lib/black-market-client": { ...client, fetchBlackMarketTheaters: async () => [], fetchBlackMarketWallet: async () => credits, fetchPurchasedBlackMarketTheatersCloud: async () => [], fetchBlackMarketTheater: async (key: string) => play(key), publishBlackMarketTheater: async (t: unknown) => { sent.publish.push(t); return t; }, updateBlackMarketTheater: async (t: unknown) => { sent.update.push(t); return t; }, ...cloud },
  }), over.auto ? { autoOpenLocalId: over.auto } : {});
  await settle();
  const field = (label: string) => ui.all().find(n => n.type === "label" && text(n).trim() === label)!.props.children.flat().find((n: El) => n?.type === "input").props;
  const pressAll = (...labels: string[]) => labels.forEach(ui.press);
  return { ...ui, sent, field, pressAll, box: () => ui.all().find(n => n.type === "textarea" && n.props.rows === 3)!.props, notice: () => text(ui.all().find(n => n.props.role === "status")) };
}
const drafts = () => JSON.parse(kv.kvGet(DRAFTS) || "[]");
const saved = (key: string, over: object = {}) => ({ id: key, title: key, draft: { title: key, price: "120", authorName: "匿名賣家" }, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", ...over });

test("暫存去演別的角色：晚到的回覆只寫進原本那場，不切畫面、不把正在打的字送錯人", async () => {
  const other = { ...characters.loadCharacters()[0], id: "other", name: "林澄" }; characters.saveCharacters([...characters.loadCharacters(), other]);
  const owned = bm.copyBlackMarketTheaterToVault(play()).ownedTheater!, a = scene(id, owned); say(a.id, "給周遠的"); const b = scene("other", owned);
  const late = held<string>(), ui = await market({}, { auto: owned.localId, ai: { reply: () => late.wait } });
  const pick = (who: string) => ui.all().find(n => n.type === "button" && text(n).includes(who))?.props.onClick(ev);
  pick("周遠"); ui.press("繼續小劇場"); ui.press("重新生成"); await settle(); ui.pressAll("稍後繼續", "確認暫存", "暗櫃", "啟封"); pick("林澄"); ui.press("繼續小劇場");
  ui.box().onChange({ target: { value: "給林澄的" } }); late.finish("遲到"); await settle();
  assert.deepEqual(lines(a.id), ["給周遠的", "遲到"]); assert.equal(ui.box().value, "給林澄的"); ui.press("傳送"); await settle();
  assert.deepEqual(lines(a.id), ["給周遠的", "遲到"]); assert.equal(lines(b.id)![0], "給林澄的");
});

test("小劇場沒寫成：最後那句下面有原因和重新生成，按了只再要一次，她那句不多一則", async () => {
  const owned = bm.copyBlackMarketTheaterToVault(play()).ownedTheater!, s = scene(id, owned); say(s.id, "你好");
  let asked = 0, down = true;
  const ui = await market({}, { auto: owned.localId, ai: { reply: () => { asked++; if (down) throw new Error("斷線"); return "在"; } } });
  ui.all().find(n => n.type === "button" && text(n).includes("周遠"))?.props.onClick(ev); ui.press("繼續小劇場");
  const row = () => ui.all().find(n => n.props.className === "cp-black-market-scene-empty" && n.props.role === "status"), again = () => row()!.props.children.at(-1).props.onClick;
  assert.match(text(row()), /這句還沒有回應/); again()(); assert.equal(row(), undefined, "生成中收起來"); await settle();
  assert.match(text(row()), /沒寫成/); down = false; const press = again(); press(); ui.all(); await settle();
  assert.equal(asked, 2); assert.deepEqual(lines(s.id), ["你好", "在"]); assert.equal(row(), undefined);
});

test("匿名和定價：點一下欄位不會變成帳號名、免費；自己改的照改", async () => {
  const ui = await market(); ui.pressAll("發布", "建立發布", "匿名賣家"); ui.field("發布暱稱").onFocus?.(); ui.field("價格").onFocus?.(); ui.press("發布共享"); await settle();
  assert.equal(ui.sent.publish[0].authorName, "匿名賣家"); assert.equal(ui.sent.publish[0].price, 120);
  const mine = await market(); mine.pressAll("發布", "建立發布"); mine.field("發布暱稱").onChange({ target: { value: "夜班" } }); mine.field("價格").onChange({ target: { value: "80" } }); mine.press("發布共享"); await settle();
  assert.deepEqual([mine.sent.publish[0].authorName, mine.sent.publish[0].price], ["夜班", 80]);
});

test("草稿：第 81 份不擠掉最舊的，兩個畫面各存各的都在，集市來的試演後仍帶著出處", async () => {
  kv.kvSet(DRAFTS, JSON.stringify(Array.from({ length: 80 }, (_, i) => saved(`d${i}`)))); const ui = await market(); ui.pressAll("發布", "建立發布", "存草稿"); assert.equal(drafts().length, 81);
  kv.kvRemove(DRAFTS); const a = await market(), b = await market(); for (const one of [a, b]) one.pressAll("發布", "建立發布", "存草稿"); assert.equal(drafts().length, 2);
  kv.kvRemove(DRAFTS); const c = await market(); c.pressAll("發布", "建立發布");
  c.all().find(n => n.props.type === "file")!.props.onChange({ target: { files: [{ text: async () => JSON.stringify({ type: "ai-phone-theater-draft", draft: { title: "別人的" }, importedFrom: "market/x" }) }] } }); await settle(); c.press("本機測試");
  assert.equal(drafts()[0].importedFrom, "market/x");
});

test("更新已發布的：連不上時不會另外多發一份；真的不在了才當新的發", async () => {
  const run = async (error: Error) => { kv.kvSet(DRAFTS, JSON.stringify([saved("d", { sourceTemplateId: "gone" })])); const ui = await market({ fetchBlackMarketTheater: async () => { throw error; } }); ui.press("發布"); ui.all().find(n => n.type === "button" && /草稿箱/.test(text(n)))!.props.onClick(ev); ui.press("編輯"); ui.press("更新發布"); await settle(); return ui.sent; };
  assert.deepEqual(await run(new Error("逾時")), { publish: [], update: [] });
  assert.equal((await run(new client.BlackMarketRequestError("沒有找到夜間檔案。", 404))).publish.length, 1);
});

test("載入很慢的「修改」：等的時候已經在打新稿就不蓋掉；沒動就照常打開", async () => {
  for (const typing of [true, false]) {
    const slow = held<ReturnType<typeof play>>(), ui = await market({ fetchBlackMarketTheaters: async () => [{ ...play("mine", { authorId: "me" }), openingHtml: "", aiInstruction: "" }], fetchBlackMarketTheater: () => slow.wait });
    ui.press("發布"); ui.press("修改"); if (typing) { ui.press("建立發布"); ui.field("檔案名字").onChange({ target: { value: "新稿" } }); }
    slow.finish(play("mine", { authorId: "me" })); await settle(); if (!typing) ui.all();
    assert.equal(ui.field("檔案名字").value, typing ? "新稿" : "作品mine");
  }
});

test("購買：餘額沒讀到也算買到；說買過了就把這一份補回來，不拿別份充數", async () => {
  const catalog = { fetchBlackMarketTheaters: async () => [play()] }, has = () => bm.loadBlackMarketState().ownedTheaters.map(t => t.remoteTemplateId);
  const buy = async (cloud: object) => { const ui = await market({ ...catalog, ...cloud }); ui.all().find(n => n.type === "button" && text(n).startsWith("購買"))!.props.onClick(ev); await settle(); return ui; };
  const ui = await buy({ purchaseBlackMarketTheaterCloud: async () => ({ theater: play() }) }); assert.deepEqual(has(), ["play"]); assert.match(ui.notice(), /已複製進暗櫃，餘額這次沒更新到/); assert.equal(bm.loadBlackMarketState().wallet.balance, 1000);
  bm.saveBlackMarketState({ ...bm.createDefaultBlackMarketState(), wallet: credits }); let n = 0;
  await buy({ purchaseBlackMarketTheaterCloud: async () => { throw new Error("已經收入暗櫃。"); }, fetchPurchasedBlackMarketTheatersCloud: async () => n++ === 0 ? [] : [play("another")] }); assert.deepEqual(has().sort(), ["another", "play"]);
});

test("賣家改過價：還沒扣點先問，取消就不買；答應才照新的價格買，暗櫃存成交的那一版", async () => {
  const asked: number[] = [], now = play("play", { price: 90, version: 3 });
  const cloud = { fetchBlackMarketTheaters: async () => [play("play", { price: 30 })], purchaseBlackMarketTheaterCloud: async (_: string, seen: number) => { asked.push(seen); if (seen !== 90) throw new client.BlackMarketRequestError("賣家改過價了", 409, 90); return { wallet: credits, theater: now }; } };
  const ui = await market(cloud), buy = async () => { ui.all().find(n => n.type === "button" && text(n).startsWith("購買"))!.props.onClick(ev); await settle(); };
  await buy(); assert.ok(ui.all().some(n => /原本 ¤\s30，現在是 ¤\s90/.test(text(n)))); ui.press("取消"); await settle();
  assert.deepEqual([asked, bm.loadBlackMarketState().ownedTheaters.length], [[30], 0]);
  asked.length = 0; const again = await market(cloud); again.all().find(n => n.type === "button" && text(n).startsWith("購買"))!.props.onClick(ev); await settle(); again.press("用 ¤ 90 購買"); await settle();
  assert.deepEqual(asked, [30, 90]); const [owned] = bm.loadBlackMarketState().ownedTheaters; assert.deepEqual([owned.templateSnapshot.price, owned.templateSnapshot.version], [90, 3]);
});

test("伺服器成交前先對價格：不一樣就不成交，一樣才買", async () => {
  const paths: string[] = [], row = { id: "t", title: "作品", opening_html: "<p>x</p>", ai_instruction: "演", price: 90 };
  const cloud = mountFile("lib/server/black-market-cloud.ts", "x", { "../clip-text": clip, "./supabase-rest": { encodeSupabaseFilter: String, supabaseRestFetch: async (path: string) => { paths.push(path.split("?")[0]); return { ok: true, data: path.startsWith("black_market_theaters") ? [{ price: 90 }] : path.includes("purchase_theater") ? { theater: row } : [] }; } } }).out;
  await assert.rejects(cloud.purchaseBlackMarketTheaterCloud({ id: "me", displayName: "我" }, "t", 30), (e: any) => e.price === 90); assert.deepEqual(paths, ["black_market_theaters"]);
  const done = await cloud.purchaseBlackMarketTheaterCloud({ id: "me", displayName: "我" }, "t", 90); assert.ok(paths.includes("rpc/black_market_purchase_theater")); assert.deepEqual([done.theater.price, done.theater.openingHtml], [90, "<p>x</p>"]);
});

test("雲端回覆：刪除收到看不懂的不算成功；買到但沒有餘額照樣算買到", async () => {
  const before = globalThis.fetch, reply = (body: string, status = 200) => { globalThis.fetch = (async () => new Response(body, { status })) as typeof fetch; };
  try {
    reply("<html>"); await assert.rejects(client.deleteBlackMarketTheater({ id: "a", authorId: "me" }), /沒有收到/); await assert.rejects(client.purchaseBlackMarketTheaterCloud("a", 0));
    reply('{"ok":true,"id":"a"}'); assert.equal(await client.deleteBlackMarketTheater({ id: "a", authorId: "me" }), "a");
    reply('{"ok":true,"purchased":true,"wallet":null,"theater":{}}'); assert.equal((await client.purchaseBlackMarketTheaterCloud("a", 0)).wallet ?? null, null);
    reply('{"ok":false,"error":"沒有"}', 404); await assert.rejects(client.fetchBlackMarketTheater("a"), (error: unknown) => error instanceof client.BlackMarketRequestError && error.status === 404);
  } finally { globalThis.fetch = before; }
});

test("負號寫法不同、只有件數、逗號位置不對：結帳和代付都擋下，不扣錢；看得懂的照原價", () => {
  for (const [label, why] of [["NT$−8", /負的/], ["NT$−８", /負的/], ["2 入，價格未定", /沒有寫價格/], ["一盒 12 入", /沒有寫價格/], ["500ml", /沒有寫價格/], ["NT$1,20", /看不懂/], ["12,34 元", /看不懂/]] as const) {
    const ui = store([item(), item("神祕箱", label)]); ui.buy(); assert.equal(mine(), 1000, label); assert.equal(orders().length, 0); assert.ok(ui.all().some(n => why.test(text(n))), label);
    const ask = store([item("神祕箱", label)]); ask.ask(); assert.equal(cards().length, 0, label);
  }
  for (const [label, amount] of [["NT$1,290", 1290], ["NT$12,345.5", 12345.5], ["1,234,567", 1234567], ["NT$290 2 入", 290], ["2 入 NT$290", 290], ["3 組 299 元", 299], ["120", 120], ["＄２９０", 290], ["12.5元", 12.5], ["免費", 0], ["免費 2 入", 0], ["¥28.8", 28.8]] as const) {
    assert.equal(price.shoppingAmountOf(label), amount, label); assert.equal(price.unpayableItemNote([{ title: "杯子", priceLabel: label }]), "", label);
  }
});

// ── 標「中」的（2026-12-29） ──
test("訂單金額照狀態寫：等代付、被拒絕、收回的不寫實付；件數把同一款的數量算進去", () => {
  const cup = item("杯子", "NT$10", "x 3");
  for (const [state, label] of [["payment_requested", "待付金額"], ["payment_declined", "未付金額"], ["payment_canceled", "未付金額"], [undefined, "實付金額"]] as const) {
    const ui = store([], {}, { orders: [order(1, { items: [cup], paymentStatus: state })] });
    ui.all().find(n => n.props.className === "shop-nav")!.props.children[1].props.onClick(); assert.ok(ui.shows("3 件"));
    ui.all().find(n => String(n.props.className) === "shop-row shop-order")!.props.onClick(ev);
    assert.equal(text(ui.all().find(n => n.props.className === "shop-total")!.props.children[0]), label);
    assert.ok(ui.all().some(n => n.props.className === "shop-line" && text(n) === "商品總數3"));
  }
});

test("付了 60 件就能送 60 件；三件 1.005 合計進位到 3.02；負號在幣別前面也是負的；不贈送不當成免費", () => {
  shop.saveShoppingState({ ...shop.createDefaultShoppingState(), orders: [order(1, { items: [item("糖", "1", "x 60")], statusLabel: "已到貨", paymentStatus: undefined })] });
  assert.equal(gifts.loadDeliveredShoppingGifts().length, 60);
  assert.equal(price.shoppingTotal([item("紙", "1.005", "x 3")]), 3.02); assert.equal(price.shoppingTotal([item("屋", "9999999999999.99")]), 9999999999999.99);
  assert.equal(price.shoppingAmountOf("-NT$80"), -80); assert.equal(price.shoppingAmountOf("NT$80-100"), 80); assert.equal(price.shoppingAmountOf("- 杯子 80 元"), 80);
  for (const label of ["不贈送，售價洽詢", "非免費"]) assert.match(price.unpayableItemNote([{ title: "箱", priceLabel: label }]), /沒有寫價格/);
  for (const label of ["贈品", "免費", "滿額贈"]) assert.equal(price.unpayableItemNote([{ title: "箱", priceLabel: label }]), "");
});

test("收回還沒回的代付請求：訂單改成取消，他之後答應也不扣；付過的收回不動", () => {
  const ui = store(); ui.ask(); const seen = chat.loadChatMessages(sid);
  money.retractMessage(cards().at(-1)!); assert.equal(orders()[0].paymentStatus, "payment_canceled");
  answers.room(true, seen); assert.equal(his(), 100); assert.equal(orders()[0].paymentStatus, "payment_canceled");
  const paid = store(); paid.ask(); answers.room(true); money.retractMessage(cards().at(-1)!); assert.equal(orders()[0].paymentStatus, "paid_by_character");
});

test("第 81 款收藏、購物車不擠掉舊的；舊版 60 件推薦再存一次還是 60 件；自己寫的長提示詞、提到舊範例的都照留", () => {
  const many = Array.from({ length: 81 }, (_, i) => item(`p${i}`));
  shop.saveShoppingState({ ...shop.createDefaultShoppingState(), cartItems: many, savedItems: many });
  assert.deepEqual([shop.loadShoppingState().cartItems.length, shop.loadShoppingState().savedItems.length], [81, 81]);
  kv.kvSet("ai_phone_shopping_state_v1", JSON.stringify({ catalog: { recommendations: many.slice(0, 60) } }));
  shop.saveShoppingState(shop.loadShoppingState()); assert.equal(shop.loadShoppingState().catalog.recommendations.length, 60);
  const mineText = `我自己寫的，不要輸出 #最近瀏覽1${"字".repeat(12000)}結尾`, base = shop.createDefaultShoppingState();
  shop.saveShoppingState({ ...base, settings: { ...base.settings, refreshPrompt: mineText } }); assert.equal(shop.loadShoppingState().settings.refreshPrompt, mineText);
  shop.saveShoppingState({ ...base, settings: { ...base.settings, refreshPrompt: "生成 8 到 12 條最近瀏覽\n#最近瀏覽1" } }); assert.equal(shop.loadShoppingState().settings.refreshPrompt, shopEngine.DEFAULT_SHOPPING_REFRESH_PROMPT);
});

test("清空購物痕跡連搜尋框一起清；搜尋等很久時去看別頁，回來不把那頁關掉；沒離開就照常跳到結果", async () => {
  const found = { result: { query: "茶", items: [item("茶")], generatedAt: "x" } }, box = (ui: ReturnType<typeof store>) => ui.all().find(n => n.props["aria-label"] === "搜尋商品")!.props;
  const a = store(); box(a).onChange({ target: { value: "給小滿的禮物" } }); a.clear(); assert.equal(box(a).value, "");
  const slow = held<object>(), b = store([], { generateShoppingSearchResults: () => slow.wait }, { orders: [order(1)] }), p = b.search("茶");
  b.all().find(n => n.props.className === "shop-nav")!.props.children[1].props.onClick(); b.all().find(n => String(n.props.className) === "shop-row shop-order")!.props.onClick(ev);
  slow.finish(found); await p; assert.ok(b.all().some(n => n.props.className === "shop-scroll shop-order-detail")); assert.equal(shop.loadShoppingState().searchResult?.query, "茶");
  const c = store([], { generateShoppingSearchResults: async () => found }); await c.search("茶"); assert.ok(c.all().some(n => n.props.role === "tab" && n.props["aria-selected"] && /搜尋：茶/.test(text(n))));
});

test("分類寫簡體的新名稱也歸得對；搜尋詞剛好出現在自訂提示詞裡照樣送；預覽跟實際送的一樣長", async () => {
  const back = shopEngine.parseShoppingCatalog("#推荐1\n[分类]美妆保养\n[名称]口紅\n[店铺]店\n[价格]NT$10\n[说明]紅\n[详情]紅\n[图标]💄")!; assert.equal(back.categories[0].title, "美妝保養");
  const seen = async (query: string, searchPrompt?: string) => String((await shopEngine.previewShoppingPromptPayload("search", { query, searchPrompt })).messages.map(m => m.content).join("\n"));
  assert.match(await seen("2", "搜尋 12 款商品"), /當前搜尋詞：2/); assert.doesNotMatch(await seen("茶", "找{{query}}"), /當前搜尋詞/); assert.match(await seen("$&x", "找{{query}}"), /找\$&x/);
  const long = "長".repeat(100); assert.ok(!(await seen(long, "找{{query}}")).includes("長".repeat(81)));
});

test("小劇場：重新開始清掉編輯、照現在的身分；很長的一句只存一次；劇情裡的 $2 不被換掉", async () => {
  const owned = bm.copyBlackMarketTheaterToVault(play()).ownedTheater!, s = bm.startBlackMarketSceneSession({ localTheaterId: owned.localId, characterId: id, characterName: "舊名", userName: "舊身分" }).session!; say(s.id, "上一句"); say(s.id, "答", "assistant");
  const ui = await market({}, { auto: owned.localId }); ui.all().find(n => n.type === "button" && text(n).includes("周遠"))?.props.onClick(ev); ui.press("繼續小劇場");
  ui.press("編輯並重回"); assert.ok(ui.button("重寫")); ui.pressAll("重新開始小劇場", "確認重開"); assert.ok(ui.button("傳送"), "不再是編輯中");
  const fresh = bm.loadBlackMarketSceneSessions()[0]; assert.deepEqual([fresh.characterName, fresh.userName], ["周遠", "小滿"]);
  const long = "字".repeat(29999) + "🍒尾"; say(fresh.id, long); await theater().out.generateBlackMarketSceneReply(fresh.id, long); assert.equal(lines(fresh.id)!.length, 2);
  const file = "components/shopping/black-market-app.tsx", fn = (name: string, env = {}) => localFn(file, name, env), escapeSceneHtml = fn("escapeSceneHtml");
  const show = (content: string, rule: object) => fn("renderSceneMessageHtml", { escapeSceneHtml, normalizeRegexFlags: fn("normalizeRegexFlags"), restoreRenderedHtmlMarkers: fn("restoreRenderedHtmlMarkers"), sanitizeRenderHtml: (t: string) => t, preserveRenderedHtmlSegment: escapeSceneHtml })(content, { renderRules: [rule] });
  assert.equal(show("【借我$2|真話】", { pattern: "【(.*?)\\|(.*?)】", flags: "g", template: "$1/$2/$&/$7" }), "借我$2/真話/【借我$2|真話】/$7");
  assert.equal(show("abcdefghij", { pattern: "(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)", flags: "g", template: "$10-$1" }), "j-a"); assert.equal(show("ab", { pattern: "(a)(b)", flags: "g", template: "$10" }), "a0");
});

test("還在寫的那場暫存再進來：看得到還在寫，不會再送一次；總結也一樣", async () => {
  const owned = bm.copyBlackMarketTheaterToVault(play()).ownedTheater!, s = scene(id, owned); say(s.id, "你好");
  let replies = 0, sums = 0; const late = held<string>(), sum = held<object>();
  const ui = await market({}, { auto: owned.localId, ai: { reply: () => { replies++; return late.wait; }, summary: () => { sums++; return sum.wait; } } });
  const back = () => { ui.pressAll("稍後繼續", "確認暫存", "暗櫃", "啟封"); ui.all().find(n => n.type === "button" && text(n).includes("周遠"))?.props.onClick(ev); ui.press("繼續小劇場"); };
  ui.all().find(n => n.type === "button" && text(n).includes("周遠"))?.props.onClick(ev); ui.press("繼續小劇場"); ui.press("重新生成"); await settle(); back();
  assert.ok(!ui.button("重新生成") || ui.button("重新生成")!.disabled); late.finish("在"); await settle(); assert.equal(replies, 1); assert.deepEqual(lines(s.id), ["你好", "在"]); assert.ok(ui.all().some(n => n.props.content === "在"));
  ui.pressAll("結束並寫入記憶", "確認寫入"); await settle(); back(); assert.equal(ui.button("結束並寫入記憶")!.disabled, true); sum.finish({ content: "記得" }); await settle(); assert.equal(sums, 1); assert.equal(records(), 1);
});

test("草稿：連存、存了再發布都是同一份；從已發布的改來試演也記得原作；看不懂的定價不當成免費", async () => {
  const ui = await market(); ui.pressAll("發布", "建立發布"); ui.field("檔案名字").onChange({ target: { value: "甲" } }); ui.press("存草稿"); ui.field("檔案名字").onChange({ target: { value: "乙" } }); ui.press("存草稿");
  assert.deepEqual(drafts().map((d: { title: string }) => d.title), ["乙"]); ui.press("發布共享"); await settle(); assert.equal(drafts().length, 1); assert.equal(drafts()[0].sourceTemplateId, ui.sent.publish[0].id);
  kv.kvRemove(DRAFTS); const edit = await market({ fetchBlackMarketTheaters: async () => [play("mine", { authorId: "me" })] }); edit.press("發布"); edit.press("修改"); await settle(); edit.press("本機測試"); assert.equal(drafts()[0].sourceTemplateId, "mine");
  for (const typed of ["1,20", "1\n20"]) { const bad = await market(); bad.pressAll("發布", "建立發布"); bad.field("價格").onChange({ target: { value: typed } }); bad.press("發布共享"); await settle(); assert.equal(bad.sent.publish.length, 0); assert.match(bad.notice(), /定價看不懂/); }
});

test("匯入草稿：讀檔時改了字就不蓋掉；連選兩份用後來那份；格式不對的不動原稿", async () => {
  const ui = await market(); ui.pressAll("發布", "建立發布");
  const pick = (body: string | Promise<string>) => ui.all().find(n => n.props.type === "file")!.props.onChange({ target: { files: [{ text: async () => body }] } }), file = (title: string) => JSON.stringify({ type: "ai-phone-theater-draft", draft: { title } }), name = () => ui.field("檔案名字").value;
  const first = held<string>(); pick(first.wait); pick(file("後選")); await settle(); assert.equal(name(), "後選"); first.finish(file("先選")); await settle(); assert.equal(name(), "後選");
  const slow = held<string>(); pick(slow.wait); ui.field("檔案名字").onChange({ target: { value: "手寫" } }); slow.finish(file("舊稿")); await settle(); assert.equal(name(), "手寫"); assert.match(ui.notice(), /沒有匯入/);
  pick(JSON.stringify({ type: "ai-phone-theater-draft", draft: [] })); await settle(); assert.equal(name(), "手寫");
});

test("發布等很久時又改了：離開前照樣提醒，再發布更新同一份；較早的清單晚回來，剛發布的還在", async () => {
  const slow = held<void>(), stale = held<never[]>(); let n = 0, closed = 0; const calls: string[] = [];
  const ui = await market({ fetchBlackMarketTheaters: () => n++ ? stale.wait : Promise.resolve([]), publishBlackMarketTheater: async (t: any) => { await slow.wait; calls.push("新增"); return t; }, updateBlackMarketTheater: async (t: any) => { calls.push("更新"); return t; } });
  ui.pressAll("發布", "建立發布"); ui.press("發布共享"); ui.all(); ui.field("檔案名字").onChange({ target: { value: "又改了" } }); ui.press("重新整理黑市劇場"); slow.finish(); await settle();
  stale.finish([]); await settle(); ui.press("關閉"); assert.equal(ui.all().filter(el => el.props.className === "cp-black-market-published-card").length, 1);
  ui.all().find(el => el.props["aria-label"] === "返回購物")!.props.onClick(ev); assert.ok(ui.shows("還沒存草稿")); assert.equal(closed, 0);
  ui.press("取消"); ui.pressAll("建立發布", "儲存修改"); await settle(); assert.deepEqual(calls, ["新增", "更新"]);
});

test("錢包同步中：要付的先按不了，免費的照領；買的時候簽到按不了；下架的在暗櫃還看得到介紹", async () => {
  const wallet = held<typeof credits>(), ui = await market({ fetchBlackMarketTheaters: async () => [play()], fetchBlackMarketWallet: () => wallet.wait });
  const buttons = (label: string) => ui.all().filter(n => n.type === "button" && text(n).startsWith(label)).map(n => n.props);
  assert.equal(buttons("購買")[0].disabled, true); assert.ok(!buttons("免費")[0].disabled); buttons("免費")[0].onClick(ev); await settle(); assert.equal(bm.loadBlackMarketState().ownedTheaters.length, 1);
  wallet.finish(credits); await settle(); const deal = held<object>(), shop2 = await market({ fetchBlackMarketTheaters: async () => [play("賣")], purchaseBlackMarketTheaterCloud: () => deal.wait });
  shop2.all().find(n => n.type === "button" && text(n).startsWith("購買"))!.props.onClick(ev); await settle(); assert.equal(shop2.all().find(n => n.type === "button" && text(n).startsWith("簽到"))!.props.disabled, true); deal.finish({ theater: play("賣") }); await settle();
  const later = await market(); later.press("暗櫃"); later.press("介紹"); assert.ok(later.all().some(n => n.props["aria-label"] === "夜間檔案預覽"));
});

test("沒設雲端市場的照舊是空的；清單壞掉不當成空的；買過 201 份都恢復", async () => {
  const before = globalThis.fetch, reply = (body: string) => { globalThis.fetch = (async () => new Response(body)) as typeof fetch; };
  try {
    reply('{"ok":true,"theaters":[],"setupRequired":true,"error":"共享表還沒建立"}'); assert.deepEqual(await client.fetchBlackMarketTheaters(), []);
    reply("<html>"); await assert.rejects(client.fetchPurchasedBlackMarketTheatersCloud(), /沒有收到/); reply('{"ok":true,"theaters":[]}'); assert.deepEqual(await client.fetchBlackMarketTheaters(), []);
  } finally { globalThis.fetch = before; }
  const rows = Array.from({ length: 201 }, (_, i) => ({ theater_id: `t${i}`, template_snapshot: play(`t${i}`) })); let asked = 0;
  const cloud = mountFile("lib/server/black-market-cloud.ts", "x", { "../clip-text": clip, "./supabase-rest": { encodeSupabaseFilter: encodeURIComponent, supabaseRestFetch: async (path: string) => { asked++; const p = new URL(path, "https://x.test").searchParams, from = Number(p.get("offset") ?? 0); return { ok: true, data: rows.slice(from, from + Number(p.get("limit"))) }; } } }).out;
  assert.equal((await cloud.loadPurchasedBlackMarketTheatersCloud({ id: "me" })).length, 201); assert.equal(asked, 2);
});

// ── 標「低」的（2026-12-29） ──
const whole = (value: unknown) => assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(String(value)), "切壞的字");

test("剛好截在表情中間：小劇場的標題、圖示、搜尋詞、購物車品名整顆留或整顆不要", async () => {
  whole(bm.normalizeBlackMarketTheaterTemplate({ ...play(), title: "字".repeat(79) + "🍒" })!.title);
  const made = shopEngine.parseShoppingCatalog("#推薦1\n[分類]食品飲品\n[名稱]茶\n[店鋪]店\n[價格]NT$10\n[說明]茶\n[詳情]茶\n[圖示]1234567🍵")!; whole(made.recommendations[0].previewIcon);
  whole((await shopEngine.previewShoppingPromptPayload("search", { query: "茶".repeat(79) + "🌱", searchPrompt: "找{{query}}" })).messages[0].content);
  shop.saveShoppingState({ ...shop.createDefaultShoppingState(), cartItems: [item("茶".repeat(199) + "🌱")] }); whole(shop.loadShoppingState().cartItems[0].title);
});

test("自己付的訂單標成自己付的，晚到的代付回覆動不了它；到貨時間可以清空重打，空著存照原本", () => {
  const ui = store(); ui.buy(); assert.equal(mine(), 990); assert.equal(orders()[0].paymentStatus, "paid_by_user");
  assert.equal(pay.settleShoppingPaymentRequest({ orderId: orders()[0].id, accepted: false }), null); assert.equal(orders()[0].paymentStatus, "paid_by_user");
  const set = store([], {}, { settings: { ...shop.createDefaultShoppingState().settings, deliveryMinMinutes: 7, deliveryMaxMinutes: 90 } });
  const field = () => set.all().find(n => n.type === "input" && n.props.type === "number")!.props, minutes = () => { const { deliveryMinMinutes, deliveryMaxMinutes } = shop.loadShoppingState().settings; return [deliveryMinMinutes, deliveryMaxMinutes]; };
  const tap = (words: RegExp) => { const b = set.all().find(n => n.type === "button" && words.test(text(n))); assert.ok(b, String(words)); b.props.onClick(ev); };
  const openShipping = () => { set.press("更多"); tap(/設定/); tap(/物流|到貨|配送/); };
  openShipping(); field().onChange({ target: { value: "" } }); assert.equal(field().value, ""); field().onChange({ target: { value: "30" } }); set.press("儲存"); assert.deepEqual(minutes(), [30, 90]);
  openShipping(); field().onChange({ target: { value: "" } }); set.press("儲存"); assert.deepEqual(minutes(), [30, 90]);
});

test("搜「已到貨」只找到真的到了的；提示詞提到硬幣收納袋照樣加上幣別，真的寫了幣別就不加", () => {
  const step = (label: string, status: string, hours: number) => ({ label, status, timeLabel: "x", timestamp: new Date(Date.now() + hours * 3_600_000).toISOString() });
  const parcel = (hours: number) => order(1, { statusLabel: "待發貨", shippingTimeline: [step("已下單", "ordered", -9), step("已到貨", "delivered", hours)] });
  const env = { resolveOrderShipping: localFn("components/shopping/shopping-app.tsx", "resolveOrderShipping"), shoppingFieldsMatchSearch: (fields: unknown[], q: string) => fields.some(f => String(f ?? "").includes(q)) };
  const found = (hours: number, q: string) => localFn("components/shopping/shopping-app.tsx", "orderMatchesSearch", env)(parcel(hours), q, Date.now());
  assert.equal(found(5, "已到貨"), false); assert.equal(found(5, "已下單"), true); assert.equal(found(-1, "已到貨"), true);
  assert.match(currency.withShoppingCurrency("推薦硬幣收納袋"), /一律用新台幣/); assert.match(currency.withShoppingCurrency("找紀念幣"), /一律用新台幣/);
  for (const words of ["用新台幣", "價格寫港幣", "NT$"]) assert.equal(currency.withShoppingCurrency(words), words);
});

test("一份檔案跟兩個角色演：結束一場，另一場還在演就還是進行中；都結束才算用過", () => {
  const owned = bm.copyBlackMarketTheaterToVault(play()).ownedTheater!, a = scene(id, owned), b = scene("other", owned), state = () => bm.loadBlackMarketState().ownedTheaters[0].status;
  bm.endBlackMarketSceneSession(a.id, "完"); assert.equal(state(), "active"); bm.endBlackMarketSceneSession(b.id, "完"); assert.equal(state(), "used");
});

test("換手機取回買過的：照當時買的時間記；不是今年的寫出年份", async () => {
  const cloud = mountFile("lib/server/black-market-cloud.ts", "x", { "../clip-text": clip, "./supabase-rest": { encodeSupabaseFilter: String, supabaseRestFetch: async () => ({ ok: true, data: [{ theater_id: "t", created_at: "2024-02-29T10:01:00Z", template_snapshot: play("t", { title: "字".repeat(79) + "🍒" }) }] }) } }).out;
  const got = await cloud.loadPurchasedBlackMarketTheatersCloud({ id: "me" });
  assert.equal(got[0].title, "字".repeat(79));
  await market({ fetchPurchasedBlackMarketTheatersCloud: async () => got });
  assert.equal(bm.loadBlackMarketState().ownedTheaters[0].purchasedAt, "2024-02-29T10:01:00Z");
  bm.copyBlackMarketTheaterToVault(play("bad"), "看不懂"); assert.ok(Date.parse(bm.loadBlackMarketState().ownedTheaters[0].purchasedAt) > Date.parse("2025-01-01"));
  const show = localFn("components/shopping/black-market-app.tsx", "formatBlackMarketDate");
  assert.match(show("2024-02-29T10:01:00Z"), /2024/); assert.doesNotMatch(show(new Date().toISOString()), /20\d\d/);
});

test("暫存小劇場：還沒送出的那句，繼續時還在；送出去就沒有了；那場的角色刪掉了，預選還在的人", async () => {
  const owned = bm.copyBlackMarketTheaterToVault(play()).ownedTheater!, s = scene(id, owned); say(s.id, "你好"); say(s.id, "嗯", "assistant");
  const ui = await market({}, { auto: owned.localId }), back = () => { ui.pressAll("稍後繼續", "確認暫存", "暗櫃", "啟封", "繼續小劇場"); };
  ui.press("繼續小劇場"); ui.box().onChange({ target: { value: "打到一半" } }); back(); assert.equal(ui.box().value, "打到一半");
  ui.press("傳送"); await settle(); assert.equal(ui.box().value, ""); back(); assert.equal(ui.box().value, "");
  const fn = (characterId: string) => { let picked = ""; localFn("components/shopping/black-market-app.tsx", "openSceneLauncher", { loadBlackMarketSceneSessions: () => [{ localTheaterId: "t", status: "active", characterId }], visibleIdIn: (_: string, who: string) => who, characters: [{ id: "a" }, { id: "b" }], pickable: [], pickDefaultCharacterId: () => "a", setLaunchCharacterId: (who: string) => { picked = who; }, setLaunchOwnedId() {}, setExternalCanvasAllowed() {}, setExternalCanvasRequest() {}, setActiveScene() {}, setSceneInput() {}, setEditingSceneMessageId() {}, setSelectedTemplateId() {}, setSelectedTemplateMode() {} })({ localId: "t" }); return picked; };
  assert.equal(fn("刪掉的"), "a"); assert.equal(fn("b"), "b");
});

test("發布：負的定價、寫錯的渲染規則會說；改舊作品不動它原本的回合數；清單筆數照看到的", async () => {
  const ui = await market({ fetchBlackMarketTheaters: async () => [{ ...play("old"), authorId: "me", durationTurns: 12 }], fetchBlackMarketTheater: async () => ({ ...play("old"), authorId: "me", durationTurns: 12 }) }), entries = () => text(ui.all().find(n => n.props.className === "cp-black-market-inventory-head"));
  ui.press("發布"); assert.match(entries(), /· 1 ENTRIES/); ui.press("草稿箱"); assert.match(entries(), /· 0 ENTRIES/); ui.press("已發布");
  ui.press("修改"); await settle(); ui.field("檔案名字").onChange({ target: { value: "新名字" } }); ui.press("儲存修改"); await settle(); assert.equal(ui.sent.update[0].durationTurns, 12);
  const next = await market(); next.pressAll("發布", "建立發布"); const price = () => next.all().find(n => n.type === "input" && n.props.inputMode === "numeric")!.props;
  price().onChange({ target: { value: "-1" } }); next.press("發布共享"); await settle(); assert.equal(next.sent.publish.length, 0); assert.match(next.notice(), /定價看不懂/);
  const rules = localFn("components/shopping/black-market-app.tsx", "parseDraftRenderRules", { normalizeRegexFlags: localFn("components/shopping/black-market-app.tsx", "normalizeRegexFlags") });
  assert.throws(() => rules(JSON.stringify([{ id: "a", pattern: "(" }])), /第 1 條渲染規則的 pattern 寫錯/); assert.equal(rules(JSON.stringify([{ id: "a", pattern: "【(.+?)】" }])).length, 1);
});

test("小劇場演到一半改名：送給模型、寫進記憶、畫面標籤都是新名字；存著的劇情一個字都沒動；角色不在了照舊名", async () => {
  const owned = bm.copyBlackMarketTheaterToVault(play("names", { aiInstruction: "{{char}}看著{{user}}", memorySummaryPrompt: "總結{{char}}和{{user}}" })).ownedTheater!, s = bm.startBlackMarketSceneSession({ localTheaterId: owned.localId, characterId: id, characterName: "舊名", userName: "舊身分" }).session!;
  say(s.id, "舊名你好"); say(s.id, "舊名點頭", "assistant"); const story = JSON.stringify(bm.getBlackMarketSceneSession(s.id)!.messages);
  const x = theater();
  assert.deepEqual([x.out.withCurrentNames(s).characterName, x.out.withCurrentNames(s).userName], ["周遠", "小滿"]);
  const ui = await market({}, { auto: owned.localId }); ui.press("繼續小劇場"); const labels = ui.all().filter(n => n.props.className === "cp-black-market-scene-message-head").map(n => text((n.props.children as El[])[0])); assert.deepEqual(labels, ["小滿", "周遠"]);
  assert.ok(ui.all().filter(n => "characterName" in n.props && "content" in n.props).every(n => n.props.characterName === "周遠" && n.props.userName === "小滿")); assert.ok(ui.all().some(n => n.props.content === "舊名點頭"));
  await x.out.generateBlackMarketSceneReply(s.id, "再來"); assert.equal(JSON.stringify(bm.getBlackMarketSceneSession(s.id)!.messages.slice(0, 2)), story);
  await x.out.summarizeAndRecordBlackMarketScene(s.id); const note = bm.loadAllBlackMarketTheaterProjectionEntries()[0].content; assert.match(note, /周遠和小滿經歷/); assert.doesNotMatch(note, /舊名|舊身分/);
  assert.equal(x.out.withCurrentNames({ ...s, characterId: "刪掉的" }).characterName, "舊名");
});

test("小劇場改名：真的送出去的指令、呼叫資料、總結都用新名字", async () => {
  const sent: string[] = [], owned = bm.copyBlackMarketTheaterToVault(play("sent", { aiInstruction: "CHAR看著USER", memorySummaryPrompt: "" })).ownedTheater!, s = bm.startBlackMarketSceneSession({ localTheaterId: owned.localId, characterId: id, characterName: "舊名", userName: "舊身分" }).session!; say(s.id, "你好");
  const x = theater({ macro: (char, user) => t => t.replace("CHAR", char).replace("USER", user), seen: t => sent.push(t) }); await x.out.generateBlackMarketSceneReply(s.id, "你好"); await x.out.summarizeAndRecordBlackMarketScene(s.id);
  assert.match(sent[0], /周遠看著小滿/); assert.match(sent[0], /"characterName":"周遠","userName":"小滿"/); assert.match(sent[1], /角色：周遠\\n使用者：小滿/); assert.doesNotMatch(sent.join(""), /舊名|舊身分/);
});

test("購物首頁搜尋框有字時切分類：照那幾個字篩；清掉字就整類都在；那一類沒有就說沒有", () => {
  const goods = (name: string, tagLabel: string) => ({ ...item(name), tagLabel }), kinds = shopEngine.SHOPPING_RECOMMENDATION_CATEGORIES, [a, b] = kinds;
  const ui = store([], {}, { catalog: { categories: [{ ...a, items: [goods("霧面杯", a.title), goods("耳機", a.title)] }, { ...b, items: [goods("檯燈", b.title)] }], recommendations: [] } });
  const box = (value: string) => ui.all().find(n => n.props["aria-label"] === "搜尋商品")!.props.onChange({ target: { value } }), tab = (name: string) => ui.all().find(n => n.props.role === "tab" && text(n).startsWith(name))!.props.onClick(ev);
  const seen = () => ["霧面杯", "耳機", "檯燈"].filter(name => ui.all().some(n => String(n.props.className ?? "").includes("shop-name") && text(n) === name || n.props["aria-label"] === name || (n.type === "strong" && text(n) === name)));
  tab(a.title); assert.deepEqual(seen(), ["霧面杯", "耳機"]); box("霧"); tab(a.title); assert.deepEqual(seen(), ["霧面杯"]); assert.ok(ui.shows("1 款"));
  tab(b.title); assert.deepEqual(seen(), []); assert.ok(ui.shows(`${b.title}裡沒有「霧」相關的商品`)); box(""); tab(b.title); assert.deepEqual(seen(), ["檯燈"]);
});
