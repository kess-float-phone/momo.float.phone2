// 文風選項（Amber 定稿）：每個 App、每個選項真的送出去的字跟定稿一字不差、各一份；給她看的說明不送；沒選過怎麼算。純字串，不打 API。
// fixtures/style-options.json 是從定稿檔直接抽出來的，要改字先問她。
import { newChar } from "./helpers/memory-kit";
import test, { afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as apps from "../../lib/app-styles";
import * as bridge from "../../lib/chat-offline-bridge";
import * as chat from "../../lib/chat-storage";
import * as dreams from "../../lib/dream-story";
import * as settings from "../../lib/settings-storage";
import * as story from "../../lib/story-storage";
import * as texts from "../../lib/style-texts";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { previewDreamPrompt } from "../../lib/dream-theatre";
import { previewDiaryEntryPromptPayload } from "../../lib/diary-entry-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { houseProse } from "../../lib/house-prose";
import { previewInterviewMagazinePromptPayload } from "../../lib/interview-magazine-engine";
import { kvSet } from "../../lib/kv-db";
import * as map from "../../lib/map-rpg-engine";
import { startStrategyGame } from "../../lib/strategy-book";
import { previewStoryPromptPayload } from "../../lib/story-engine";
import { previewVnPromptPayload } from "../../lib/vn-engine";

type Any = any;
const spec = JSON.parse(readFileSync(new URL("./fixtures/style-options.json", import.meta.url), "utf8")) as Record<string, Record<string, string>> & { 說明: Record<string, string[]> };
const times = (text: string, part: string) => text.split(part).length - 1;
const joined = (messages: Any[]) => messages.map(m => String(m.content)).join("\n\n");
const NOTES = Object.values(spec.說明).flat();
const noNotes = (text: string, what: string) => { for (const note of NOTES) assert.ok(!text.includes(note), `${what} 把說明送出去了：${note}`); };
const HALF = "內建文風的念頭";
const MIND = "- 念頭混在動作和對話裡，可以跳、可以好笑，", BANS = "- 禁止每隔幾句插一段心理分析。禁止接著反省或講道理，禁止拿過去的創傷解釋現在的反應。";
let id = "", other = "", sid = "", sent = "";
before(() => {
  ({ id, sid } = newChar({ name: "周遠", persona: "修船的人。話少。", personality: "嘴硬心軟。" })); other = `${id}b`;
  const him = loadCharacters().find(item => item.id === id)!; saveCharacters([him, { ...him, id: other, name: "林澄", persona: "開麵攤。" }]);
  settings.saveUserIdentities([{ id: "me", name: "小滿", gender: "女" } as Any]);
  settings.saveBindingConfig({ ...settings.loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me" } });
  globalThis.fetch = (async (_url: string, init: { body: string }) => { sent = joined(JSON.parse(init.body).messages); return new Response(JSON.stringify({ choices: [{ message: { content: "好" }, finish_reason: "stop" }] }), { status: 200 }); }) as never;
});
afterEach(() => { kvSet("ai_phone_story_scheme_repo_v1", ""); kvSet("float_app_styles_v1", "{}"); });

const talk = () => ["我走過去", "他收起傘。", ""].map((content, i) => ({ id: `t${i}`, sessionId: sid, role: i % 2 ? "assistant" : "user", content, status: "sent", createdAt: new Date(Date.now() - (9 - i) * 60_000).toISOString(), ...(i % 2 ? { senderCharacterId: id, senderName: "周遠" } : {}) })).filter(m => m.content) as Any[];
async function offline(style: string | undefined, group = false): Promise<string> {
  const base = { unreadCount: 0, isPinned: false, updatedAt: "", ...(style ? { offlineStyle: style } : {}) }, solo = { ...base, id: sid, contactId: id, isGroup: false }, room = { ...base, id: "g", contactId: "group:g", isGroup: true, groupName: "河堤小隊", participantIds: [id, other] };
  chat.saveChatSessions([solo, room] as Any);
  return group ? joined((await previewGroupPromptRequestSnapshot(room as Any, talk(), { appTags: ["group_chat", "offline"] } as Any)).messages as Any) : joined((await buildChatPromptMessages(solo as Any, talk(), { appTags: ["chat", "offline"], noLiveLocation: true } as Any)).llmMessages);
}
const NOVEL = "- **小說筆法**：";

test("線下、群聊線下：四種各送定稿的字一次；沒選過用預設；輕快不帶小說筆法；都是第三人稱", async () => {
  const want: Record<string, string> = { inner: spec.線下.內心, action: spec.線下.動作, brisk: spec.線下.輕快對白 };
  for (const group of [false, true]) {
    const main = (text: string) => (group ? text.replace("緊貼他的", "緊貼鏡頭跟著的主要角色的").replace("從他的表現", "從鏡頭跟著的主要角色的表現") : text);
    for (const style of [undefined, "plain", "inner", "action", "brisk"]) {
      const text = await offline(style, group), what = `${group ? "群聊" : "私聊"}・${style}`;
      for (const [key, line] of Object.entries(want)) assert.equal(times(text, main(line)), key === style ? 1 : 0, `${what} ${key}`);
      assert.equal(times(text, NOVEL), style === "brisk" ? 0 : 1, what);
      assert.match(text, /第三人稱敘事/); assert.match(text, /1000 字左右是起點，不是上限/, what); assert.equal(text.includes("切入點（換個角度寫"), style !== "brisk", what);
      if (group) assert.ok(text.includes("每個人只想得到自己知道的事"), what);
      assert.doesNotMatch(text, /\*心聲\*|側重/); noNotes(text, what);
    }
  }
  assert.equal(await offline(undefined), await offline("plain"));
  assert.deepEqual([bridge.normalizeOfflineStyle(undefined), bridge.normalizeOfflineStyle("inner"), bridge.normalizeOfflineStyle("壞掉")], ["plain", "inner", "plain"]);
  // 按過「加進去」的人：格式裡存著小說筆法那行，選輕快也不送；她改過的那行照送
  const optin = `我的線下格式\n${bridge.offlineOptinBlock("chat_offline_format")}`;
  const brisk = bridge.adaptOfflineFormatRules("chat_offline_format", optin, undefined, false, "brisk");
  assert.ok(brisk.startsWith("我的線下格式") && !brisk.includes(NOVEL) && brisk.includes(spec.線下.輕快對白));
  assert.ok(bridge.adaptOfflineFormatRules("chat_offline_format", optin.replace("禁止一步一步交代。", "禁止一步一步交代。我加的。"), undefined, false, "brisk").includes("我加的。"));
});

// 線下、劇情送出前把同一行的「禁止」收成一個（lib/prompt-fold.ts）
const SHORT_BANS = "- 禁止每隔幾句插一段心理分析、接著反省或講道理，或拿過去的創傷解釋現在的反應。";
test("選「動作」：線下、群聊、夢境、劇情都一樣，念頭那條只留禁止，也不提 *心聲*；其他選項整條照舊", async () => {
  const dream = (style: texts.DreamStyle) => joined(dreams.buildDreamStoryMessages({ name: "周遠", userName: "小滿", realWorld: "" } as Any, { ...dreams.newDreamStory(id, "下雨的碼頭", style), turns: [{ role: "char", text: "他推開門，走進雨裡。" }] } as Any, { kind: "continue" }));
  const books = await storyText("style-novel-action");
  for (const text of [await offline("action"), await offline("action", true), dream("action"), books, joined((await previewDreamPrompt(id, "action")).messages)]) {
    assert.ok(!text.includes(MIND), HALF); assert.equal(times(text, BANS) + times(text, SHORT_BANS), 1); assert.doesNotMatch(text, /\*心聲\*|、對白和念頭|話、行動和內心|也可以寫出他們的心思/);
  }
  for (const text of [await offline("plain"), await offline("inner"), await offline("brisk"), dream("inner"), dream("hazy"), await storyText("style-novel-inner"), await storyText(undefined)]) assert.ok(text.includes(MIND) && !text.includes(BANS) && !text.includes(SHORT_BANS));
  assert.ok((await storyText("style-novel-inner")).includes("- *心聲*：包裹"));
  // 只換叫他寫念頭的那幾句，其他一字不差
  for (const kind of ["story", "dream"] as const) assert.equal(houseProse(kind, [], { noThoughts: true }).replace("確認答案。角色只知道", "確認答案。要寫到別人的心思，就換到那個人的視角、另起一段，讓人看得出是誰的感受；角色只知道").replace("新的東西：變化、對白", "新的東西：變化、念頭、對白").replace(BANS, `${MIND}禁止每隔幾句插一段心理分析。念頭寫完就往下走，禁止接著反省或講道理，禁止拿過去的創傷解釋現在的反應。`), houseProse(kind));
});

test("選「動作」：叫他寫念頭、寫心理活動、換視角寫別人心思的那半句都不送，禁止照留", async () => {
  const dream = (kind: string) => joined(dreams.buildDreamStoryMessages({ name: "周遠", userName: "小滿", realWorld: "" } as Any, { ...dreams.newDreamStory(id, "", "action"), turns: [{ role: "char", text: "他推開門。" }] } as Any, { kind } as Any));
  const invites = /心理活動|變化、念頭、對白|要寫到別人的心思|小動作或念頭/;
  for (const text of [await offline("action"), await offline("action", true), dream("continue"), dream("wake"), joined((await previewDreamPrompt(id, "action")).messages), await storyText("style-novel-action")]) {
    assert.doesNotMatch(text, invites); assert.match(text, /禁止旁白替他確認答案/); assert.match(text, /禁止知道別人沒說出口的心思/);
  }
  for (const text of [await offline("plain"), await storyText("style-novel-inner")]) assert.match(text, /要寫到別人的心思/);
  assert.match(await storyText("style-novel"), /要不要寫心理活動照所選的文風/);
});

test("選「輕快」：對白不限句數，不叫他寫場景湊篇幅，關掉內建文風也一樣；其他寫法句數照舊", async () => {
  const check = async () => {
    for (const group of [false, true]) {
      const text = await offline("brisk", group); assert.doesNotMatch(text, /4–7 句|比規定的少|多寫此刻場景裡的細節|多寫這個場景才有的細節/); assert.match(text, /不限句數/); assert.match(text, /對白可以少，[^\n]*禁止為了湊句數逼他開口/);
      for (const style of ["plain", "inner", "action"]) { const other = await offline(style, group); assert.match(other, /每一千字約 4–7 句/); assert.doesNotMatch(other, /不限句數/); }
    }
    const daily = await storyText("style-daily"); assert.doesNotMatch(daily, /比規定的少|眼前場景的細節|多寫此刻場景裡的細節/); assert.match(daily, /禁止為了湊句數逼他開口/);
    assert.match(await storyText("style-novel"), /眼前場景的細節/);
  };
  await check(); const was = chat.loadChatAppSettings(); chat.saveChatAppSettings({ ...was, houseProse: false }); try { await check(); } finally { chat.saveChatAppSettings({ ...was, houseProse: true }); }
});

test("夢境：三種各送一次、只在最後一則，佔全文一半只講一次；知道是夢、以為是真的都搭得起來", async () => {
  const want: Record<texts.DreamStyle, string> = { inner: spec.夢境.內心, action: spec.夢境.動作, hazy: spec.夢境.迷離跳躍 };
  for (const style of texts.DREAM_STYLES) {
    for (const aware of [false, true]) for (const step of [{ kind: "start" }, { kind: "continue" }] as const) {
      const messages = dreams.buildDreamStoryMessages({ name: "周遠", userName: "小滿", realWorld: "" } as Any, { ...dreams.newDreamStory(id, "", style, aware), turns: step.kind === "start" ? [] : [{ role: "char", text: "他推開門。" }] } as Any, step), text = joined(messages);
      for (const [key, line] of Object.entries(want)) assert.equal(times(text, line), key === style ? 1 : 0, `${style} ${key}`);
      assert.ok(String(messages.at(-1)!.content).includes(want[style])); assert.ok(times(text, "一半") <= (style === "inner" ? 1 : 0) + times(houseProse("dream"), "一半"), style); assert.doesNotMatch(text, /側重/); noNotes(text, style);
    }
    // 迷離也要守夢境原本的規矩：跳場景要接得上，禁止沒有交代就跳（一條都沒放寬）
    if (style === "hazy") { const text = joined(dreams.buildDreamStoryMessages({ name: "周遠", userName: "小滿", realWorld: "" } as Any, { ...dreams.newDreamStory(id, "", style), direction: "absurd", oddness: "wild", turns: [{ role: "char", text: "他推開門。" }] } as Any, { kind: "continue" })); assert.match(text, /寫出兩人怎麼過去的/); assert.match(text, /禁止沒有交代就跳到別的時間地點/); assert.doesNotMatch(text, /沒有預告/); }
    const peek = joined((await previewDreamPrompt(id, style)).messages);
    for (const [key, line] of Object.entries(want)) assert.equal(times(peek, line), key === style ? 1 : 0, `偷看 ${style} ${key}`);
    noNotes(peek, style);
    const wake = joined(dreams.buildDreamStoryMessages({ name: "周遠", userName: "小滿", realWorld: "" } as Any, { ...dreams.newDreamStory(id, "", style), turns: [{ role: "char", text: "他推開門。" }] } as Any, { kind: "wake" }));
    assert.equal(times(wake, style === "inner" ? want.inner : spec.線下.動作), style === "hazy" ? 0 : 1); assert.ok(!wake.includes(want.hazy));
  }
  assert.deepEqual([texts.normalizeDreamStyle(undefined), texts.normalizeDreamStyle("plain"), texts.normalizeDreamStyle("hazy")], ["inner", "inner", "hazy"]);
});

const BASE = "細膩優美、像小說：光影、聲音、溫度、場景裡的物件和角色的動作、神情、對白交織著寫；挑一兩個最打動人的瞬間放慢，給光線、力道、溫度或聲音一個特寫；其他動作讓人看得懂就好，禁止一步一步交代。";
async function storyText(schemeId: string | undefined): Promise<string> {
  const session = story.createOrGetStorySession(id); story.updateStorySession(session.id, { settings: schemeId ? { activeProseStyleSchemeId: schemeId } : undefined } as Any);
  return joined((await previewStoryPromptPayload(id, talk().map(m => ({ id: m.id, sessionId: session.id, role: m.role, rawContent: m.content, createdAt: m.createdAt })) as Any)).messages);
}
test("劇情：每套方案送定稿的字；沒選過用預設；自然文風沒動；說明不送", async () => {
  const want: Record<string, string> = { "style-novel": BASE, "style-novel-inner": BASE + spec.線下.內心, "style-novel-action": BASE + spec.線下.動作, "style-delicate": spec.劇情.細膩慢熱, "style-cinema": spec.劇情.電影感, "style-daily": spec.劇情.輕快, "style-natural": "自然、連貫地推進場景，動作與對白比例均衡，不替使用者決定心理和行動。" };
  for (const [key, line] of Object.entries(want)) { const text = await storyText(key), sentLine = /正文文風方案【[^】]*】（[^）]*）：(.*)/.exec(text)![1]; assert.equal(sentLine, line, key); noNotes(text, key); }
  assert.match(await storyText(undefined), /正文文風方案【預設】/); assert.equal(await storyText(undefined), await storyText("style-novel"));
  assert.deepEqual(story.STORY_DEFAULT_PROSE_STYLE_SCHEMES.map(item => story.storyProseShown(item).label), ["預設", "小說內心", "小說動作", "慢熱", "電影感", "輕快"]);
});

const OLD_BASE_INNER = `${BASE}側重內心：貼近角色寫，寫他心裡真的冒出來的念頭（可以用 *心聲*），用他自己的想法和口氣，禁止旁白替他解釋是什麼情緒；跟動作、場景交錯，不要整段停在獨白裡；動作和神情照常寫，只是比重少一些。`;
test("劇情存著的倉庫：整段是舊出廠的才換新，補一次預設放最前面，刪掉不再補；她改過、自己寫的一字不動", async () => {
  const mine = { id: "own", name: "我的", prompt: "短句。" }, edited = { id: "style-delicate", name: "慢慢來", prompt: "一場只推進一點點，我自己改過。" };
  kvSet("float_story_plain_scheme_added_v1", ""); kvSet("ai_phone_story_novel_schemes_added_v1", "1"); kvSet("float_story_daily_scheme_added_v1", "1");
  kvSet("ai_phone_story_scheme_repo_v1", JSON.stringify({ proseStyleSchemes: [mine, { id: "style-novel-inner", name: "小說・內心", prompt: OLD_BASE_INNER }, edited, { id: "style-daily", name: "輕鬆日常", prompt: "寫生活裡的小事、鬥嘴和細節，對白多、節奏快，好笑從各人的個性來。禁止硬塞衝突或沉重的過去。" }] }));
  const repo = story.loadStorySchemeRepository();
  assert.deepEqual(repo.proseStyleSchemes.map(item => item.name), ["預設", "我的", "小說・內心", "慢慢來", "輕快"]);
  assert.match(await storyText(undefined), /正文文風方案【預設】/); assert.match(await storyText("own"), /正文文風方案【我的】（[^）]*）：短句。/); assert.match(await storyText("style-delicate"), /：一場只推進一點點，我自己改過。/);
  assert.ok((await storyText("style-novel-inner")).includes(BASE + spec.線下.內心)); assert.ok((await storyText("style-daily")).includes(spec.劇情.輕快));
  assert.deepEqual([story.storyProseShown(repo.proseStyleSchemes[3]), story.storyProseShown(repo.proseStyleSchemes[4]).note], [{ label: "慢慢來", note: "" }, spec.說明.劇情[2]]);
  story.saveStorySchemeRepository({ ...repo, proseStyleSchemes: repo.proseStyleSchemes.slice(1) }); assert.equal(story.loadStorySchemeRepository().proseStyleSchemes[0].id, "own");
  // 自己的字後面接著舊出廠那句的：是她改過的，內容照上線時那樣，不換成新的
  assert.equal(story.upgradeStoryProsePrompt(`我加的。${OLD_BASE_INNER}`), `我加的。${OLD_BASE_INNER}`);
});

test("攻略本、漫卷、冒險、手記、在場：每個選項送定稿的字一次；代號沒變；說明跟定稿一樣、不送", async () => {
  const api = settings.loadApiConfigs()[0];
  const run: Record<apps.StyleApp, (style: string) => Promise<string>> = {
    strategy: async style => { sent = ""; await startStrategyGame({ characterId: id, mode: "novel", totalRounds: 5, style }).catch(() => null); return sent; },
    vn: async style => { apps.saveAppStyle("vn", id, style); return joined((await previewVnPromptPayload(id, [])).messages); },
    adventure: async style => { sent = ""; await map.dmScene({ worldLore: "老村", currentLocation: "磨坊", eventType: "talk", eventBrief: "", companionNames: [], recentJournal: [], keyChoices: [], gameTime: "清晨", playerName: "小滿", style } as Any, api).catch(() => null); return sent; },
    diary: async style => { apps.saveAppStyle("diary", id, style); return joined((await previewDiaryEntryPromptPayload(id, [])).messages); },
    interview: async style => { apps.saveAppStyle("interview", id, style); return joined((await previewInterviewMagazinePromptPayload({ theme: "雨天", characterIds: [id], mode: "host", transcript: [] })).messages); },
  };
  const notes: Record<apps.StyleApp, string> = { strategy: "攻略本", vn: "漫卷", adventure: "冒險", diary: "手記", interview: "在場" };
  assert.deepEqual(Object.values(apps.APP_STYLES).map(app => app.styles.map(style => style.id).join()), ["tension,sweet,ache", "talk,inner,mood", "tight,funny,explore", "jot,earnest", "casual,deep"]);
  for (const app of Object.keys(run) as apps.StyleApp[]) {
    const { styles } = apps.APP_STYLES[app];
    assert.deepEqual(Object.fromEntries(styles.map(style => [style.name, style.prompt])), spec[app]); assert.deepEqual(styles.map(style => style.note), spec.說明[notes[app]]);
    for (const style of styles) {
      const text = await run[app](style.id);
      for (const one of styles) assert.equal(times(text, `【寫法：${one.name}】${one.prompt}`), one === style ? 1 : 0, `${app} ${style.name}`);
      assert.equal(times(text, apps.APP_STYLES[app].keep), 1); noNotes(text, `${app} ${style.name}`);
    }
  }
  assert.deepEqual([bridge.OFFLINE_STYLES.map(key => bridge.OFFLINE_STYLE_NOTES[key]), texts.DREAM_STYLES.map(key => texts.DREAM_STYLE_NOTES[key])], [spec.說明["線下、群聊線下"], spec.說明.夢境]);
});
