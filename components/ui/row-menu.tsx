"use client";

// 一列的「⋯」：編輯、刪除這類事收在裡面，那一列只留它和開關（scripts/qa/ui-rules.cjs 的「擠排」會檢查）。
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, type LucideIcon } from "lucide-react";
import { BottomSheet } from "./modal";

export type RowMenuItem = { label: string; icon: LucideIcon; run: () => void; disabled?: boolean };

export function RowMenu({ title, items }: { title: string; items: RowMenuItem[] }) {
    const [open, setOpen] = useState(false);
    const button = useRef<HTMLButtonElement>(null);
    // 卡片有毛玻璃，直接放在裡面會被關在那張卡片裡：掛到外面那層。
    // 設定頁掛在 .settings-inner，跟那頁其他彈窗同一層，字體、後面退淡才一樣；掛到手機殼就拿不到
    const host = () => button.current?.closest<HTMLElement>(".settings-inner, .chat-info-sky, .chat-room-wrapper[data-room-art], .phone-shell") ?? document.body;
    return (
        <>
            <button ref={button} type="button" className="ui-row-menu" aria-label={`${title} 的選單`} onClick={() => setOpen(true)}><MoreHorizontal size={18} strokeWidth={1.6} /></button>
            {open && createPortal(
                <div className="contents" onClick={event => event.stopPropagation()}><BottomSheet title={title} onClose={() => setOpen(false)}>
                    <div className="binding-sheet-list">
                        {items.map(({ label, icon: Icon, run, disabled }) => (
                            <button key={label} type="button" className="binding-sheet-option" disabled={disabled} onClick={() => { setOpen(false); run(); }}>
                                <Icon size={17} strokeWidth={1.6} className="shrink-0" />
                                <span className="binding-sheet-option-text">{label}</span>
                            </button>
                        ))}
                    </div>
                </BottomSheet></div>,
                host(),
            )}
        </>
    );
}
