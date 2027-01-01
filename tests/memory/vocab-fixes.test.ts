// 背單字查錯 VB01～VB36：貼上看不懂的行留著、兩頁不互蓋、讀不到不存、多出來的舊字不截掉、日子照答題那一刻、刪掉的角色不重建私聊。
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { setClock } from "./helpers/clock";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as vocab from "../../lib/vocab";
import * as speech from "../../lib/vocab-speech";
import * as gone from "../../lib/gone";
import * as kv from "../../lib/kv-db";
import { UNREADABLE_SAVES_KEY } from "../../lib/keep-unreadable";
import { cleanupDeletedCharacter } from "../../lib/character-delete";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadChatMessages, loadChatSessions, saveChatSessions } from "../../lib/chat-storage";
import { localDateString } from "../../lib/future-letters";
import { collectPeekSummaries } from "../../lib/peek-phone";
import { mountFile } from "./helpers/mount-file";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("畫面開著跨過午夜");

const at = (time: string) => setClock(Date.parse(time));
let id = "", sid = "";
beforeEach(() => { at("2024-02-29T12:00:00+08:00"); ({ id, sid } = newChar()); kv.kvRemove(vocab.VOCAB_KEY); setModel(() => "今天好棒。"); });
const settle = () => new Promise(resolve => setTimeout(resolve, 10));
const word = (name: string, over: object = {}) => ({ ...vocab.newWord(name, `${name}的意思`), id: `id_${name}`, ...over });
const saved = () => (JSON.parse(kv.kvGet(vocab.VOCAB_KEY) ?? "[]") as vocab.VocabWord[]).map(w => w?.word);

function page(over: object = {}) {
  const win = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: true }), setTimeout, clearTimeout });
  const doc = Object.assign(new EventTarget(), { querySelector: () => null, hidden: false });
  const app = mountFile("components/vocab/vocab-app.tsx", "VocabApp", {
    "@/lib/vocab": { ...vocab, ...over }, "@/lib/vocab-speech": speech, "@/lib/gone": gone, "@/lib/kv-db": kv, "@/lib/character-storage": { loadCharacters }, "@/lib/future-letters": { localDateString },
    "@/lib/character-view": { visibleCharacters: (_: string, list: unknown[]) => list }, "@/lib/recent-character": { pickDefaultCharacterId: (list: { id: string }[]) => list[0]?.id ?? "" },
  }, { window: win, document: doc });
  type El = { type: unknown; props: Record<string, any> };
  const walk = (x: any): El[] => Array.isArray(x) ? x.flatMap(walk) : x?.props ? [x, ...walk(x.props.children), ...walk(x.props.rightAction), ...walk(x.props.footer), ...walk(x.props.mark), ...walk(x.props.speaker)] : [];
  const all = () => { app.render(); return walk(app.render()[0]); };
  const find = (label: string) => all().find(n => n.type === "button" && (n.props["aria-label"] === label || [n.props.children].flat().includes(label)))?.props;
  const press = (label: string) => { const b = find(label); assert.ok(b && !b.disabled, `找不到 ${label}`); b.onClick(); };
  const inputs = () => all().filter(n => n.type === "input"), box = () => all().find(n => n.type === "textarea")!.props;
  all();
  return {
    all, find, press, box, doc, win,
    cls: (name: string) => all().find(n => n.props.className === name)?.props,
    notice: () => all().find(n => n.props.className === "vb-small vb-notice")!.props.children as string,
    one(name: string, meaning = "義") { press("加單字"); inputs()[0].props.onChange({ target: { value: name } }); inputs()[1].props.onChange({ target: { value: meaning } }); press("加進來"); },
    paste(text: string) { press("更多"); press("一次貼很多"); box().onChange({ target: { value: text } }); press("全部加入"); },
    remove(name: string) { press("單字庫"); press(`刪除 ${name}`); press("確定刪？"); press("複習"); },
  };
}

test("一次貼很多：看不懂的行照原樣留在框裡並說明；改了內容就不再說舊的成功", () => {
  const ui = page();
  ui.paste("tree：樹\n沒有分隔的原文\n\ncat：\ndog - 狗");
  assert.deepEqual(saved(), ["tree", "dog"]); assert.equal(ui.box().value, "沒有分隔的原文\ncat：");
  assert.match(ui.notice(), /加了 2 個，2 行看不懂/);
  ui.box().onChange({ target: { value: "沒有翻譯" } }); assert.equal(ui.notice(), "看得懂 0 個");
  // 平常：全部看得懂就清空，不多說
  const plain = page(); plain.paste("sun：太陽\n\n"); assert.equal(plain.box().value, ""); assert.equal(plain.notice(), "加了 1 個");
});

test("滿了退回：照原本貼的那一行，再貼一次還是同一個字", () => {
  vocab.saveVocab(Array.from({ length: 5000 }, (_, i) => word(`w${i}`)) as vocab.VocabWord[]);
  const ui = page(); ui.paste("12:30\t十二點半\n看不懂");
  assert.equal(saved().length, 5000); assert.equal(ui.box().value, "12:30\t十二點半\n看不懂");
  assert.deepEqual(vocab.parseBulk(ui.box().value), [{ word: "12:30", meaning: "十二點半" }]);
});

test("兩個畫面：各加各的都在；一邊刪掉的，另一邊加書籤、答題都不會讓它回來", () => {
  const a = page(), b = page();
  a.one("cat"); b.one("dog"); assert.deepEqual(saved(), ["cat", "dog"]);
  vocab.saveVocab([word("rain") as vocab.VocabWord]);
  const c = page(), d = page(); c.remove("rain"); assert.deepEqual(saved(), []);
  d.press("加書籤 rain"); assert.deepEqual(saved(), []);
});

test("存檔讀不到：不存，原本的還在，讀得到之後照常", () => {
  const raw = JSON.stringify([word("old")]); let now: string | null = raw, broken = true;
  const lib = mountFile("lib/vocab.ts", "loadVocab", { "./kv-db": { registerKvMigration() {}, kvGet: () => { if (broken) throw new Error("讀取失敗"); return now; }, kvSet: (_: string, v: string) => { now = v; } }, "./future-letters": { localDateString }, "./calendar-utils": { isRealIsoDate: () => true }, "./keep-unreadable": { unreadableRows: () => [], keepUnreadableSave() {} } }).out;
  assert.deepEqual(lib.loadVocab(), []); broken = false;
  assert.equal(lib.saveVocab([word("new")]), false); assert.equal(now, raw);
  const list = lib.loadVocab(); assert.equal(lib.saveVocab([...list, word("new")]), true); assert.equal(JSON.parse(now!).length, 2);
});

test("舊資料：超過上限的一個都不截；讀不懂的幾筆和整份壞掉的原文都留著", () => {
  const many = Array.from({ length: 5001 }, (_, i) => word(`w${i}`)); kv.kvSet(vocab.VOCAB_KEY, JSON.stringify(many));
  page().press("加書籤 w0"); assert.equal(saved().length, 5001); assert.equal(vocab.loadVocab()[0].mark, true);
  kv.kvSet(vocab.VOCAB_KEY, JSON.stringify([word("a"), { word: 3, note: "x" }]));
  page().press("記住了"); assert.deepEqual(JSON.parse(kv.kvGet(vocab.VOCAB_KEY)!)[1], { word: 3, note: "x" });
  kv.kvSet(vocab.VOCAB_KEY, "{壞掉"); page().one("b"); assert.deepEqual(saved(), ["b"]);
  assert.ok(Object.values(JSON.parse(kv.kvGet(UNREADABLE_SAVES_KEY)!)).includes("{壞掉"));
});

test("音標黏在單字後面也認得；很長的一筆打得開；只有零寬字的不加，表情和一般字照加", () => {
  assert.deepEqual(vocab.parseBulk("green/gri:n/：綠色"), [{ word: "green/gri:n/", meaning: "綠色" }]);
  assert.deepEqual(vocab.parseBulk("either/or: 兩者之一\nkm/h：時速"), [{ word: "either/or", meaning: "兩者之一" }, { word: "km/h", meaning: "時速" }]);
  const ui = page(); ui.one(" \u200B "); assert.deepEqual(saved(), []); assert.match(ui.notice(), /看不見的字/);
  const ok = page(); ok.one("👨‍👩‍👧"); assert.deepEqual(saved(), ["👨‍👩‍👧"]);
  vocab.saveVocab([word("a ".repeat(200_000).trim()) as vocab.VocabWord]); assert.doesNotThrow(() => page().all());
});

test("畫面開著跨過午夜：間隔照答題的那一天算", () => {
  vocab.saveVocab([word("a"), word("b")] as vocab.VocabWord[]);
  const ui = page(), again = ui.find("再練一次")!; at("2024-03-01T00:01:00+08:00"); again.onClick();
  assert.equal(vocab.loadVocab()[0].due, "2024-03-02"); assert.equal(vocab.loadVocab()[0].wrongAt, "2024-03-01");
  ui.press("記住了"); assert.equal(vocab.loadVocab()[1].due, "2024-03-03");
});

test("翻到背面後刪掉那張：下一張是正面；刪的是最後沒答的，照答過的收尾一次", async () => {
  vocab.saveVocab(["a", "b", "c"].map(name => word(name)) as vocab.VocabWord[]);
  const ui = page(); ui.press("記住了"); ui.cls("vb-flip")!.onClick(); assert.match(ui.cls("vb-flip")!["aria-label"], /b的意思/);
  ui.remove("b"); assert.equal(ui.cls("vb-flip")!["aria-label"], "c，看意思"); assert.equal(calls.length, 0);
  ui.remove("c"); await settle(); assert.equal(calls.length, 1); assert.ok(ui.find("看單字庫"));
  assert.match(loadChatMessages(sid).at(-1)!.content, /一起複習了 1 個單字/);
});

test("角色刪掉了：不問、不重建私聊；等的時候刪的也一樣；還在的照常記一次", async () => {
  const kept = loadCharacters()[0]; let answer!: (text: string) => void;
  assert.equal(await vocab.sayVocabCheer(id, 3, 1), "今天好棒。"); assert.match(loadChatMessages(sid).at(-1)!.content, /複習了 3 個/);
  vocab.saveVocab([word("a")] as vocab.VocabWord[]);
  const ui = page(); setModel(() => new Promise(resolve => { answer = resolve; }));
  const waiting = vocab.sayVocabCheer(id, 1, 0); await settle();
  await cleanupDeletedCharacter(kept, false, { cleanup: async () => saveChatSessions([]) } as never); saveCharacters([]);
  answer("晚到的話"); assert.notEqual(await waiting, "晚到的話"); assert.ok(!loadChatSessions().some(s => s.contactId === id));
  calls.length = 0; ui.press("記住了"); await settle(); await vocab.sayVocabCheer(id, 1, 0);
  assert.equal(calls.length, 0); assert.ok(!loadChatSessions().some(s => s.contactId === id));
});

test("鼓勵的話：半句、內心不拿來用；說完的一句和第一行照用", async () => {
  setModel(() => ({ truncated: "我想先幫你把" })); assert.notEqual(await vocab.sayVocabCheer(id, 1, 0), "我想先幫你把");
  setModel(() => ({ truncated: "很棒。\n再來我" })); assert.equal(await vocab.sayVocabCheer(id, 1, 0), "很棒。");
  setModel(() => "[內心]不要說出來[/內心]\n今天好棒"); assert.equal(await vocab.sayVocabCheer(id, 1, 0), "今天好棒");
});

test("喇叭唸不出來會說一聲；自己停掉、唸完的不說", () => {
  const said: any[] = [], heard: boolean[] = [];
  const button = mountFile("components/vocab/vocab-app.tsx", "SpeakButton", {}, { window: { speechSynthesis: { speak: (x: unknown) => said.push(x), cancel() {} } }, document: new EventTarget(), SpeechSynthesisUtterance: class {} });
  const press = () => { button.render({ text: "rain", voice: { lang: "en-US" }, off: false, onFail: (failed: boolean) => heard.push(failed) })[0].props.onClick(); return said.at(-1); };
  press().onerror({ error: "synthesis-failed" }); assert.deepEqual(heard, [false, true]);
  press().onerror({ error: "interrupted" }); press().onend(); assert.deepEqual(heard, [false, true, false, false]);
});

test("他看手機的摘要：待複習照指定的那天算", () => {
  vocab.saveVocab([word("a")] as vocab.VocabWord[]);
  assert.match(collectPeekSummaries(["vocab"], new Date("2024-02-28T12:00:00+08:00")).vocab!, /待複習 0 個/);
  assert.match(collectPeekSummaries(["vocab"]).vocab!, /待複習 1 個/);
});

test("VZ01、VZ04 兩頁同時開：別頁刪掉的、今天答過的那題跳過，不升兩格、不算做完一題；平常的照升", async () => {
  vocab.saveVocab([word("cat")] as vocab.VocabWord[]); let sent = 0; setModel(() => { sent += 1; return "好"; });
  const one = page(), two = page(), late = page(); one.press("記住了"); two.press("記住了");
  const box = () => vocab.loadVocab().map(w => w.box); assert.deepEqual(box(), [2]); await settle(); assert.equal(sent, 1, "只有真的答的那頁說一句");
  vocab.saveVocab([]); late.press("記住了"); await settle(); assert.deepEqual([saved(), sent], [[], 1]);
});

test("VZ02、VZ03 存檔沒讀到：答題和刪除都說一聲，字和題目還在", () => {
  vocab.saveVocab([word("cat")] as vocab.VocabWord[]);
  const ui = page({ saveVocab: () => false }), said: string[] = []; ui.win.addEventListener("global-notice", e => said.push((e as CustomEvent).detail));
  ui.press("記住了"); assert.equal(said.length, 1); assert.match(said[0], /還沒存/); assert.ok(ui.find("記住了"));
  ui.remove("cat"); assert.equal(said.length, 2); assert.deepEqual(saved(), ["cat"]);
});

// ── 標「低」的（2026-12-29） ──
test("「 - 」後面的意思裡有冒號：不從冒號切；冒號在前的、平常的寫法照舊", () => {
  const one = (line: string) => vocab.parseBulk(line)[0];
  assert.deepEqual(one("noon - 中午 12:00"), { word: "noon", meaning: "中午 12:00" }); assert.deepEqual(one("note – 注意：重要"), { word: "note", meaning: "注意：重要" });
  assert.deepEqual(one("well-known：有名的"), { word: "well-known", meaning: "有名的" }); assert.deepEqual(one("take：拿 - 帶"), { word: "take", meaning: "拿 - 帶" }); assert.deepEqual(one("sun\t太陽 - 日"), { word: "sun", meaning: "太陽 - 日" });
});

test("從更多開單字分布：不留著剛才的書籤篩選；錯題本清空了不說沒有忘過", () => {
  vocab.saveVocab([word("cat", { mark: true }), word("dog")] as vocab.VocabWord[]); const ui = page(); ui.press("單字庫");
  ui.cls("vb-only")!.onClick(); assert.equal(ui.cls("vb-only")!["aria-pressed"], true); ui.press("複習"); ui.press("更多"); ui.press("單字分布"); assert.equal(ui.cls("vb-only")!["aria-pressed"], false);
  ui.press("錯題本"); assert.ok(ui.all().some(n => n.props.children === "現在沒有要再練的字"));
});
