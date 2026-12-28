"use client";

import { noticeSaveError } from "@/lib/storage-health";
import { useEffect, useState, useRef } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { orderByCharacter } from "@/lib/character-view";
import { loadChatContacts } from "@/lib/chat-storage";
import { addMomentPost } from "@/lib/moments-storage";
import { onUserPost } from "@/lib/moments-engine";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { saveChatImageToIndexedDB, getChatImageFromIndexedDB } from "@/lib/chat-asset-storage";
import { ConfirmDialog } from "@/components/ui/modal";
import { AlertCircle } from "lucide-react";
import { ChatFallbackAvatar } from "./chat-fallback-avatar";

type Props = {
    onClose: () => void;
    onPublished: () => void;
};

export function MomentsCompose({ onClose, onPublished }: Props) {
    const [text, setText] = useState("");
    const [photoAssetId, setPhotoAssetId] = useState<string | null>(null);
    const [photoPreview, setPhotoPreview] = useState<string | null>(null);
    const [photoDesc, setPhotoDesc] = useState("");
    const [location, setLocation] = useState("");
    const [locationDraft, setLocationDraft] = useState("");
    const [mentionIds, setMentionIds] = useState<Set<string>>(new Set());

    // Panel toggles
    const [showMention, setShowMention] = useState(false);
    const [showLocation, setShowLocation] = useState(false);
    const [showVisibility, setShowVisibility] = useState(false);

    const [visibility, setVisibility] = useState<Record<string, boolean>>(() => {
        const contacts = loadChatContacts();
        const chars = loadCharacters();
        const map: Record<string, boolean> = {};
        contacts.forEach(c => {
            const char = chars.find(ch => ch.id === c.characterId);
            if (char) map[c.characterId] = true;
        });
        return map;
    });

    const fileRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    // 展開的那一項捲到完整露出，名字才不會被面板下緣切一半
    const revealPanel = (name: string) => {
        const body = bodyRef.current, panel = body?.querySelector<HTMLElement>(`[data-panel="${name}"]`);
        if (body && panel) body.scrollTop = Math.max(body.scrollTop, panel.offsetTop + panel.offsetHeight + 24 - body.offsetTop - body.clientHeight);
    };
    useEffect(() => { if (showLocation) revealPanel("location"); }, [showLocation]);
    useEffect(() => { if (showMention) revealPanel("mention"); }, [showMention]);
    useEffect(() => { if (showVisibility) revealPanel("visibility"); }, [showVisibility]);

    const contacts = loadChatContacts();
    const chars = loadCharacters();

    const enrichedContacts = orderByCharacter(contacts, c => c.characterId)
        .map(c => ({ ...c, char: chars.find(ch => ch.id === c.characterId) }))
        .filter(c => c.char);

    const visibleCount = Object.values(visibility).filter(Boolean).length;
    const isAllSelected = enrichedContacts.length > 0 && enrichedContacts.every(c => visibility[c.characterId]);

    // ── Handlers ──

    useEffect(() => {
        const frame = window.requestAnimationFrame(() => {
            const textarea = textareaRef.current;
            if (!textarea) return;
            textarea.focus({ preventScroll: true });
            const cursor = textarea.value.length;
            textarea.setSelectionRange(cursor, cursor);
        });
        return () => window.cancelAnimationFrame(frame);
    }, []);

    const handleSelectAll = () => {
        const newVal = !isAllSelected;
        const map: Record<string, boolean> = {};
        enrichedContacts.forEach(c => { map[c.characterId] = newVal; });
        setVisibility(map);
    };

    const handleToggleChar = (charId: string) => {
        setVisibility(prev => ({ ...prev, [charId]: !prev[charId] }));
    };

    const handleToggleMention = (charId: string) => {
        setMentionIds(prev => {
            const next = new Set(prev);
            if (next.has(charId)) next.delete(charId);
            else next.add(charId);
            return next;
        });
    };

    /** 第幾次選圖：換了一張或移除後，前一張晚讀完、晚存完的都不算 */
    const pickRef = useRef(0);
    const [picking, setPicking] = useState(false);
    const handleImageSelect = () => fileRef.current?.click();

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const pick = ++pickRef.current;
        const stale = () => pick !== pickRef.current;
        setPicking(true);
        const img = new Image();
        const objectUrl = URL.createObjectURL(file);
        img.onload = () => {
            if (stale()) { URL.revokeObjectURL(objectUrl); return; }
            const canvas = document.createElement("canvas");
            const maxSize = 800;
            let w = img.width, h = img.height;
            if (w > maxSize || h > maxSize) {
                if (w > h) { h = Math.round((h / w) * maxSize); w = maxSize; }
                else { w = Math.round((w / h) * maxSize); h = maxSize; }
            }
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            const failed = () => { setPicking(false); window.dispatchEvent(new CustomEvent("global-notice", { detail: "這張圖片讀不出來，請換一張" })); };
            if (!ctx) { URL.revokeObjectURL(objectUrl); failed(); return; }
            ctx.drawImage(img, 0, 0, w, h);
            canvas.toBlob(blob => {
                URL.revokeObjectURL(objectUrl);
                if (stale()) return;
                if (!blob) { failed(); return; }
                setPicking(false);
                // Preview from blob URL (no localStorage cost)
                setPhotoPreview(URL.createObjectURL(blob));
                setPhotoAssetId(null);
                // Persist to IndexedDB
                saveChatImageToIndexedDB(blob).then(assetId => {
                    if (!stale()) setPhotoAssetId(assetId);
                }).catch(err => {
                    if (stale()) return;
                    // 圖沒存成就不留預覽，免得發出去才發現沒有圖
                    setPhotoPreview(null);
                    setPhotoAssetId(null);
                    noticeSaveError(err, "圖片");
                });
            }, "image/jpeg", 0.8);
        };
        img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            if (stale()) return;
            setPicking(false);
            window.dispatchEvent(new CustomEvent("global-notice", { detail: "這張圖片讀不出來，請換一張" }));
        };
        img.src = objectUrl;
        e.target.value = "";
    };

    const handleRemovePhoto = () => {
        pickRef.current += 1;
        setPicking(false);
        if (photoPreview) URL.revokeObjectURL(photoPreview);
        setPhotoAssetId(null);
        setPhotoPreview(null);
        setPhotoDesc("");
        if (fileRef.current) fileRef.current.value = "";
    };

    const handleConfirmLocation = () => {
        setLocation(locationDraft.trim()); // 清空再按確定＝不放地點
        setShowLocation(false);
    };

    const handleRemoveMention = (charId: string) => {
        setMentionIds(prev => {
            const next = new Set(prev);
            next.delete(charId);
            return next;
        });
    };

    const handlePublish = () => {
        if (!canPublish) return;

        // Build content with @mentions appended
        let content = text.trim();
        if (mentionIds.size > 0) {
            const names = Array.from(mentionIds)
                .map(id => chars.find(c => c.id === id)?.name)
                .filter(Boolean);
            if (names.length > 0) {
                content += " " + names.map(n => `@${n}`).join(" ");
            }
        }

        const visibleCharIds = Object.entries(visibility)
            .filter(([, v]) => v)
            .map(([k]) => k);

        const post = addMomentPost({
            authorType: "user",
            authorId: "user",
            content,
            photoUrl: photoAssetId ? `asset://${photoAssetId}` : undefined,
            photoDescription: photoDesc.trim() || undefined,
            visibility: visibleCharIds,
            // 地點那一欄還開著：沒按確定也算數
            location: (showLocation ? locationDraft.trim() : location) || undefined,
        });

        if (post) {
            try { onUserPost(post); } catch (e) { console.warn("[Compose] onUserPost error:", e); }
        }
        onPublished();
    };

    // 圖片還在存的時候先不能發，免得發出去沒有圖
    const canPublish = text.trim().length > 0 && !picking && !(photoPreview && !photoAssetId);
    const [confirmDiscard, setConfirmDiscard] = useState(false);
    const requestClose = () => {
        if (text.trim() || photoPreview || picking || location || (showLocation && locationDraft.trim())) setConfirmDiscard(true);
        else onClose();
    };

    // Get char name/avatar helpers
    const getCharName = (charId: string) => chars.find(c => c.id === charId)?.name ?? "未知";

    return (
        <>
        <div className="modal-overlay" data-ui="modal" role="presentation" onClick={requestClose}>
            <div
                className="compose-modal"
                data-ui="modal-dialog"
                role="dialog"
                aria-modal="true"
                aria-label="發朋友圈"
                onClick={e => e.stopPropagation()}
            >
                <div className="compose-modal-header">
                    <button onClick={requestClose} className="compose-header-icon" aria-label="取消">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                    </button>
                    <span className="compose-modal-title">發朋友圈</span>
                    <button onClick={handlePublish} disabled={!canPublish} className="compose-header-icon compose-header-send" aria-label="發表">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" />
                        </svg>
                    </button>
                </div>
                <div ref={bodyRef} className="compose-modal-body">
                {/* ── Main Top Area: textarea + photo grid ── */}
                <div className="compose-top-area">
                    <textarea
                        ref={textareaRef}
                        value={text}
                        onChange={e => setText(e.target.value)}
                        placeholder="這一刻的想法..."
                        className="compose-textarea"
                    />

                    {/* Photo block */}
                    <div className="compose-media-grid">
                        {photoPreview ? (
                            <div className="compose-photo-block-preview">
                                <img src={photoPreview} alt="" />
                                <button onClick={handleRemovePhoto} className="ui-close-sm compose-photo-remove">×</button>
                            </div>
                        ) : (
                            <button onClick={handleImageSelect} className="compose-photo-block">
                                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                    <line x1="12" y1="5" x2="12" y2="19" />
                                    <line x1="5" y1="12" x2="19" y2="12" />
                                </svg>
                            </button>
                        )}
                    </div>
                    {!photoPreview && (
                        <input
                            value={photoDesc || ""}
                            onChange={e => setPhotoDesc(e.target.value)}
                            placeholder="純文字朋友圈不需要圖片時"
                            className="ui-input w-full mt-2"
                            style={{ display: 'none' }} // Assuming mostly image flows for real, hidden to keep UI clean unless needed
                        />
                    )}
                    <input ref={fileRef} type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
                </div>

                {/* ── Action Rows (Location, Mention, Visibility) ── */}
                <div className="compose-nav-list">
                    {/* Location Section */}
                    <div className="compose-nav-row" onClick={() => { setShowLocation(!showLocation); if (!showLocation) setLocationDraft(location); }}>
                        <div className="compose-nav-left">
                            <svg className="compose-nav-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                                <circle cx="12" cy="10" r="3" />
                            </svg>
                            <span className="compose-nav-label">所在位置</span>
                        </div>
                        <div className="compose-nav-right">
                            <span className="compose-nav-value">{location || ""}</span>
                            <svg className="compose-nav-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: showLocation ? 'rotate(90deg)' : 'none', transition: 'transform 0.2s' }}>
                                <polyline points="9 18 15 12 9 6" />
                            </svg>
                        </div>
                    </div>
                    {showLocation && (
                        <div data-panel="location" className="compose-panel-inline" style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 16px" }}>
                            <input
                                className="compose-location-input"
                                value={locationDraft}
                                onChange={e => setLocationDraft(e.target.value)}
                                placeholder="輸入地點名稱..."
                                onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) handleConfirmLocation(); }}
                            />
                            <button className="compose-inline-btn" onClick={handleConfirmLocation}>確定</button>
                        </div>
                    )}

                    {/* Mentions Section */}
                    <div className="compose-nav-row" onClick={() => setShowMention(!showMention)}>
                        <div className="compose-nav-left">
                            <span className="compose-nav-icon-text">@</span>
                            <span className="compose-nav-label">提醒誰看</span>
                        </div>
                        <div className="compose-nav-right">
                            <span className="compose-nav-value">{mentionIds.size > 0 ? `${Array.from(mentionIds).map(getCharName).join(", ")}` : ""}</span>
                            <svg className="compose-nav-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: showMention ? 'rotate(90deg)' : 'none', transition: 'transform 0.2s' }}>
                                <polyline points="9 18 15 12 9 6" />
                            </svg>
                        </div>
                    </div>
                    {showMention && (
                        <div data-panel="mention" className="compose-panel-inline" style={{ padding: "12px 16px" }}>
                            <div className="chat-contact-list">
                                {enrichedContacts.map(c => (
                                    <div
                                        key={c.characterId}
                                        className="chat-contact-item"
                                        onClick={() => handleToggleMention(c.characterId)}
                                    >
                                        <div className="chat-contact-avatar" style={mentionIds.has(c.characterId) ? { outline: "2px solid var(--c-icon-active, #07C160)", outlineOffset: "2px" } : undefined}>
                                            {c.char!.avatar ? (
                                                <img src={c.char!.avatar} alt="" />
                                            ) : (
                                                <ChatFallbackAvatar />
                                            )}
                                        </div>
                                        <span className="chat-contact-name">{c.char!.name}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Visibility Section */}
                    <div className="compose-nav-row" onClick={() => setShowVisibility(!showVisibility)} style={{ borderBottom: showVisibility ? "0.5px solid var(--c-card-border)" : "none" }}>
                        <div className="compose-nav-left">
                            <svg className="compose-nav-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                <circle cx="12" cy="12" r="3" />
                            </svg>
                            <span className="compose-nav-label">誰可以看</span>
                        </div>
                        <div className="compose-nav-right">
                            <span className="compose-nav-value">{visibleCount === enrichedContacts.length ? "公開" : `部分可見(${visibleCount})`}</span>
                            <svg className="compose-nav-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: showVisibility ? 'rotate(90deg)' : 'none', transition: 'transform 0.2s' }}>
                                <polyline points="9 18 15 12 9 6" />
                            </svg>
                        </div>
                    </div>
                    {showVisibility && (
                        <div data-panel="visibility" className="compose-panel-inline" style={{ padding: "12px 16px", borderBottom: "none" }}>
                            <div className="chat-contact-list">
                                <div
                                    className="chat-contact-item"
                                    onClick={handleSelectAll}
                                >
                                    <div className="chat-contact-avatar" style={isAllSelected ? { outline: "2px solid var(--c-icon-active, #07C160)", outlineOffset: "2px" } : undefined}>
                                        <span className="chat-contact-avatar-fallback">
                                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                                <circle cx="12" cy="12" r="10" />
                                                <path d="M2 12h20" />
                                                <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
                                            </svg>
                                        </span>
                                    </div>
                                    <span className="chat-contact-name">全部公開</span>
                                </div>
                                {enrichedContacts.map(c => (
                                    <div
                                        key={c.characterId}
                                        className="chat-contact-item"
                                        onClick={() => handleToggleChar(c.characterId)}
                                    >
                                        <div className="chat-contact-avatar" style={visibility[c.characterId] ? { outline: "2px solid var(--c-icon-active, #07C160)", outlineOffset: "2px" } : undefined}>
                                            {c.char!.avatar ? (
                                                <img src={c.char!.avatar} alt="" />
                                            ) : (
                                                <ChatFallbackAvatar />
                                            )}
                                        </div>
                                        <span className="chat-contact-name">{c.char!.name}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                </div>
            </div>
        </div>
        {confirmDiscard && (
            <ConfirmDialog
                title="不發了嗎？"
                message="寫好的內容還沒發出去，離開後就沒有了。"
                icon={AlertCircle}
                variant="danger"
                confirmLabel="不發了"
                cancelLabel="繼續寫"
                onConfirm={onClose}
                onCancel={() => setConfirmDiscard(false)}
            />
        )}
        </>
    );
}
