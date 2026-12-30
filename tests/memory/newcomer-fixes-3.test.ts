// 新手走查第三輪：看得懂、知道會用幾次 API、按了知道結果
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mountFile } from "./helpers/mount-file";
import * as kv from "../../lib/kv-db";
import * as settings from "../../lib/settings-storage";
import * as characters from "../../lib/character-storage";
import * as letters from "../../lib/future-letters";
import * as lyrics from "../../lib/music-lyrics";
import * as calendar from "../../lib/calendar-engine";
import * as failures from "../../lib/calendar-failures";
import { isCallCancelMarker } from "../../lib/call-marker";
import { DATA_MODULES } from "../../lib/data-management/modules";
import type { CalendarScheduleItem } from "../../lib/calendar-types";

const read = (file: string) => readFileSync(file, "utf8");
const words = (nodes: { props: Record<string, any> }[]) => nodes.flatMap(n => [n.props.children].flat(9)).filter(c => typeof c === "string" || typeof c === "number").join("");
const NOTICE = "offline_push_revamp_notice_2026_08_v1";

test("6 加好友前寫明約用幾次 API：關掉自動排日程就只寫 1 次", () => {
    const at = (on: boolean) => words(mountFile("components/chat/add-friend-cost.tsx", "AddFriendCost", { "@/lib/auto-schedule": { isAutoScheduleEnabled: () => on } }).render({ characterId: "c1" }));
    assert.match(at(true), /2 次 API/);
    assert.match(at(false), /1 次 API/);
    for (const file of ["chat-contacts-list", "chat-message-list"]) assert.match(read(`components/chat/${file}.tsx`), /<AddFriendCost characterId=/);
    assert.match(read("components/chat/group-create-modal.tsx"), /建立後他們會先開口，用 1 次 API/);
});

test("8、11 畫面上沒有看不懂的詞", () => {
    for (const file of ["chat/chat-settings-panel", "chat/mascot-chat-room"]) assert.doesNotMatch(read(`components/${file}.tsx`), /狀態區宏|文字協定/);
    assert.doesNotMatch(read("components/chat/keyboard-auto-send-debounce-item.tsx").replace(/\/\/.*/g, ""), /觸發回覆/);
    assert.doesNotMatch(read("components/chat-reasoning-visibility-controller.tsx"), /textContent = "[^"]*思維鏈/);
    for (const file of ["calendar-app", "calendar/month-page", "calendar/detail-page"]) assert.doesNotMatch(read(`components/${file}.tsx`), /週期設定|\} 條/);
});

test("9 排這一週前寫明會用幾次 API", () => {
    assert.match(read("components/calendar-app.tsx"), /會用 1 次 API，沒排完會再用 1 次補/);
});

const item = (id: string, date: string) => ({ id, date, updatedAt: "a" }) as CalendarScheduleItem;
test("10 沒排成的原因留在那幾天；排成功、那天的行程變了就收掉；別人、別天看不到", () => {
    const kept = item("m", "2026-12-31");
    failures.noteScheduleFailure("character:c1", ["2026-12-30", "2026-12-31"], { text: "沒排成", scope: "week" }, date => date === "2026-12-31" ? [kept] : []);
    assert.equal(failures.scheduleFailureOn("character:c1", "2026-12-30", [])?.text, "沒排成");
    assert.equal(failures.scheduleFailureOn("character:c1", "2026-12-31", [kept])?.scope, "week");
    assert.equal(failures.scheduleFailureOn("character:c2", "2026-12-30", []), null);
    assert.equal(failures.scheduleFailureOn("character:c1", "2027-01-01", []), null);
    assert.equal(failures.scheduleFailureOn("character:c1", "2026-12-30", [item("new", "2026-12-30")]), null);
    failures.clearScheduleFailures("character:c1", ["2026-12-30"]);
    assert.equal(failures.scheduleFailureOn("character:c1", "2026-12-30", []), null);
});

test("10 真的去排、沒排成的會帶 calls（才記原因）；這週過完了、別處正在排的不帶", async () => {
    const id = characters.createCharacter({ name: "示範", persona: "", avatar: null }).id;
    settings.saveApiConfigs([]);
    const week = calendar.remainingWeekDates("2099-01-05", "2099-01-05");
    const noApi = await calendar.generateWeeklyCalendarSchedule("character", id, "2099-01-05");
    assert.equal(week.length, 7);
    assert.equal(noApi.success, false);
    assert.notEqual(noApi.calls, undefined);
    const past = await calendar.generateWeeklyCalendarSchedule("character", id, "2020-01-06");
    assert.equal(past.calls, undefined);
});

test("12 送到了、沒有能用的 API：寫得出原因；設好就回到等他回信，回信沒寫成的照舊", () => {
    const letter = { id: "l1", characterId: "c1", from: "user", body: "嗨", delivered: true, replyPending: true, writtenAt: "2026-12-01T00:00:00.000Z" } as unknown as letters.FutureLetter;
    settings.saveApiConfigs([]);
    settings.saveBindingConfig({ globalDefaults: {}, characterBindings: [] } as any);
    assert.equal(letters.isLetterWaitingForApi(letter), true);
    assert.equal(letters.isLetterWaitingForApi({ ...letter, replyTries: 1 }), false);
    assert.equal(letters.isLetterWaitingForApi({ ...letter, delivered: false }), false);
    assert.equal(letters.isLetterWaitingForApi({ ...letter, replyPending: false }), false);
    settings.saveApiConfigs([{ id: "a1", name: "示範", provider: "openai", apiKey: "demo", baseUrl: "https://fake.example/v1", defaultModel: "demo" } as any]);
    settings.saveBindingConfig({ globalDefaults: { apiConfigId: "a1" }, characterBindings: [] } as any);
    assert.equal(letters.isLetterWaitingForApi(letter), false);
});

test("12 沒設 API 時不算試過；設好之後不用按，自動回一次", async () => {
    const { id } = newChar();
    const before = settings.loadApiConfigs(), sent = letters.sendSlowLetter(id, "嗨", 1, new Date(Date.now() - 10 * 86400000));
    const mine = () => letters.loadFutureLetters().find(l => l.id === (sent.ok ? sent.letter.id : ""))!;
    const wait = () => new Promise(resolve => setTimeout(resolve, 80));
    setModel(() => "收到了。");
    settings.saveApiConfigs([]);
    letters.deliverDueFutureLetters();
    await wait();
    assert.equal(calls.length, 0);
    assert.equal(letters.isLetterWaitingForApi(mine()), true);
    settings.saveApiConfigs(before);
    assert.equal(letters.isLetterWaitingForApi(mine()), false);
    letters.deliverDueFutureLetters();
    await wait();
    assert.equal(calls.length, 1);
    assert.equal(mine().reply ?? mine().replyDraft, "收到了。");
});

test("13 請他寫、寄信給他，按之前都寫明會用 API", () => {
    const page = read("components/letters/letter-write.tsx");
    assert.match(page, /送到後他會回信，用 1 次 API/);
    assert.match(page, /寄到，用 1 次 API/);
});

test("14 停止一起聽之後標籤留著，再按就打開；沒在放歌時不出現", () => {
    let playing = true;
    const chip = mountFile("components/chat/listen-together-chip.tsx", "ListenTogetherChip", { "@/lib/music-lyrics": lyrics, "@/lib/music-context": { useMusicControlsOptional: () => ({ isPlaying: playing, currentTrack: { id: "t", title: "歌" } }) } });
    const show = () => chip.render({ sessionId: "s1" });
    assert.match(words(show()), /一起聽中/);
    lyrics.setListenTogetherOff("s1", true);
    assert.match(words(show()), /沒有一起聽/);
    show().find(n => n.type === "button")!.props.onClick();
    assert.equal(lyrics.isListenTogetherOff("s1"), false);
    assert.match(words(show()), /一起聽中/);
    playing = false;
    assert.equal(show().length, 0);
});

test("15、16 沒有公共服務就不說有；放歌前知道他會看到", () => {
    const page = read("components/music/music-app.tsx");
    assert.match(page, /DEFAULT_NETEASE_API_BASE \? "預設使用公共服務/);
    assert.match(page, /LISTEN_NOTE\}/);
});

test("22 沒接通就取消的通話紀錄寫「已取消」", () => {
    const room = read("components/chat/chat-room.tsx");
    assert.match(room, /cancelled = c\.includes\(`取消了\$\{kw\}`\) \|\| c\.includes\(`取消了群\$\{kw\}`\)/);
    assert.match(room, /vcGroup\.cancelled \? " 已取消"/);
});

test("17 裝置歌曲按過喜歡的有一顆愛心，沒按過的照舊；愛心只是記號；播放頁按完清單會重讀", () => {
    const app = read("components/music/music-app.tsx"), list = app.slice(app.indexOf("function SongList("), app.indexOf("// ── Online Search Tab"));
    const heart = list.match(/\{track\.liked && \(\s*<svg className="music-song-liked" role="img" aria-label="已喜歡"[\s\S]*?<path d="([^"]+)"/)!;
    assert.ok(read("components/music/music-player.tsx").includes(heart[1]), "跟播放頁同一顆");
    assert.match(read("styles/music.css"), /\.music-song-liked \{[^}]*color: var\(--c-music-liked\)/);
    assert.match(read("components/music/music-player.tsx"), /if \(saved\) window\.dispatchEvent\(new Event\("music-library-updated"\)\)/);
    assert.match(app, /addEventListener\("music-library-updated"/);
});

test("21 沒接通就取消：他不自動回；接通後掛斷、私聊來電沒接照舊；群聊拒接照舊不回", () => {
    const room = read("components/chat/chat-room.tsx");
    const body = room.match(/const returnFromCall = (\(hide[\s\S]*?\n    \});/)![1].replace("hide: () => void, declined?: boolean", "hide, declined");
    const replies = (content: string, declined?: boolean) => {
        let count = 0, hidden = 0;
        const stored = [{ content: "[我取消了語音通話]" }, { content: "嗯" }, { content }];
        new Function("setCallMinimized", "needsInitialScrollRef", "prevMsgCountRef", "syncMessagesFromStorage", "loadChatMessages", "session", "isCallCancelMarker", "triggerReply", `return ${body}`)(
            () => { }, {}, {}, () => { }, (_: string, limit: number) => stored.slice(-limit), { id: "s" }, isCallCancelMarker, () => { count += 1; })(() => { hidden += 1; }, declined);
        assert.equal(hidden, 1);
        return count;
    };
    for (const kind of ["語音通話", "視訊通話", "群語音通話", "群視訊通話"]) {
        assert.equal(replies(`[我取消了${kind}]`), 0, kind);
        assert.equal(replies(`[我結束通話了${kind}]`), 1, kind);
        assert.equal(replies(`[我結束通話了${kind}](時長 00:03)`), 1, kind);
        assert.equal(replies(`[我拒絕了${kind}]`), 1, kind);
    }
    assert.equal(replies("[我拒絕了群語音通話]", true), 0);
    assert.equal(replies("我取消了語音通話"), 1, "聊天裡提到的不算");
    assert.equal(room.match(/onEnd=\{(?:declined|\(\)) => returnFromCall\(/g)!.length, 4);
    // 取消鍵：先寫那則，下一步就結束，中間沒有別的
    for (const [file, text] of [["voice", "語音通話"], ["video", "視訊通話"], ["group", "群${callTypeLabel}"]]) {
        const source = read(`components/chat/${file}-call-screen.tsx`);
        assert.ok(new RegExp(`\\[我取消了${text.replace(/[${}]/g, "\\$&")}\\]\`,?\\s*\\}\\);\\s*onEnd\\(\\);`).test(source), file);
    }
});

test("26 公告：全新的不跳；用過沒看過的照跳；看過的不跳，只清快取之後也不跳", () => {
    const pops = (chars: number) => {
        const later: (() => void)[] = [];
        const view = mountFile("components/offline-push-revamp-announcement.tsx", "OfflinePushRevampAnnouncement", {
            "@/lib/kv-db": kv, "@/lib/character-storage": { loadCharacters: () => Array(chars).fill({}) }, "@/lib/settings-storage": { loadApiConfigs: () => [] },
        }, { window: { setTimeout: (fn: () => void) => later.push(fn), clearTimeout() { } } });
        view.render();
        later.forEach(fn => fn());
        return view.render().length > 0;
    };
    kv.kvRemove(NOTICE);
    assert.equal(pops(0), false, "全新");
    assert.equal(pops(2), false, "全新的後來加了角色或還原了備份");
    kv.kvRemove(NOTICE);
    assert.equal(pops(2), true, "用過沒看過");
    kv.kvSet(NOTICE, "acknowledged");
    assert.equal(pops(2), false, "看過");
    for (const source of DATA_MODULES.find(m => m.id === "cache")!.sources) assert.ok("excludeKeys" in source && source.excludeKeys?.includes(NOTICE), "清快取不會清掉");
});
