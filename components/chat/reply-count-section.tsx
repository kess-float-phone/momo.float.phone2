"use client";

// 回覆則數：聊天設定（全部角色）和聊天資訊（單獨改這個聊天）共用的一塊，排法跟打字速度一樣。規則在 lib/reply-count.ts。

import { useState, type CSSProperties, type ReactNode } from "react";
import { ListOrdered, MessagesSquare } from "lucide-react";
import { DayRange } from "@/components/settings/day-range";
import { loadChatAppSettings, saveChatAppSettings, type ChatSession } from "@/lib/chat-storage";
import { REPLY_COUNT_LIMIT, normalizeReplyCount, type ReplyCountSettings } from "@/lib/reply-count";
import { SettingRow } from "@/components/ui/setting-row";

function ReplyCountFields({ value, onChange, icon }: { value: ReplyCountSettings | undefined; onChange: (next: ReplyCountSettings) => void; icon: ReactNode }) {
    const [draft, setDraft] = useState(() => normalizeReplyCount(value));
    const change = (patch: ReplyCountSettings) => {
        const next = normalizeReplyCount({ ...draft, ...patch });
        setDraft(next);
        onChange(next);
    };
    return (
        <>
            <SettingRow icon={icon} label="限制則數" desc={draft.limited ? "想說的少，就往最少靠" : "關著就不限"} checked={draft.limited} onChange={limited => change({ limited })} />
            {draft.limited && <div className="menu-item">
                <DayRange value={draft} limit={REPLY_COUNT_LIMIT} unit="則" onCommit={({ min, max }) => change({ min, max })} />
            </div>}
        </>
    );
}

/** 聊天設定裡，全部角色共用 */
export function GlobalReplyCount() {
    return (
        <div className="menu-group">
            <p className="menu-group-title">回覆則數</p>
            <ReplyCountFields
                value={loadChatAppSettings().replyCount}
                onChange={replyCount => saveChatAppSettings({ ...loadChatAppSettings(), replyCount })}
                icon={<ListOrdered size={20} className="text-[var(--c-icon)]" />}
            />
            <p className="menu-desc typing-speed-note">他一次回覆傳幾則，群聊是每個人各自算。只管線上聊天，聊天資訊裡單獨改過的照它自己的；他偶爾還是會多傳或少傳，內容都會留著。</p>
        </div>
    );
}

/** 聊天資訊裡，只改這個聊天 */
export function SessionReplyCount({ session, accent, onUpdate }: { session: ChatSession; accent: string; onUpdate: (updates: Partial<ChatSession>) => void }) {
    const [own, setOwn] = useState(session.replyCount);
    const icon = (Icon: typeof ListOrdered) => <span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}><Icon size={22} strokeWidth={1.75} /></span>;
    const update = (replyCount: ReplyCountSettings | undefined) => { setOwn(replyCount); onUpdate({ replyCount }); };
    return (
        <div className="menu-group">
            <p className="menu-group-title">回覆則數</p>
            <div className="menu-item">
                {icon(MessagesSquare)}
                <div className="menu-label-group">
                    <span className="menu-label">這個聊天的則數</span>
                    <span className="menu-desc">{own ? "只用在這個聊天" : "跟全部聊天一樣"}</span>
                </div>
                <div className="menu-right">
                    <div className="chat-sound-mode" role="group" aria-label="這個聊天的則數">
                        <button type="button" className={own ? "" : "is-active"} aria-pressed={!own} onClick={() => update(undefined)}>全域</button>
                        <button type="button" className={own ? "is-active" : ""} aria-pressed={Boolean(own)} onClick={() => { if (!own) update(normalizeReplyCount(loadChatAppSettings().replyCount)); }}>專屬</button>
                    </div>
                </div>
            </div>
            {own && <ReplyCountFields value={own} onChange={update} icon={icon(ListOrdered)} />}
        </div>
    );
}
