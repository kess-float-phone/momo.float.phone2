// 在場：誰看得到、送出前重查、刪掉的角色、摘要和刊物的存法、引言署名。
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as iv from "../../lib/interview-magazine-engine";
import * as store from "../../lib/interview-magazine-storage";
import { loadInterviewMagazineProjectionEntries as read, recordInterviewMagazineProjectionEvent as record } from "../../lib/interview-magazine-memory";
import { findQuoteSpeaker } from "../../lib/interview-quote";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities, saveWorldBooks } from "../../lib/settings-storage";
import { loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";
import { CHARACTER_GONE_MESSAGE, markCharacterDeleting, unmarkCharacterDeleting } from "../../lib/gone";
import { UNREADABLE_SAVES_KEY } from "../../lib/keep-unreadable";
import { kvGet, kvSet } from "../../lib/kv-db";

const QUESTION = "平常幾點回家？", CHAT = "抽屜裡那條圍巾是我織的";
const ISSUES = "ai_phone_interview_magazine_issues_v1", DRAFTS = "ai_phone_interview_magazine_drafts_v1";
let id = "", other = "", sid = "", sent: string[] = [];
let reply: () => string | { truncated: string } = () => "八點左右。";

const entry = (uid: string, over: object) => ({ uid, key: "", keysecondary: "", comment: "", use_regex: false, disable: false, constant: true, position: 1, depth: 4, probability: 100, useProbability: true, role: 0, insertion_order: 100, preventRecursion: false, ...over });
const host = (content: string) => iv.makeInterviewMessage("host", content, { kind: "question" });
const guest = (content: string, who = id, speakerName = "小明") => iv.makeInterviewMessage("character", content, { kind: "answer", speakerCharacterId: who, speakerName });
const user = (content: string) => iv.makeInterviewMessage("user", content, { kind: "answer" });
const both = () => ({ characterIds: [id, other], theme: "歸途", userIdentityId: "u1" });
const answer = (over: object = {}) => iv.generateCharacterInterviewAnswer({ ...both(), characterId: id, question: QUESTION, round: 1, transcript: [], ...over });
const open = () => iv.generateHostOpening("歸途", [id, other], "u1");
const compose = (transcript = [host(QUESTION), guest("八點左右。")], over: object = {}) => iv.composeInterviewArticle({ ...both(), transcript, issueNumber: 1, ...over });
const preview = async (over: object = {}) => JSON.stringify((await iv.previewInterviewMagazinePromptPayload({ ...both(), mode: "answer", question: QUESTION, ...over })).messages);
const article = (over: object = {}) => JSON.stringify({ title: "回家的路", subtitle: "", body: ["門前有兩棵樹。"], pullQuote: "", qa: [], memorySummary: "", ...over });
const last = () => sent.at(-1) ?? "";

beforeEach(() => {
  ({ id, sid } = newChar({ name: "小明", persona: "{{char}}常幫{{user}}修傘。" }));
  other = `${id}b`;
  const first = loadCharacters().find(item => item.id === id)!;
  saveCharacters([first, { ...first, id: other, name: "乙", persona: "種茄子。" }]);
  saveUserIdentities([{ id: "u1", name: "小滿", gender: "女" } as never]);
  saveWorldBooks([{ id: "wb", name: "設定集", entries: [
    entry("a", { content: "{{char}}和{{user}}住在河邊" }), entry("b", { content: "只給私聊的事", scenes: ["private"] }), entry("c", { content: "只給整理的事", scenes: ["memory"] }),
    entry("d", { content: "黃茶杯在窗邊", key: "檸檬茶", constant: false, scanDepth: 1 }),
  ] }] as never);
  const binding = loadBindingConfig(); binding.globalDefaults = { ...binding.globalDefaults, userIdentityId: "u1", worldBookIds: ["wb"] }; saveBindingConfig(binding);
  kvSet(ISSUES, "[]"); kvSet(DRAFTS, "[]");
  reply = () => "八點左右。"; sent = [];
  setModel(() => reply());
});
const real = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => { sent.push(JSON.parse(init.body).messages.map((m: { content: string }) => m.content).join("\n")); return (real as never as (u: string, i: unknown) => Promise<Response>)(url, init); }) as never;

test("主持人、編輯、嘉賓：只看得到同一個場合的世界書，名字都換好", async () => {
  const check = (place: string) => {
    assert.ok(last().includes("小明和小滿住在河邊"), `${place}：平常的條目照舊`);
    assert.ok(last().includes("小明常幫小滿修傘。"), `${place}：人設的名字`);
    assert.doesNotMatch(last(), /只給私聊的事|只給整理的事/, place);
  };
  await answer(); check("嘉賓");
  reply = () => '{"question":"去哪裡？","targetGuest":"小明"}'; await open(); check("主持人");
  reply = () => article(); await compose(); check("編輯");
});

test("世界書只看最近一則：舊的回答不會觸發，最近的會", async () => {
  await answer({ transcript: [guest("喝檸檬茶"), user("嗯"), host(QUESTION)] });
  assert.doesNotMatch(last(), /黃茶杯/);
  await answer({ question: "檸檬茶好喝嗎？" });
  assert.match(last(), /黃茶杯/);
});

test("等記憶的時候撤回私聊、關掉私聊來源：送出去的就沒有；沒動的照帶", async () => {
  const say = () => pushChatMessage({ sessionId: sid, role: "user", content: CHAT } as never)!;
  const kept = say();
  await answer(); assert.ok(last().includes(CHAT));
  let going = answer(); await Promise.resolve(); retractChatMessage(kept.id); await going;
  assert.ok(!last().includes(CHAT));
  say(); going = answer(); await Promise.resolve();
  const config = loadMemoryConfig();
  saveMemoryConfig({ ...config, shortTermAllowedSources: { ...config.shortTermAllowedSources, chat: false } });
  await going; saveMemoryConfig(config);
  assert.ok(!last().includes(CHAT));
  assert.equal(calls.length, 3, "沒有多打");
});

test("嘉賓預覽：近況、核心記憶、第幾輪都跟送出的一樣，想起的記憶也查，不打模型", async () => {
  pushChatMessage({ sessionId: sid, role: "user", content: CHAT } as never);
  await put(id, `core-${id}`, "每週五去河堤慢跑", { type: "core" } as never);
  const transcript = [host("一"), guest("八點。"), user("我七點。")];
  const shown = await preview({ transcript });
  assert.equal(calls.length, 0);
  await answer({ transcript, round: 2, lastUserAnswer: "我七點。" });
  for (const text of [shown, last()]) { assert.ok(text.includes(CHAT)); assert.match(text, /每週五去河堤慢跑/); assert.match(text, /當前輪次：2/); }
  for (const text of [shown, last()]) assert.doesNotMatch(text, /預覽省略/);
});

test("等回覆時角色被刪：回答、提問、成刊都不交出結果；指定不在這一期的嘉賓不找人代答", async () => {
  const all = loadCharacters();
  const gone = (text: string) => { reply = () => { saveCharacters(all.filter(item => item.id !== id)); return text; }; };
  for (const [text, run] of [["八點。", answer], ['{"question":"去哪？"}', open], [article(), compose]] as const) {
    gone(text); await assert.rejects(run(), { message: CHARACTER_GONE_MESSAGE }); saveCharacters(all);
  }
  const before = calls.length;
  await assert.rejects(answer({ characterId: "不在這期" }), /重新選嘉賓/);
  assert.equal(calls.length, before);
  assert.equal(iv.loadInterviewContextForGuests([id], "刪掉的").userIdentity, null, "刪掉的身分不換成別份");
  assert.equal(iv.loadInterviewContextForGuests([id], "u1").userName, "小滿");
  reply = () => "八點左右。"; assert.equal(await answer({ userIdentityId: "刪掉的" }), "八點左右。");
  reply = () => article(); assert.equal((await compose(undefined, { userIdentityId: "刪掉的" })).article.title, "回家的路", "身分刪了的舊稿照樣錄得完、出得了刊");
  markCharacterDeleting(id);
  try { assert.equal((await compose()).article.title, "回家的路", "送出前就在刪的不擋"); } finally { unmarkCharacterDeleting(id); }
});

test("嘉賓替別人寫的台詞拿掉，自己的話和分段照舊", async () => {
  for (const line of ["小滿：我答應跟你回家。", "[小滿]: 我答應。", "主持人：下一題。", "乙：我也去。"]) {
    reply = () => `我還好。\n${line}`;
    assert.equal(await answer(), "我還好。", line);
  }
  reply = () => "小明：我還好。"; assert.equal(await answer(), "我還好。");
  reply = () => "小滿：我答應。"; await assert.rejects(answer(), /再試一次/);
  reply = () => "我想了一下。\n\n重點：我會先回家。"; assert.equal(await answer(), "我想了一下。\n\n重點：我會先回家。");
});

test("同場有別的嘉賓才多寫不要說出私聊", async () => {
  await answer(); assert.match(last(), /不要說出私聊的內容/);
  await answer({ characterIds: [id] }); assert.doesNotMatch(last(), /不要說出私聊的內容/);
});

test("空白、JSON、沒寫完的回覆：讀得出來就用，讀不出來請她重試", async () => {
  reply = () => '{"answer":"真的嗎"}'; assert.equal(await answer(), "真的嗎");
  for (const bad of ["```text\n```", '{"mood":"好"}']) { reply = () => bad; await assert.rejects(answer(), /再試一次/, bad); }
  for (const bad of ["<think>先擬題", '{"question":{"error":"失敗"}}']) { reply = () => bad; await assert.rejects(open(), /沒寫完整/, bad); }
  reply = () => article({ body: [{}] }); await assert.rejects(compose(), /沒有生成成功/);
  reply = () => ({ truncated: '{"body":["正文"],"qa":[{"q":"問","a":"答"}' }); await assert.rejects(compose(), /沒收完整/);
  reply = () => ({ truncated: article() }); assert.equal((await compose()).article.title, "回家的路");
});

test("成刊：壞掉的問答略過、題數不超過實錄、摘要不是文字就不記、表情不切半", async () => {
  const qa = [null, { q: "一", a: "甲" }, { q: "二", a: "乙" }];
  reply = () => article({ qa, memorySummary: { content: "摘要" }, title: "", body: [`${"花".repeat(419)}🌼`] });
  const out = (await compose([host("一？"), guest("甲")], { theme: `${"秋".repeat(9)}🍁` })).article;
  assert.deepEqual(out.qa, [{ q: "一", a: "甲" }]); assert.equal(out.memorySummary, "");
  assert.equal(out.title, "秋".repeat(9)); assert.equal(out.body[0], "花".repeat(419));
  assert.equal((await compose([])).article.qa.length, 0);
});

test("摘要把拒絕寫成答應：那一句不記；後來真的答應、別人答應、看不準的照留", async () => {
  const kept = "兩人聊了搬家的事。";
  const summary = async (text: string, lines: ReturnType<typeof guest>[]) => { reply = () => article({ memorySummary: text }); return (await compose([host("看房子嗎？"), ...lines])).article.memorySummary; };
  const lie = `${kept}小明答應了明天去看房子。`, no = guest("我不願意去看房子。");
  assert.equal(await summary(lie, [no]), kept);
  assert.equal(await summary(`${kept}{{user}}答應明天去看房子。`, [user("我不想去看房子。")]), kept);
  for (const lines of [[no, guest("好吧，我答應你。")], [no, guest("那我們明天去看房子。")], [no, guest("走，現在就去看。")], [guest("你不想去看房子嗎？")], [guest("不然我不去看電影了。")], [user("我不願意去看房子。")]]) assert.equal(await summary(lie, lines), lie);
  for (const text of [`${kept}小明沒有答應明天去看房子。`, `${kept}{{user}}希望小明答應明天去看房子。`, `${kept}小明不願意去看房子。`]) assert.equal(await summary(text, [no]), text);
});

test("問誰：先認編號，再認名字；同名照輪到的，短名不搶長名", async () => {
  const [a, b] = loadCharacters();
  const ask = async (first: string, second: string, out: object) => {
    saveCharacters([{ ...a, name: first }, { ...b, name: second }]); reply = () => JSON.stringify({ question: "去哪？", ...out });
    return (await iv.generateHostQuestion({ ...both(), target: "character", transcript: [guest("一", id, first), guest("二", other, second)], phase: "追問", fallbackTargetCharacterId: other })).targetCharacterId;
  };
  assert.equal(await ask("小明", "乙", { targetGuest: "小明" }), id);
  assert.equal(await ask(other, "乙", { targetCharacterId: other }), other);
  assert.equal(await ask("春", "小春", { targetGuest: "問小春本人" }), other);
  assert.doesNotMatch(last(), /（嘉賓 \d）/);
  assert.equal(await ask("小明", "小明", { targetGuest: "小明" }), other);
  assert.match(last(), /小明（嘉賓 1）：一\n小明（嘉賓 2）：二/);
  assert.equal(await ask("小明", "小明", { targetGuest: "小明（嘉賓 1）" }), id);
});

test("看實錄：同名的兩位分得出來，不同名的照舊用當時的名字", () => {
  const lines = [guest("一"), guest("二", other), user("三")];
  assert.equal(iv.formatInterviewTranscript(lines, "小明", "小滿", { [id]: "小明", [other]: "小明" }), "小明（嘉賓 1）：一\n小明（嘉賓 2）：二\n小滿：三");
  assert.equal(iv.formatInterviewTranscript(lines, "小明", "小滿", { [id]: "改過的名字", [other]: "乙" }), "小明：一\n小明：二\n小滿：三");
});

const note = (issueId: string, characterId: string, timestamp: string, summary = "聊到雨傘") => record({ issueId, issueNumber: 1, title: "刊", theme: "雨", characterIds: [characterId], characterNames: ["小明"], userName: "小滿", summary, timestamp });
const TW = "2025-01-01T00:01:00+08:00", LATER = "2024-12-31T23:30:00Z";

test("訪談記滿 120 筆：剛記的留著，拿掉最早的；不同時區照真正的時刻排", () => {
  for (let i = 0; i < 121; i += 1) note(`t${i}`, id, TW);
  assert.deepEqual([read(id).length, read(id)[0].issueId, read(id).at(-1)!.issueId], [120, "t1", "t120"]);
  note("later", id, LATER);
  assert.equal(read(id).at(-1)!.issueId, "later");
  note("old", id, "2020-01-01T00:00:00Z");
  assert.ok(!read(id).some(item => item.issueId === "old"), "比較早的照舊先拿掉");
});

test("很長的角色編號不會讀到別人的訪談；長摘要不切壞表情", () => {
  const long = "a".repeat(160);
  const saved = note("long", `${long}b`, TW, `${"春".repeat(1799)}🌸`)!;
  assert.equal(read(`${long}...`).length, 0); assert.equal(read(`${long}b`).length, 1);
  assert.doesNotMatch(saved.content, /[\ud800-\udfff]/u);
});

const issue = (key: string, createdAt = TW, over: object = {}) => ({ id: key, issueNumber: 1, theme: "雨", characterId: id, characterName: "小明", userName: "小滿", transcript: [], article: { title: "刊", subtitle: "", body: ["正文"], pullQuote: "", qa: [] }, createdAt, updatedAt: createdAt, ...over }) as never;
const draft = (key: string, at = TW) => ({ id: key, theme: "雨", characterIds: [id], characterNames: ["小明"], transcript: [], characterRounds: 0, status: "paused", createdAt: at, updatedAt: at }) as never;

test("讀不懂的刊物、草稿：再存、再刪別的都還在；整份壞掉先把原文另存", () => {
  kvSet(DRAFTS, '[{"id":"壞","theme":"原始內容"}]');
  store.saveInterviewDraft(draft("新")); store.deleteInterviewDraft("新");
  assert.match(kvGet(DRAFTS)!, /原始內容/); assert.equal(store.loadInterviewDrafts().length, 0);
  kvSet(ISSUES, '[{"title":"應留稿"');
  store.saveInterviewIssue(issue("新刊"));
  assert.match(kvGet(UNREADABLE_SAVES_KEY)!, /應留稿/);
  assert.deepEqual(store.loadInterviewIssues().map(item => item.id), ["新刊"]);
  store.saveInterviewIssue(issue("怪", TW, { article: "壞掉的正文" }));
  store.saveInterviewIssue(issue("舊", TW, { article: { body: "一段字" } }));
  assert.ok(store.loadInterviewIssues().some(item => item.id === "舊"), "正文是一整段字的舊刊照樣看得到");
  store.deleteInterviewIssue("新刊");
  assert.match(kvGet(ISSUES)!, /一段字/);
});

test("刊物和草稿照真正的時刻排；期號寫成文字也接得下去", () => {
  store.saveInterviewIssue(issue("早")); store.saveInterviewIssue(issue("晚", LATER, { issueNumber: "1,234" }));
  store.saveInterviewDraft(draft("早")); store.saveInterviewDraft(draft("晚", LATER));
  assert.equal(store.loadInterviewIssues()[0].id, "晚"); assert.equal(store.loadInterviewDrafts()[0].id, "晚");
  assert.equal(store.getNextInterviewIssueNumber(), 1235);
});

test("引言：意思被截反了、分不出是誰說的都不署名，原句照舊", () => {
  const by = (quote: string, ...said: string[]) => findQuoteSpeaker(quote, said.map((text, i) => guest(text, `g${i}`, ["小明", "乙"][i])));
  assert.equal(by("我願意", "我願意嗎？不，我不願意。"), "");
  assert.equal(by("願意去", "我不願意去"), ""); assert.equal(by("願意去", "我不太願意去"), "");
  assert.equal(by("不可以", "不，可以。"), ""); assert.equal(by("不知道", "不知道", "不知道"), "");
  for (const [quote, said] of [["我願意", "我願意。"], ["願意去", "我不願意吃，但願意去"], ["願意去", "我特別願意去"], ["我不願意", "我願意嗎？不，我不願意。"], ["不，可以", "不，可以。"], ["為什麼要走", "為什麼要走？"], ["鐘沒修好，不能收", "鐘沒修好，不能收。"], ["鐘沒修好不能收", "鐘沒修好，不能收。"]]) assert.equal(by(quote, said), "小明", quote);
});
