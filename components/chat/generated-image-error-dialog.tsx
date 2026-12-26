"use client";

import { RoomSheetPortal } from "./room-sheet";

/**
 * 生圖失敗提示：只在失敗發生的那一刻彈一次，關掉即消失。
 * 之前是在氣泡下面掛一行紅字，會一直留在會話裡，滾回去還能看到。
 */
export function GeneratedImageErrorDialog({
    message,
    className = "",
    onClose,
}: {
    message: string;
    className?: string;
    onClose: () => void;
}) {
    if (typeof document === "undefined") return null;
    return (
        <RoomSheetPortal>
        <div
            className={`modal-overlay ${className}`}
            data-ui="modal"
            onPointerDown={e => e.stopPropagation()}
            onPointerUp={e => e.stopPropagation()}
            onPointerCancel={e => e.stopPropagation()}
            onPointerMove={e => e.stopPropagation()}
            onContextMenu={e => e.stopPropagation()}
            onClick={e => {
                e.stopPropagation();
                onClose();
            }}
        >
            <div
                className="modal-dialog chat-generated-image-error-dialog"
                data-ui="modal-dialog"
                onClick={e => e.stopPropagation()}
            >
                <div className="modal-header" data-ui="modal-header">
                    <h3 className="modal-title">圖片生成失敗</h3>
                </div>
                <div className="modal-body" data-ui="modal-body">
                    <p className="chat-generated-image-error-text">{message}</p>
                </div>
                <div className="modal-footer" data-ui="modal-footer">
                    <button className="ui-btn ui-btn-primary" onClick={onClose}>知道了</button>
                </div>
            </div>
        </div>
        </RoomSheetPortal>
    );
}
