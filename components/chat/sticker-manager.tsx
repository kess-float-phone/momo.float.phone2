"use client";

import { memo, useCallback, useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { Trash2, Plus, Smile, ImagePlus, Check, ChevronDown, ChevronRight, Info, Pencil, Sticker, Layers } from "lucide-react";
import { Alert } from "@/components/ui/feedback";
import { loadCharacters } from "@/lib/character-storage";
import { orderCharacters } from "@/lib/character-view";
import type { Character } from "@/lib/character-types";
import {
    loadStickerPacks,
    createStickerPack,
    deleteStickerPack,
    addStickerToPack,
    addStickersToPack,
    addStickerByUrlToPack,
    checkStickerBlob,
    updateStickerPackInfo,
    STICKER_PACK_NAME_MAX,
    STICKER_PACK_NOTE_MAX,
    renameStickerInPack,
    removeStickerFromPack,
    getPackAssignments,
    togglePackAssignment,
    resolvePackStickerMap,
    getCharacterPackIds,
    needsBetterName,
    type StickerItem,
    type StickerPack,
} from "@/lib/custom-sticker-storage";
import { loadChatContacts } from "@/lib/chat-storage";
import { PageShell } from "@/components/ui/page-shell";
import { ConfirmDialog } from "@/components/ui/modal";
import { useDiscardGuard } from "./use-discard-guard";

/** 彈窗掛在這一頁的天空裡，才吃得到跟主頁、聯絡人同一套玻璃彈窗；找不到就照舊掛在手機外框 */
const dialogHost = () => document.querySelector(".chat-sticker-page")?.closest(".chat-list-page")
    ?? document.querySelector(".phone-shell") ?? document.body;

export function StickerManager({ onBack }: { onBack: () => void }) {
    const contactIds = new Set(loadChatContacts().map(c => c.characterId));
    const everyone = loadCharacters();
    const characters = orderCharacters(everyone).filter(c => contactIds.has(c.id));
    const [packs, setPacks] = useState<StickerPack[]>([]);
    const [editingPack, setEditingPack] = useState<StickerPack | null>(null);
    const [showCreateDialog, setShowCreateDialog] = useState(false);
    const [deletingPackId, setDeletingPackId] = useState<string | null>(null);

    const refresh = () => setPacks(loadStickerPacks());
    useEffect(() => { refresh(); }, []);

    const handleConfirmDeletePack = async () => {
        if (!deletingPackId) return;
        await deleteStickerPack(deletingPackId);
        setDeletingPackId(null);
        refresh();
    };

    if (editingPack) {
        return (
            <PackEditor
                pack={editingPack}
                onBack={() => { setEditingPack(null); refresh(); }}
            />
        );
    }

    return (
        <PageShell title="表情包管理" onBack={onBack} className="chat-sticker-page absolute inset-0 z-[100]">
            <div className="px-5 pt-4 pb-8 h-full overflow-y-auto">
                <div className="grid grid-cols-2 gap-4">
                    {packs.map(pack => {
                        const assignedIds = getPackAssignments(pack.id);
                        const assignedNames = characters.filter(c => assignedIds.includes(c.id)).map(c => c.name);
                        const unused = !everyone.some(c => assignedIds.includes(c.id));
                        const unclear = pack.stickers.filter(s => needsBetterName(s.name)).length;

                        return (
                        <div key={pack.id} className="relative group">
                            <button
                                onClick={() => setEditingPack(pack)}
                                className="sticker-pack-card w-full h-full min-h-[160px] bg-[var(--c-card)] rounded-[22px] p-4 pb-5 flex flex-col items-start justify-between gap-4 cursor-pointer text-left transition-transform duration-200 active:scale-[0.96] border border-solid border-[var(--c-card-border)]"
                                style={{ boxShadow: "0 8px 24px rgba(0,0,0,0.025)" }}
                            >
                                <div className="sticker-disc w-[46px] h-[46px] rounded-full bg-[var(--c-card)] shadow-sm flex items-center justify-center shrink-0 text-[var(--c-icon)]">
                                    <Sticker size={24} strokeWidth={1.3} />
                                </div>
                                
                                <div className="flex flex-col w-full gap-2.5">
                                <div className="flex flex-col w-full gap-0.5">
                                    <span className="ts-16 text-[var(--c-text-title)] truncate max-w-full leading-tight">{pack.name}</span>
                                    <span className="ts-12 text-[var(--c-text)] opacity-70">{pack.stickers.length === 0 ? "空相簿" : `${pack.stickers.length} 個表情`}{unclear > 0 && <>，<span className="inline-block">{unclear} 個該改名</span></>}</span>
                                    {pack.note?.trim() && (
                                        <span className="ts-11 text-[var(--c-text)] opacity-50 truncate mt-1">{pack.note.trim()}</span>
                                    )}
                                </div>

                                {unused && (
                                    <span className="px-2 py-0.5 rounded-md ts-10 max-w-full self-start" style={{ background: "color-mix(in srgb, var(--c-icon) 8%, transparent)", color: "var(--c-text)" }}>還沒給任何角色用</span>
                                )}
                                {assignedNames.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 max-w-full w-full">
                                        {assignedNames.slice(0, 2).map(name => (
                                            <span key={name} className="px-2 py-0.5 rounded-md ts-10 truncate max-w-full" style={{ background: "color-mix(in srgb, var(--c-icon) 8%, transparent)", color: "var(--c-text)" }}>{name}</span>
                                        ))}
                                        {assignedNames.length > 2 && (
                                            <span className="px-1.5 py-0.5 rounded-md ts-10" style={{ background: "color-mix(in srgb, var(--c-icon) 8%, transparent)", color: "var(--c-text)" }}>+{assignedNames.length - 2}</span>
                                        )}
                                    </div>
                                )}
                                </div>
                            </button>
                            <button
                                type="button"
                                aria-label={`刪除表情包組 ${pack.name}`}
                                onClick={() => setDeletingPackId(pack.id)}
                                className="sticker-bin absolute top-2 right-2 w-7 h-7 bg-white/60 dark:bg-black/40 backdrop-blur-md rounded-full flex items-center justify-center text-[var(--c-danger)] opacity-100 transition-opacity z-10 shadow-sm"
                            ><Trash2 size={14} strokeWidth={1.7} /></button>
                        </div>
                        );
                    })}
                    
                    {/* Add tile */}
                    <button
                        onClick={() => setShowCreateDialog(true)}
                        className="sticker-pack-new w-full min-h-[160px] bg-transparent rounded-[22px] flex flex-col items-center justify-center gap-3 cursor-pointer transition-transform duration-200 active:scale-[0.96] border-[1.5px] border-dashed border-[var(--c-card-border)]"
                    >
                        <div className="sticker-disc w-[46px] h-[46px] rounded-full bg-[var(--c-card)] shadow-sm flex items-center justify-center text-[var(--c-icon)]">
                            <Plus size={24} strokeWidth={1.3} />
                        </div>
                        <span className="ts-16 text-[var(--c-text-title)] leading-tight">新建圖集</span>
                    </button>
                </div>
            </div>

            {showCreateDialog && createPortal(
                <CreatePackDialog
                    characters={characters}
                    onConfirm={(pack) => {
                        setShowCreateDialog(false);
                        refresh();
                        setEditingPack(pack);
                    }}
                    onCancel={() => setShowCreateDialog(false)}
                />,
                dialogHost()
            )}

            {deletingPackId && createPortal(
                <ConfirmDialog
                    title="刪除表情包組"
                    message="刪除後所有表情將被清除，確定要刪除嗎？"
                    variant="danger"
                    confirmLabel="刪除"
                    onConfirm={handleConfirmDeletePack}
                    onCancel={() => setDeletingPackId(null)}
                />,
                dialogHost()
            )}
        </PageShell>
    );
}

// ── Create Pack Dialog (centered modal) ──

function CreatePackDialog({
    characters,
    onConfirm,
    onCancel,
}: {
    characters: Character[];
    onConfirm: (pack: StickerPack) => void;
    onCancel: () => void;
}) {
    const [name, setName] = useState("");
    const [note, setNote] = useState("");
    const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);

    const handleToggle = (charId: string) => {
        setSelectedCharIds(prev =>
            prev.includes(charId) ? prev.filter(id => id !== charId) : [...prev, charId]
        );
    };

    const handleCreate = () => {
        const trimmed = name.trim();
        if (!trimmed) return;
        const pack = createStickerPack(trimmed, note.trim());
        for (const charId of selectedCharIds) {
            togglePackAssignment(pack.id, charId);
        }
        onConfirm(pack);
    };

    return (
        <div className="modal-overlay" data-ui="modal" onClick={onCancel}>
            <div className="modal-dialog" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h3 className="modal-title">建立表情包組</h3>
                </div>

                <div className="modal-body">
                    <div className="flex flex-col gap-4 text-left w-full">
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">名稱</label>
                            <input
                                type="text"
                                value={name}
                                onChange={e => setName(e.target.value)}
                                placeholder="例如：可愛貓貓"
                                className="ui-input"
                            />
                        </div>

                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">備註（可選）</label>
                            <textarea
                                value={note}
                                onChange={e => setNote(e.target.value)}
                                placeholder="例如：由某某老師整理分享，目前還差 20 個表情待整理"
                                className="ui-input min-h-[88px] resize-y"
                                maxLength={STICKER_PACK_NOTE_MAX}
                                rows={3}
                            />
                        </div>

                        {characters.length > 0 && (
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">應用角色</label>
                                <div className="flex flex-wrap gap-2">
                                    {characters.map(c => (
                                        <button
                                            key={c.id}
                                            onClick={() => handleToggle(c.id)}
                                            className="ui-chip"
                                            {...(selectedCharIds.includes(c.id) ? { "data-selected": "" } : {})}
                                        >
                                            {c.name}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                <div className="modal-footer">
                    <button className="ui-btn ui-btn-ghost" onClick={onCancel}>取消</button>
                    <button
                        className="ui-btn ui-btn-primary"
                        onClick={handleCreate}
                        disabled={!name.trim()}
                    >
                        建立
                    </button>
                </div>
            </div>
        </div>
    );
}

type StickerCardProps = {
    sticker: StickerItem;
    imageUrl?: string;
    isEditing: boolean;
    editingValue: string;
    onStartEdit: (sticker: StickerItem) => void;
    onEditingValueChange: (value: string) => void;
    onCommitName: (stickerId: string) => void;
    onRemove: (sticker: StickerItem) => Promise<void>;
};

const StickerCard = memo(function StickerCard({
    sticker,
    imageUrl,
    isEditing,
    editingValue,
    onStartEdit,
    onEditingValueChange,
    onCommitName,
    onRemove,
}: StickerCardProps) {
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [removing, setRemoving] = useState(false);

    const handleConfirmRemove = async () => {
        if (removing) return;
        setRemoving(true);
        try {
            await onRemove(sticker);
            setShowDeleteConfirm(false);
        } finally {
            setRemoving(false);
        }
    };

    return (
        <div className="flex flex-col items-center gap-2 relative group cursor-pointer">
            <div className="sticker-tile w-full aspect-square rounded-[20px] overflow-hidden bg-black/5 dark:bg-white/5 flex items-center justify-center relative p-1 transition-transform group-active:scale-95">
                {imageUrl ? (
                    <img src={imageUrl} alt={sticker.name} className="w-full h-full object-contain drop-shadow-sm" />
                ) : (
                    <span className="ts-12 text-[var(--c-text)] opacity-40">...</span>
                )}
                <button
                    type="button"
                    aria-label={`刪除表情 ${sticker.name}`}
                    onClick={(e) => { e.stopPropagation(); setShowDeleteConfirm(true); }}
                    className="sticker-bin absolute top-1.5 right-1.5 w-6 h-6 bg-white/60 dark:bg-black/40 backdrop-blur-md rounded-full flex items-center justify-center text-[var(--c-danger)] opacity-100 transition-opacity z-10 shadow-sm"
                ><Trash2 size={12} strokeWidth={1.7} /></button>
            </div>
            <div className="w-full px-1">
                {isEditing ? (
                    <input
                        className="ts-13 text-center text-[var(--c-text-title)] bg-transparent border-b-2 border-[var(--c-icon-active)] outline-none max-w-full p-0 w-full"
                        value={editingValue}
                        onChange={e => onEditingValueChange(e.target.value)}
                        onBlur={() => onCommitName(sticker.id)}
                        onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) onCommitName(sticker.id); }}
                        autoFocus
                        autoComplete="off"
                    />
                ) : (
                    <span
                        className="ts-13 text-[var(--c-text)] truncate w-full block text-center transition-colors hover:text-[var(--c-icon-active)] select-none"
                        onClick={() => onStartEdit(sticker)}
                    >{sticker.name}</span>
                )}
                {!isEditing && needsBetterName(sticker.name) && (
                    <span className="block w-fit mx-auto mt-1 px-2 py-0.5 rounded-md ts-10" style={{ background: "color-mix(in srgb, var(--c-icon) 8%, transparent)", color: "var(--c-text)" }} onClick={() => onStartEdit(sticker)}>該改名</span>
                )}
            </div>

            {showDeleteConfirm && createPortal(
                <ConfirmDialog
                    title="刪除表情"
                    message="確定要刪除這個表情嗎？"
                    variant="danger"
                    confirmLabel={removing ? "刪除中" : "刪除"}
                    overlayClassName="sticker-delete-confirm-overlay"
                    dialogClassName="sticker-delete-confirm-dialog"
                    onConfirm={handleConfirmRemove}
                    onCancel={() => { if (!removing) setShowDeleteConfirm(false); }}
                />,
                dialogHost()
            )}
        </div>
    );
});

// ── Pack Editor (sub-page) ──

function PackEditor({ pack, onBack }: { pack: StickerPack; onBack: () => void }) {
    const characters = orderCharacters(loadCharacters());
    const [currentPack, setCurrentPack] = useState(pack);
    const [urlMap, setUrlMap] = useState<Record<string, string>>({});
    const [assignedCharIds, setAssignedCharIds] = useState<string[]>([]);
    const [showAddDialog, setShowAddDialog] = useState(false);
    const [showBatchDialog, setShowBatchDialog] = useState(false);
    const [packNameDraft, setPackNameDraft] = useState(pack.name);
    const [packNoteDraft, setPackNoteDraft] = useState(pack.note ?? "");
    // 改名進標題欄、備註預設摺疊：把兩塊常駐編輯區收起來，別擠表情格子。
    // 互動設計來自社群 #149（V2），實現按當前儲存層（updateStickerPackInfo）重接
    const [isEditingPackName, setIsEditingPackName] = useState(false);
    const [isNoteExpanded, setIsNoteExpanded] = useState(false);
    const [showNoteInfo, setShowNoteInfo] = useState(false);

    const refreshPack = useCallback(() => {
        const fresh = loadStickerPacks().find(p => p.id === pack.id);
        if (fresh) {
            setCurrentPack(fresh);
            resolvePackStickerMap(fresh).then((nameMap) => {
                const next: Record<string, string> = {};
                fresh.stickers.forEach(sticker => {
                    const url = nameMap[sticker.name];
                    if (url) next[sticker.id] = url;
                });
                setUrlMap(next);
            });
        }
    }, [pack.id]);

    const refreshAssignments = () => {
        setAssignedCharIds(getPackAssignments(pack.id));
    };

    useEffect(() => {
        refreshPack();
        refreshAssignments();
    }, [refreshPack]);

    const handleStickerAdded = () => {
        setShowAddDialog(false);
        refreshPack();
    };

    const [editingNameId, setEditingNameId] = useState<string | null>(null);
    const [editingNameValue, setEditingNameValue] = useState("");

    const handleStartNameEdit = useCallback((sticker: StickerItem) => {
        setEditingNameId(sticker.id);
        setEditingNameValue(sticker.name);
    }, []);

    const handleNameCommit = useCallback((stickerId: string) => {
        const trimmed = editingNameValue.trim();
        if (trimmed) {
            renameStickerInPack(pack.id, stickerId, trimmed);
            refreshPack();
        }
        setEditingNameId(null);
    }, [editingNameValue, pack.id, refreshPack]);

    const handleRemoveSticker = useCallback(async (sticker: StickerItem) => {
        await removeStickerFromPack(pack.id, sticker.id);
        setCurrentPack(prev => ({
            ...prev,
            stickers: prev.stickers.filter(item => item.id !== sticker.id),
        }));
        setUrlMap(prev => {
            if (!prev[sticker.id]) return prev;
            const next = { ...prev };
            delete next[sticker.id];
            return next;
        });
        if (editingNameId === sticker.id) {
            setEditingNameId(null);
            setEditingNameValue("");
        }
    }, [editingNameId, pack.id]);

    const handleToggleChar = (charId: string) => {
        togglePackAssignment(pack.id, charId);
        refreshAssignments();
    };

    const handlePackNameSave = () => {
        const trimmedName = packNameDraft.trim();
        if (!trimmedName) return;
        updateStickerPackInfo(pack.id, { name: trimmedName });
        setPackNameDraft(trimmedName);
        setIsEditingPackName(false);
        refreshPack();
    };

    const handleNoteSave = () => {
        const trimmedNote = packNoteDraft.trim();
        updateStickerPackInfo(pack.id, { note: trimmedNote });
        setPackNoteDraft(trimmedNote);
        refreshPack();
    };

    const unclearCount = currentPack.stickers.filter(s => needsBetterName(s.name)).length;
    const noteChanged = packNoteDraft.trim() !== (currentPack.note ?? "");
    const guard = useDiscardGuard(noteChanged || (isEditingPackName && packNameDraft.trim() !== currentPack.name), onBack);

    return (
        <PageShell
            title={isEditingPackName ? (
                <input
                    autoFocus
                    type="text"
                    value={packNameDraft}
                    maxLength={STICKER_PACK_NAME_MAX}
                    onChange={e => setPackNameDraft(e.target.value)}
                    onKeyDown={e => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) handlePackNameSave();
                        if (e.key === "Escape") {
                            setPackNameDraft(currentPack.name);
                            setIsEditingPackName(false);
                        }
                    }}
                    className="ui-input h-9 w-full min-w-0 px-2 text-center"
                    aria-label="圖集名稱"
                />
            ) : currentPack.name}
            onBack={guard.back}
            rightAction={
                <button
                    type="button"
                    onClick={isEditingPackName ? handlePackNameSave : () => { setPackNameDraft(currentPack.name); setIsEditingPackName(true); }}
                    aria-label={isEditingPackName ? "儲存圖集名稱" : "編輯圖集名稱"}
                    className="w-10 h-10 flex items-center justify-center rounded-full text-[var(--c-icon)] active:scale-95 transition-transform bg-transparent border-none cursor-pointer"
                >
                    {isEditingPackName ? <Check size={20} strokeWidth={1.4} /> : <Pencil size={18} strokeWidth={1.4} />}
                </button>
            }
            className="chat-sticker-page absolute inset-0 z-[100]"
        >
            <div className="flex flex-col h-full bg-[var(--c-page-body-bg)]">
                {/* 備註：預設摺疊成一行，點開才出編輯區（改名挪去了標題欄的鉛筆按鈕） */}
                <div className="px-6 pt-4 pb-1 shrink-0">
                    <button
                        type="button"
                        onClick={() => setIsNoteExpanded(prev => !prev)}
                        aria-expanded={isNoteExpanded}
                        className="w-full flex items-center justify-between px-1 py-1.5 text-left text-[var(--c-text)] bg-transparent border-none cursor-pointer"
                    >
                        <span className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[length:calc(var(--type-note)*var(--app-text-scale,1))] text-[var(--c-text-title)] uppercase tracking-[0.1em] shrink-0">備註</span>
                            <span
                                role="button"
                                tabIndex={0}
                                onClick={(e) => { e.stopPropagation(); setShowNoteInfo(true); }}
                                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); setShowNoteInfo(true); } }}
                                className="flex items-center justify-center text-[var(--c-icon)] opacity-50 active:opacity-100 transition-opacity shrink-0"
                                aria-label="備註說明"
                            >
                                <Info size={14} strokeWidth={1.7} />
                            </span>
                            {!isNoteExpanded && currentPack.note?.trim() ? (
                                <span className="ts-11 opacity-50 truncate">{currentPack.note.trim()}</span>
                            ) : null}
                        </span>
                        {isNoteExpanded ? <ChevronDown size={17} strokeWidth={1.4} className="shrink-0" /> : <ChevronRight size={17} strokeWidth={1.4} className="shrink-0" />}
                    </button>
                    {isNoteExpanded && (
                        <div className="flex flex-col gap-2 px-1 pt-1">
                            <textarea
                                value={packNoteDraft}
                                maxLength={STICKER_PACK_NOTE_MAX}
                                onChange={e => setPackNoteDraft(e.target.value)}
                                placeholder="備註這套表情包的來源、整理進度等（可選）"
                                className="ui-input min-h-[72px] resize-y"
                                rows={2}
                            />
                            <div className="flex items-center justify-between">
                                <span className="ts-11 text-[var(--c-text)] opacity-50">{packNoteDraft.length}/{STICKER_PACK_NOTE_MAX}</span>
                                <button type="button" onClick={handleNoteSave} disabled={!noteChanged} className="ui-btn ui-btn-primary">儲存</button>
                            </div>
                        </div>
                    )}
                </div>

                {/* Character assignment section */}
                <div className="px-6 pt-4 pb-2 shrink-0">
                    <div className="text-[length:calc(var(--type-note)*var(--app-text-scale,1))] text-[var(--c-text-title)] uppercase mb-3 px-1 tracking-[0.1em]">智慧角色綁定</div>
                    {characters.length > 0 && !characters.some(c => assignedCharIds.includes(c.id)) && (
                        <div className="ts-11 text-[var(--c-text)] -mt-1 mb-2 px-1">還沒給任何角色用，點名字他才會發。</div>
                    )}
                    <div className="flex flex-wrap gap-2.5 px-1">
                        {characters.map(c => {
                            const active = assignedCharIds.includes(c.id);
                            return (
                                <button
                                    key={c.id}
                                    onClick={() => handleToggleChar(c.id)}
                                    className="ui-chip"
                                    {...(active ? { "data-selected": "" } : {})}
                                >
                                    {c.name}
                                </button>
                            );
                        })}
                    </div>
                </div>

                {/* Sticker grid canvas */}
                <div className="sticker-library flex-1 mt-4 bg-[var(--c-card)] rounded-t-[32px] p-6 shadow-[0_-8px_32px_rgba(0,0,0,0.02)] border-t border-[var(--c-card-border)]/30 min-h-0 overflow-y-auto">
                    <div className="flex items-center justify-between mb-5 px-1">
                        <div className="text-[calc(18px*var(--app-text-scale,1))] text-[var(--c-text-title)]">表情庫 <span className="text-[var(--c-text)] opacity-50 ml-1 text-base">{currentPack.stickers.length}</span></div>
                        <button
                            type="button"
                            onClick={() => setShowBatchDialog(true)}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full ts-12 active:scale-95 transition-transform"
                            style={{ background: "color-mix(in srgb, var(--c-icon-active) 12%, transparent)", color: "var(--c-icon-active)" }}
                        >
                            <Layers size={14} strokeWidth={1.7} /> 批次匯入
                        </button>
                    </div>
                    
                    {unclearCount > 0 && (
                        <div className="ts-11 text-[var(--c-text)] -mt-2 mb-4 px-1">標「該改名」的他看不懂是什麼圖，點名字就能改。</div>
                    )}
                    <div className="grid grid-cols-3 gap-x-4 gap-y-6 pb-20">
                        {currentPack.stickers.map(s => (
                            <StickerCard
                                key={s.id}
                                sticker={s}
                                imageUrl={urlMap[s.id]}
                                isEditing={editingNameId === s.id}
                                editingValue={editingNameValue}
                                onStartEdit={handleStartNameEdit}
                                onEditingValueChange={setEditingNameValue}
                                onCommitName={handleNameCommit}
                                onRemove={handleRemoveSticker}
                            />
                        ))}
                        {/* Add tile */}
                        <div className="flex flex-col items-center">
                            <button
                                onClick={() => setShowAddDialog(true)}
                                className="w-full aspect-square rounded-[20px] bg-transparent border-[1.5px] border-dashed border-[var(--c-icon)]/30 flex flex-col items-center justify-center gap-1.5 text-[var(--c-icon)] cursor-pointer opacity-80 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5 transition-all active:scale-95"
                            >
                                <Plus size={26} strokeWidth={1.3} />
                                <span className="ts-11">新增</span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            {showAddDialog && createPortal(
                <AddStickerDialog
                    packId={pack.id}
                    onDone={handleStickerAdded}
                    onCancel={() => setShowAddDialog(false)}
                />,
                dialogHost()
            )}

            {showBatchDialog && createPortal(
                <BatchAddStickerDialog
                    packId={pack.id}
                    onDone={() => { setShowBatchDialog(false); refreshPack(); }}
                    onCancel={() => setShowBatchDialog(false)}
                />,
                dialogHost()
            )}

            {guard.dialog && createPortal(guard.dialog, dialogHost())}
            {showNoteInfo && createPortal(
                <ConfirmDialog
                    title="備註說明"
                    message="備註僅供自己整理使用，不會進入提示詞——角色和助手小卷都看不到。"
                    confirmLabel="我知道了"
                    cancelLabel=""
                    onConfirm={() => setShowNoteInfo(false)}
                    onCancel={() => setShowNoteInfo(false)}
                />,
                dialogHost()
            )}

        </PageShell>
    );
}

// ── Add Sticker Dialog ──

function AddStickerDialog({
    packId,
    onDone,
    onCancel,
}: {
    packId: string;
    onDone: () => void;
    onCancel: () => void;
}) {
    const [name, setName] = useState("");
    const [url, setUrl] = useState("");
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [previewSrc, setPreviewSrc] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    const [fileError, setFileError] = useState<string | null>(null);
    const selectedFile = useRef<File | null>(null);

    // 打了網址還沒離開輸入框也算有圖；網址清掉、又沒選檔案就不算
    const hasImage = !!url.trim() || !!previewSrc;
    const canSubmit = !!name.trim() && hasImage && !fileError;

    const handleFileChange = () => {
        const f = fileInputRef.current?.files?.[0];
        if (!f) return;
        const err = checkStickerBlob(f);
        setFileError(err);
        if (err) {
            selectedFile.current = null;
            setPreviewSrc(null);
            if (fileInputRef.current) fileInputRef.current.value = "";
            return;
        }
        selectedFile.current = f;
        setUrl("");
        const reader = new FileReader();
        reader.onload = () => setPreviewSrc(reader.result as string);
        reader.readAsDataURL(f);
    };

    const handleUrlBlur = () => {
        const trimmed = url.trim();
        if (trimmed) {
            selectedFile.current = null;
            setFileError(null);
            if (fileInputRef.current) fileInputRef.current.value = "";
            setPreviewSrc(trimmed);
        } else if (!selectedFile.current) {
            setPreviewSrc(null);
        }
    };

    const handleAdd = async () => {
        if (!canSubmit || adding) return;
        setAdding(true);
        if (selectedFile.current && !url.trim()) {
            try {
                if (!(await addStickerToPack(packId, name.trim(), selectedFile.current))) {
                    setFileError(PACK_GONE);
                    setAdding(false);
                    return;
                }
            } catch {
                setFileError("新增失敗，請換一張圖片重試");
                setAdding(false);
                return;
            }
        } else if (url.trim()) {
            if (!addStickerByUrlToPack(packId, name.trim(), url.trim())) {
                setFileError(PACK_GONE);
                setAdding(false);
                return;
            }
        }
        onDone();
    };

    return (
        <div className="modal-overlay" data-ui="modal" onClick={onCancel}>
            <div className="modal-dialog" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h3 className="modal-title">新增表情</h3>
                </div>

                <div className="modal-body">
                    <div className="flex flex-col gap-4 text-left w-full">
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">名稱</label>
                            <input
                                type="text"
                                value={name}
                                onChange={e => setName(e.target.value)}
                                placeholder="AI會用此名稱傳送表情"
                                className="ui-input"
                            />
                        </div>

                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">圖片URL</label>
                            <input
                                type="text"
                                value={url}
                                onChange={e => setUrl(e.target.value)}
                                onBlur={handleUrlBlur}
                                placeholder="輸入圖片URL"
                                className="ui-input"
                            />
                        </div>

                        <div className="flex flex-col gap-1">
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={handleFileChange}
                            />
                            {previewSrc ? (
                                <div
                                    className="w-full h-[120px] rounded-[var(--ui-radius)] border border-[var(--c-input-border)] bg-[var(--c-input)] flex items-center justify-center cursor-pointer"
                                    onClick={() => fileInputRef.current?.click()}
                                >
                                    <img src={previewSrc} alt="預覽圖" className="max-w-full max-h-full object-contain" />
                                </div>
                            ) : (
                                <button
                                    onClick={() => fileInputRef.current?.click()}
                                    className="w-full h-[120px] rounded-[var(--ui-radius)] border border-dashed border-[var(--c-input-border)] bg-[var(--c-input)] flex flex-col items-center justify-center gap-2 text-[var(--c-icon)] cursor-pointer"
                                >
                                    <ImagePlus size={28} strokeWidth={1.3} />
                                    <span className="ts-13">選擇圖片</span>
                                </button>
                            )}
                            {fileError && <Alert variant="danger" role="alert">{fileError}</Alert>}
                        </div>
                    </div>
                </div>

                <div className="modal-footer">
                    <button className="ui-btn ui-btn-ghost" onClick={onCancel}>取消</button>
                    <button
                        className="ui-btn ui-btn-primary"
                        onClick={handleAdd}
                        disabled={!canSubmit || adding}
                    >
                        新增
                    </button>
                </div>
            </div>
        </div>
    );
}

// ── Batch Add Sticker Dialog（一屏列表 + 逐個改名 + 查重）──

type BatchRow = {
    id: string;
    source: "file" | "url";
    file?: File;
    url: string;
    name: string;
};

const PACK_GONE = "這個圖集已經不在了，沒有加進去";
/** 半形分號可以是網址的一部分，全形標點才是她打的分隔 */
const BATCH_STICKER_URL_RE = /https?:\/\/[^\s，。；]+/i;

function getStickerBaseName(filename: string): string {
    return filename.replace(/\.[^.]+$/, "").trim() || "表情";
}

function normalizeBatchStickerUrl(rawUrl: string): string | null {
    const cleaned = rawUrl.trim().replace(/[，。；;]+$/g, "");
    try {
        const parsed = new URL(cleaned);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

function getStickerNameFromUrl(url: string, index: number): string {
    try {
        const pathName = new URL(url).pathname;
        const filename = decodeURIComponent(pathName.split("/").filter(Boolean).pop() || "");
        return getStickerBaseName(filename) || `表情${index + 1}`;
    } catch {
        return `表情${index + 1}`;
    }
}

/** 讀得懂的變成一列一列；讀不懂的那幾行原樣還給她 */
function parseBatchStickerUrlRows(text: string): { rows: Array<{ name: string; url: string }>; left: string[] } {
    const left: string[] = [];
    const rows = text
        .split(/\r?\n/)
        .map((line, index) => {
            const trimmed = line.trim();
            if (!trimmed) return null;
            const row = parseLine(trimmed, index);
            if (!row) left.push(trimmed);
            return row;
        })
        .filter((row): row is { name: string; url: string } => Boolean(row));
    return { rows, left };
}

function parseLine(trimmed: string, index: number): { name: string; url: string } | null {
            const match = trimmed.match(BATCH_STICKER_URL_RE);
            if (!match || match.index === undefined) return null;
            const url = normalizeBatchStickerUrl(match[0]);
            if (!url) return null;
            const label = trimmed.slice(0, match.index).trim().replace(/[:：\s]+$/g, "");
            return {
                name: label || getStickerNameFromUrl(url, index),
                url,
            };
}

function BatchAddStickerDialog({
    packId,
    onDone,
    onCancel,
}: {
    packId: string;
    onDone: () => void;
    onCancel: () => void;
}) {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [rows, setRows] = useState<BatchRow[]>([]);
    const [urlText, setUrlText] = useState("");
    const [urlError, setUrlError] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    const [progress, setProgress] = useState(0);

    // 該組已有的表情名（用於查重），與已建立的 objectURL（解除安裝時統一釋放）
    const existingNames = useRef<Set<string>>(new Set());
    const urlsRef = useRef<string[]>([]);
    useEffect(() => {
        const p = loadStickerPacks().find(x => x.id === packId);
        existingNames.current = new Set((p?.stickers ?? []).map(s => s.name.trim().toLowerCase()));
    }, [packId]);
    useEffect(() => () => { urlsRef.current.forEach(u => URL.revokeObjectURL(u)); }, []);

    const addFiles = (files: FileList | null) => {
        if (!files) return;
        const imgs = Array.from(files).filter(f => f.type.startsWith("image/"));
        const next: BatchRow[] = imgs.map((file, i) => {
            const url = URL.createObjectURL(file);
            urlsRef.current.push(url);
            return {
                id: `row_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
                source: "file" as const,
                file,
                url,
                name: getStickerBaseName(file.name),
            };
        });
        setRows(prev => [...prev, ...next]);
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    const addUrls = () => {
        const { rows: parsed, left } = parseBatchStickerUrlRows(urlText);
        if (parsed.length === 0) {
            setUrlError("找不到可用的圖片 URL");
            return;
        }
        setRows(prev => [
            ...prev,
            ...parsed.map((row, i) => ({
                id: `urlrow_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
                source: "url" as const,
                url: row.url,
                name: row.name,
            })),
        ]);
        setUrlText(left.join("\n"));
        setUrlError(left.length > 0 ? `有 ${left.length} 行找不到圖片網址，留在上面` : null);
    };

    const setRowName = (id: string, name: string) => setRows(prev => prev.map(r => r.id === id ? { ...r, name } : r));
    const removeRow = (id: string) => setRows(prev => prev.filter(r => r.id !== id));
    const resetToFilenames = () => setRows(prev => prev.map((r, i) => ({
        ...r,
        name: r.source === "file" && r.file ? getStickerBaseName(r.file.name) : getStickerNameFromUrl(r.url, i),
    })));
    const numberNames = () => setRows(prev => prev.map((r, i) => ({ ...r, name: `表情${i + 1}` })));

    // 名稱查重：本批內 + 與已有表情
    const nameCounts = useMemo(() => {
        const m = new Map<string, number>();
        rows.forEach(r => { const k = r.name.trim().toLowerCase(); if (k) m.set(k, (m.get(k) ?? 0) + 1); });
        return m;
    }, [rows]);

    const rowError = (r: BatchRow): string | null => {
        const t = r.name.trim();
        if (!t) return "名稱不能為空";
        const k = t.toLowerCase();
        if (existingNames.current.has(k)) return "跟已有的表情同名";
        if ((nameCounts.get(k) ?? 0) > 1) return "這一批裡有同名的";
        if (r.file) return checkStickerBlob(r.file);
        return null;
    };

    const readyCount = rows.filter(r => !rowError(r)).length;
    const allValid = rows.length > 0 && readyCount === rows.length;

    const handleSubmit = async () => {
        if (!allValid || adding) return;
        setAdding(true);
        setProgress(0);
        const fileRows = rows.filter((r): r is BatchRow & { file: File } => r.source === "file" && Boolean(r.file));
        const urlRows = rows.filter(r => r.source === "url");
        const total = rows.length;
        /** 沒加進去的留在清單上，可以再按一次 */
        const missed: BatchRow[] = [];
        if (fileRows.length > 0) {
            const { failedAt } = await addStickersToPack(
                packId,
                fileRows.map(r => ({ name: r.name.trim(), blob: r.file })),
                (done) => setProgress(Math.round((done / total) * 100)),
            );
            missed.push(...failedAt.map(i => fileRows[i]));
        }
        urlRows.forEach((row, i) => {
            if (!addStickerByUrlToPack(packId, row.name.trim(), row.url)) missed.push(row);
            setProgress(Math.round(((fileRows.length + i + 1) / total) * 100));
        });
        setAdding(false);
        if (missed.length > 0) {
            existingNames.current = new Set((loadStickerPacks().find(x => x.id === packId)?.stickers ?? []).map(s => s.name.trim().toLowerCase()));
            setRows(missed);
            setUrlError(`有 ${missed.length} 張沒加進去，留在下面，可以再按一次`);
            return;
        }
        onDone();
    };

    return (
        <div className="modal-overlay sticker-batch-import-overlay" data-ui="modal" onClick={adding ? undefined : onCancel}>
            <div className="modal-dialog sticker-batch-import-dialog" onClick={e => e.stopPropagation()} style={{ width: "min(440px, 92vw)" }}>
                <div className="modal-header">
                    <h3 className="modal-title">批次新增表情{rows.length > 0 ? ` · ${rows.length}` : ""}</h3>
                </div>

                <div className="modal-body">
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={e => addFiles(e.target.files)}
                    />

                    <div className="flex flex-col gap-3 text-left w-full">
                        {rows.length === 0 ? (
                            <button
                                onClick={() => fileInputRef.current?.click()}
                                className="w-full h-[118px] rounded-[var(--ui-radius)] border border-dashed border-[var(--c-input-border)] bg-[var(--c-input)] flex flex-col items-center justify-center gap-2 text-[var(--c-icon)] cursor-pointer"
                            >
                                <ImagePlus size={30} strokeWidth={1.3} />
                                <span className="ts-13">選擇多張圖片</span>
                                <span className="ts-11 opacity-60">或在下方貼上URL列表</span>
                            </button>
                        ) : (
                            <div className="flex items-center flex-wrap gap-2">
                                <button className="ui-chip" onClick={() => fileInputRef.current?.click()}>+ 繼續選擇</button>
                                <button className="ui-chip" onClick={resetToFilenames}>用來源命名</button>
                                <button className="ui-chip" onClick={numberNames}>按序號</button>
                            </div>
                        )}

                        <div className="flex flex-col gap-1.5">
                            <label className="menu-desc ml-1">批次URL</label>
                            <textarea
                                value={urlText}
                                onChange={e => { setUrlText(e.target.value); setUrlError(null); }}
                                placeholder={"貼貼：https://example.com/a.jpg\n可愛 https://example.com/b.gif"}
                                className="ui-input"
                                rows={4}
                                style={{ resize: "vertical", minHeight: 88 }}
                            />
                            <div className="flex items-center justify-between gap-2">
                                <span className="ts-11 opacity-60">每行一個，支援「名稱：URL」或「名稱 URL」</span>
                                <button type="button" className="ui-chip" onClick={addUrls} disabled={adding || !urlText.trim()}>新增URL</button>
                            </div>
                            {urlError && <Alert variant="danger" role="alert">{urlError}</Alert>}
                        </div>

                        {rows.length > 0 ? (
                            <div className="flex flex-col gap-2 max-h-[36vh] overflow-y-auto pr-1 -mr-1">
                                {rows.map(r => {
                                    const err = rowError(r);
                                    return (
                                        <div key={r.id} className="flex items-center gap-3">
                                            <div className="w-12 h-12 shrink-0 rounded-xl overflow-hidden bg-black/5 dark:bg-white/10 flex items-center justify-center">
                                                <img src={r.url} alt="" className="w-full h-full object-contain" />
                                            </div>
                                            <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                                                <input
                                                    className="ui-input"
                                                    style={err ? { borderColor: "var(--c-danger)" } : undefined}
                                                    value={r.name}
                                                    onChange={e => setRowName(r.id, e.target.value)}
                                                    onFocus={e => e.currentTarget.scrollIntoView({ block: "center", behavior: "smooth" })}
                                                    placeholder="表情名稱"
                                                    autoComplete="off"
                                                />
                                                <span className="ts-11 ml-1" style={{ color: err ? "var(--c-danger)" : "var(--c-text)" }}>
                                                    {err || (needsBetterName(r.name) ? "名字看不懂，請改名" : r.source === "url" ? "URL圖片" : "本機圖片")}
                                                </span>
                                            </div>
                                            <button
                                                type="button"
                                                aria-label="移除"
                                                onClick={() => removeRow(r.id)}
                                                className="w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-[var(--c-danger)] bg-black/5 dark:bg-white/10"
                                            ><Trash2 size={14} strokeWidth={1.7} /></button>
                                        </div>
                                    );
                                })}
                            </div>
                        ) : null}
                    </div>
                </div>

                <div className="modal-footer">
                    <button className="ui-btn ui-btn-ghost" onClick={onCancel} disabled={adding}>取消</button>
                    <button
                        className="ui-btn ui-btn-primary"
                        onClick={handleSubmit}
                        disabled={!allValid || adding}
                    >
                        {adding ? `新增中 ${progress}%` : rows.length > 0 ? `全部新增 (${readyCount}/${rows.length})` : "全部新增"}
                    </button>
                </div>
            </div>
        </div>
    );
}
