// 錢包查錯 WA01～WA50：她開的卡不會不見、一次只動一張、退不回的錢不說退好了、群裡認對人、他的錢包不重複扣。
import { newChar, setModel } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { kvGet, kvSet } from "../../lib/kv-db";
import * as wallet from "../../lib/wallet-storage";
import * as money from "../../lib/chat-money";
import * as numbers from "../../lib/number-draft";
import * as own from "../../lib/char-wallet";
import { currencyForPlace } from "../../lib/currency";
import { UNREADABLE_SAVES_KEY } from "../../lib/keep-unreadable";
import { loadChatMessages, pushChatMessage, type ChatMessage } from "../../lib/chat-storage";
import { createChatRecordExport, importChatRecordFile } from "../../lib/chat-record-transfer";
import { parseAndSaveResponse } from "../../lib/follow-up-service";
import { loadCalendarWeekPlan, saveCalendarWeekPlan } from "../../lib/calendar-storage";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { loadTodayItems } from "../../lib/char-routine";
import { saveCharacters } from "../../lib/character-storage";
import { localFn } from "./helpers/local-fn";
import { mountFile } from "./helpers/mount-file";

const KEY = "ai_phone_wallet_state_v1";
const load = wallet.loadWalletState, raw = (over: object) => kvSet(KEY, JSON.stringify({ ...load(), ...over }));
beforeEach(() => { wallet.saveWalletState(wallet.createDefaultWalletState()); kvSet(UNREADABLE_SAVES_KEY, "{}"); });
const kept = () => JSON.parse(kvGet(UNREADABLE_SAVES_KEY)!)[KEY] as string | undefined;
const send = (sessionId: string, mediaType: "transfer" | "red_packet", data: object = {}) => pushChatMessage({ sessionId, role: "user", content: "", mediaType, mediaData: { status: "pending", amount: 5, count: 1, walletTransactionId: `tx${Math.random()}`, ...data } } as never);
const now = (m: ChatMessage) => loadChatMessages(m.sessionId).find(item => item.id === m.id)!;

test("她開的卡取什麼名字都留著；最早的存法照樣搬得過來", () => {
  wallet.createWalletCard({ title: "預設餘額卡", balance: 390 }); wallet.createWalletCard({ title: "備用餘額卡", balance: 2 });
  assert.deepEqual(load().cards.map(card => [card.title, card.balance]), [["備用餘額卡", 2], ["預設餘額卡", 390], ["儲蓄卡", 0]]);
  for (const balance of [undefined, null, "", " "]) {
    kvSet(KEY, JSON.stringify({ balance, cards: [{ id: "old", title: "預設餘額卡", balance: 450 }] })); assert.equal(load().balance, 450);
    kvSet(KEY, JSON.stringify({ balance, cards: [{ id: "wallet_default_balance_card", title: "x", balance: 450 }, { id: "wallet_default_bank_card", title: "備用餘額卡", balance: 3 }] }));
    assert.deepEqual([load().balance, load().cards.map(card => card.title), load().cards[0].balance], [450, ["儲蓄卡"], 3]);
  }
  wallet.saveWalletState(wallet.createDefaultWalletState()); wallet.createWalletCard({ title: `${"字".repeat(79)}🍎` });
  assert.equal(load().cards[0].title, "字".repeat(79));
});

test("編號重複的卡：付款、轉帳、刪除一次只動一張，兩張都還在", () => {
  const card = { ...load().cards[0], balance: 30 };
  raw({ cards: [card, { ...card, title: "乙" }, { ...card, id: wallet.WALLET_BALANCE_ACCOUNT_ID, title: "丙" }] });
  const cards = load().cards; assert.equal(new Set(cards.map(item => item.id)).size, 3); assert.equal(cards[0].id, card.id);
  assert.deepEqual(load().cards.map(item => item.id), cards.map(item => item.id), "每次讀都一樣");
  assert.ok(wallet.payWithWalletCard({ title: "x", detail: "", amount: 1, cardId: cards[1].id } as never).ok);
  assert.deepEqual([load().balance, ...load().cards.map(item => item.balance)], [10000, 30, 29, 30]);
  assert.ok(wallet.deleteWalletCard(cards[0].id).ok); assert.deepEqual(load().cards.map(item => item.title), ["乙", "丙"]);
  assert.equal(wallet.payWithWalletCard({ title: "x", detail: "", amount: 1 } as never).ok, false, "沒選卡不扣餘額"); assert.equal(load().balance, 10000);
});

test("看不懂的存檔：不猜金額、原文另存；明細空白標題也留著；總額準到分", () => {
  assert.equal(kept(), undefined); raw({ balance: "1,2,3" }); const bad = kvGet(KEY)!; assert.equal(load().balance, 0); assert.equal(kept(), bad);
  raw({ balance: "1,234.5" }); assert.equal(load().balance, 1234.5);
  kvSet(UNREADABLE_SAVES_KEY, "{}"); raw({ balance: 1, cards: { a: { id: "a", title: "舊", balance: 9 } } }); load(); assert.match(kept()!, /舊/);
  wallet.saveWalletState(wallet.createDefaultWalletState()); kvSet(UNREADABLE_SAVES_KEY, "{}");
  assert.equal(wallet.creditWalletBalance(5, "   ", "匯入").state.transactions.length, load().transactions.length); assert.equal(load().transactions[0].title, "餘額入帳");
  raw({ transactions: [{ ...load().transactions[0], title: " " }] }); assert.equal(load().transactions[0].title, "交易"); assert.equal(kept(), undefined);
  assert.equal(wallet.getWalletTotalBalance({ ...load(), balance: .1, cards: [{ ...load().cards[0], balance: .2 }] }), .3);
  assert.ok(wallet.transferWalletBalanceToCard(load().defaultCardId, 1).ok); assert.equal(load().transactions[0].detail.includes("$"), false);
});

test("餘額管理：末四碼沒填滿會說；壞掉的時間不說剛剛，去年的寫年份", () => {
  const page = mountFile("components/chat/wallet-panel.tsx", "WalletPanel", { "@/lib/wallet-storage": wallet, "@/lib/number-draft": numbers }, { window: { addEventListener() {}, removeEventListener() {} } });
  const draw = () => page.render({ onBack() {} }), press = (label: string) => draw().find(n => n.type === "button" && [n.props.children].flat().includes(label))!.props.onClick();
  const input = (i: number, value: string) => draw().filter(n => n.type === "input")[i].props.onChange({ target: { value } });
  press("新增卡"); input(1, "５"); press("新增銀行卡"); assert.equal(load().cards.length, 1); assert.ok(draw().some(n => n.props.children === "末四碼要填 4 個數字，留空會自動給一組"));
  input(1, "０１２３"); press("新增銀行卡"); assert.match(load().cards[0].maskedNumber, /0123$/);
  raw({ transactions: ["不是時間", "2020-01-01T00:01", new Date().toISOString()].map((createdAt, i) => ({ ...load().transactions[0], id: `${i}`, detail: "明細", createdAt })) });
  const fresh = mountFile("components/chat/wallet-panel.tsx", "WalletPanel", { "@/lib/wallet-storage": wallet, "@/lib/number-draft": numbers }, { window: { addEventListener() {}, removeEventListener() {} } });
  const labels = fresh.render({ onBack() {} }).filter(n => Array.isArray(n.props.children) && n.props.children[2] === "明細").map(n => String(n.props.children[0]));
  assert.equal(labels[0], "時間不明"); assert.match(labels[1], /2020/); assert.doesNotMatch(labels[2], new RegExp(String(new Date().getFullYear())));
});

test("退不回餘額：不當成退好了，那則留著，之後收回還退得到", async () => {
  const { sid } = newChar(), full = () => wallet.saveWalletState({ ...load(), balance: 1e20 }), usual = () => wallet.saveWalletState({ ...load(), balance: 100 });
  const stuckOf = money.isRefundStuck;
  full(); const transfer = send(sid, "transfer"), packet = send(sid, "red_packet"), shared = send(sid, "red_packet", { count: 3 });
  assert.equal(money.settleTransfer(transfer, false), null); assert.equal(now(transfer).mediaData!.status, "pending"); assert.equal(stuckOf(transfer), true); assert.equal(stuckOf(packet), false);
  money.declineRedPacket(packet, "阿澈"); assert.equal(now(packet).mediaData!.status, "pending"); assert.equal(stuckOf(packet), true);
  money.claimRedPacket(shared, "阿澈", 1, () => .5); assert.equal(now(shared).mediaData!.status, "pending"); const left = 5 - now(shared).mediaData!.claimedAmounts!.阿澈;
  const stuck = money.retractMessage(transfer); assert.deepEqual([stuck.note, stuck.kept, now(transfer).isRetracted], [money.REFUND_STUCK, true, undefined]);
  usual(); assert.match(money.retractMessage(transfer).note, /5\.00 元退回餘額/); money.retractMessage(packet); money.retractMessage(shared);
  assert.equal(load().balance, numbers.roundMoney(110 + left)); assert.equal(now(transfer).isRetracted, true);
  // 背景回覆：沒退成就不寫他退回了
  full(); const other = send(sid, "transfer"); await parseAndSaveResponse("[拒收轉帳]", sid, 0, undefined, loadChatMessages(sid), { silent: true });
  assert.equal(now(other).mediaData!.status, "pending"); assert.ok(!loadChatMessages(sid).some(m => m.content.includes("退回了")));
  usual(); await parseAndSaveResponse("[拒收轉帳]", sid, 0, undefined, loadChatMessages(sid), { silent: true });
  assert.equal(now(other).mediaData!.status, "declined"); assert.ok(loadChatMessages(sid).some(m => m.content.includes("退回了")));
});

test("群裡兩個人都說不要、還有人沒處理：紅包還開著是正常的，不說退不回去", () => {
  const { sid } = newChar(); wallet.saveWalletState({ ...load(), balance: 100 });
  const packet = send(sid, "red_packet", { count: 2 });
  for (const name of ["阿澈", "小禾"]) { money.declineRedPacket(packet, name, 4); assert.equal(now(packet).mediaData!.status, "pending"); assert.equal(money.isRefundStuck(packet, 4), false); }
  wallet.saveWalletState({ ...load(), balance: 1e20 }); money.declineRedPacket(packet, "小晴", 4); money.declineRedPacket(packet, "小滿", 4);
  assert.equal(money.isRefundStuck(packet, 4), true, "都處理完了還退不掉才說");
});

test("匯入的複本帶著同一筆扣款：只退一次；0 元的紅包領不到；太大的金額不送", () => {
  const { sid } = newChar(); wallet.saveWalletState({ ...load(), balance: 100 });
  const a = send(sid, "transfer", { walletTransactionId: "same" }), b = send(sid, "transfer", { walletTransactionId: "same" }), c = send(sid, "transfer");
  money.settleTransfer(a, false); money.settleTransfer(b, false); assert.equal(load().balance, 105); assert.equal(now(b).mediaData!.status, "declined");
  money.settleTransfer(c, false); assert.equal(load().balance, 110);
  const zero = send(sid, "red_packet", { amount: 0 }); assert.equal(money.claimRedPacket(zero, "阿澈"), null); assert.equal(now(zero).mediaData!.status, "pending");
  assert.ok(money.parseMoneyInput("90071992547409.91").error); assert.equal(money.parseMoneyInput("9999999999999.99").amount, 9999999999999.99);
});

test("群裡的轉帳照編號認人：改名還是他，同名的別人不是；分不出來就不選；改名不能再領一次", () => {
  const { sid } = newChar(), senderOf = () => "對方", find = (m: ChatMessage, claimer: string, claimerId?: string) => money.findGroupMoney([m], "transfer", { claimer, claimerId, senderOf })?.id;
  const t = send(sid, "transfer", { recipientId: "a", recipientName: "小滿" });
  assert.deepEqual([find(t, "小滿", "a"), find(t, "小禾", "a"), find(t, "小滿", "b"), find(t, "小滿", ""), find(t, "小滿"), find(t, "小禾")], [t.id, t.id, undefined, undefined, t.id, undefined]);
  const old = send(sid, "transfer", { recipientName: "小滿" }); assert.deepEqual([find(old, "小滿", "a"), find(old, "小禾", "b")], [old.id, undefined], "以前沒記編號的照名字");
  const any = send(sid, "transfer"); assert.equal(find(any, "小滿", "a"), any.id);
  const later = send(sid, "transfer"); assert.equal(money.findGroupMoney([t, later], "transfer", { claimer: "改了名", claimerId: "a", senderOf })?.id, t.id, "指名給他的優先");
  const p = send(sid, "red_packet", { count: 3 }); assert.ok(money.claimRedPacket(p, "小滿", 3, () => .5, "a"));
  assert.equal(money.claimRedPacket(p, "改了名", 3, () => .5, "a"), null); assert.equal(money.declineRedPacket(p, "改了名", 3, "a"), null); assert.ok(money.claimRedPacket(p, "小禾", 3, () => .5, "b"));
});

test("幣別：寫明國家的照國家；英文要整個字", () => {
  const code = (place: string) => currencyForPlace(place).code;
  assert.deepEqual(["London, Ontario, Canada", "Chrome City, USA", "Paris, Texas, USA", "倫敦", "New York", "Hong Kong, China", "台北, 中國", "Taiwan, Province of China", "中國城, 美國", "日本東京", "Tokyo", "Chrome City", "Singapore"].map(code),
    ["CAD", "USD", "USD", "GBP", "USD", "HKD", "TWD", "TWD", "USD", "JPY", "JPY", "TWD", "SGD"]);
});

// ── 他的錢包 ──
const AT = new Date("2024-02-29T20:00:00");
const plan = (id: string, items: object[]) => saveCalendarWeekPlan({ ...loadCalendarWeekPlan("character", id, getWeekStartIso(AT)), ownerType: "character", ownerId: id, weekStart: getWeekStartIso(AT), items: items.map((item, i) => ({ id: `i${i}`, date: "2024-02-29", startTime: "09:00", endTime: "10:00", title: "採買", location: "", createdAt: "", updatedAt: "", ...item })) } as never);
const open = (balance = 100) => { const { id } = newChar(); own.setCharWalletEnabled(id, true); own.setCharWalletBalance(id, balance); return id; };
const has = (id: string) => own.loadCharWallet(id).balance;

test("他的錢包：等的時候改期、改內容、別處結清都不扣；8:00 也算；結清很多項也不重扣", async () => {
  for (const [change, want] of [[{ date: "2024-03-01" }, 100], [{ title: "看展" }, 100], [{ endTime: "11:00" }, 100], [{}, 90]] as const) {
    const id = open(); plan(id, [{}]); assert.equal(loadTodayItems(id, AT).length, 1);
    setModel(() => { plan(id, [change]); return "1|-10|採買"; }); await own.settleCharWalletSchedule(id, AT); assert.equal(has(id), want);
  }
  const short = open(); plan(short, [{ startTime: "8:00", endTime: "9:00" }]); setModel(() => "1|-10|早餐"); await own.settleCharWalletSchedule(short, AT); assert.equal(has(short), 90);
  const busy = open(); plan(busy, Array.from({ length: 81 }, () => ({}))); setModel(() => Array.from({ length: 12 }, (_, i) => `${i + 1}|-1|車`).join("\n"));
  for (let i = 0; i < 9; i += 1) await own.settleCharWalletSchedule(busy, new Date(AT.getTime() + i * 1_800_000 - 4 * 3_600_000));
  assert.equal(has(busy), 19); assert.equal(own.loadCharWallet(busy).settledItemIds.length, 81);
});

test("他的錢包：等的時候刪了角色，斷線也不把錢包寫回來；大到存不準的不記；標題不留半個表情", async () => {
  const id = open(); plan(id, [{}]); setModel(() => { saveCharacters([]); kvSet(own.CHAR_WALLET_KEY, "{}"); return { status: 500 }; });
  await own.settleCharWalletSchedule(id, AT); assert.equal(kvGet(own.CHAR_WALLET_KEY), "{}");
  const rich = open(); own.recordCharMoneyAction(rich, "accept_transfer", { amount: 1e307 }); assert.equal(has(rich), 100);
  own.recordCharMoney(rich, 1, `${"字".repeat(29)}🍎`); assert.ok((own.buildWalletPromptLine(rich) as string & { isWellFormed(): boolean }).isWellFormed()); assert.equal(has(rich), 101);
});

test("他的錢包欄位：換人不帶走打到一半的、進帳不蓋掉、清空和進位後顯示真的存著的、選字不送", () => {
  const a = open(), listeners = new Set<() => void>(), b = `${a}b`;
  own.setCharWalletEnabled(b, true); own.setCharWalletBalance(b, 100);
  const ui = mountFile("components/chat/char-wallet-section.tsx", "CharWalletSection", { "@/lib/number-draft": numbers, "@/lib/char-wallet": own }, { window: { addEventListener: (_: string, fn: () => void) => listeners.add(fn), removeEventListener: (_: string, fn: () => void) => listeners.delete(fn) } });
  const field = (id = a) => ui.render({ characterId: id }).find(n => n.props.placeholder === "例如 30000")!.props, type = (value: string) => field().onChange({ target: { value } });
  field(); type("888"); field(b); field(b).onBlur(); assert.equal(has(b), 100); assert.equal(field(b).value, "100");
  field(); type("300"); own.recordCharMoney(a, 1, "收到"); for (const tell of listeners) tell(); assert.equal(field().value, "300"); field().onBlur(); assert.deepEqual([has(a), field().value], [300, "300"]);
  type(""); field().onBlur(); assert.deepEqual([has(a), field().value], [300, "300"]);
  type("300.001"); field().onBlur(); assert.equal(field().value, "300");
  type("糟"); field().onBlur(); assert.equal(field().value, "糟"); assert.ok(ui.render({ characterId: a }).some(n => n.props.desc === numbers.MONEY_HINT));
  type("３"); let blurred = 0; const key = (isComposing: boolean) => field().onKeyDown({ key: "Enter", nativeEvent: { isComposing }, target: { blur: () => { blurred += 1; } } });
  key(true); assert.equal(blurred, 0); key(false); assert.equal(blurred, 1);
});

test("支付碼複製不了會說", async () => {
  const card = mountFile("components/chat/scan-pay-card.tsx", "ScanPayCard", { qrcode: { default: { toDataURL: async () => "qr" } } }, { navigator: { clipboard: { writeText: async () => { throw new Error("denied"); } } } });
  const draw = (url = "weixin://qa") => card.render({ url }); draw();
  await draw().find(n => n.type === "button")!.props.onClick(); assert.ok(draw().some(n => n.props.role === "alert")); assert.ok(!draw("weixin://另一個").some(n => n.props.role === "alert"));
});

test("聊天室：群裡同名的別人說收下，不會收走指名給另一位的；本人改了名照收", () => {
  const ROOM = "components/chat/chat-room.tsx", { sid } = newChar(), notices: unknown[] = [];
  const members = [{ id: "a", name: "小滿" }, { id: "b", name: "小滿" }, { id: "c", name: "小禾" }];
  const act = localFn(ROOM, "handleGroupMoneyAction", { ...money, messages: [], session: { id: sid, isGroup: true }, groupCharacters: members, groupExtrasOf: () => [], moneySenderOf: () => "對方", moneyEligibleCount: () => 3, setMessages() {}, pushGroupMoneyNotice: (...args: unknown[]) => notices.push(args[2]) });
  const says = (id: string, name: string, claimer: string) => act("transfer", true, claimer, localFn(ROOM, "claimerIdOf", { r: { characterId: id, characterName: name }, groupCharacters: members })(claimer), undefined, loadChatMessages(sid));
  const t = send(sid, "transfer", { recipientId: "a", recipientName: "小滿" });
  says("b", "小滿", "小滿"); says("c", "小禾", "小滿"); says("c", "小禾", "小禾"); assert.deepEqual([now(t).mediaData!.status, notices], ["pending", []]);
  const extra = send(sid, "transfer"); says("npc_1", "路人", "路人"); says("c", "小禾", "不在群裡的人"); assert.equal(now(extra).mediaData!.status, "pending", "路人和不在群裡的名字不能收");
  says("a", "改了名", "改了名"); assert.deepEqual([now(t).mediaData!.status, notices], ["received", ["改了名"]]);
});

// ── 查錯高項 WY01、02、06 ──
/** 把聊天紀錄匯出，再匯入到另一間：真的會多出帶著同一筆扣款的複本 */
async function copyInto(from: string) {
  const { id, sid } = newChar(), room = (key: string) => ({ id: key, contactId: id, updatedAt: "", isPinned: false, unreadCount: 0 }) as never;
  const file = await createChatRecordExport(room(from), "周遠"); await importChatRecordFile(new File([file], "a.json"), room(sid));
  return loadChatMessages(sid);
}

test("匯入的複本：退款之後又過了三百多筆交易，也不會再退一次；另一筆扣款照退", async () => {
  const { sid } = newChar(); wallet.saveWalletState({ ...load(), balance: 100 });
  const first = send(sid, "transfer", { walletTransactionId: "same" }); const [copy] = await copyInto(sid); assert.equal(copy.mediaData!.walletTransactionId, "same");
  money.settleTransfer(first, false); assert.equal(load().balance, 105);
  for (let i = 0; i < 320; i += 1) wallet.creditWalletBalance(1, "收款", "測試");
  assert.equal(load().transactions.length, 300); assert.ok(!load().transactions.some(item => item.relatedOrderId === "refund:same")); assert.equal(load().balance, 425);
  money.settleTransfer(copy, false); assert.equal(load().balance, 425); assert.equal(now(copy).mediaData!.status, "declined"); assert.ok(now(copy).mediaData!.walletRefundTransactionId);
  money.settleTransfer(send(sid, "transfer"), false); assert.equal(load().balance, 430);
});

test("代付：同一次請求的複本、同一張訂單的另一則只扣一次；不同的請求各扣各的", async () => {
  const { sid } = newChar(); wallet.saveWalletState({ ...load(), balance: 100 });
  await parseAndSaveResponse("[代付請求:5:奶茶/去冰/5/1]", sid, 0, undefined, loadChatMessages(sid), { silent: true });
  const asked = loadChatMessages(sid).find(m => m.mediaType === "payment_request")!; assert.ok(asked);
  const copy = (await copyInto(sid)).find(m => m.mediaType === "payment_request")!;
  const pay = (m: ChatMessage) => { const change = money.settlePaymentRequest(m, true, "小滿"); assert.ok(change && "data" in change); return now(m).mediaData!; };
  const paid = pay(asked); assert.equal(load().balance, 95); const again = pay(copy); assert.equal(load().balance, 95); assert.deepEqual([again.status, again.paymentWalletTransactionId], ["paid", paid.paymentWalletTransactionId]);
  const ask = (data: object) => pushChatMessage({ sessionId: sid, role: "assistant", content: "", mediaType: "payment_request", mediaData: { status: "pending", amount: 5, ...data } } as never);
  pay(ask({ shoppingOrderId: "o1" })); pay(ask({ shoppingOrderId: "o1" })); assert.equal(load().balance, 90); pay(ask({ shoppingOrderId: "o2" })); assert.equal(load().balance, 85);
  const at = "2026-01-01T00:00:00.000Z"; pay(ask({ paymentRequestedAt: at, paymentRequestItemsText: "奶茶" })); pay(ask({ paymentRequestedAt: at, paymentRequestItemsText: "蛋糕" })); assert.equal(load().balance, 75);
  pay(ask({})); pay(ask({})); assert.equal(load().balance, 65, "沒有記號的分不出來，照舊各扣一次");
});

test("他的錢包：等的時候改了地點或細節，舊估價不扣，下次照新的估；沒改的照扣", async () => {
  for (const change of [{ location: "家裡" }, { detail: "改領免費贈品" }]) {
    const id = open(), shop = { location: "百貨", detail: "購物" }; plan(id, [shop]);
    setModel(() => { plan(id, [{ ...shop, ...change }]); return "1|-10|採買"; }); await own.settleCharWalletSchedule(id, AT); assert.equal(has(id), 100); assert.deepEqual(own.loadCharWallet(id).settledItemIds, []);
    setModel(() => "1|0|沒花錢"); await own.settleCharWalletSchedule(id, new Date(AT.getTime() + 1_800_000)); assert.equal(own.loadCharWallet(id).settledItemIds.length, 1);
  }
  const same = open(); plan(same, [{ location: "百貨", detail: "購物" }]); setModel(() => "1|-10|採買"); await own.settleCharWalletSchedule(same, AT); assert.equal(has(same), 90);
});

test("WY08 明細裡的金額看不懂：原文另存一份，之後存新的不會弄丟；看得懂的不另存", () => {
  for (const field of ["amount", "balanceAfter"]) {
    kvSet(UNREADABLE_SAVES_KEY, "{}"); raw({ transactions: [{ ...load().transactions[0], [field]: "8,8,8" }] }); wallet.saveWalletState(load()); assert.match(kept()!, /8,8,8/, field);
  }
  wallet.saveWalletState(wallet.createDefaultWalletState()); kvSet(UNREADABLE_SAVES_KEY, "{}"); raw({ transactions: [{ ...load().transactions[0], amount: "1,234.5" }] });
  assert.equal(load().transactions[0].amount, 1234.5); assert.equal(kept(), undefined);
});

test("WY07 行程收入會超過存得準的上限：那筆不記，餘額照舊；沒超過的照記", async () => {
  const full = open(); own.setCharWalletBalance(full, numbers.MONEY_MAX); plan(full, [{}]); setModel(() => "1|1|收入"); await own.settleCharWalletSchedule(full, AT); assert.equal(has(full), numbers.MONEY_MAX);
  const id = open(); plan(id, [{}]); setModel(() => "1|1|收入"); await own.settleCharWalletSchedule(id, AT); assert.equal(has(id), 101);
});
