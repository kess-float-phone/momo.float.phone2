import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { XIA, installFakeNetwork, setupHer } from "./helpers/her-setup";
import "./helpers/fake-idb";
import { previewInterviewMagazinePromptPayload } from "../../lib/interview-magazine-engine";
import { loadBindingConfig, loadWorldBooks, saveBindingConfig, saveWorldBooks } from "../../lib/settings-storage";

test("主持人只讀常駐和提到的條目，有上限；親密的書不帶；機密不當已知的事問", async () => {
  installFakeNetwork([]);
  await setupHer(Date.now());
  const entry = (uid: number, key: string, content: string, more = {}) => ({ uid, key, keysecondary: "", comment: "", content, constant: false, selective: false, disable: false, insertion_order: uid, ...more });
  const plot = Array.from({ length: 300 }, (_, i) => entry(i + 10, i < 40 ? "燈塔" : `沒人提${i}`, `${i < 40 ? "燈塔舊事" : "無關劇情"}${i}。`));
  const book = { id: "iv-plot", name: "劇情", entries: [entry(1, "", "常駐背景。", { constant: true }), entry(2, "燈塔", "只限私聊的事。", { scenes: ["private"] }), ...plot] };
  const adult = { id: "iv-adult", name: "女性向NSFW合併版", entries: [entry(1, "燈塔", "親密內容一。"), entry(2, "", "親密內容二。", { constant: true })] };
  saveWorldBooks([...loadWorldBooks(), book, adult] as never);
  const binding = loadBindingConfig() as unknown as { globalDefaults: Record<string, unknown>; characterBindings: Array<Record<string, unknown>> };
  binding.globalDefaults = { ...binding.globalDefaults, worldBookIds: ["iv-plot", "iv-adult"] };
  for (const slot of binding.characterBindings) { delete slot.worldBookIds; if (slot.defaults) delete (slot.defaults as Record<string, unknown>).worldBookIds; }
  saveBindingConfig(binding as never);
  for (const mode of ["opening", "host", "article"] as const) {
    const sent = (await previewInterviewMagazinePromptPayload({ theme: "燈塔", characterIds: XIA, mode, transcript: [] })).messages.map(m => String(m.content)).join("\n");
    assert.ok(sent.includes("常駐背景。") && sent.includes("燈塔舊事0。"), mode);
    assert.ok(!/無關劇情|親密內容|只限私聊的事/.test(sent), mode);
    assert.equal((sent.match(/燈塔舊事/g) ?? []).length, 14, mode);
    assert.ok(sent.includes("禁止當成已經知道的事來問") && !sent.includes("誆"), mode);
  }
});

test("排日程檢視器跟真的送出同一份：舊 AI 條目不帶、手動的另外列、今天只從現在排、結尾有用詞規則", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T12:00:00+08:00") }); // 23 點跑的話，那條舊的正在進行，本來就會寫進去
  installFakeNetwork([]);
  await setupHer(Date.now());
  const { saveCalendarWeekPlan } = await import("../../lib/calendar-storage");
  const { ownerToday, previewCalendarPromptPayload } = await import("../../lib/calendar-engine");
  const { TONE_RULE } = await import("../../lib/tone-rule-text");
  const { formatIsoDate, getWeekStartIso, getWeekdayLabel } = await import("../../lib/calendar-utils");
  const wall = ownerToday(XIA), date = formatIsoDate(wall), week = getWeekStartIso(wall);
  const item = (id: string, source: string, title: string, startTime: string, endTime: string) => ({ id, date, weekday: getWeekdayLabel(date), startTime, endTime, location: "家", title, colorKey: "blue", source, createdAt: "", updatedAt: "" });
  saveCalendarWeekPlan({ ownerType: "character", ownerId: XIA, weekStart: week, items: [item("a", "ai", "舊的安排", "23:00", "23:50"), item("b", "manual", "手動約好", "21:00", "22:00")] } as never);
  const sent = (await previewCalendarPromptPayload("character", XIA, week)).messages.map(m => String(m.content));
  const last = sent[sent.length - 1], text = sent.join("\n");
  assert.ok(!text.includes("舊的安排"), "舊 AI 條目");
  assert.match(last, /手動寫好的是這幾條，這些時段禁止改動、禁止再排別的：\n\S+ .*手動約好/);
  if (wall.getHours() >= 7) assert.match(last, /現在是今天 \d\d:\d\d：新的安排只能從此刻之後開始排/);
  assert.ok(last.trimEnd().endsWith(TONE_RULE));
});
