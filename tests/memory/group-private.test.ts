import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {
    excludePrivateChatEntries,
    isPrivateChatEntry,
    lastPrivateChatAt,
    MEMBER_PRIVATE_ENTRY_LIMIT,
    pickMemberPrivateEntries,
    type NativeTimelineEntry,
} from "../../lib/short-term-assembler";
import { buildMemberPrivateSection, describeAgo } from "../../lib/group-private-gap";
import { assembleGroupPromptPayload, type GroupMemberData } from "../../lib/llm-prompt-assembler";
import { aiSelfImagineLine } from "../../lib/real-world/prompt";
import type { Character } from "../../lib/character-types";

const entry = (sourceApp: NativeTimelineEntry["sourceApp"], sourceDetail?: NativeTimelineEntry["sourceDetail"], groupSessionId?: string, timestamp = "2026-12-22T00:00:00.000Z", content = "x") =>
    ({ id: `${sourceApp}-${sourceDetail}-${groupSessionId ?? ""}`, sourceApp, sourceDetail, groupSessionId, timestamp, content }) as NativeTimelineEntry;

test("私聊素材：私聊訊息、私聊事件、私聊系統備註、私聊線下算私聊；群聊、群聊線下、其他 App 不算", () => {
    assert.equal(isPrivateChatEntry(entry("chat", "direct")), true);
    assert.equal(isPrivateChatEntry(entry("chat", "system")), true);
    assert.equal(isPrivateChatEntry(entry("chat", "chat_offline")), true);
    assert.equal(isPrivateChatEntry(entry("chat", "group", "g1")), false);
    assert.equal(isPrivateChatEntry(entry("chat", "chat_offline", "g1")), false);
    for (const app of ["moments", "story", "diary", "xiaohongshu", "checkphone", "music", "threads"] as const) {
        assert.equal(isPrivateChatEntry(entry(app, "story")), false, app);
    }
});

test("共用上下文：篩掉所有私聊素材，順序不變", () => {
    const timeline = [
        entry("chat", "direct"), entry("moments"), entry("chat", "group", "g1"),
        entry("chat", "chat_offline"), entry("chat", "chat_offline", "g2"), entry("chat", "system"), entry("diary", "diary_entry"),
    ];
    assert.deepEqual(excludePrivateChatEntries(timeline).map(e => e.id), [
        "moments-undefined-", "chat-group-g1", "chat-chat_offline-g2", "diary-diary_entry-",
    ]);
});

test("成員自己的私聊：最後私聊時間只看私聊與私聊線下；最近幾筆舊到新、有上限、不帶系統備註", () => {
    const timeline = [
        entry("chat", "direct", undefined, "2026-12-20T10:00:00.000Z", "[私聊] 小美: 早"),
        entry("chat", "chat_offline", undefined, "2026-12-21T10:00:00.000Z", "[事件] 一起吃飯"),
        entry("chat", "group", "g1", "2026-12-22T09:00:00.000Z", "[群聊] 大家好"),
        entry("chat", "system", undefined, "2026-12-22T09:30:00.000Z", "[系統指令] x"),
        entry("moments", undefined, undefined, "2026-12-22T09:45:00.000Z", "朋友圈"),
    ];
    assert.equal(lastPrivateChatAt(timeline), Date.parse("2026-12-21T10:00:00.000Z"));
    assert.equal(lastPrivateChatAt([entry("chat", "group", "g1")]), null);
    assert.deepEqual(pickMemberPrivateEntries(timeline), ["[私聊] 小美: 早", "[事件] 一起吃飯"]);
    const many = Array.from({ length: 30 }, (_, i) => entry("chat", "direct", undefined, `2026-12-01T00:${String(i).padStart(2, "0")}:00.000Z`, `第${i}則`));
    const picked = pickMemberPrivateEntries(many);
    assert.equal(picked.length, MEMBER_PRIVATE_ENTRY_LIMIT);
    assert.equal(picked[picked.length - 1], "第29則");
});

test("成員私聊區段：空窗期、剛聊過不說好久不見、背景標示、私聊狀態怎麼影響群裡", () => {
    const now = Date.parse("2026-12-22T12:00:00.000Z");
    const recent = buildMemberPrivateSection({ userName: "小美", lastAt: now - 2 * 3600_000, entries: ["[私聊] 小美: 晚點見"], nowMs: now });
    assert.ok(recent.startsWith("<private_with_user>"));
    assert.ok(recent.includes("私聊空窗期：你和小美上次私聊是 2 小時前。"));
    assert.ok(recent.includes("不要說「好久不見」"));
    assert.ok(recent.includes("群裡其他人都看不到"));
    assert.ok(recent.includes("[私聊] 小美: 晚點見"));
    assert.ok(recent.includes("群裡的小美就是和你私聊的同一個人"));
    assert.ok(recent.includes("也不要在群裡說出私聊的內容"));
    const old = buildMemberPrivateSection({ userName: "小美", lastAt: now - 3 * 86_400_000, entries: [], nowMs: now });
    assert.ok(old.includes("3 天前"));
    assert.ok(!old.includes("好久不見"));
    assert.ok(!old.includes("只當作你心裡的背景"));
    assert.ok(buildMemberPrivateSection({ userName: "小美", lastAt: null, entries: [], nowMs: now }).includes("還沒和小美私聊過"));
    assert.equal(describeAgo(10 * 60_000), "不到 1 小時前");
    assert.equal(describeAgo(14 * 86_400_000), "2 週前");
});

test("群聊組裝：A 的私聊只出現在 A 的成員區塊，不在 B 的區塊、也不在共用的訊息裡", () => {
    const now = Date.parse("2026-12-22T12:00:00.000Z");
    const member = (id: string, name: string, secret: string): GroupMemberData => ({
        character: { id, name, persona: `${name}的人設` } as unknown as Character,
        worldBooks: [],
        privateWithUser: buildMemberPrivateSection({ userName: "小美", lastAt: now - 3600_000, entries: [secret], nowMs: now }),
    });
    const messages = assembleGroupPromptPayload({
        members: [member("a", "阿哲", "阿哲的祕密：週六要求婚"), member("b", "小星", "小星的祕密：其實在吵架")],
        history: [{ id: "m1", sessionId: "g", role: "user", content: "大家早", status: "sent", createdAt: "2026-12-22T11:00:00.000Z" }] as never,
        preset: null,
        regexes: [],
        userName: "小美",
        groupName: "測試群",
    });
    const texts = messages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content));
    const memberBlocks = (name: string) => texts.flatMap(t => [...t.matchAll(new RegExp(`<member name="${name}">[\\s\\S]*?</member>`, "g"))].map(x => x[0]));
    const aBlocks = memberBlocks("阿哲");
    const bBlocks = memberBlocks("小星");
    assert.ok(aBlocks.some(b => b.includes("阿哲的祕密")));
    assert.ok(bBlocks.some(b => b.includes("小星的祕密")));
    assert.ok(!bBlocks.some(b => b.includes("阿哲的祕密")));
    assert.ok(!aBlocks.some(b => b.includes("小星的祕密")));
    // 拿掉所有成員區塊後，剩下的共用內容裡沒有任何人的私聊
    const shared = texts.map(t => t.replace(/<member name="[^"]+">[\s\S]*?<\/member>/g, "")).join("\n");
    assert.ok(!shared.includes("阿哲的祕密"));
    assert.ok(!shared.includes("小星的祕密"));
    // 每段祕密在整份請求裡只出現一次
    assert.equal(texts.join("\n").split("阿哲的祕密").length - 1, 1);
});

test("想像類 App 的本體角色：說明是一起想像的故事，名字照各 App 解析好的使用者名", () => {
    assert.equal(aiSelfImagineLine("小美"), "這是你和小美一起想像的故事，裡面的動作是虛構情節，不代表你有實體。");
    assert.equal(aiSelfImagineLine("  "), "這是你和對方一起想像的故事，裡面的動作是虛構情節，不代表你有實體。");
});

test("想像類 App：本體角色不帶本體規則、改帶一起想像那句；世界觀等其他行照舊；非本體角色不受影響", async () => {
    const { kvSet } = await import("../../lib/kv-db");
    const { REAL_WORLD_KEY } = await import("../../lib/real-world/types");
    const { buildRealWorldPromptBlock } = await import("../../lib/real-world/prompt");
    kvSet(REAL_WORLD_KEY, JSON.stringify({
        weatherEnabled: false, holidaysEnabled: false, user: { city: "台北" },
        characters: { self: { worldView: "ai_self" }, other: { worldView: "same", city: "東京" } },
    }));
    const base = { characterName: "某某", userName: "小美", modelName: "model-x", includeLocation: false, timeAware: false };
    const plain = buildRealWorldPromptBlock({ ...base, characterId: "self" });
    assert.ok(plain.includes("【最高優先】你就是 AI 本身"));
    const imagined = buildRealWorldPromptBlock({ ...base, characterId: "self", imaginative: true });
    assert.ok(!imagined.includes("【最高優先】"));
    assert.ok(!imagined.includes("不要寫動作或身體描寫"));
    assert.ok(imagined.includes("這是你和小美一起想像的故事，裡面的動作是虛構情節，不代表你有實體。"));
    assert.ok(imagined.includes("小美所在地：台北"));
    const other = buildRealWorldPromptBlock({ ...base, characterId: "other" });
    assert.equal(buildRealWorldPromptBlock({ ...base, characterId: "other", imaginative: true }), other);
    assert.ok(!other.includes("一起想像"));
});
