// 每一個會送模型的入口：跑真正的函式，假網路記下送出去的整份；要寫回存檔、不好單獨觸發的用檢視器同一份組裝（標 preview）。
import { A, B, C, GID, NAME, NAME_B, NOW, SID, USER, WEEK, iso, reseed, setReply, sink } from "./prompt-health-setup";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";

type Any = any;
export type Entry = { group: string; name: string; run: () => Promise<unknown>; preview?: true; /** 不是角色的，不用帶人設 */ tool?: true; /** 送出去的字裡一定不能有、一定要有、只能在各自那位自己的私聊段落裡 */ never?: string[]; must?: string[]; apart?: string[] };
export const textOf = (m: LLMMessage) => typeof m.content === "string" ? m.content : ((m.content ?? []) as Any[]).map(p => p.text ?? "").join("");

export async function entries(): Promise<Entry[]> {
  const chat = await import("../../lib/chat-storage"), engine = await import("../../lib/chat-engine"), group = await import("../../lib/group-chat-engine");
  const { loadApiConfigs } = await import("../../lib/settings-storage"), { loadCharacters } = await import("../../lib/character-storage");
  const api = () => loadApiConfigs()[0], him = () => loadCharacters().find(c => c.id === A)!;
  const room = (id: string) => chat.loadChatSessions().find(s => s.id === id)!;
  const out: Entry[] = [];
  const add = (g: string, name: string, run: () => Promise<unknown> | unknown, more: Partial<Entry> = {}) => out.push({ group: g, name, run: async () => run(), ...more });
  const view = { preview: true } as const, tool = { tool: true } as const;

  const priv = (tags: string[], over = {}) => async () => ({ messages: engine.previewMessagesForApi(api(), null, (await engine.buildChatPromptMessages(room(SID), chat.loadChatMessages(SID), { appTags: ["chat", ...tags], paceMarks: true, now: NOW, noLiveLocation: true, ...over } as Any)).llmMessages) });
  const off = [{ id: "o0", sessionId: SID, role: "user", content: "我走到門口了，好想喝紅豆湯", status: "sent", createdAt: iso(NOW - 60_000) }];
  add("私聊", "打字", priv(["text"]), view); add("私聊", "語音通話", priv(["voice"]), view); add("私聊", "視訊", priv(["video"]), view);
  add("私聊", "追一句", priv(["text", "followup"], { followUpAuto: true }), view);
  for (const [name, tag] of [["主動找你", "idle_wake"], ["約好時間找你", "timed_wake"], ["生理期關心", "period_care"], ["隨機出現", "random_visit"], ["說到做到", "said_wake"]]) add("私聊", name, priv(["text", tag], { timedWakeElapsedMinutes: 180 }), view);
  add("私聊", "線下", async () => ({ messages: engine.previewMessagesForApi(api(), null, (await engine.buildChatPromptMessages(room(SID), off as Any, { appTags: ["chat", "offline"], excludeOfflineSessionId: SID, now: NOW, noLiveLocation: true } as Any)).llmMessages) }), view);
  const grp = (id: string, tag: string) => () => group.previewGroupPromptRequestSnapshot(room(id), (tag === "offline" ? [{ ...chat.loadChatMessages(id).at(-1)! }] : chat.loadChatMessages(id)) as Any, { appTags: ["group_chat", tag, ...(id === GID ? [] : ["spectator"])], paceMarks: true } as Any);
  for (const [who, id] of [["群聊", GID], ["圍觀群", `${GID}_s`]]) for (const [name, tag] of [["打字", "text"], ["語音通話", "voice"], ["視訊", "video"], ["線下", "offline"]]) add(who, name, grp(id, tag), view);
  add("群聊", "聊完自己接著聊", () => group.previewGroupPromptRequestSnapshot(room(GID), chat.loadChatMessages(GID), { appTags: ["group_chat", "text", "group_aftertalk"] } as Any), view);
  add("群聊", "臨時群員建議", async () => (await import("../../lib/group-extras")).suggestGroupExtras(room(GID), 3), tool);

  const mom = await import("../../lib/moments-engine");
  add("朋友圈", "發文", () => mom.previewMomentsPostPrompt(A), view); add("朋友圈", "評論", () => mom.previewMomentsCommentPrompt(A, "mo5"), view);
  add("朋友圈", "回覆", () => mom.previewMomentsReplyPrompt(A, "mo4"), view); add("朋友圈", "路人反應", () => mom.previewMomentsNPCPrompt(A, "mo4"), view);

  const friend = await import("../../lib/friend-request-engine");
  const friendStore = await import("../../lib/friend-request-storage");
  add("加好友", "被刪掉後申請", async () => { await friend.triggerDeleteFriendReaction(A); }); 
  add("加好友", "被拒絕後反應", async () => { await friend.triggerRejectReaction(A); });
  void friendStore;

  const diary = await import("../../lib/diary-entry-engine"), diaries = await import("../../lib/diary-entry-storage");
  add("日記", "寫日記", () => diary.generateDiaryEntryForCharacter(A, diaries.loadDiaryEntries()));
  const peekNote = await import("../../lib/note-peek"), myNotes = await import("../../lib/my-notes-storage");
  add("日記", "偷看我的手記", async () => {
    // 照真的走一遍：打開、勾選、之後才寫；沒授權的組不出來
    await myNotes.updatePeekSettings({ enabled: true }, NOW - 3e8); await myNotes.updatePeekSettings({ character: { id: A, on: true } }, NOW - 3e8);
    const note = await myNotes.saveMyNote({ title: "雨天", body: "雨下了三天，想喝紅豆湯" }, NOW - 2e8);
    const { apiConfig, messages } = await peekNote.buildPeekRequest(note!, A);
    return { messages: engine.previewMessagesForApi(apiConfig, null, messages) };
  }, view);
  const letters = await import("../../lib/future-letters");
  add("時光信", "寫信", () => letters.writeFutureLetter(A, "寫寫花店"));
  add("時光信", "回慢信", () => letters.previewLetterPrompt(A, { replyTo: { id: "fx", characterId: A, writtenAt: iso(NOW - 3e8), deliverOn: "2026-12-21", title: "慢信", body: "最近常下雨，想喝紅豆湯。", delivered: true, from: "user", replyPending: true } as Any }), view);

  const dream = await import("../../lib/dream-theatre"), dreams = await import("../../lib/dream-story");
  add("夢境", "偷看（內心）", () => dream.generateDream(A, "inner")); add("夢境", "偷看（動作）", () => dream.generateDream(A, "action"));
  for (const style of ["inner", "action", "hazy"]) for (const [name, action] of [["開場", { kind: "start" }], ["接著寫", { kind: "user", text: "我走過去" }], ["醒來", { kind: "wake" }]] as const) add("夢境", `入夢${style === "inner" ? "內心" : style === "action" ? "動作" : "朦朧"}・${name}`, () => {
    const story = { ...dreams.newDreamStory(A, "", style as Any, false), id: `dream_${style}_${name}`, turns: name === "開場" ? [] : [{ role: "char", text: "他推開門，海水停在門檻外面。", at: 1 }] };
    dreams.saveDreamStory(story as Any); return dreams.generateDreamStoryTurn(story as Any, action as Any);
  });

  const story = await import("../../lib/story-engine");
  const told = [{ id: "s1", sessionId: "st", role: "assistant", rawContent: "<content>他把傘收起來。</content>", createdAt: iso(NOW - 120_000) }, { id: "s2", sessionId: "st", role: "user", rawContent: "我走過去坐下，想喝紅豆湯", createdAt: iso(NOW - 60_000) }];
  add("劇情", "單人", () => story.generateStoryCompletion(A, told as Any)); add("劇情", "多人", () => story.generateStoryCompletion(A, told as Any, { participantIds: [A, B, C] } as Any));
  add("劇情", "獨立劇情", () => story.generateStoryCompletion(A, told as Any, { participantIds: [A, B], storyMemory: { independent: true } } as Any));
  const vn = await import("../../lib/vn-engine"), cc = await import("../../lib/cocreate-engine"), ccs = await import("../../lib/cocreate-storage"), rpg = await import("../../lib/map-rpg-engine");
  const at = (m: number) => iso(NOW - m * 60_000);
  const vnMsg = (i: number, role: string, rawContent: string) => ({ id: `v${i}`, sessionId: "vs", role, rawContent, chapterIndex: 0, createdAt: at(30 - i) });
  const vnH = [vnMsg(1, "assistant", "<scene>燈塔</scene>\n他站在門口。「你來了。」"), vnMsg(2, "user", "我把傘收起來，想喝紅豆湯")];
  add("漫卷", "續寫", () => vn.generateVnCompletion(A, vnH as Any)); add("漫卷", "章節總結", () => vn.summarizeVnChapter(A, vnH as Any), tool);
  const session = () => ({ ...ccs.createDefaultCoCreateSession(A, "霧裡的燈"), messages: [["user", "想寫我們守燈的一晚"], ["assistant", "好，從起霧開始。"], ["user", "接著寫第一章，主角想喝紅豆湯"]].map(([role, text], i) => ({ ...ccs.createCoCreateMessage(role as Any, "write", text, role === "user" ? USER : NAME), createdAt: at(9 - i) })) }) as Any;
  add("共創", "寫作", () => cc.generateCoCreateReply(session(), "write")); add("共創", "討論", () => cc.generateCoCreateReply(session(), "discuss"));
  add("共創", "章節歸檔", () => cc.generateCoCreateChapterAutoArchive(session(), { ...ccs.createNextCoCreateChapter([]), content: "霧漫上來，他把燈點亮。", words: 12 } as Any), tool); add("共創", "整理成記憶", () => cc.generateCoCreateSessionMemory(session()), tool);
  const ctx = { worldLore: "霧海群島，燈塔熄了三座。", currentLocation: "碼頭", eventType: "探索", eventBrief: "碼頭有一盞忽明忽滅的燈", npcName: "老船長", npcPersonality: "寡言", companionNames: [NAME], playerName: USER, recentJournal: ["隊伍抵達碼頭"], keyChoices: [], gameTime: "第1天 · 夜晚", dmDossier: { hiddenTruth: "燈是被人關掉的", npcSecrets: {}, foreshadowing: ["銀環"], plotTwist: "老船長關的燈", endgame: "重新點亮燈塔" }, mainQuestSynopsis: "點亮三座燈塔", mainQuestStages: [{ brief: "找到燈芯" }] } as Any;
  const log = [{ id: "s1", type: "narration", text: "碼頭的霧很重。" }, { id: "s2", type: "player", speaker: USER, text: "我拉住你的袖子，一起過去看看，想喝紅豆湯" }] as Any;
  const decl = [{ speaker: USER, speech: "一起過去看看吧", action: "拉住袖子" }, { speaker: NAME, speech: "走慢一點。", action: "提燈走在前面" }];
  add("地圖冒險", "建立世界", () => rpg.generateWorldSkeleton("霧海群島", [], api(), {}), tool); add("地圖冒險", "事件開場", () => rpg.expandEvent(ctx, [A], api()));
  add("地圖冒險", "角色回應", () => rpg.companionDeclare(A, api(), log)); add("地圖冒險", "事件裡的反應", () => rpg.characterReact(A, "燈滅了", "", api()));
  add("地圖冒險", "角色回應離開", () => rpg.companionDeclare(A, api(), log, undefined, 60, { instruction: "{{user}}剛才決定離開當前事件。請以你的身份回應。" } as Any));
  add("地圖冒險", "每輪裁定", () => rpg.resolveRound(ctx, decl as Any, api())); add("地圖冒險", "結局", () => rpg.generateEnding(ctx, api()));
  add("地圖冒險", "冒險總結", () => rpg.generateAdventureSummary({ worldId: "w1", gameDay: 1, agents: [{ characterId: A }], journal: [{ timestamp: "第1天", locationName: "碼頭", text: "一起查看碼頭的燈" }] } as Any, "霧海群島", api()), tool);

  const iv = await import("../../lib/interview-magazine-engine");
  const talk = [{ id: "i1", role: "host", content: "最近一次想停下來是什麼時候？", createdAt: at(9) }, { id: "i2", role: "character", speakerCharacterId: A, speakerName: NAME, content: "上禮拜，船修到一半，想喝紅豆湯。", createdAt: at(8) }, { id: "i3", role: "user", content: "他那天很晚才回我。", createdAt: at(7) }] as Any;
  const ivp = { theme: "停下來的時候", characterIds: [A, B] };
  add("在場", "開場", () => iv.generateHostOpening(ivp.theme, ivp.characterIds)); add("在場", "追問嘉賓", () => iv.generateHostQuestion({ ...ivp, transcript: talk, target: "character", phase: "對談" }));
  add("在場", "追問使用者", () => iv.generateHostQuestion({ ...ivp, transcript: talk, target: "user", phase: "對談" })); add("在場", "嘉賓回答", () => iv.generateCharacterInterviewAnswer({ ...ivp, characterId: A, question: "那天修到一半在想什麼？", transcript: talk, round: 2, lastUserAnswer: "他那天很晚才回我。" }));
  add("在場", "成刊", () => iv.composeInterviewArticle({ ...ivp, transcript: talk, issueNumber: 1 }));

  const cal = await import("../../lib/calendar-engine"), batch = await import("../../lib/calendar-batch");
  add("排日程", "單人（這週剩下的）", () => cal.previewCalendarPromptPayload("character", A, WEEK[0]), view);
  add("排日程", "單人（下一週）", () => cal.generateWeeklyCalendarSchedule("character", A, "2026-12-28", undefined, { useOutline: true }));
  add("排日程", "好幾位一起排", () => batch.generateScheduleBatches([A, B, C], "2026-12-28"));
  add("排日程", "推測作息", async () => (await import("../../lib/char-routine")).generateCharRoutine(him()), tool);

  const phone = await import("../../lib/checkphone-engine");
  add("查手機", "桌面清單", () => phone.generateCheckPhoneManifest(A));
  for (const [id, label] of Object.entries({ phone: "電話", messages: "簡訊", browser: "瀏覽器", photos: "相簿", chat: "聊天", shopping: "購物", assets: "資產", notes: "備忘錄", reading: "閱讀", xiaohongshu: "小紅書", takeout: "外送", weibo: "微博", douyin: "抖音", email: "信箱", music: "音樂", x: "X", reddit: "Reddit", youtube: "YouTube", bilibili: "B站", instagram: "Instagram", telegram: "Telegram", steam: "Steam", douban: "豆瓣" })) add("查手機", label, () => phone.previewCheckPhonePromptPayload(A, id as Any), view);
  add("查手機", "一次好幾個 App", () => phone.generateCheckPhoneAppBatch(A, ["notes", "chat", "photos", "browser"]));

  const xhs = await import("../../lib/xiaohongshu-engine"), xs = (await import("../../lib/xiaohongshu-storage")).loadXiaohongshuState().settings;
  const comment = (id: string, text: string, over = {}) => ({ id, authorType: "user", authorId: "user", authorName: "花店小滿", text, createdAt: at(5), likeCount: 0, liked: false, replies: [], ...over });
  const note = (over = {}) => ({ id: "x1", type: "image", source: "user", authorId: "user", authorName: "花店小滿", title: "雨天的花", body: "今天包了好多束花，想喝紅豆湯。", coverIcon: "", tone: "", tags: [], likeCount: 1, saveCount: 0, commentCount: 1, liked: false, saved: false, recentLikeNames: [], recentSaveNames: [], comments: [comment("c1", "有人要一起去喝湯嗎")], createdAt: at(60), updatedAt: at(60), ...over }) as Any;
  add("小紅書", "路人首頁", () => xhs.generateXiaohongshuNpcFeed(xs), tool); add("小紅書", "路人對你的筆記", () => xhs.generateXiaohongshuNpcReactionForUserPost(note(), xs), tool);
  add("小紅書", "路人回你", () => xhs.generateXiaohongshuNpcReplyToUserComment(note(), note().comments[0], xs), tool); add("小紅書", "更多留言", () => xhs.generateXiaohongshuNpcMoreComments(note(), xs), tool);
  add("小紅書", "路人私訊", () => xhs.generateXiaohongshuNpcDmReply({ thread: { id: "t", accountId: "n", accountName: "路人", messages: [{ id: "m", role: "user", text: "你好", createdAt: at(1) }] }, account: { id: "n", name: "路人" }, settings: xs, messages: [], userProfile: { nickname: "花店小滿" } } as Any), tool);
  add("小紅書", "角色逛", () => xhs.generateXiaohongshuCharacterActivity(A, [note()], xs)); add("小紅書", "角色看你的筆記", () => xhs.generateXiaohongshuCharacterReactionToUserPost(A, note(), xs));
  add("小紅書", "角色回留言", () => xhs.generateXiaohongshuCharacterReplyToUserComment(A, note({ source: "character", authorId: A, authorName: NAME }), note().comments[0], undefined, xs)); add("小紅書", "被 @", () => xhs.generateXiaohongshuCharacterMentionReply(A, note(), note().comments[0], undefined, xs));
  add("脆", "回覆", async () => (await import("../../lib/threads-reply-engine")).generateThreadsReply({ id: "p", text: "今天好累，想喝紅豆湯", timestamp: at(30), author: { name: USER } } as Any, A, []));

  const wall = await import("../../lib/notewall-engine");
  const sticky = { id: "n1", boardId: "b", authorType: "user", authorId: "u", authorName: "路人", isAnonymous: false, summary: "雨", body: "雨下了三天，想喝紅豆湯", x: 0, y: 0, width: 1, height: 1, size: "m", createdAt: at(50), updatedAt: at(50) } as Any;
  add("便籤牆", "寫便籤", () => wall.generateNoteWallCharacterNote(A, [sticky])); add("便籤牆", "回便籤", () => wall.generateNoteWallCharacterReplies(A, [{ note: sticky, comments: [] }] as Any));
  const reading = await import("../../lib/reading-engine");
  add("閱讀", "批註", () => reading.generateAnnotationBatch({ id: "b1", title: "潮聲" } as Any, "一", [{ chapterIndex: 0, paragraphIndex: 0, text: "霧退了，有人在煮紅豆湯。" }] as Any, [], A));
  add("閱讀", "一起討論", () => reading.generateReadingChat(room(SID), { id: "b1", title: "潮聲" } as Any, { chapterTitle: "一", chapterContent: "[1] 霧退了。", annotations: [], marks: [], focusChapterIndex: 0, paragraphIndexes: [0] } as Any, A));
  const dwell = await import("../../lib/dwelling-engine");
  for (const [name, mode] of [["房間", "full"], ["換擺設", "items"], ["探索", "explore"]]) add("棲所", name, () => dwell.previewDwellingPromptPayload(A, mode as Any), view); add("棲所", "看一樣東西", () => dwell.generateItemHtml(A, "書房", "書桌", "紙條", "折過的紙"));
  const shop = await import("../../lib/shopping-engine");
  add("購物", "逛", () => shop.generateShoppingCatalog("雨天用品"), tool); add("購物", "搜尋", () => shop.generateShoppingSearchResults("雨鞋", ""), tool);

  const mix = await import("../../lib/mixology/engine"), cellar = await import("../../lib/mixology/storage");
  add("調酒", "對話", async () => {
    cellar.saveMixMaterial({ id: "mx", kind: "character", name: "夜班酒保", charName: NAME, sourceCharacterId: A, openings: ["「還沒打烊。」"], createdAt: 1, updatedAt: 1 } as Any);
    const id = mix.startMixSession({ id: "r1", name: "試喝", slots: { character: [{ materialId: "mx" }] }, createdAt: 1, updatedAt: 1 } as Any).id;
    await mix.generateMixReply(id, "有熱的嗎");
  });
  const market = await import("../../lib/black-market-storage"), scene = await import("../../lib/black-market-scene-engine");
  const open = () => { market.copyBlackMarketTheaterToVault(market.getBlackMarketCatalog()[0]); return market.startBlackMarketSceneSession({ localTheaterId: market.getOwnedBlackMarketTheaters()[0].localId, characterId: A, characterName: NAME, userName: USER }).session!; };
  add("黑市", "小劇場", () => scene.generateBlackMarketSceneReply(open().id, "我推開門")); add("黑市", "小劇場總結", async () => { setReply("<content>他看了你一眼。</content>"); const s = open(); await scene.generateBlackMarketSceneReply(s.id, "我推開門"); sink.length = 0; await scene.summarizeAndRecordBlackMarketScene(s.id); }, tool);
  const strategy = await import("../../lib/strategy-book");
  for (const [name, kind] of [["開一局小說", "novel"], ["開一局遊戲世界", "world"], ["請他出題", "quiz"]] as const) add("攻略本", name, () => strategy.previewStrategyPrompt(A, kind), view);
  const game = await import("../../lib/game-engine");
  add("小遊戲", "角色包（完整）", () => game.buildGameRolePackage({ characterId: A, mode: "full" }), view); add("小遊戲", "角色包（輕量）", () => game.buildGameRolePackage({ characterId: A, mode: "light", recent: true } as Any), view);

  add("陪伴短句", "陪專注", async () => (await import("../../lib/focus")).sayFocusEnd({ characterId: A, minutes: 25, calls: 0 } as Any)); add("陪伴短句", "背單字", async () => (await import("../../lib/vocab")).sayVocabCheer(A, 10, 2));
  add("陪伴短句", "記帳回顧", async () => { const l = await import("../../lib/ledger"); return l.getLedgerRecap("2026-01", A, l.summarizeMonth([], "2026-01"), 1000, true); });
  add("他的生活", "此刻", async () => (await import("../../lib/now-moment")).getNowMoment(A, true)); add("他的生活", "目標", async () => (await import("../../lib/char-goals")).suggestCharGoals(A));
  add("他的生活", "錢包結算", async () => { const w = await import("../../lib/char-wallet"); w.setCharWalletEnabled(A, true); w.setCharWalletBalance(A, 8000); return w.settleCharWalletSchedule(A, new Date(NOW + 20 * 3_600_000)); }, tool);
  add("他的生活", "看你手機", async () => { const { kvSet } = await import("../../lib/kv-db"), peek = await import("../../lib/peek-phone"); kvSet("float_threads_auth_v1", JSON.stringify({ token: "stub", username: "t", savedAt: NOW })); kvSet("float_threads_posts_v1", JSON.stringify([{ id: "p1", text: "下班要搭船" }])); peek.setPeekPrefs(A, { enabled: true, sources: ["threads"] } as Any); return peek.generatePeek(A); });
  add("他的生活", "主動邀約", async () => { const f = await import("../../lib/float-invites"), { kvRemove } = await import("../../lib/kv-db"); kvRemove("float_invite_state_v1"); f.setInviteInterval(A, 1); f.setInviteInterval(B, 0); f.setInviteInterval(C, 0); const noon = new Date("2026-12-22T12:00:00+08:00"); Math.random = () => 0; await f.maybeSendFloatInvite(noon); });
  add("角色", "簡短人設", async () => (await import("../../lib/brief-persona")).generateBriefPersonaText(him()), tool); add("角色", "生成配角", async () => (await import("../../lib/npc-generator")).generateSupportingCharacters(A, "", 1), tool);
  add("角色", "角色之間的關係", async () => (await import("../../lib/npc-import")).suggestCastRelations(loadCharacters().map(c => ({ id: c.id, name: c.name, persona: c.persona })) as Any), tool);

  const { loadMemoryEntries } = await import("../../lib/memory-storage");
  add("記憶", "整理私聊", async () => (await import("../../lib/memory-summarizer")).runSummarizationPipeline(A, NAME, { force: true } as Any), tool);
  add("記憶", "核心記憶", async () => (await import("../../lib/core-memory-builder")).runCoreMemoryPipeline(A, NAME, { force: true }), tool);
  add("記憶", "記在心上", async () => { const batchM = (await loadMemoryEntries(A)).filter(m => m.type === "long_term").slice(0, 5); return (await import("../../lib/memory-cognition")).rewriteCognition(A, NAME, batchM.map(m => m.content).join("\n"), "", undefined, undefined, { batch: batchM, all: batchM }); }, tool);
  add("記憶", "回頭看看", async () => (await import("../../lib/memory-digest")).runDigest(A, NAME, { force: true }), tool);
  add("記憶", "重新評分", async () => { await (await import("../../lib/memory-storage")).saveMemoryEntry({ id: "rs", characterId: A, sourceApp: "chat", type: "long_term", content: "一起整理花店的倉庫。", importance: 1, createdAt: iso(NOW), updatedAt: iso(NOW), metadata: { batchId: "b1" } } as Any); return (await import("../../lib/memory-rescore-runner")).rescoreOldMemories(A, NAME); }, tool);
  add("記憶", "匯入", async () => (await import("../../lib/memory-import-runner")).startMemoryImport(A, NAME, "2026/12/01 小滿：今天花店很忙\n2026/12/01 周遠：辛苦了"), tool);
  add("其他", "思考翻譯", async () => (await import("../../lib/reasoning-translate")).translateReasoningText("He wants to answer briefly."), tool);
  add("其他", "助手", async () => (await import("../../lib/mascot-engine")).mascotChatWithTools({ page: "settings", mode: "idle", label: "設定", fields: {} } as Any, [{ id: "u", role: "user", text: "字太小了怎麼調", createdAt: NOW }] as Any, []), tool);
  // 放最後：要他剛回過話才會判斷，會多一則私聊
  add("他的生活", "心情判斷", async () => { const m = await import("../../lib/mood-tracker"); m.setMoodTrackEnabled(A, true); chat.pushChatMessage({ sessionId: SID, role: "assistant", content: "那我去買。", createdAt: iso(NOW) } as Any); await m.assessMood(A, SID); }, tool);
  // 許河沒寫過信，才會附上這一小段
  add("私聊", "回覆裡可以另外寫信", async () => ({ messages: [{ role: "system", content: (await import("../../lib/his-letters")).hisLetterOffer(C, USER, { his: "", hers: "" }, NOW) }] }), view);
  // 重寫時寫了哪裡不對的那一次
  const why = "太長了，不像他會說的話";
  add("重寫原因", "漫卷", () => vn.generateVnCompletion(A, vnH as Any, { reason: why, rejected: "他站在門口。" }));
  add("重寫原因", "劇情", () => story.generateStoryCompletion(A, told as Any, { rewrite: { reason: why, rejected: "他把傘收起來。" } } as Any));
  for (const [name, mode] of [["共創寫作", "write"], ["共創討論", "discuss"]] as const) add("重寫原因", name, () => cc.generateCoCreateReply(session(), mode, undefined, { reason: why, replaced: [ccs.createCoCreateMessage("assistant", mode as Any, "燈亮了。", NAME)] }));
  add("重寫原因", "黑市", async () => { setReply("<content>他看了你一眼。</content>"); const s = open(); await scene.generateBlackMarketSceneReply(s.id, "我推開門"); const last = market.getBlackMarketSceneSession(s.id)!.messages.at(-1)!; sink.length = 0; await scene.generateBlackMarketSceneReply(s.id, "", { replaceFrom: last.id, reason: why }); });
  add("重寫原因", "獨家特調", async () => { const id = mix.startMixSession({ id: "r2", name: "試喝", slots: { character: [{ materialId: "mx" }] }, createdAt: 1, updatedAt: 1 } as Any).id; await mix.generateMixReply(id, "有熱的嗎"); sink.length = 0; await mix.rerollMixReply(id, undefined, undefined, why); });
  add("重寫原因", "棲所", async () => { await (await import("../../lib/dwelling-storage")).saveDwellingLayout(A, { rooms: [{ id: "r", name: "書房", description: "靠窗", furniture: [{ id: "f", name: "書桌", items: [{ id: "i", name: "紙條", description: "舊的" }] }] }] } as Any); return dwell.generateDwellingLayout(A, "items", why); });
  // 要夠長的群才會整理，另開一個，放最後才不會混進別的入口
  add("群聊", "話題分箱", () => {
    const old = { ...room(GID), id: "g_topic", groupName: "買菜群" };
    chat.saveChatSessions([...chat.loadChatSessions().filter(s => s.id !== old.id), old] as Any);
    for (let i = 0; i < 80; i++) chat.upsertImportedChatMessage({ id: `gt${i}`, sessionId: old.id, role: i % 2 ? "assistant" : "user", ...(i % 2 ? { senderCharacterId: B, senderName: NAME_B } : {}), content: `第${i}句，週末去市場買蔥。`, status: "sent", createdAt: iso(NOW - (200 - i) * 60_000) } as Any);
    return group.runGroupTopicBoxes(old as Any, USER, { manual: true });
  }, tool);
  return [...out, ...await (await import("./prompt-scenes")).sceneEntries(out)];
}

export type Sent = { group: string; name: string; tool: boolean; calls: LLMMessage[][]; preview: boolean; error?: string } & Pick<Entry, "never" | "must" | "apart">;
export async function runEntry(entry: Entry): Promise<Sent> {
  sink.length = 0; reseed(); setReply("好。");
  let error: string | undefined, made: Any;
  try { made = await entry.run(); } catch (e) { error = e instanceof Error ? e.message : String(e); }
  const calls = entry.preview ? (made?.messages ? [made.messages] : []) : sink.map(list => list);
  return { group: entry.group, name: entry.name, tool: !!entry.tool, preview: !!entry.preview, never: entry.never, must: entry.must, apart: entry.apart, calls, ...(calls.length ? {} : { error: error ?? "沒有送出" }) };
}
