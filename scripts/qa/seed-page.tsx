"use client";
// 暫時的本機驗收頁：灌測試資料後回首頁。不提交。
import { useEffect, useState } from "react";
import { hydrateKvDb, kvSet } from "@/lib/kv-db";
import { createCharacter, loadCharacters, saveCharacters } from "@/lib/character-storage";
import { loadApiConfigs, saveApiConfigs, loadBindingConfig, saveBindingConfig } from "@/lib/settings-storage";
import { loadChatSessions, saveChatSessions, pushChatMessage } from "@/lib/chat-storage";
import { saveCharRoutine } from "@/lib/char-routine";
import { saveCalendarWeekPlan } from "@/lib/calendar-storage";
import { formatIsoDate, getWeekStartIso } from "@/lib/calendar-utils";

const pad = (n: number) => String(Math.max(0, Math.min(23, n))).padStart(2, "0") + ":00";

export default function QaPreview() {
  const [msg, setMsg] = useState("seeding");
  useEffect(() => {
    void (async () => {
      await hydrateKvDb();
      const now = new Date();
      const h = now.getHours();
      const mk = (name: string) => createCharacter({ name, persona: `${name}，二十八歲，工程師，說話簡短。`, personality: "冷靜" } as never);
      const a = mk("夏以晝");
      const b = mk("沈星回");
      saveCharacters([...loadCharacters(), a, b]);
      saveApiConfigs([...loadApiConfigs(), { id: "qa_api", name: "QA", provider: "openai", apiKey: "x", baseUrl: "http://127.0.0.1:9/v1", defaultModel: "x", enableImageRecognition: false, enableImageGeneration: false } as never]);
      const bc = loadBindingConfig();
      saveBindingConfig({ ...bc, globalDefaults: { ...bc.globalDefaults, apiConfigId: "qa_api" } });
      const iso = now.toISOString();
      saveChatSessions([...loadChatSessions(),
        { id: "qa_a", contactId: a.id, unreadCount: 0, updatedAt: iso, isPinned: false },
        { id: "qa_b", contactId: b.id, unreadCount: 0, updatedAt: iso, isPinned: false },
      ] as never);
      pushChatMessage({ sessionId: "qa_a", role: "assistant", content: "早點睡。" } as never);
      pushChatMessage({ sessionId: "qa_a", role: "user", content: "你睡了嗎" } as never);
      pushChatMessage({ sessionId: "qa_b", role: "user", content: "在幹嘛" } as never);
      pushChatMessage({ sessionId: "qa_b", role: "assistant", content: "剛回到家。" } as never);
      kvSet("float_reply_hold_v1", JSON.stringify({ qa_a: { kind: "sleep", untilMs: Date.now() + 3 * 3600_000, sinceMs: Date.now() - 60_000 } }));
      saveCharRoutine(a.id, { sleepStart: "01:00", sleepEnd: "08:00", busy: [], regularity: "normal" });
      saveCharRoutine(b.id, { sleepStart: "01:00", sleepEnd: "08:00", busy: [], regularity: "normal" });
      const date = formatIsoDate(now);
      const item = (id: string, s: number, e: number, title: string, location: string, emoji: string, availability: string, detail: string) =>
        ({ id, date, weekday: "", startTime: pad(s), endTime: e >= 24 ? "23:59" : pad(e), location, title, emoji, colorKey: "blue", source: "generated", availability, detail, createdAt: iso, updatedAt: iso });
      saveCalendarWeekPlan({ id: "qa_plan", ownerType: "character", ownerId: b.id, weekStart: getWeekStartIso(now), updatedAt: iso, items: [
        item("i1", h - 3, h - 2, "在公司寫程式", "星港科技 12 樓", "💻", "busy", "趕下週上線的功能，跟同事對規格"),
        item("i2", h - 2, h - 1, "騎車回家", "星港科技→河堤公寓", "🛵", "dnd", "騎機車，大約 25 分鐘"),
        item("i3", h - 1, h + 1, "在家煮晚餐、看書", "河堤公寓", "🍳", "free", "煮了味噌湯，邊吃邊看推理小說"),
        item("i4", h + 1, h + 2, "線上會議", "河堤公寓", "🎧", "dnd", "跟國外團隊開會，不能分心"),
      ] } as never);
      kvSet("float_future_letters_v1", JSON.stringify([
        { id: "l1", characterId: a.id, writtenAt: iso, deliverOn: date, title: "給三個月後的妳", body: "這封信寫在一個很安靜的晚上。\n希望到時候的妳，還是會因為小事笑出來。", delivered: true, deliveredAt: iso, from: "character" },
        { id: "l2", characterId: a.id, writtenAt: iso, deliverOn: "2027-01-05", title: "", body: "最近好嗎？", delivered: false, from: "user" },
        { id: "l3", characterId: a.id, writtenAt: iso, deliverOn: date, title: "", body: "想你。", delivered: true, deliveredAt: iso, from: "user", reply: "收到了。我也是。", replyAt: iso },
      ]));
      setMsg("done");
      setTimeout(() => { location.href = "/"; }, 800);
    })();
  }, []);
  return <div style={{ padding: 40 }}>{msg}</div>;
}
