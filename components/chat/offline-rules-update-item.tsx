"use client";

// 聊天設定（線下區）：改過線下格式的人，小說筆法與「內心／動作」不會自動套到。
// 這一行只在線下格式有缺時出現，按了才把整段接在原本內容後面，原本的字一個都不改；按「復原」拿掉那段。
// 只動線下格式（私聊 chat_offline_format、群聊 group_chat_offline_format），線上聊天格式永遠不碰。
import { useMemo, useState, type CSSProperties } from "react";
import { BookOpen } from "lucide-react";
import { loadBindingConfig, loadPresets, resolveBinding, savePresets } from "@/lib/settings-storage";
import { appendOfflineOptin, needsOfflineOptin, offlineOptinBlock, removeOfflineOptin, type OfflineOptinIdentifier } from "@/lib/chat-offline-bridge";

function findTarget(contactId: string, isGroup: boolean) {
  const identifier: OfflineOptinIdentifier = isGroup ? "group_chat_offline_format" : "chat_offline_format";
  const slot = isGroup ? resolveBinding(loadBindingConfig(), undefined, "group_chat") : resolveBinding(loadBindingConfig(), contactId, "chat");
  const presets = loadPresets();
  const preset = (slot.presetId ? presets.find(p => p.id === slot.presetId) : null) ?? presets.find(p => p.builtIn) ?? null;
  const prompt = preset?.prompts.find(p => p.identifier === identifier);
  return { identifier, presets, preset, prompt };
}

export function OfflineRulesUpdateItem({ contactId, isGroup }: { contactId: string; isGroup: boolean }) {
  const [version, setVersion] = useState(0);
  const state = useMemo(() => {
    try {
      const { identifier, prompt } = findTarget(contactId, isGroup);
      if (!prompt) return "none" as const;
      if (needsOfflineOptin(identifier, prompt.content)) return "missing" as const;
      return prompt.content.includes(offlineOptinBlock(identifier)) ? "added" as const : "none" as const;
    } catch {
      return "none" as const;
    }
  }, [contactId, isGroup, version]);

  const update = (fn: (identifier: string, content: string) => string) => {
    try {
      const { identifier, presets, preset } = findTarget(contactId, isGroup);
      if (!preset) return;
      savePresets(presets.map(p => p.id !== preset.id ? p : {
        ...p,
        prompts: p.prompts.map(x => x.identifier === identifier ? { ...x, content: fn(identifier, x.content) } : x),
      }));
      setVersion(v => v + 1);
    } catch { /* 存不進去就維持原樣 */ }
  };

  if (state === "none") return null;
  const added = state === "added";
  return (
    <div className="menu-item offline-rules-update">
      <span className="chat-info-icon" style={{ "--icon-color": "var(--c-icon-amber, #e9a23b)" } as CSSProperties}>
        <BookOpen size={22} strokeWidth={1.75} />
      </span>
      <div className="menu-label-group">
        <span className="menu-label">{added ? "已加入線下小說筆法" : "線下小說筆法有新版"}</span>
        <span className="menu-desc">
          {added
            ? "接在你原本的線下格式後面，內心／動作可以切換；不要就按復原"
            : "你改過線下格式，小說筆法和內心／動作沒套到。按了只會接在後面，不改你寫的"}
        </span>
      </div>
      <div className="menu-right">
        {added
          ? <button type="button" className="ui-btn" style={{ minHeight: 44 }} onClick={() => update(removeOfflineOptin)}>復原</button>
          : <button type="button" className="ui-btn ui-btn-primary" style={{ minHeight: 44 }} onClick={() => update(appendOfflineOptin)}>加進去</button>}
      </div>
    </div>
  );
}
