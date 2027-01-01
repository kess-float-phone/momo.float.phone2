// 異地角色主動約：時間寫明是誰那邊的，卡片、聊天、他的日曆對得上；同一個時區的照舊
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { loadOwnerCalendarPlans, upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { createOrGetSession, loadChatMessages, loadChatSessions, saveChatSessions } from "../../lib/chat-storage";
import { acceptFloatInvite, getLiveFloatInvite, inviteBubbleText, loadFloatInvites, maybeSendFloatInvite } from "../../lib/float-invites";
import { kvRemove } from "../../lib/kv-db";

process.env.TZ = "Asia/Taipei"; // 這裡的她在台北，不跟著跑測試的電腦
const day = (offset: number) => new Date(Date.now() + 8 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
/** 她在台北（測試時區）；他那邊由 zone 給。現在是台北晚上 8 點 */
async function ask(zone: string | undefined, time: string) {
    const { id } = newChar(); kvRemove("float_invites_v1"); kvRemove("float_invite_state_v1");
    saveCharacters(loadCharacters().filter(c => c.id === id).map(c => ({ ...c, name: "周遠", timeZone: zone })));
    const session = createOrGetSession(id);
    saveChatSessions(loadChatSessions().map(s => ({ ...s, updatedAt: new Date().toISOString() })));
    setModel((() => JSON.stringify({ place: "看電影", when: `${day(2)} ${time}`, message: "一起看部片？" })) as never);
    const random = Math.random; Math.random = () => 0;
    try { await maybeSendFloatInvite(new Date(`${day(0)}T20:00:00+08:00`)); } finally { Math.random = random; }
    return { id, session, invite: loadFloatInvites().at(-1)!, prompt: calls.join("\n") };
}

test("時區不同：提示詞、訊息、卡片都寫明誰那邊；答應後他的日曆是他那邊的日期和時間", async () => {
    const { id, session, invite, prompt } = await ask("Europe/London", "06:30");
    assert.ok(invite, "有約成");
    assert.match(prompt, /那邊的日期和時間/); assert.match(prompt, /你那邊現在是/);
    const live = getLiveFloatInvite(invite.id)!;
    assert.equal(live.time, "06:30"); assert.equal(live.his!.name, "周遠"); assert.equal(live.his!.date, day(1)); assert.match(live.his!.time, /^2[23]:30$/);
    const said = loadChatMessages(session.id).at(-1)!.content;
    assert.match(said, new RegExp(`${day(2)} 06:30（.+那邊；周遠那邊是 ${day(1)} 2[23]:30）$`));
    assert.equal(inviteBubbleText(said, invite.id), "一起看部片？");
    assert.equal(acceptFloatInvite(invite.id), true);
    const item = loadOwnerCalendarPlans("character", id).flatMap(p => p.items)[0];
    assert.deepEqual([item.date, item.startTime], [day(1), live.his!.time]);
    assert.match(loadChatMessages(session.id).at(-1)!.content, /約好了：.*周遠那邊是/);
    assert.deepEqual([getLiveFloatInvite(invite.id)!.date, getLiveFloatInvite(invite.id)!.time], [day(2), "06:30"], "存進日曆再讀回來還是她那邊的時間");
    upsertCalendarScheduleItem("character", id, getWeekStartIso(new Date(`${item.date}T12:00:00`)), { ...item, startTime: "20:30", endTime: "21:30" });
    assert.match(getLiveFloatInvite(invite.id)!.time, /^0[34]:30$/, "日曆改了，卡片兩邊一起變"); assert.equal(getLiveFloatInvite(invite.id)!.his!.time, "20:30");
});

test("同一個時區：寫法、存檔、日曆都跟以前一樣", async () => {
    const { id, session, invite, prompt } = await ask(undefined, "19:30");
    assert.doesNotMatch(prompt, /兩邊時間不同/); assert.equal(invite.zones, undefined);
    assert.ok(loadChatMessages(session.id).at(-1)!.content.endsWith(`${day(2)} 19:30`));
    acceptFloatInvite(invite.id); const item = loadOwnerCalendarPlans("character", id).flatMap(p => p.items)[0];
    assert.deepEqual([item.date, item.startTime], [day(2), "19:30"]); assert.equal(getLiveFloatInvite(invite.id)!.his, undefined);
});
