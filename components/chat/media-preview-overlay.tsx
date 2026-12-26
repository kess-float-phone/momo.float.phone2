"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { closePreview, openPreview } from "./media-preview-motion";

const ACTION_BUTTON_STYLE: CSSProperties = {
    color: "#fff",
    fontSize: "calc(14px*var(--app-text-scale,1))",
    opacity: 0.85,
    border: "none",
    cursor: "pointer",
    padding: "8px 20px",
    borderRadius: 20,
    background: "rgba(255,255,255,0.15)",
    backdropFilter: "blur(8px)",
};

/**
 * 全屏媒體預覽層：圖片（或未生成時的文字描述）+ 下方操作按鈕排。
 * 聊天、朋友圈、小卷共用——聊天流裡不放常駐小按鈕，儲存/重新生成都收在這裡。
 */
export function MediaPreviewOverlay({
    imageUrl,
    description,
    saveFilename,
    onRegenerate,
    regenerating,
    origin,
    onClose,
}: {
    imageUrl?: string | null;
    description?: string;
    saveFilename?: string;
    onRegenerate?: () => void;
    regenerating?: boolean;
    /** 縮圖的位置：有給才播展開／收回（null 只淡入），沒給照舊直接出現 */
    origin?: DOMRect | null;
    onClose: () => void;
}) {
    // 儲存要重新拉一次圖片，慢網路下會卡一下——按鈕上給個狀態
    const [saving, setSaving] = useState(false);
    const layerRef = useRef<HTMLDivElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);
    const closeTimer = useRef<number | null>(null);
    useLayoutEffect(() => {
        if (origin !== undefined && layerRef.current) openPreview(layerRef.current, imgRef.current, origin);
        // 只在打開那一刻播
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useEffect(() => () => { if (closeTimer.current !== null) window.clearTimeout(closeTimer.current); }, []);
    const close = () => {
        if (origin === undefined || !layerRef.current) return onClose();
        if (closeTimer.current === null) closeTimer.current = closePreview(layerRef.current, imgRef.current, origin, onClose);
    };
    if (typeof document === "undefined") return null;
    return createPortal(
        <div
            ref={layerRef}
            style={{ position: "fixed", inset: 0, zIndex: 10000, background: "rgba(0,0,0,0.85)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16, padding: 24 }}
            onClick={close}
        >
            {imageUrl ? (
                <img ref={imgRef} src={imageUrl} alt="" style={{ maxWidth: "90vw", maxHeight: "75vh", objectFit: "contain" }} />
            ) : description ? (
                <div
                    style={{ color: "#fff", opacity: 0.9, maxWidth: "min(85vw, 420px)", maxHeight: "60vh", overflowY: "auto", fontSize: "calc(14px*var(--app-text-scale,1))", lineHeight: 1.8, fontStyle: "italic", whiteSpace: "pre-wrap" }}
                    onClick={e => e.stopPropagation()}
                >
                    {description}
                </div>
            ) : null}
            <div style={{ display: "flex", gap: 12 }} onClick={e => e.stopPropagation()}>
                {imageUrl && saveFilename && (
                    <button
                        onPointerDown={e => e.stopPropagation()}
                        disabled={saving}
                        onClick={async e => {
                            e.stopPropagation();
                            e.preventDefault();
                            setSaving(true);
                            try {
                                const { downloadUrl } = await import("@/lib/download-utils");
                                await downloadUrl(imageUrl, saveFilename);
                            } finally {
                                setSaving(false);
                            }
                        }}
                        style={ACTION_BUTTON_STYLE}
                    >
                        {saving ? "儲存中…" : "儲存圖片"}
                    </button>
                )}
                {onRegenerate && (
                    <button
                        onPointerDown={e => e.stopPropagation()}
                        disabled={regenerating}
                        onClick={e => {
                            e.stopPropagation();
                            onRegenerate();
                        }}
                        style={ACTION_BUTTON_STYLE}
                    >
                        {regenerating ? "生成中..." : "重新生成"}
                    </button>
                )}
            </div>
        </div>,
        document.body,
    );
}
