"use client";

// 聊天設定：她改過聊天預設時，新版內建規則（自己的步調、不說空話、不講口頭禪、稱呼、接話）不會自動套到。
// 這一行只在有缺時出現，按了才把缺的幾條接在她原本內容後面，原本的字一個都不改。
// 常駐 DOM、用 display 收起（同組有指令碼動態插行，條件掛載會讓順序跑掉）。
import { useMemo, useState, type CSSProperties } from "react";
import { ListPlus } from "lucide-react";
import { loadBindingConfig, loadPresets, resolveBinding, savePresets } from "@/lib/settings-storage";
import { appendChatRules, missingChatRules } from "@/lib/chat-alive";

function findTarget(contactId: string) {
  const slot = resolveBinding(loadBindingConfig(), contactId, "chat");
  const presets = loadPresets();
  const preset = (slot.presetId ? presets.find(p => p.id === slot.presetId) : null) ?? presets.find(p => p.builtIn) ?? null;
  const prompt = preset?.prompts.find(p => p.identifier === "chat_output_format");
  return { presets, preset, prompt };
}

export function ChatRulesUpdateItem({ contactId, isGroup }: { contactId: string; isGroup: boolean }) {
  const [done, setDone] = useState(false);
  const missing = useMemo(() => {
    if (isGroup) return [];
    try {
      const { prompt } = findTarget(contactId);
      return prompt ? missingChatRules(prompt.content) : [];
    } catch {
      return [];
    }
  }, [contactId, isGroup, done]);

  const apply = () => {
    try {
      const { presets, preset, prompt } = findTarget(contactId);
      if (!preset || !prompt) return;
      const rules = missingChatRules(prompt.content);
      const next = presets.map(p => p.id !== preset.id ? p : {
        ...p,
        prompts: p.prompts.map(x => x.identifier === "chat_output_format" ? { ...x, content: appendChatRules(x.content, rules) } : x),
      });
      savePresets(next);
      setDone(true);
    } catch { /* 存不進去就維持原樣 */ }
  };

  const names = missing.map(r => r.match(/\*\*(.+?)\*\*/)?.[1] ?? "").filter(Boolean).join("、");
  return (
    <div className="menu-item chat-rules-update" style={missing.length || done ? undefined : { display: "none" }}>
      <span className="chat-info-icon" style={{ "--icon-color": "var(--c-icon-amber, #e9a23b)" } as CSSProperties}>
        <ListPlus size={22} strokeWidth={1.75} />
      </span>
      <div className="menu-label-group">
        <span className="menu-label">{done && !missing.length ? "新版聊天規則已加入" : "聊天規則有新版"}</span>
        <span className="menu-desc">
          {done && !missing.length ? "接在你原本的規則後面，原本的內容沒動" : `你改過聊天預設，新的幾條沒套到：${names}。按了只會接在後面，不改你寫的`}
        </span>
      </div>
      {missing.length > 0 && (
        <div className="menu-right">
          <button type="button" className="ui-btn ui-btn-primary" onClick={apply}>加進去</button>
        </div>
      )}
    </div>
  );
}
