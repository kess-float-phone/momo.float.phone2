"use client";

import { SettingRow } from "@/components/ui/setting-row";
// 群聊的聊天資訊 → 路人：偶爾插一句的人。自己填，或請模型想幾個。只存在這個群。
import { useRef, useState, type CSSProperties } from "react";
import { ChevronRight, Plus, Sparkles, UserRound, X } from "lucide-react";
import { ChatFallbackAvatar } from "@/components/chat/chat-fallback-avatar";
import { Input } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import type { ChatSession } from "@/lib/chat-storage";
import { EXTRA_INTRO_MAX, EXTRA_NAME_MAX, GROUP_EXTRAS_MAX, extraNameProblem, groupExtrasOf, removeGroupExtra, saveGroupExtra, suggestGroupExtras, type GroupExtra } from "@/lib/group-extras";
import { loadChatSessions } from "@/lib/chat-storage";

type Draft = Omit<GroupExtra, "id"> & { id?: string };
const SUGGEST = 3;

export function GroupExtrasSection({ session, accent, pickAvatar }: { session: ChatSession; accent: string; pickAvatar: (file: File) => Promise<string> }) {
  const [list, setList] = useState<GroupExtra[]>(() => groupExtrasOf(session));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<GroupExtra | null>(null);
  const file = useRef<HTMLInputElement>(null);
  /** 換人、關掉、又選了一張時加一：晚讀完的舊圖就不放 */
  const pick = useRef(0);
  const icon = { "--icon-color": accent } as CSSProperties;

  /** 聊天室手上的那份也要跟著變，不用離開再進來 */
  const show = () => {
    const groupExtras = groupExtrasOf(loadChatSessions().find(item => item.id === session.id));
    Object.assign(session, { groupExtras });
    setList(groupExtras);
  };
  const open = (value: Draft) => { pick.current += 1; setNote(""); setDraft(value); };
  const save = () => {
    if (!draft) return;
    const problem = extraNameProblem(draft.name, session, draft.id);
    if (problem) { setNote(problem); return; }
    saveGroupExtra(session.id, draft);
    pick.current += 1;
    show();
    setDraft(null);
    setNote("");
  };
  const suggest = async () => {
    setBusy(true);
    setNote("");
    const { added, error } = await suggestGroupExtras(session, SUGGEST);
    show();
    setBusy(false);
    setNote(error ?? `想了 ${added} 個，點一下就能改`);
  };

  const editor = draft && (
    <div className="group-extra-edit">
      <div className="group-extra-edit-row">
        <button type="button" className="group-extra-face" aria-label="選頭像" onClick={() => file.current?.click()}>
          {draft.avatar ? <img src={draft.avatar} alt="" /> : <ChatFallbackAvatar />}
        </button>
        <Input aria-label="路人的名字" value={draft.name} maxLength={EXTRA_NAME_MAX} placeholder="名字" onChange={e => { setNote(""); setDraft({ ...draft, name: e.target.value }); }} />
      </div>
      <Input aria-label="一句話說他是誰" value={draft.intro} maxLength={EXTRA_INTRO_MAX} placeholder="一句話說他是誰" onChange={e => setDraft({ ...draft, intro: e.target.value })} />
      <input ref={file} type="file" accept="image/*" className="hidden" onChange={async e => {
        const picked = e.target.files?.[0];
        e.target.value = "";
        if (!picked) return;
        const mine = pick.current += 1;
        try {
          const avatar = await pickAvatar(picked);
          if (pick.current === mine) setDraft(now => now && { ...now, avatar });
        } catch { if (pick.current === mine) setNote("這張圖讀不出來，換一張再試"); }
      }} />
      <div className="group-extra-actions">
        {draft.id && <button type="button" className="ui-link-btn" data-variant="danger" onClick={() => setRemoving(list.find(item => item.id === draft.id) ?? null)}>刪除</button>}
        {draft.avatar && <button type="button" className="ui-link-btn" onClick={() => { pick.current += 1; setDraft({ ...draft, avatar: undefined }); }}>不放頭像</button>}
        <span />
        <button type="button" className="ui-btn ui-btn-ghost" onClick={() => { pick.current += 1; setDraft(null); setNote(""); }}>取消</button>
        <button type="button" className="ui-btn ui-btn-soft-action" onClick={save}>{draft.id ? "改好了" : "加入"}</button>
      </div>
    </div>
  );
  const full = list.length >= GROUP_EXTRAS_MAX;

  return (
    <div className="menu-group group-extras">
      <SettingRow style={{ cursor: "default" }} icon={<span className="chat-info-icon" style={icon}><UserRound size={22} strokeWidth={1.75} /></span>} label="路人" desc="偶爾插一句的人，跟角色的回覆一起寫，不多用 API" />
      {list.map(item => draft?.id === item.id ? <div key={item.id}>{editor}</div> : (
        <button key={item.id} type="button" className="menu-item" style={{ paddingLeft: 72 }} onClick={() => open(item)}>
          <div className="w-[24px] h-[24px] rounded-full overflow-hidden bg-[var(--c-input)] shrink-0 flex items-center justify-center">
            {item.avatar ? <img src={item.avatar} className="w-full h-full object-cover" alt="" /> : <ChatFallbackAvatar />}
          </div>
          <div className="menu-label-group">
            <span className="menu-label">{item.name}</span>
            {item.intro && <span className="menu-desc">{item.intro}</span>}
          </div>
          <div className="menu-right"><ChevronRight size={14} /></div>
        </button>
      ))}
      {draft && !draft.id && editor}
      {!full && !draft && (
        <>
          <SettingRow onClick={() => open({ name: "", intro: "" })} icon={<span className="chat-info-icon" style={icon}><Plus size={22} strokeWidth={1.75} /></span>} label="加一個路人" />
          <button type="button" className="menu-item" disabled={busy} onClick={() => void suggest()}>
            <span className="chat-info-icon" style={icon}><Sparkles size={22} strokeWidth={1.75} /></span>
            <div className="menu-label-group">
              <span className="menu-label">{busy ? "正在想…" : `請模型想 ${Math.min(SUGGEST, GROUP_EXTRAS_MAX - list.length)} 個`}</span>
              <span className="menu-desc">按了會用 1 次 API</span>
            </div>
            <div className="menu-right" />
          </button>
        </>
      )}
      {note && <p className="group-extra-note" role="status">{note}</p>}
      {removing && (
        <ConfirmDialog
          title={`把「${removing.name}」拿掉？`}
          message="他之後不會再出現在這個群，說過的話和名字會留著。"
          icon={X}
          variant="danger"
          confirmLabel="拿掉"
          onConfirm={() => { removeGroupExtra(session.id, removing.id); pick.current += 1; show(); setRemoving(null); setDraft(null); }}
          onCancel={() => setRemoving(null)}
        />
      )}
    </div>
  );
}
