// 查錯報告標「低」的（私聊到角色這 13 組）和讀得出一定會發生的幾項。每項都含平常操作照舊
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadDiaryEntries } from "../../lib/diary-entry-storage";
import { localFn } from "./helpers/local-fn";
import { mountFile } from "./helpers/mount-file";
import * as chat from "../../lib/chat-storage";
import * as letters from "../../lib/future-letters";
import * as versions from "../../lib/reply-versions";
import * as wallet from "../../lib/wallet-storage";
import * as digits from "../../lib/number-draft";
import * as presets from "../../lib/builtin-preset";
import { specialDaysAhead, withdrawHisLetters } from "../../lib/his-letters";
import { nextDay, zonedDay } from "../../lib/letter-post";
import { saveCalendarWeekPlan } from "../../lib/calendar-storage";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { buildPersonaAnchor } from "../../lib/persona-anchor";
import { futureDaysIn } from "../../lib/date-anchors";
import { coolingPlans } from "../../lib/plan-cooldown";
import { readableDiaryBlocks } from "../../lib/diary-entry-utils";
import { parseQuizPick } from "../../lib/strategy-book";
import { isStoryAside, onlyTime } from "../../lib/story-file";
import { fixedLines } from "../../lib/story-continuity";
import { parseStoryResponse } from "../../lib/story-parser";
import * as story from "../../lib/story-storage";
import { assembleGroupPromptPayload, assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { kvRemove } from "../../lib/kv-db";

const nothing = () => { };

test("回話前的提醒：只有吵架時的口吻排在平常的後面；「只有對你才溫柔」照舊排前面", () => {
    const style = (personality: string) => { newChar({ personality, persona: "" }); return buildPersonaAnchor({ character: loadCharacters()[0], userName: "小滿", aiSelf: false }).split("\n").find(line => line.startsWith("說話方式：")) ?? ""; };
    const angry = style("只有吵架時才會對你說話很兇。平常說話溫柔。");
    assert.ok(angry.indexOf("溫柔") >= 0 && angry.indexOf("溫柔") < angry.indexOf("很兇"), angry);
    const soft = style("平常說話冷淡。只有對你說話時才會放軟。");
    assert.ok(soft.indexOf("放軟") < soft.indexOf("冷淡"), soft);
});

test("日期：2027-01-04 這種寫法讀得到；電話、過去的不算", () => {
    assert.deepEqual(futureDaysIn("2027-01-04 考試", "2026-12-29"), [{ word: "2027-01-04", day: "2027-01-04" }]);
    assert.deepEqual(futureDaysIn("打 0912-12-12 或 2027-01-04-5，2020-01-01 的事，2027-02-30", "2026-12-29"), []);
});

test("流水：舊帳編號自己叫「a#2」也分得開，沒重複的照原本的編號", () => {
    const keys = localFn("components/ledger/ledger-app.tsx", "rowKeys")(["a", "a", "a#2", "b"].map(id => ({ id })));
    assert.equal(new Set(keys).size, 4);
    assert.deepEqual([keys[0], keys[2], keys[3]], ["a", "a#2", "b"]);
});

test("錢包：寫著幾筆明細，就看得到幾筆", () => {
    const row = (i: number) => ({ id: `t${i}`, kind: "payment", amount: -1, balanceAfter: 1, title: `第${i}筆`, detail: "", createdAt: new Date(1709254799000 - i * 1000).toISOString() });
    const state = { ...wallet.loadWalletState(), transactions: Array.from({ length: 75 }, (_, i) => row(i)) };
    const ui = mountFile("components/chat/wallet-panel.tsx", "WalletPanel", { "@/lib/wallet-storage": { ...wallet, loadWalletState: () => state }, "@/lib/number-draft": digits }, { window: { addEventListener: nothing, removeEventListener: nothing } });
    ui.render({});
    assert.equal(ui.render({}).filter(node => /^第\d+筆$/.test(String(node.props.children))).length, 75);
});

test("約定的冷卻：年份和月份中間空幾格都認得，去年的不算今天到期", () => {
    const { id } = newChar();
    const now = Date.parse("2024-03-01T04:00:00Z"), said = new Date(now - 60_000).toISOString();
    const cooled = (text: string) => coolingPlans({ characterId: id, plans: [{ text, loose: true } as never], history: [{ role: "assistant", content: "竹筏我訂好了", createdAt: said } as never], now, timeZone: "Asia/Taipei", skip: [] }).length;
    assert.equal(cooled("2023年  3月1日竹筏出發"), 1);
    assert.equal(cooled("2024年  3月1日竹筏出發"), 0, "今天到了可以提");
});

test("日記：分段弄丟問號、切在字數上限少了最後的表情，照正文顯示；其他照分段", () => {
    const p = (text: string) => ({ type: "paragraph" as const, text });
    const shown = (body: string, ...texts: string[]) => readableDiaryBlocks({ body, blocks: texts.map(p) }).map(block => (block as { text: string }).text).join("");
    assert.equal(shown("我答應他了嗎？", "我答應他了嗎"), "我答應他了嗎？");
    const long = "字".repeat(900);
    assert.equal(shown(`${long}😊`, long), `${long}😊`);
    assert.equal(shown("今天很好。", "今天很好"), "今天很好");
    assert.equal(shown("他問我好嗎？我說好。", "他問我好嗎？", "我說好"), "他問我好嗎？我說好");
});

test("寫信：正文只剩欄位名稱不當成信；真的正文照收", () => {
    for (const text of ["標題：\n寄達日：\n標題：", "寄達日：2027-03-01\n標題：春天\n寄達日："]) assert.equal(letters.parseLetterOutput(text), null, text);
    assert.equal(letters.parseLetterOutput("寄達日：2027-03-01\n標題：春天\n標題：我想了很久")?.body, "標題：我想了很久");
});

test("出題考他：大小寫混著寫也讀得到選了哪個；冠詞 a 不算", () => {
    const pick = (text: string) => parseQuizPick(`【選擇】${text}\n【理由】想`)?.picked;
    assert.deepEqual([pick("不是 A，我選 b"), pick("A"), pick("b"), pick("選 a，不選 B"), pick("not a choice, B")], [1, 0, 1, 0, 1]);
});

test("劇情：全形日期只有時間不收；場外補充裡面再有括號也認得", () => {
    assert.deepEqual([onlyTime("１２月３１日"), onlyTime("12月31日"), onlyTime("１２月３１日去看海")], [true, true, false]);
    assert.deepEqual(["（把那張（舊的）照片收起來）", "(turn (slowly) back)", "（走近）你好（笑）", "你好（笑）", "（走近）"].map(isStoryAside), [true, true, false, false, true]);
});

test("劇情：直引號裡的暗號也照唸；摘要改了名稱，寫成 summary 的還讀得到", () => {
    assert.deepEqual(fixedLines(["暗號是\"山風吹過\"", "口號「一起走」", "他說\"你好\""]), ["山風吹過", "一起走"]);
    const read = (raw: string) => parseStoryResponse(raw, [], { summaryTag: "digest", foldTags: "thinking,summary" }).summaryText;
    assert.equal(read("<content>正文</content><summary>兩人和好</summary>"), "兩人和好");
    assert.equal(read("<content>正文</content><summary>舊</summary><digest>新</digest>"), "新");
    assert.equal(read("<thinking><summary>草稿</summary></thinking><content>正文</content>"), "");
});

test("劇情文筆：第一次用就刪掉預設的，不會又跑回來；很舊的存檔照樣補上新的", () => {
    for (const key of ["ai_phone_story_novel_schemes_added_v1", "float_story_daily_scheme_added_v1"]) kvRemove(key);
    const repo = story.loadStorySchemeRepository(), all = repo.proseStyleSchemes.length, keep = repo.proseStyleSchemes.slice(0, 1);
    story.saveStorySchemeRepository({ ...repo, proseStyleSchemes: keep });
    assert.equal(story.loadStorySchemeRepository().proseStyleSchemes.length, 1);
    for (const key of ["ai_phone_story_novel_schemes_added_v1", "float_story_daily_scheme_added_v1"]) kvRemove(key);
    assert.ok(all > 1 && story.loadStorySchemeRepository().proseStyleSchemes.length > 1);
});

test("劇本填空：貼上兩行中間留空格，按換行不多字", () => {
    const type = (value: string) => { let out = ""; const field = mountFile("components/story/story-script-pages.tsx", "GrowField").render({ value: "", label: "", onChange: (next: string) => { out = next; } }).find(node => node.type === "textarea")!; field.props.onChange({ target: { value } }); return out; };
    assert.deepEqual([type("1\n2"), type("春天\n"), type("春天 \n夏天"), type("春天")], ["1 2", "春天", "春天 夏天", "春天"]);
});

test("套用新排列：說明只寫這份預設真的有的", () => {
    const order = (...ids: string[]) => ids.map(identifier => ({ identifier }));
    assert.equal(presets.recallPlacementText(order("calendarSchedule", "shortTermMemory")), "「日程」這一條");
    assert.equal(presets.recallPlacementText(order("calendarSchedule", "memoryLongTerm", "shortTermMemory")), "「日程」和「長期記憶」兩條");
});

test("聊天格式：只關掉一條時標籤還是成對；都開著時照舊", () => {
    newChar();
    const character = loadCharacters()[0];
    const text = (group: boolean, off = "") => {
        const preset = presets.createBuiltinPreset();
        for (const item of [...preset.prompts, ...preset.prompt_order!]) if (item.identifier === off) item.enabled = false;
        const args = { character, history: [], userName: "小滿", appTags: [group ? "group_chat" : "chat", "text"], preset, worldBooks: [], regexes: [], timeAware: false, skipAiSelfBlock: true, members: [{ character, worldBooks: [] }], groupName: "讀書", memberNames: character.name } as never;
        return (group ? assembleGroupPromptPayload(args) : assemblePromptPayload(args)).map(message => String(message.content)).join("\n");
    };
    for (const [group, tag, format, actions] of [[false, "chat_output_format", "chat_output_format", "chat_optional_actions"], [true, "group_chat_format", "group_chat_format", "group_chat_optional_actions"]] as const) {
        const count = (off = "") => { const out = text(group, off); return [out.split(`<${tag}>`).length - 1, out.split(`</${tag}>`).length - 1]; };
        assert.deepEqual([count(), count(actions), count(format)], [[1, 1], [1, 1], [0, 0]], tag);
    }
});

test("配角：給模型看的動態和留言不切壞表情", () => {
    const build = localFn("lib/npc-generator.ts", "buildMomentsContext", {
        loadCharacters: () => [], loadMomentPosts: () => [{ id: "p", authorType: "character", authorId: "a", content: "風".repeat(119) + "🌞", createdAt: "2024-01-01T00:00:00Z", likes: [] }],
        getVisibleMomentLikesForCharacter: () => [], getVisibleMomentCommentsForCharacter: () => [{ authorType: "user", content: "雲".repeat(59) + "🌞" }], loadMomentComments: () => [],
        clipText: (text: string, max: number) => text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, ""),
    });
    const text: string = build({ id: "a" });
    assert.equal(encodeURIComponent(text).length > 0, true); assert.match(text, /動態：風{119}\n/); assert.match(text, /雲{59}$/);
});

test("模型清單：前後有空白的同一個模型只算一個", async () => {
    const names = localFn("components/settings/api-settings.tsx", { expr: "[...new Set(modelNames.map(" }, { modelNames: ["m", " m ", "", "  ", null, "n"] })();
    assert.deepEqual(names, ["m", "n"]);
});

// ── 換一版、重新生成 ──
function round() {
    const { id, sid } = newChar();
    chat.pushChatMessage({ sessionId: sid, role: "user", content: "明天見", createdAt: "2024-02-29T15:58:00.000Z" });
    const [first, second] = ["甲", "乙"].map((content, i) => chat.pushChatMessage({ sessionId: sid, role: "assistant", content, responseBatchId: "r1", createdAt: `2024-02-29T16:0${i}:00.000Z` }));
    const texts = () => chat.loadChatMessages(sid).map(item => item.content);
    return { id, sid, first, second, texts };
}
const letter = (id: string) => ({ id: "his", characterId: id, writtenAt: "2024-03-01T10:00:00.000Z", deliverOn: "2035-07-01", title: "約定", body: "去海邊", own: true, delivered: false }) as never;

test("從第二則重來、沒生出來：等的時候改過的第一則照她改的", () => {
    const { sid, first, second, texts } = round();
    versions.beginRegenerate(sid, second.id);
    chat.updateChatMessage(first.id, { content: "更正的甲" });
    assert.equal(versions.finishRegenerate(sid), "restored");
    assert.deepEqual(texts(), ["明天見", "更正的甲", "乙"]);
});

test("從第二則重來、等的時候刪掉第一則：換版本不會把它帶回來；沒刪的照樣能換", () => {
    for (const drop of [true, false]) {
        const { sid, first, second, texts } = round();
        versions.beginRegenerate(sid, second.id);
        if (drop) chat.deleteChatMessage(first.id);
        chat.pushChatMessage({ sessionId: sid, role: "assistant", content: "新乙" });
        assert.equal(versions.finishRegenerate(sid), "new");
        versions.switchReplyVersion(sid, 0);
        assert.deepEqual(texts(), drop ? ["明天見", "新乙"] : ["明天見", "甲", "乙"]);
    }
});

const retryWith = (id: string, sid: string, over: Record<string, unknown>) => localFn("components/chat/chat-room.tsx", "handleRetry", { viewingPast: false, buildRewriteNote: () => "", rejectedReply: () => "", rewriteUserName: () => "", rewriteDraftsRef: { current: new Map() }, openRetryDialog() {},
    ...letters, ...versions, ...chat, withdrawHisLetters, retryNeedsConfirm: () => false, messages: chat.loadChatMessages(sid), session: chat.loadChatSessions().find(item => item.id === sid),
    flushReveal: async () => { }, activeGenerationRuns: new Set(), isBackgroundReplyGenerating: () => false, setActiveMessageId: nothing, syncMessagesFromStorage: nothing, cancelFollowUp: nothing, triggerReply: nothing,
    openReplyFailures: () => [], failedRetryRef: { current: null }, runManagedGeneration: async () => { }, ...over,
});
test("重新生成時夾著的信：App 中途被關掉，下次打開一起放回來；要重來的那則先不見了，信不動", async () => {
    const one = round();
    letters.saveFutureLetters([letter(one.id)]);
    await new Promise<void>(resolve => { void retryWith(one.id, one.sid, { runManagedGeneration: () => { resolve(); return new Promise(nothing); } })(one.second.id, true); });
    assert.equal(letters.loadFutureLetters().length, 0);
    await versions.settleInterruptedRegenerations();
    assert.deepEqual([one.texts(), letters.loadFutureLetters().map(item => item.id)], [["明天見", "甲", "乙"], ["his"]]);
    const two = round();
    letters.saveFutureLetters([letter(two.id)]);
    await retryWith(two.id, two.sid, { flushReveal: async () => { chat.deleteChatMessage(two.second.id); } })(two.second.id, true);
    assert.equal(letters.loadFutureLetters().length, 1);
});

test("寫信提示：她自己行事曆上跟別人的約，不說成跟他約好的", () => {
    const { id } = newChar({ name: "周遠" }), him = loadCharacters();
    const other = newChar({ name: "林澄" });
    saveCharacters([...him.filter(item => item.id === id), ...loadCharacters().filter(item => item.id === other.id)]);
    const today = zonedDay(new Date(), letters.userLetterZone()), date = nextDay(today, 2);
    const say = (title: string, who = id) => {
        saveCalendarWeekPlan({ id: "w", ownerType: "user", ownerId: "self", weekStart: getWeekStartIso(new Date(`${date}T12:00:00`)), updatedAt: "", items: [{ id: "i1", date, weekday: "", startTime: "18:00", endTime: "20:00", location: "", title, colorKey: "blue", source: "manual", kind: "meetup", createdAt: "", updatedAt: "" }] } as never);
        return specialDaysAhead(who, "小滿", { his: "", hers: "" });
    };
    assert.deepEqual([say("和阿明去看診"), say("和林澄去看海"), say("看海")], [[], [], []]);
    assert.deepEqual([say("和周遠去看海"), say("和林澄去看海", other.id)], [["你和小滿約好的「和周遠去看海」，還有 2 天"], ["你和小滿約好的「和林澄去看海」，還有 2 天"]]);
    saveCharacters(loadCharacters().filter(item => item.id === id));
    assert.deepEqual([say("看海").length, say("和阿明去看診").length], [1, 0], "只有他一個人時，沒寫是誰的照舊");
});

test("寫日記：先寫好的那篇先存，不用等別人", async () => {
    const { id: a } = newChar({ name: "周遠" }), { id: b } = newChar({ name: "林澄" });
    saveCharacters([...new Map([...loadCharacters(), { ...loadCharacters()[0], id: a, name: "周遠" }, { ...loadCharacters()[0], id: b, name: "林澄" }].map(c => [c.id, c])).values()]);
    const file = "components/diary/diary-entries-app.tsx", modules: Record<string, unknown> = {}, notices: string[] = [];
    for (const [, path] of readFileSync(file, "utf8").matchAll(/from "@\/(lib\/[^"]+)"/g)) modules[`@/${path}`] = { ...await import(`../../${path}`) };
    let open: (draft: object) => void = nothing;
    const draft = (body: string) => ({ title: body, body, blocks: [], tags: [], mood: "", weather: "" });
    const engine = Object.keys(modules).find(key => "generateDiaryEntryForCharacter" in (modules[key] as object))!;
    modules[engine] = { ...modules[engine] as object, generateDiaryEntryForCharacter: async (id: string) => id === a ? draft("甲寫好了") : new Promise(resolve => { open = resolve; }) };
    Object.assign(modules, { "@/lib/diary-generating-tracker": { useDiaryGenerating: () => [] }, "@/components/ui/use-character-view": { useCharacterView: () => "", useVisibleCharacters: (_: string, all: unknown) => all } });
    const win = Object.assign(new EventTarget(), { setTimeout: nothing, clearTimeout: nothing });
    const app = mountFile(file, "DiaryEntriesApp", modules, { window: win, document: Object.assign(new EventTarget(), { getElementById: () => ({}) }) });
    const draw = () => app.render({ onBack: nothing, onNotice: (text: string) => notices.push(text) });
    draw(); draw().find(node => node.props.className === "diary-write-btn")!.props.onClick();
    const bodies = () => loadDiaryEntries().map(entry => entry.body).sort();
    const done = draw().find(node => "onGenerateMany" in node.props)!.props.onGenerateMany([a, b]);
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(bodies(), ["甲寫好了"]);
    open(draft("乙也寫好了")); assert.equal(await done, true);
    assert.deepEqual([bodies(), notices.at(-1)], [["乙也寫好了", "甲寫好了"].sort(), "已生成 2 篇日記。"]);
});

test("寫慢信：選好的天數切到別人再回來還在", async () => {
    const { id } = newChar();
    const modules: Record<string, unknown> = { "@/lib/future-letters": letters, "@/lib/generation-journal": await import("../../lib/generation-journal"), "@/lib/generation-runs": { ...await import("../../lib/generation-runs"), useGenerationRunning: () => false, useGenerationFailure: nothing } };
    const page = mountFile("components/letters/letter-write.tsx", "LetterWrite", modules);
    // 同一個檔案、另一個人：換 key 會整個重來，模組裡記著的還在
    const other = localFn("components/letters/letter-write.tsx", { expr: "keptDays.get(characterId) ??" }, { keptDays: new Map([[id, 7]]), characterId: id, SLOW_LETTER_DEFAULT_DELAY: 3 });
    assert.equal(other(), 7);
    const draw = () => page.render({ characterId: id, name: "周遠", onSealed: nothing });
    const picked = () => draw().filter(node => node.props.role === "radio").find(node => node.props["aria-checked"])!.props.children.props.children[0];
    assert.equal(picked(), 3);
    draw().filter(node => node.props.role === "radio").at(-1)!.props.onClick();
    assert.equal(picked(), 7);
});

test("考考他：請他出題換了一題，剛才猜的不算；自己改過題目的照舊不蓋", async () => {
    const work = { draft: "", quizQ: "", quizOpts: ["", "", ""].map(text => ({ text, delta: 0 })), guess: 1 as number | undefined };
    const byGame = new Map([["g", work]]);
    const run = localFn("components/strategy/strategy-app.tsx", { has: "你剛才改過題目", inner: true }, {
        workByGame: byGame, EMPTY_WORK: work, game: { id: "g", characterId: "a" }, sameQuiz: () => true, draftStrategyQuiz: async () => ({ question: "新題", options: ["一", "二", "三"] }),
        patchWork: (id: string, patch: object) => { byGame.set(id, { ...byGame.get(id)!, ...patch }); },
    });
    await run();
    assert.deepEqual([byGame.get("g")!.quizQ, byGame.get("g")!.guess], ["新題", undefined]);
});
