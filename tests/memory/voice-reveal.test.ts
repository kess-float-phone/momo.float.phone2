// 語音條一則則出現：畫面只有已經存進去的；播到一半來新訊息不中斷；同一條只合成一次，重進聊天室也一樣
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import { newChar } from "./helpers/memory-kit";
import { loadChatMessages, persistMessageVoiceAudio, pushChatMessage, type ChatMessage } from "../../lib/chat-storage";
import { parseAIResponse } from "../../lib/rich-message-parser";
import { projectReplies, type ProjectionCache, type RenderChatMessage } from "../../lib/reply-projection";
import { storedIdOf, withVoiceAudio } from "../../lib/rescued-voice";
import { beginReveal, getRevealingBatches, subscribeReveal } from "../../lib/reveal-queue";
import { parseAndSaveResponse } from "../../lib/follow-up-service";
import { readFileSync } from "node:fs";
import * as bilingual from "../../lib/bilingual-text";
import * as tone from "../../lib/voice-tone";

const RAW = "到家了\n\n[語音條:外面風好大，我剛剛差點被吹走]\n\n你吃了沒\n\n我先去洗澡";
const plain = (text: string) => text;
const keep = <T,>(parts: T) => parts;
const kinds = (list: ChatMessage[]) => list.map(m => m.mediaType === "audio" ? `🎤${m.mediaData?.label}` : m.content);

/** 聊天室：同一個編號就是同一個元件，編號不見了元件就拿掉。播放、合成都是假的，只數次數 */
function room(sid: string, rule: (text: string) => string = plain) {
    let cache: ProjectionCache = new Map(), state = loadChatMessages(sid);
    const bubbles = new Map<string, any>(), audio = { made: [] as string[], playing: "", cut: 0 };
    class FakeAudio { constructor(public src: string) { } play() { audio.playing = this.src; return Promise.resolve(); } pause() { if (audio.playing === this.src) { audio.playing = ""; audio.cut += 1; } } removeAttribute() { } load() { } }
    class FakeReader { result = ""; onload = () => { }; readAsDataURL(blob: { text: string }) { this.result = `data:${blob.text}`; this.onload(); } }
    const modules = {
        "@/lib/bilingual-text": bilingual, "@/lib/voice-tone": tone, "@/lib/chat-storage": { persistMessageVoiceAudio },
        "@/lib/tts-service": { resolveVoiceConfig: () => ({ provider: "Minimax", model: "speech-2.8-hd" }), synthesizeSpeech: async (text: string) => { audio.made.push(text); return { text: `${text}#${audio.made.length}` }; } },
    };
    let shown: RenderChatMessage[] = [];
    const draw = () => {
        const live = getRevealingBatches(sid), result = projectReplies(state, { renderDisplayText: rule, normalizeDisplayParts: keep, carriesPanel: () => true, previous: cache, live: new Set(live ? live.split("\n") : []) });
        cache = result.cache; shown = result.projected;
        const voices = shown.filter(m => m.mediaType === "audio");
        for (const [id, bubble] of bubbles) if (!voices.some(m => m.id === id)) { bubble.leave(); bubbles.delete(id); }
        for (const msg of voices) {
            if (!bubbles.has(msg.id)) bubbles.set(msg.id, mountFile("components/chat/message-bubble.tsx", "VoiceMessageBubble", modules, { Audio: FakeAudio, FileReader: FakeReader }));
            bubbles.get(msg.id).nodes = bubbles.get(msg.id).render({ msg, characterId: "c", onUpdate: (u: ChatMessage) => { state = state.map(m => m.id === storedIdOf(u.id) ? withVoiceAudio(m, u.mediaUrl!, u.mediaData!.synthesizedFromText!) : m); } });
        }
        return shown;
    };
    draw();
    return {
        audio, draw, get shown() { return shown; }, add: (m: ChatMessage) => { state = [...state, m]; },
        play: async (which = 0) => {
            const id = shown.filter(m => m.mediaType === "audio")[which].id;
            bubbles.get(id).nodes.find((n: any) => String(n.props.className).startsWith("voice-msg-bubble")).props.onClick();
            for (let i = 0; i < 12; i += 1) await new Promise(resolve => setImmediate(resolve));
            draw();
        },
    };
}

/** 照聊天室那樣一則則存，每存一則就看一次畫面 */
async function live(sid: string, raw: string, options: { sender?: object; rule?: (text: string) => string; stopAfter?: number; onStep?: (step: number, r: ReturnType<typeof room>) => Promise<void> | void } = {}) {
    const screen = room(sid, options.rule), reveal = beginReveal(sid, { instant: true }), batch = `b_${Math.random()}`;
    reveal.batch(batch);
    let step = 0;
    for (const part of parseAIResponse(raw, [], { splitLines: true }).parts) {
        await reveal.wait(part);
        screen.add(pushChatMessage({ sessionId: sid, role: "assistant", content: part.content, mediaType: part.mediaType, mediaData: part.mediaData, responseBatchId: batch, rawResponseText: raw, ...options.sender } as never));
        screen.draw(); step += 1;
        await options.onStep?.(step, screen);
        if (step === options.stopAfter) break;
    }
    reveal.end(); screen.draw();
    return screen;
}

for (const [name, sender] of [["私聊", {}], ["群聊", { senderCharacterId: "c9", senderName: "阿澈", responseRoundId: "r1" }]] as const) {
    test(`${name}：文字、語音、文字、文字，每一步只有已經存的；播到一半不斷；重進再播是同一段`, async () => {
        const { sid } = newChar();
        const screen = await live(sid, RAW, {
            sender, onStep: async (step, r) => {
                assert.deepEqual(r.shown.map(m => m.id), loadChatMessages(sid).map(m => m.id), `第 ${step} 步`);
                assert.equal(r.shown.filter(m => m.mediaType === "audio").length, step >= 2 ? 1 : 0, `第 ${step} 步`);
                if (step === 2) await r.play();
                if (step >= 2) { assert.ok(r.audio.playing, "還在播"); assert.equal(r.audio.cut, 0); }
            },
        });
        assert.ok(screen.audio.playing); assert.equal(screen.audio.cut, 0, "放完之後也不中斷");
        const first = screen.audio.playing, again = room(sid);
        await again.play();
        assert.equal(again.audio.playing, first); assert.deepEqual([screen.audio.made.length, again.audio.made.length], [1, 0]);
    });
}

test("有顯示規則會改字：一樣不提前露出，規則照套，語音條不換編號、不再合成", async () => {
    for (const rule of [(text: string) => text.replaceAll("到家", "回家"), (text: string) => text.replace(/到家了\n*/, ""), (text: string) => text.replaceAll("風好大", "風很大")]) {
        const { sid } = newChar(), steps: number[] = [];
        const screen = await live(sid, RAW, { rule, onStep: async (step, r) => { steps.push(r.shown.length); if (step === 2) await r.play(); } });
        assert.deepEqual(steps, [1, 2, 3, 4]);
        assert.ok(screen.audio.playing); assert.equal(screen.audio.cut, 0);
        assert.deepEqual(kinds(screen.shown).filter(t => !t.startsWith("🎤")), rule(RAW).split("\n\n").filter(t => !t.startsWith("[")));
        const again = room(sid, rule); await again.play();
        assert.equal(again.audio.made.length, 0, "重進不再合成");
    }
});

test("停在一半、還沒補回來的：放完或中止後也不把沒存的畫出來；補回來就接著出現", async () => {
    const { sid } = newChar();
    const screen = await live(sid, RAW, { stopAfter: 1 });
    assert.deepEqual(kinds(screen.shown), ["到家了"]); assert.equal(getRevealingBatches(sid), "");
    assert.deepEqual(kinds(room(sid, text => text.replaceAll("到家", "回家")).shown), ["到家了"], "有規則的也一樣");
});

const oldRow = (sid: string, content: string, over: object = {}) => pushChatMessage({ sessionId: sid, role: "assistant", content, ...over } as never);
test("以前真的漏解析的照樣補救；補出來的語音合成一次，重進不再扣，原本的內容一字不動", async () => {
    for (const [content, count] of [["[語音條:晚安]", 1], ["哈囉\n\n[語音條:晚安]\n\n早點睡", 3]] as const) for (const over of [{}, { responseBatchId: "old", rawResponseText: content }]) {
        const { sid } = newChar(); oldRow(sid, content, over);
        const screen = room(sid); assert.equal(screen.shown.length, count);
        await screen.play(); assert.deepEqual(screen.audio.made, ["晚安"]); assert.ok(screen.audio.playing);
        const [stored] = loadChatMessages(sid);
        assert.equal(stored.content, content); assert.equal(stored.mediaType, undefined); assert.equal(stored.rawResponseText, (over as any).rawResponseText);
        const again = room(sid); await again.play();
        assert.equal(again.audio.playing, screen.audio.playing); assert.equal(again.audio.made.length, 0);
    }
});

test("別批還在出現時，舊訊息的補救不收起來；放完那刻要重算", async () => {
    const { sid } = newChar(); oldRow(sid, "哈囉\n\n[語音條:晚安]\n\n早點睡", { responseBatchId: "old", rawResponseText: "哈囉\n\n[語音條:晚安]\n\n早點睡" });
    await live(sid, RAW, { onStep: (step, r) => assert.equal(r.shown.length, 3 + step) });
    // 真的漏解析、還在出現的那批：放完才補
    const broken = newChar().sid, reveal = beginReveal(broken, { instant: true }); reveal.batch("x");
    oldRow(broken, "[語音條:晚安]", { responseBatchId: "x", rawResponseText: "[語音條:晚安]" });
    const screen = room(broken); let told = 0; const off = subscribeReveal(() => { told += 1; });
    assert.deepEqual(kinds(screen.shown), ["[語音條:晚安]"]); reveal.end(); off();
    assert.ok(told > 0, "放完會通知畫面"); assert.deepEqual(kinds(screen.draw()), ["🎤晚安"]);
});

test("存的字跟原文不一樣（以前重說過、她改過）：照存的；以前照原文合成過的留著，不再扣", () => {
    const show = (data: object, extra: object = {}) => {
        const batch = [{ id: "a", content: "到家了" }, { id: "v", content: "", mediaType: "audio", mediaData: data, ...extra }].map(m => ({ sessionId: "s", role: "assistant", status: "sent", createdAt: "2026-12-30T00:00:00Z", responseBatchId: "b", rawResponseText: "到家了\n\n[語音條:風好大]", ...m })) as never;
        return projectReplies(batch, { renderDisplayText: t => t.replaceAll("到家", "回家"), normalizeDisplayParts: keep, carriesPanel: () => true, previous: new Map(), live: new Set() }).projected[1];
    };
    assert.equal(show({ label: "風真的好大喔" }).mediaData!.label, "風真的好大喔");
    const said = show({ label: "風真的好大喔", synthesizedFromText: "風真的好大喔" }, { mediaUrl: "data:1" });
    assert.deepEqual([said.id, said.mediaUrl, said.mediaData!.label], ["v", "data:1", "風真的好大喔"]);
    assert.equal(show({ label: "風真的好大喔", synthesizedFromText: "風好大" }, { mediaUrl: "data:1" }).mediaData!.label, "風好大");
    assert.equal(show({ label: "她改過的", synthesizedFromText: "風真的好大喔" }, { mediaUrl: "data:1" }).mediaData!.label, "她改過的", "改過就要重新合成");
});

test("他主動傳的、關掉再開補的：走真的存法，一樣只有已存的", async () => {
    const { sid } = newChar(), steps: string[][] = [];
    const screen = room(sid), onSaved = (event: any) => { screen.add(event.detail.message); steps.push(kinds(screen.draw())); };
    window.addEventListener("followup-message-saved", onSaved);
    try { await parseAndSaveResponse(RAW, sid, 0, 1, [], { responseBatchId: "p1" }); } finally { window.removeEventListener("followup-message-saved", onSaved); }
    assert.deepEqual(steps.map(s => s.length), [1, 2, 3, 4]); assert.deepEqual(kinds(room(sid).shown), steps[3]);
    assert.equal(getRevealingBatches(sid), "");
});

test("聊天室三個存回覆的地方和主動傳訊都報了自己是哪一批", () => {
    const code = readFileSync("components/chat/chat-room.tsx", "utf8");
    assert.equal(code.split("reveal.batch(responseBatchId)").length - 1, 3); assert.ok(readFileSync("lib/follow-up-service.ts", "utf8").includes("reveal?.batch(responseBatchId)"));
});

test("外觀：間距跟文字泡泡同一條、寬度由內容撐開、高度照文字泡泡算、失敗的字不換行", () => {
    const css = readFileSync("styles/chat.css", "utf8"), bubble = readFileSync("components/chat/message-bubble.tsx", "utf8");
    assert.ok(css.includes('.chat-msg-wrapper[id^="message-"]:not([data-role="system"]) {')); assert.match(css, /var\(--voice-line\) \+ var\(--voice-edge\)\) \* 1\.2\)/);
    const part = (name: string) => css.slice(css.indexOf(`\n.${name} {`), css.indexOf("}", css.indexOf(`\n.${name} {`)));
    assert.doesNotMatch(part("voice-msg-dur"), /margin-left/); assert.match(part("voice-msg-dur"), /white-space: nowrap/);
    assert.doesNotMatch(bubble.slice(bubble.indexOf("function VoiceMessageBubble")), /minWidth/);
});
