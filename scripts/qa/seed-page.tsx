"use client";
/* eslint-disable */
// @ts-nocheck 介面驗收的假資料頁：scripts/qa/ui/ui-audit.cjs、click-audit.cjs 會複製到 app/qa-preview 再開，跑完刪掉，不進正式站。
// ?set=empty 什麼都沒有；?set=many 很長的名字、很多筆、很大的數字；不給就是一般的量。只有假名字、假金鑰。
import { useEffect, useState } from "react";
// @ts-ignore samples.json 是打包前才產生的
import samples from "./samples.json"; // scripts/qa/ui/sample.cjs 照型別做的
import { hydrateKvDb, kvSet } from "@/lib/kv-db";
import { createCharacter, loadCharacters, saveCharacters } from "@/lib/character-storage";
import { loadApiConfigs, saveApiConfigs, loadBindingConfig, saveBindingConfig, createWorldBook, saveWorldBooks, createRegexGroup, loadRegexes, saveRegexes, loadPresets, savePresets, createPreset, saveVoiceConfigs, saveUserIdentities } from "@/lib/settings-storage";
import { saveWorldBookGroups } from "@/lib/worldbook-groups";
import { saveMemoryEntry } from "@/lib/memory-storage";
import { loadChatAppSettings, saveChatAppSettings, loadChatSessions, saveChatSessions, pushChatMessage } from "@/lib/chat-storage";
import * as cc from "@/lib/cocreate-storage";
import * as xhs from "@/lib/xiaohongshu-storage";
import * as st from "@/lib/story-storage";
import * as vn from "@/lib/vn-storage";
import * as mp from "@/lib/map-storage";
import { generateMap } from "@/lib/map-engine";
import * as tools from "@/lib/tool-storage";
import * as gm from "@/lib/game-storage";
import { GAME_BUILTIN_TEMPLATES } from "@/lib/game-builtins";
import * as mix from "@/lib/mixology/storage";
import * as mb from "@/lib/mixology/builtin";
import { addLineBot } from "@/lib/line-storage";
import { addWeixinBot } from "@/lib/weixin-storage";
import { createChatScreenEffectRule, saveChatScreenEffectRules } from "@/lib/chat-screen-effects";
import { saveInstalledCustomAppsAsync } from "@/lib/custom-app-storage";
import * as rb from "@/lib/reality-bridge/storage";
import { SOURCE } from "@/lib/float-update";
import { saveCharRoutine } from "@/lib/char-routine";
import { saveCalendarWeekPlan } from "@/lib/calendar-storage";
import { formatIsoDate, getWeekStartIso } from "@/lib/calendar-utils";

const T = "他把杯子放回桌上，停了一下，才把剩下的話打完。窗外的雨下得很慢，像有人在遠處翻一本舊書。";
export default function QaPreview() {
  const [msg, setMsg] = useState("seeding");
  useEffect(() => { void (async () => {
    const set = new URLSearchParams(location.search).get("set") ?? "", many = set === "many";
    const errs: string[] = [];
    const step = async (name: string, f: () => unknown) => { try { await f(); } catch (e: any) { errs.push(`${name}: ${e?.stack?.slice(0, 200) ?? e}`); } };
    await hydrateKvDb();
    const iso = new Date().toISOString(), today = iso.slice(0, 10), now = Date.now();
    const mk = (name: string) => createCharacter({ name, persona: `${name}，說話簡短。`, personality: "冷靜" } as never);
    if (set === "empty") { setMsg("done "); return; }
    /** 大量：同一筆複製成 n 筆 */
    const lots = <V,>(list: V[], n = 40): V[] => many ? Array.from({ length: n }, (_, i) => ({ ...list[i % list.length], id: `${(list[i % list.length] as any).id}_${i}` })) : list;
    const BIG = many ? 98765432 : 88;
    const a = mk("阿晴"), b = mk("很長名字的角色小姐"), c = mk("Alexander");
    const more = many ? [mk("晴"), mk("一個沒有空格而且長到一定會被切掉的名字到底有多長"), mk("SupercalifragilisticexpialidociousVeryLong"), ...Array.from({ length: 24 }, (_, i) => mk(`路人${i + 1}`))] : [];
    saveCharacters([...loadCharacters(), a, b, c, ...more]);
    saveApiConfigs([...loadApiConfigs(), { id: "qa_api", name: "QA", provider: "openai", apiKey: "x", baseUrl: "http://127.0.0.1:9/v1", defaultModel: "x" } as never]);
    const bc = loadBindingConfig();
    saveBindingConfig({ ...bc, globalDefaults: { ...bc.globalDefaults, apiConfigId: "qa_api" } });
    saveChatSessions([...loadChatSessions(), { id: "qa_a", contactId: a.id, unreadCount: 0, updatedAt: iso, isPinned: false }, { id: "qa_b", contactId: b.id, unreadCount: 2, updatedAt: iso, isPinned: false },
      { id: "qa_g", contactId: "qa_g", isGroup: true, groupName: "三人群", participantIds: [a.id, b.id, c.id], groupOwnerId: a.id, groupAdminIds: [b.id], unreadCount: 0, updatedAt: iso, isPinned: false },
      { id: "qa_h", contactId: "qa_h", isGroup: true, groupName: "桌布群", participantIds: [a.id, b.id], groupOwnerId: a.id, groupAdminIds: [b.id], unreadCount: 0, updatedAt: iso, isPinned: false, backgroundImage: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="390" height="844"><linearGradient id="g"><stop stop-color="#fff"/><stop offset="1" stop-color="#123"/></linearGradient><rect width="390" height="844" fill="url(#g)"/></svg>')}` }] as never);
    for (const [id, list] of [["qa_g", [a, b, c]], ["qa_h", [a, b]]] as const) for (const who of list) pushChatMessage({ sessionId: id, role: "assistant", senderCharacterId: who.id, senderName: who.name, content: "早點睡。" } as never);
    pushChatMessage({ sessionId: "qa_a", role: "assistant", content: "早點睡。" } as never);
    pushChatMessage({ sessionId: "qa_a", role: "user", content: "你睡了嗎" } as never);
    // 這個聊天本來就沒用原生狀態列，「自訂狀態列」那一列才一直在；不靠走步驟去切開關（切完會留到下一條）
    await step("status", async () => { const sr = await import("@/lib/chat-status-region"); sr.saveStatusRegionConfig("qa_a", { mode: "off", contract: "", renderHtml: "" }); });
    // 世界書：三種分組列（有書、沒有書、未分組兩本以上）；收起來，列才會排在一起
    await step("settings", () => {
      saveWorldBookGroups(["自己放的", "空的分組", "路人"].map((name, i) => ({ id: `wg${i}`, name, enabled: i !== 2, createdAt: now, collapsed: i !== 2 })));
      const entry = (k: string) => ({ uid: k, key: k, content: T, comment: k, use_regex: false, disable: false, constant: false, position: "before_char", insertion_order: 100 });
      saveWorldBooks(lots([["城市", "wg0"], ["學校", "wg0"], ["鄰居", "wg2"], ["雨季", ""], ["很長很長的世界書名字長到一定會被切掉", ""]].map(([name, groupId], i) => ({ ...createWorldBook(name), id: `wb${i}`, groupId: groupId || undefined, enabled: i !== 3, entries: [entry("咖啡"), entry("雨")] }))) as never);
      saveRegexes([...loadRegexes(), { ...createRegexGroup("去掉括號"), rules: [{ id: "rx1", scriptName: "括號", findRegex: "a", replaceString: "b", disabled: false, placement: [2] }] }, { ...createRegexGroup("空的正則組"), id: "rx_b" }] as never);
      saveVoiceConfigs(["語音甲", "很長名字的語音方案備用"].map((name, i) => ({ id: `v${i}`, name, provider: "Minimax", baseUrl: "https://api.minimax.io/v1", apiKey: "x", defaultVoice: "a", enableSTT: false, enableTTS: true })) as never);
      savePresets([...loadPresets(), ...["寫得短一點", "寫得長一點"].map((name, i) => ({ ...createPreset(name), id: `ps${i}` }))]);
      saveUserIdentities(["平常的我", "工作的我"].map((name, i) => ({ id: `id${i}`, name, bio: i ? "" : T, gender: "保密", age: "", occupation: "", customSettings: "" })) as never);
    });
    await step("memory", async () => { for (let i = 0; i < (many ? 60 : 6); i++) await saveMemoryEntry({ id: `mem${i}`, characterId: a.id, sourceApp: "chat", type: i ? "long_term" : "core", content: T.slice(0, 20 + i * 5), importance: .5, createdAt: new Date(now - i * 864e5).toISOString(), updatedAt: iso } as never); });
    // 日曆「那天的回憶」要有今天的才量得到
    await step("day-memories", async () => { for (const [id, who, sourceApp, content] of [["day1", a, "chat", "一起等公車的那個下午"], ["day2", b, "story", T.repeat(many ? 12 : 2)]] as const) await saveMemoryEntry({ id, characterId: who.id, sourceApp, type: "long_term", content, importance: .5, createdAt: iso, updatedAt: iso } as never); });
    await step("cocreate", () => {
      const s = cc.createCoCreateSession("雨季的信", a.id);
      const ch = (i: number) => ({ id: `ch${i}`, num: String(i), title: `第${i}章的名字`, titleEn: "Chapter", words: 1200 * i, content: T.repeat(8), summary: T, createdAt: iso, updatedAt: iso, ...(i === 1 ? { archivedAt: iso } : {}) });
      cc.saveCoCreateSession({ ...s, chapters: [ch(1), ch(2), ch(3)], activeChapterId: "ch3",
        cast: [1, 2, 3].map(i => ({ id: `c${i}`, name: `人物${i}`, nameEn: "Cast", role: "主角", color: "#8899aa", major: "建築", label: "主角", desc: T, secret: T, tags: ["安靜", "固執"] })),
        messages: [1, 2, 3, 4].map(i => ({ id: `m${i}`, role: i % 2 ? "user" : "assistant", mode: "write", content: T, chapterId: "ch3", createdAt: iso })),
        relationshipDossier: T, writerNotebook: T,
        pendingMutations: [{ id: "p1", toolName: "replace_chapter", chapterId: "ch3", chapterNum: "3", chapterTitle: "第3章", summary: "改寫這一章的結尾", beforePreview: T, afterPreview: T, operation: { type: "set_chapter", chapterId: "ch3", nextContent: T }, createdAt: iso }],
        revisions: [{ id: "r1", chapterId: "ch3", toolName: "replace_chapter", beforeContent: T, afterContent: T, summary: "改寫開頭", createdAt: iso }],
        backendLogs: [{ id: "l1", kind: "reply", status: "success", title: "回覆", mode: "write", model: "x", input: T, output: T, createdAt: iso }] } as never);
    });
    await step("xhs", () => {
      const s = xhs.createDefaultXiaohongshuState();
      const note = (i: number, over = {}) => ({ id: `n${i}`, type: "post", feedScope: "discover", source: "npc", authorId: `u${i}`, authorName: `路人${i}`, title: `下雨天的散步 ${i}`, body: T, coverIcon: "☔️", tone: ["ivory", "mist", "blush", "graphite"][i % 4], tags: ["日常", "散步"], likeCount: many ? BIG * i : 1234 * i, saveCount: BIG, commentCount: 3, liked: i % 2 === 0, saved: false, recentLikeNames: ["小白"], recentSaveNames: [],
        comments: [1, 2, 3].map(k => ({ id: `n${i}c${k}`, noteId: `n${i}`, authorType: "npc", authorId: `x${k}`, authorName: `留言${k}`, text: T.slice(0, 20 * k), ...(k === 2 ? { replyTo: "留言1", replyToCommentId: `n${i}c1` } : {}), likeCount: 3, dislikeCount: 0, liked: false, disliked: false, createdAt: iso })), createdAt: iso, updatedAt: iso, ...over });
      xhs.saveXiaohongshuState({ ...s, notes: lots([note(1), note(2), note(3, { type: "video", videoDescription: T }), note(4, { type: "video", videoDescription: T }), note(5, { feedScope: "nearby" }), note(6, { source: "user", authorId: "user", authorName: "我" })]) as never,
        notifications: ["like", "save", "comment", "follow", "dm"].map((type, i) => ({ id: `nt${i}`, type, noteId: "n6", actorName: `路人${i}`, text: "說得真好", direction: "incoming", threadId: type === "dm" ? "t1" : undefined, threadName: "路人4", unread: i % 2 === 0, createdAt: iso })) as never,
        socialGraph: { following: [{ type: "npc", id: "u1", name: "路人1", followedAt: iso }], followers: [{ type: "character", id: a.id, name: "阿晴", followedAt: iso }] } });
    });
    await step("story", () => {
      const s = st.createOrGetStorySession(a.id);
      for (let i = 0; i < 4; i++) st.pushStoryMessage({ sessionId: s.id, role: i % 2 ? "assistant" : "user", rawContent: T.repeat(3) } as never);
      st.createStoryGroup([a.id, b.id], "週末的飯局");
    });
    await step("vn", () => {
      const s = vn.createOrGetVnSession(a.id); vn.startNewChapter(s.id, "第一章");
      const at = vn.createOrGetVnSession(a.id).activeChapterIndex;
      vn.pushVnMessage({ sessionId: s.id, role: "user", rawContent: "開始", chapterIndex: at } as never);
      vn.pushVnMessage({ sessionId: s.id, role: "assistant", chapterIndex: at, rawContent: `<content>\n<scene name="房間">\n旁白：雨下了一整天。\n阿晴："你怎麼來了？"\n</scene>\n<options>\nA. 進去坐坐\nB. 轉身離開\nC. 把傘遞給他\n</options>\n</content>` } as never);
    });
    await step("map", async () => {
      const node = (name: string, k: number) => ({ name, ...(k === 0 ? { npc: { name: "老板娘", personality: "爽朗", role: "merchant" }, quest: { id: "q1", title: "遺失的燈", brief: T } } : {}) });
      const regions = ["霧港", "石城", "白原", "長峽"].map((n, i) => ({ id: `r${i}`, l1_name_cn: n, l1_name_en: ["Mist", "Stone", "White", "Canyon"][i], geography: ["plains", "mountainous", "plains", "canyon"][i], river_count: 1, adjacent_to: [`r${(i + 1) % 4}`], l2_nodes: [`${n}市集`, `${n}碼頭`], l3_nodes: [`${n}古塔`, `${n}舊井`] }));
      const mapInput = { map_settings: { header: "FLOAT", title: "霧海之境" }, regions, seed: 7 } as any;
      const geo = await (await fetch("/countries.geo.json")).json();
      const skeleton = { world: { name: "霧海之境", lore: T }, mapInput, richRegions: regions.map(r => ({ ...r, l2_nodes: r.l2_nodes.map(node), l3_nodes: r.l3_nodes.map(node) })), mainQuest: { id: "m", title: "找回燈塔的火", type: "main", synopsis: T, triggerRegion: "r0", stages: [{ locationHint: "霧港市集", brief: T }, { locationHint: "石城古塔", brief: T }] }, sideQuests: [{ id: "q1", title: "遺失的燈", type: "side", synopsis: T, triggerRegion: "r0", stages: [{ locationHint: "霧港碼頭", brief: T }] }], npcs: [{ id: "npc1", name: "老板娘", personality: "爽朗", locationRegion: "r0", locationNode: "霧港市集", role: "merchant", relatedQuestIds: ["q1"] }], encounterPool: [], partyStats: {} } as any;
      mp.saveMapWorld({ id: "w1", skeleton, renderedMap: generateMap(mapInput, geo), createdAt: iso, updatedAt: iso });
      mp.saveMapWorld({ id: "w2", skeleton: { ...skeleton, world: { name: "失敗的世界", lore: "" } }, renderedMap: generateMap(mapInput, geo), createdAt: iso, updatedAt: iso, status: "failed", statusMessage: "模型沒有回完" } as never);
      let sv = mp.createInitialSave("w1", "r0"); sv = mp.addAgentToSave(sv, a.id, "冷靜");
      mp.saveGame({ ...sv, streamLog: [{ id: "s1", type: "narration", text: T }, { id: "s2", type: "character", speaker: "阿晴", text: "走吧。" }, { id: "s3", type: "npc", speaker: "老板娘", text: "今天的魚很新鮮。" }], journal: [{ id: "j1", timestamp: "第一天", realTime: iso, locationName: "霧港", text: T, type: "main" }] } as never);
    });
    await step("letters", () => kvSet("float_future_letters_v1", JSON.stringify(lots([
      { id: "l1", characterId: a.id, writtenAt: iso, deliverOn: today, title: "給三個月後的你", body: T.repeat(3), delivered: true, deliveredAt: iso, from: "character" },
      { id: "l2", characterId: a.id, writtenAt: iso, deliverOn: "2027-06-05", title: "", body: "最近好嗎？", delivered: false, from: "user" },
      { id: "l4", characterId: b.id, writtenAt: iso, deliverOn: "2027-08-05", title: "夏天", body: T, delivered: false, from: "character" },
      { id: "l3", characterId: a.id, writtenAt: iso, deliverOn: today, title: "", body: "想你。", delivered: true, deliveredAt: iso, from: "user", reply: "收到了。我也是。", replyAt: iso }]))));
    await step("strategy", () => {
      const base = { characterId: a.id, totalRounds: 8, affection: 42, createdAt: iso, updatedAt: iso, fromZero: true };
      kvSet("float_strategy_games_v1", JSON.stringify(lots([
        { ...base, id: "g1", mode: "novel", status: "playing", rounds: [{ scene: T, options: ["走過去", "裝作沒看見", "先開口"], choice: "走過去", delta: 5, affectionAfter: 37, belief: T, hisSide: T }, { scene: T, options: ["把傘給他", "問他要去哪", "什麼都不說"], affectionAfter: 42 }] },
        { ...base, id: "g2", mode: "quiz", status: "playing", rounds: [{ question: "下雨天他會？", quizOptions: [{ text: "在家", delta: 3 }, { text: "散步", delta: 5 }, { text: "睡覺", delta: 0 }], guess: 1, picked: 1, reason: T, affectionAfter: 42 }] },
        { ...base, id: "g3", mode: "world", world: "校園", status: "ended", rounds: [{ scene: T, options: ["好", "不好", "再說"], choice: "好", delta: 9, affectionAfter: 90 }], affection: 90, ending: { title: "一起回家", text: T, comment: "算你厲害。" } }])));
    });
    await step("dreams", async () => { const m = await import("@/lib/dream-theatre"); kvSet((m as any).DREAMS_KEY, JSON.stringify(lots([1, 2].map(i => ({ id: `d${i}`, characterId: i === 1 ? a.id : b.id, createdAt: now - i * 864e5, fragments: [{ type: "poem", lines: ["海在樓梯上", "一格一格地退"] }, { type: "subtitle", speaker: "他", lines: ["你也在等車嗎？"] }, { type: "blank", lines: [] }, { type: "memory", lines: ["那年冬天的圍巾"] }], wake: { label: "凌晨", line: "他醒來時手還握著。" }, wakeStory: T }))))); });
    await step("tools", () => {
      const p = tools.createRestToolPackage("天氣工具"); tools.saveRestToolPackages([...tools.loadRestToolPackages(), p]);
      tools.saveRestTools([...tools.loadRestTools(), { ...tools.createRestTool("查天氣", p.id), endpoint: "https://example.com/a" }, { ...tools.createRestTool("單獨的查詢工具"), endpoint: "https://example.com/b" }]);
      const q = tools.createCompositeToolPackage("早晨組合"); tools.saveCompositeToolPackages([...tools.loadCompositeToolPackages(), q]);
      tools.saveCompositeTools([...tools.loadCompositeTools(), tools.createCompositeTool("起床流程", q.id), tools.createCompositeTool("單獨的組合")]);
      tools.saveMcpServers([...tools.loadMcpServers(), tools.createMcpServer("筆記伺服器", "https://example.com/mcp")]);
    });
    await step("bots", () => { addLineBot({ characterId: a.id, channelAccessToken: "x", enabled: true }); addLineBot({ characterId: b.id, channelAccessToken: "y", enabled: false }); addWeixinBot({ characterId: a.id, botToken: "x", enabled: true }); addWeixinBot({ characterId: b.id, botToken: "y", enabled: false }); });
    await step("proactive", () => kvSet("float_proactive_log_v1", JSON.stringify(lots([
      { id: "p1", at: new Date(now - 36e5).toISOString(), kind: "random_visit", characterId: a.id, placed: true },
      { id: "p2", at: new Date(now - 72e5).toISOString(), kind: "idle_wake", characterId: b.id, placed: true, note: "原本的聊天刪掉了，放進現在的" },
      { id: "p3", at: new Date(now - 864e5).toISOString(), kind: "user_timed_wake", characterId: "gone", placed: false, note: "角色已經刪掉，收掉了" },
    ]))));
    // 擁有者自己的 Float 才有「記憶測驗」，也放一份上次的結果
    if (many) await step("exam", () => {
      kvSet("float_update_state_v1", JSON.stringify({ repo: `${SOURCE.owner}/${SOURCE.repo}` }));
      const questions = (["pass", "fail", "look"] as const).map((verdict, i) => ({ id: "ABC"[i], title: "過敏和「不要再提」每次都在，只拿掉好了的那種", verdict, why: T }));
      kvSet("float_memory_exam_last_v1", JSON.stringify({ text: "記憶測驗", report: { at: "2027年1月1日 上午8:00", model: "x", chatModel: "x", stages: [], answers: [], questions, calls: [1, 2].map(n => ({ n, step: "長期記憶第一批", sent: 31234, got: 1200, cut: n === 2, raw: "" })) } }));
    });
    await step("fx", () => saveChatScreenEffectRules((many ? Array.from({ length: 30 }, (_, i) => i + 1) : [1, 2]).map(i => ({ ...createChatScreenEffectRule(), keyword: i === 1 ? "生日快樂、恭喜" : "晚安", emojis: "🎂🎉", enabled: i === 1 }))));
    await step("game", () => { for (const t of GAME_BUILTIN_TEMPLATES) gm.installGameTemplate(t);
      const d = gm.createDefaultGameDraft(); gm.saveGameDrafts([{ id: "gd1", title: "草稿遊戲", draft: { ...d, title: "草稿遊戲" } as never, createdAt: iso, updatedAt: iso }]); });
    await step("mix", () => {
      const meta = (kind: string, name: string) => ({ id: `mix_${kind}`, kind, name, hook: "一句話介紹", author: "我", tags: ["安靜"], createdAt: now, updatedAt: now });
      const card = { ...meta("character", "雨夜的酒保"), charName: "酒保", baseInfo: T, personality: T, openings: [T, T] };
      mix.saveMixMaterial(card as never);
      mix.saveMixMaterial({ ...meta("persona", "常客"), userName: "客人", content: T } as never);
      mix.saveMixMaterial({ ...meta("flavor", "慢節奏"), content: T } as never);
      mix.saveMixMaterial({ ...meta("filter", "去掉括號"), rules: [{ find: "a", replace: "b", mode: "display" }] } as never);
      mix.saveMixMaterial({ ...meta("ticket", "心情小票"), contract: T, renderHtml: "<p>hi</p>", vars: [{ name: "好感", initial: "10" }] } as never);
      const recipe = { id: "mixr", name: "第一杯", slots: { character: [{ materialId: "mix_character" }], persona: [{ materialId: "mix_persona" }], flavor: [{ materialId: "mix_flavor" }] }, createdAt: now, updatedAt: now };
      mix.saveMixRecipe(recipe as never);
      mix.saveMixSession({ id: "mixs", recipe, charName: "酒保", userName: "客人", openingIndex: 0, turns: [{ id: "t1", role: "assistant", text: T, createdAt: now }, { id: "t2", role: "user", text: "再來一杯。", createdAt: now }, { id: "t3", role: "assistant", text: T, createdAt: now }], createdAt: now, updatedAt: now } as never);
    });
    await step("custom", () => saveInstalledCustomAppsAsync(["番茄鐘", "一個名字很長很長的小工具"].map((name, i) => ({ id: `app.qa.${i}`, name, version: "1.0.0", author: "我", description: T, entryHtml: "<h1>hi</h1>", permissions: ["app.data.read", "ai.chat"], manifest: { id: `app.qa.${i}`, name, version: "1.0.0", entry: "index.html", permissions: ["app.data.read", "ai.chat"] }, assets: {}, installedAt: iso, updatedAt: iso })) as never));
    await step("bridge", () => {
      rb.saveBridgeRules([{ id: "r1", name: "到家時跟他說", matchType: "location", enabled: true, process: { mode: "template", template: "{payload}" }, actions: { chat: { characterId: a.id, role: "user", requestReply: true }, notify: true }, createdAt: iso }, { id: "r2", name: "運動紀錄", matchType: "*", enabled: false, process: { mode: "raw" }, actions: { memory: { characterId: b.id, type: "long_term" } }, createdAt: iso }] as never);
      rb.appendBridgeFeed({ id: "f1", type: "location", payload: "到家了", processed: "到家了", rules: ["到家時跟他說"], actions: ["聊天"], receivedAt: iso });
      rb.appendBridgeFeed({ id: "f2", type: "health", payload: "步數 8000", rules: [], actions: [], error: "沒有送出去", receivedAt: iso });
      try { rb.saveBridgeDataItems([{ id: "bd1", key: "steps", name: "步數", description: "今天走了幾步", enabled: true, createdAt: iso, updatedAt: iso }] as never); rb.saveBridgeShortcutActions([{ id: "s1", name: "開燈", shortcutName: "開燈", description: T, enabled: true, deliveryMode: "web_push", parameterSchema: "{}", resultMode: "none", timeoutSeconds: 60, createdAt: iso, updatedAt: iso }] as never); } catch {}
    });
    await step("threads", () => kvSet("float_threads_auth_v1", JSON.stringify({ token: "x", username: "qa_user", userId: "1", savedAt: now })));
    await step("schedule", () => {
      const h = new Date().getHours(), pad = (n: number) => `${String(Math.max(0, Math.min(23, n))).padStart(2, "0")}:00`, date = formatIsoDate(new Date());
      for (const who of [a, b]) saveCharRoutine(who.id, { sleepStart: "01:00", sleepEnd: "08:00", busy: [], regularity: "normal" } as never);
      const item = (id: string, s: number, e: number, title: string, location: string, emoji: string, availability: string) => ({ id, date, weekday: "", startTime: pad(s), endTime: e >= 24 ? "23:59" : pad(e), location, title, emoji, colorKey: "blue", source: "generated", availability, detail: T, createdAt: iso, updatedAt: iso });
      saveCalendarWeekPlan({ id: "qa_plan", ownerType: "character", ownerId: b.id, weekStart: getWeekStartIso(new Date()), updatedAt: iso, items: [item("i1", h - 3, h - 2, "在公司寫程式", "十二樓", "💻", "busy"), item("i2", h - 1, h + 1, "在家煮晚餐", "公寓", "🍳", "free"), item("i3", h + 1, h + 2, "線上會議", "公寓", "🎧", "dnd")] } as never);
    });
    await step("phone", async () => {
      const cp = await import("@/lib/checkphone-storage"), ids = ["phone", "messages", "browser", "photos", "chat", "shopping", "assets", "notes", "reading", "xiaohongshu", "takeout", "weibo", "douyin", "email", "music", "x", "reddit", "youtube", "bilibili", "instagram", "telegram", "steam", "douban"];
      await cp.hydrateCheckPhoneStorage();
      await cp.savePhoneManifest({ characterId: a.id, dockAppIds: ids.slice(0, 4), fixedAppIds: ids.slice(4, 8), optionalAppIds: ids.slice(8), topAppIds: ids.slice(4), allAppIds: ids, generatedAt: iso, updatedAt: iso } as never);
      for (const appId of ids) await cp.savePhoneSnapshot({ id: `${a.id}:${appId}`, characterId: a.id, appId, generatedAt: iso, updatedAt: iso, payload: (samples as any)[appId] } as never);
      for (const appId of ["messages", "browser", "photos"]) cp.recordCheckPhonePeek(a.id, appId as never); // 查手機記錄要有東西：不能靠前面剛好先開過哪一頁
    });
    await step("shopping", async () => { const sh = await import("@/lib/shopping-storage"); sh.saveShoppingState({ ...sh.createDefaultShoppingState(), ...(samples as any).shop, settings: sh.createDefaultShoppingState().settings } as never); });
    await step("presence", async () => { const im = await import("@/lib/interview-magazine-storage"), who = { characterId: a.id, characterName: a.name, characterIds: [a.id], characterNames: [a.name] };
      for (const i of [1, 2]) im.saveInterviewIssue({ ...(samples as any).issue, ...who, id: `is${i}`, issueNumber: i } as never); im.saveInterviewDraft({ ...(samples as any).draft, ...who, id: "dr1" } as never); });
    await step("moments", async () => { const mo = await import("@/lib/moments-storage"); await mo.hydrateMomentsStorage();
      mo.saveMomentPosts([0, 1, 2, 3].map(i => ({ id: `mo${i}`, authorType: i === 1 ? "user" : "character", authorId: i === 1 ? "user" : [a, a, b, c][i].id, content: T.slice(0, [60, 12, 30, 45][i]), ...(i === 2 ? { photoDescription: "窗邊的貓" } : {}), location: i ? undefined : "河堤", visibility: [a.id, b.id, c.id], likes: i ? [] : [{ type: "character", id: b.id }], createdAt: new Date(now - i * 36e5).toISOString() })) as never);
      mo.addMomentComment({ postId: "mo0", authorType: "character", authorId: b.id, content: "我也想去", createdAt: iso } as never); mo.addMomentComment({ postId: "mo0", authorType: "user", authorId: "user", content: "下次一起", createdAt: iso } as never); });
    await step("diary", async () => { const d = await import("@/lib/diary-entry-storage"); d.saveDiaryEntries([0, 1, 2].map(i => ({ id: `de${i}`, characterId: [a, a, b][i].id, characterName: [a, a, b][i].name, title: ["雨季", "一個很長很長、長到一定會折成兩行的日記標題", ""][i], dateLabel: "12 月 30 日", mood: "平靜", weather: "雨", tags: ["散步", "書店"], body: T.repeat(3), blocks: [{ type: "paragraph", text: T }, { type: "paragraph", text: T.repeat(2) }], trigger: "manual", createdAt: new Date(now - i * 864e5).toISOString(), updatedAt: iso })) as never); });
    await step("my-notes", async () => { const n = await import("@/lib/my-notes-storage"), { kvSet } = await import("@/lib/kv-db");
      kvSet(n.MY_NOTES_KEY, JSON.stringify(["薄荷", "一個很長很長、長到一定會折成兩行的手記標題"].map((title, i) => ({ id: `mn${i}`, title, body: T.repeat(2), createdAt: new Date(now - i * 864e5).toISOString(), updatedAt: iso, peekers: [] }))));
      kvSet(n.PEEK_SETTINGS_KEY, JSON.stringify({ enabled: false, characterIds: [a.id], delayMinutes: 60, since: {} }));
      for (const [who, state] of [[a, "done"], [b, "failed"]] as const) kvSet(n.peekRecordKey("mn0", who.id), JSON.stringify({ noteId: "mn0", characterId: who.id, characterName: who.name, state, at: iso, thought: T, reason: "連線逾時", remembered: true })); });
    await step("reading", async () => { const rd = await import("@/lib/reading-storage"); await rd.hydrateReadingStorage();
      for (const i of [1, 2]) { await rd.addBook({ id: `bk${i}`, title: i === 1 ? "雨季" : "一本名字很長很長、長到書背放不下的書", author: "阿樹", format: "txt", totalChapters: 3, createdAt: iso } as never); await rd.saveChapters(`bk${i}`, [0, 1, 2].map(k => ({ id: `bk${i}_${k}`, bookId: `bk${i}`, index: k, title: `第${k + 1}章`, paragraphs: Array.from({ length: 12 }, () => T) })) as never); }
      await rd.saveProgress({ bookId: "bk1", chapterIndex: 0, scrollPosition: 0, companionCharacterId: a.id, progressFraction: .2, lastReadAt: iso } as never);
      await rd.saveAnnotations([{ id: "an1", bookId: "bk1", chapterIndex: 0, paragraphIndex: 1, characterId: a.id, characterName: a.name, content: "這句我喜歡。", createdAt: iso }] as never);
      await rd.saveMark({ id: "mk1", bookId: "bk1", kind: "text", chapterIndex: 0, paragraphIndex: 0, start: 0, end: 8, quote: T.slice(0, 8), color: "apricot", content: "記一下", createdAt: iso } as never); });
    await step("music", async () => { const mu = await import("@/lib/music-storage"); for (const i of [0, 1, 2]) await mu.saveTrack({ id: `tr${i}`, title: ["雨", "一首名字很長很長、長到一定會被切掉的歌", "晚安"][i], artist: ["阿樹", "很長名字的樂團", "小舟"][i], duration: 185, lyrics: "[00:01.00]下雨了\n[00:05.00]慢慢走", liked: i === 0, addedAt: iso } as never, new Blob([new Uint8Array(64)], { type: "audio/mpeg" })); });
    await step("package", async () => { const pk = await import("@/lib/package-storage"); pk.saveParcels(["in_transit", "delivered", "exception"].map((status, i) => ({ id: `pk${i}`, nickname: ["冬天外套", "一個名字很長很長、長到會折行的包裹", ""][i], platform: ["taobao", "shopee", "other"][i], trackingNumber: `SF10000000${i}`, courierHint: "黑貓", createdAt: iso, archived: false, snapshots: { [`SF10000000${i}`]: { provider: "ship24", trackingNumber: `SF10000000${i}`, status, courierName: "黑貓", latestEvent: { time: iso, description: "到達轉運中心", location: "轉運站" }, events: [{ time: iso, description: "到達轉運中心", location: "轉運站" }, { time: iso, description: "已收件", location: null }], checkedAt: iso } } })) as never); });
    await step("ledger", async () => { const lg = await import("@/lib/ledger"); lg.saveLedger({ budget: many ? 98765432 : 12000, entries: lots([0, 1, 2, 3].map(i => ({ id: `lg${i}`, type: i === 3 ? "income" : "expense", amount: [120, 3980, 45, 30000][i] * (many ? 997 : 1), category: ["餐飲", "購物", "交通", "收入"][i], note: ["午餐", "一件名字很長很長的外套，備註也很長", "", "薪水"][i], date: formatIsoDate(new Date()) }))) as never }); });
    await step("vocab", async () => { const vc = await import("@/lib/vocab"); vc.saveVocab(lots(["rain", "incomprehensibility", "quiet", "window"].map((word, i) => ({ id: `vc${i}`, word, meaning: ["雨", "無法理解的性質；難以領會", "安靜的", "窗"][i], example: i ? undefined : "The rain stopped.", box: i + 1, due: today, wrong: i === 1 ? 2 : 0, wrongAt: i === 1 ? iso : undefined, mark: i === 2 || undefined }))) as never); });
    await step("focus", async () => { const fo = await import("@/lib/focus"); kvSet(fo.FOCUS_HISTORY_KEY, JSON.stringify([0, 1, 2].map(i => ({ id: `fo${i}`, characterId: a.id, minutes: 25, endedAt: new Date(now - i * 864e5).toISOString() })))); });
    // 平常看不到入口的：懸浮的兩顆、記憶的復原、常駐認知、刪掉的角色留下的記憶、表情包、群聊話題盒、語氣範本
    await step("entries", async () => {
      saveChatAppSettings({ ...loadChatAppSettings(), quickActionEnabled: set === "floats", promptViewerEnabled: set === "floats" });
      const old = (id: string, metadata: object, over = {}) => ({ id, characterId: a.id, sourceApp: "chat", type: "long_term", content: T.slice(0, 24), importance: .5, createdAt: iso, updatedAt: iso, metadata, ...over });
      await saveMemoryEntry(old("box1", { origin: "box", memberIds: ["mem1", "mem2"], integratedCount: 2, integratedIds: ["mem1", "mem2"] }) as never);
      await saveMemoryEntry(old("old1", { origin: "digest" }, { importance: 1 }) as never);
      await saveMemoryEntry(old("imp1", { origin: "import", importId: "im1" }) as never);
      kvSet(`float_memory_delete_v1_${a.id}`, JSON.stringify([{ id: "x1", at: iso, entries: [old("gone1", {})] }]));
      kvSet("float_memory_delete_v1_gone", JSON.stringify([{ id: "x2", at: iso, characterName: "以前的角色", entries: [{ ...old("gone2", {}), characterId: "gone" }] }]));
      const cog = await import("@/lib/memory-cognition"); await cog.saveCognitionBlock(a.id, "user_likes", [{ text: "喜歡雨天" }, { text: "不吃辣", manual: true }]);
      const sp = await import("@/lib/custom-sticker-storage"), pack = sp.createStickerPack("貓咪"); sp.addStickerByUrlToPack(pack.id, "點頭", "/icon-192.png"); sp.addStickerByUrlToPack(pack.id, "揮手", "/icon-192.png");
      kvSet("float_group_topics_v1", JSON.stringify({ qa_g: { boxes: [{ id: "tb1", title: "週末去哪裡", summary: T, tags: ["週末"], from: iso, to: iso, count: 12, createdAt: iso }] } }));
      const ts = await import("@/lib/real-world/tone-samples"); ts.addToneSample(a.id, "早點睡。");
      const rw = await import("@/lib/real-world/types"); rw.saveRealWorldSettings({ ...rw.loadRealWorldSettings(), privacyZones: [{ id: "z1", name: "家", lat: 1, lng: 1, radiusM: 300 }] } as never);
      const qa = await import("@/lib/qa-chat-store"); await qa.hydrateQaChat(); qa.createQaSession(); void qa.sendQaMessage("通知怎麼開？"); await new Promise(r => setTimeout(r, 400)); qa.stopQaGeneration();
    });
    await step("theme", async () => { const th = await import("@/lib/theme-preset-storage"); th.saveThemePreset("夜色", { themeProfile: {}, iconLayout: {}, widgets: [] } as never); });
    await step("view", async () => { const cv = await import("@/lib/character-view"); if (many) cv.setHiddenIn("story", b.id, true); });
    (window as any).__seedErrs = errs;
    setMsg("done " + errs.join("\n"));
  })(); }, []);
  return <pre id="seed" style={{ padding: 40, whiteSpace: "pre-wrap" }}>{msg}</pre>;
}
