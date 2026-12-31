"use client";

// 對話裡沒回成的那一行小字（聊天室、線下、劇情小手機共用）。字和判斷在 lib/chat-line-notes.ts。
import { useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/modal";
import { copyTextToClipboard } from "@/lib/clipboard";
import type { NoticeView } from "@/lib/chat-line-notes";
import { goAndComeBack } from "@/lib/mascot-events";
import { RoomSheetPortal } from "./room-sheet";

export function ChatNoticeLine({ view, onRedo, pressed }: {
    view: NoticeView;
    /** 不給就是現在按不了再來一次 */
    onRedo?: () => void;
    /** 按著的這一下已經開了長按選單：放開時不算點 */
    pressed?: () => boolean;
}) {
    const [open, setOpen] = useState(false);
    const [copied, setCopied] = useState(false);
    const goSettings = () => goAndComeBack("settings", view.page ?? "api");
    const act = view.action === "去設定" ? goSettings : onRedo;
    // 外面那一列放開時會把長按記號清掉，要在它之前（capture）先看一眼
    const held = useRef(false);
    const tap = (run: () => void) => ({
        onPointerUpCapture: () => { held.current = !!pressed?.(); },
        onClick: (event: React.MouseEvent) => { event.stopPropagation(); if (!held.current) run(); held.current = false; },
    });
    const confirm = view.page ? "去設定" : onRedo ? view.redo : "知道了";

    return (
        <>
            <span className="chat-sys-msg chat-day-stamp chat-notice-line select-none" role="status">
                <button type="button" {...tap(() => { setCopied(false); setOpen(true); })}>{view.label}</button>
                {act && <><span aria-hidden="true">·</span><button type="button" className="chat-notice-action" {...tap(act)}>{view.action}</button></>}
            </span>
            {open && (
                // 彈窗裡的按壓不能傳回那一列，不然會開長按選單
                <span className="contents" onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()} onClick={e => e.stopPropagation()} onContextMenu={e => e.stopPropagation()}>
                    <RoomSheetPortal>
                        <ConfirmDialog
                            title={view.label}
                            message={view.reason}
                            confirmLabel={confirm}
                            cancelLabel={confirm === "知道了" ? "" : "關閉"}
                            extraAction={view.page && onRedo ? { label: view.redo, onClick: () => { setOpen(false); onRedo(); } } : undefined}
                            onConfirm={() => { setOpen(false); if (view.page) goSettings(); else onRedo?.(); }}
                            onCancel={() => setOpen(false)}
                        >
                            <details className="chat-notice-raw">
                                <summary>看完整訊息</summary>
                                <pre>{view.detail}</pre>
                                <div className="modal-footer"><button type="button" className="ui-btn ui-btn-outline" onClick={() => { copyTextToClipboard(view.detail); setCopied(true); }}>{copied ? "已複製" : "複製"}</button></div>
                            </details>
                        </ConfirmDialog>
                    </RoomSheetPortal>
                </span>
            )}
        </>
    );
}
