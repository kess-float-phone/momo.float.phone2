"use client";

import { useCallback, useEffect, useState } from "react";
import { Check } from "lucide-react";
import { kvGet, kvSet } from "@/lib/kv-db";
import { isChatApiConfigReady, loadApiConfigs } from "@/lib/settings-storage";
import { loadCharacters } from "@/lib/character-storage";
import { addChatContact, createOrGetSession, loadChatContacts, loadChatMessages, loadChatSessions, type ChatSession } from "@/lib/chat-storage";
import { mascotNavigate } from "@/lib/mascot-events";

export const ONBOARDING_DISMISSED_KEY = "float_onboarding_dismissed_v1";

type Progress = { api: boolean; character: boolean; chat: boolean };

function readProgress(): Progress {
  const characters = loadCharacters();
  const characterIds = new Set(characters.map(c => c.id));
  const chatted = loadChatSessions().some(
    s => !s.isGroup && characterIds.has(s.contactId) && loadChatMessages(s.id, 1).length > 0,
  );
  return { api: loadApiConfigs().some(isChatApiConfigReady), character: characters.length > 0, chat: chatted };
}

/** 新手三步清單：只在尚未完成且沒按「先不用」時顯示，放在聊天列表上方。 */
export function OnboardingChecklist({ onOpenSession }: { onOpenSession: (session: ChatSession) => void }) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [dismissed, setDismissed] = useState(true);

  const refresh = useCallback(() => setProgress(readProgress()), []);

  useEffect(() => {
    setDismissed(kvGet(ONBOARDING_DISMISSED_KEY) === "1");
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  if (dismissed || !progress || (progress.api && progress.character && progress.chat)) return null;

  const openChat = () => {
    const first = loadCharacters()[0];
    if (!first) return;
    if (!loadChatContacts().some(c => c.characterId === first.id)) addChatContact(first.id);
    onOpenSession(createOrGetSession(first.id));
  };

  const steps: { label: string; done: boolean; enabled: boolean; onClick: () => void }[] = [
    { label: "設定 API", done: progress.api, enabled: true, onClick: () => mascotNavigate("settings", "api") },
    { label: "建立第一個角色", done: progress.character, enabled: true, onClick: () => mascotNavigate("characters") },
    { label: "開始聊天", done: progress.chat, enabled: progress.character, onClick: openChat },
  ];

  return (
    <div className="mb-3 rounded-2xl border border-[var(--c-card-border)] bg-[var(--c-card)] px-4 py-3">
      <div className="flex items-center justify-between">
        <span className="ts-14 font-semibold text-[var(--c-text-title)]">開始使用</span>
        <button
          type="button"
          className="ts-12 text-[var(--c-icon)]"
          onClick={() => { kvSet(ONBOARDING_DISMISSED_KEY, "1"); setDismissed(true); }}
        >
          先不用
        </button>
      </div>
      <div className="mt-2 flex flex-col">
        {steps.map((step, index) => (
          <button
            key={step.label}
            type="button"
            disabled={!step.enabled || step.done}
            onClick={step.onClick}
            className="flex items-center gap-3 py-2 text-left disabled:opacity-60"
          >
            <span
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--c-icon)] ts-12 text-[var(--c-icon)]"
              aria-hidden
            >
              {step.done ? <Check size={12} /> : index + 1}
            </span>
            <span className={`ts-14 ${step.done ? "text-[var(--c-icon)] line-through" : "text-[var(--c-text-title)]"}`}>
              {step.label}
            </span>
            <span className="sr-only">{step.done ? "已完成" : "未完成"}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
