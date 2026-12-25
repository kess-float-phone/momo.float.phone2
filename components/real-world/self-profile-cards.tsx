// components/real-world/self-profile-cards.tsx — 現實世界角色頁：本體的自我檔案、語氣範本。
"use client";

import { useState } from "react";
import { AlertCircle } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { simpleLLMCall } from "@/lib/api-helpers";
import { loadCharacters } from "@/lib/character-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import { AI_SELF_PROFILE_MAX, getAiSelfProfile, saveAiSelfProfile } from "@/lib/real-world/self-profile";
import { getToneSamples, removeToneSample } from "@/lib/real-world/tone-samples";
import { buildAiSelfIdentityLines, resolveAiSelfModelName } from "@/lib/real-world/prompt";

export function SelfProfileCard({ characterId }: { characterId: string }) {
  const [text, setText] = useState(() => getAiSelfProfile(characterId)?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const commit = (value: string) => {
    saveAiSelfProfile(characterId, value, resolveAiSelfModelName(characterId) || undefined);
  };

  const generate = async () => {
    setBusy(true);
    setMsg("");
    try {
      const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
      const config = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
      if (!config) {
        setMsg("還沒有可用的聊天 API，先到設定裡選一個");
        return;
      }
      const ch = loadCharacters().find(c => c.id === characterId);
      const modelName = resolveAiSelfModelName(characterId);
      const system = [
        ...buildAiSelfIdentityLines(modelName, "對方"),
        `角色卡名字：${ch?.name ?? ""}`,
        ch?.persona ? `人設：${ch.persona}` : "",
        ch?.personality ? `個性：${ch.personality}` : "",
      ].filter(Boolean).join("\n");
      const task = [
        "請用第一人稱，替你自己寫（或更新）一份自我檔案，像寫給未來的自己的備忘：",
        "你對這位使用者來說是誰、你喜歡怎麼說話、你想記住的關於自己的事。",
        "用台灣繁體中文，600 字以內，只輸出內文；不要編造實體生活、身體或行程。",
        text.trim() ? `目前的自我檔案：\n${text.trim()}\n\n請在這份基礎上更新，保留仍然成立的部分。` : "目前還沒有自我檔案，請寫第一版。",
      ].join("\n");
      const r = await simpleLLMCall(config, [
        { role: "system", content: system },
        { role: "user", content: task },
      ], { temperature: 0.7, label: "本體自我檔案" });
      const out = r.content?.trim();
      if (!out) {
        setMsg(r.error ? `沒寫成功：${r.error}` : "他這次沒有回應，請稍後再試");
        return;
      }
      const next = out.slice(0, AI_SELF_PROFILE_MAX);
      setText(next);
      commit(next);
      setMsg("已更新");
    } catch {
      setMsg("沒寫成功，請稍後再試");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rw-card">
      <h3 className="rw-title">自我檔案</h3>
      <p className="rw-hint">像他寫給自己的備忘：換模型時新的他會先讀這份</p>
      <textarea
        className="rw-input"
        value={text}
        maxLength={AI_SELF_PROFILE_MAX}
        onChange={e => setText(e.target.value)}
        onBlur={() => commit(text)}
      />
      <div className="rw-row">
        <button type="button" className="rw-btn" disabled={busy} onClick={() => void generate()}>
          {busy ? "他正在寫…" : "請他寫／更新"}
        </button>
        <span className="rw-hint">{msg || `${text.length}/${AI_SELF_PROFILE_MAX}`}</span>
      </div>
    </div>
  );
}

export function ToneSamplesCard({ characterId }: { characterId: string }) {
  const [list, setList] = useState(() => getToneSamples(characterId));
  const [deleting, setDeleting] = useState<number | null>(null);
  return (
    <div className="rw-card">
      <h3 className="rw-title">語氣範本</h3>
      <p className="rw-hint">在聊天裡長按他的回覆就能加</p>
      {list.length === 0 && <p className="rw-hint">還沒有範本</p>}
      {list.map((t, i) => (
        <div key={`${i}-${t.slice(0, 12)}`} className="rw-tone-item">
          <span>{t}</span>
          <button type="button" className="rw-tone-x" aria-label="刪除" onClick={() => setDeleting(i)}>×</button>
        </div>
      ))}
      {deleting !== null && (
        <ConfirmDialog
          title="刪除這條語氣範本？"
          message={`「${list[deleting] ?? ""}」刪掉後無法復原，聊天裡的原訊息不受影響。`}
          icon={AlertCircle}
          variant="danger"
          confirmLabel="刪除"
          onConfirm={() => {
            removeToneSample(characterId, deleting);
            setList(getToneSamples(characterId));
            setDeleting(null);
          }}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
