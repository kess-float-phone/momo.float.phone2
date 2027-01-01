"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Edit3, Plus, Trash2, X } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { COGNITION_BLOCKS, type CognitionBlockId } from "@/lib/memory-types";
import { MANUAL_ITEM_MAX_CHARS, PROFILE_FIELDS, PROFILE_FIELD_MAX, editCognitionItem, loadCognitionState, loadProfile, saveCognitionBlock, saveProfile, type CognitionItem, type ImpressionProfile, type ProfileFieldId } from "@/lib/memory-cognition";

type Item = CognitionItem;
type State = Record<CognitionBlockId, Item[]>;
type ProfileState = Awaited<ReturnType<typeof loadProfile>>;

function shortDate(iso: string | undefined): string {
    const time = iso ? Date.parse(iso) : NaN;
    if (!Number.isFinite(time)) return "";
    const d = new Date(time);
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

/** 條目旁的小字：什麼時候得知、印證過幾次（舊資料沒有就不顯示） */
function itemMeta(item: Item): string {
    const parts: string[] = [];
    const since = shortDate(item.since);
    if (since) parts.push(`${since} 得知`);
    if ((item.seen ?? 0) > 1) parts.push(`印證 ${item.seen} 次`);
    return parts.join("・");
}

function ProfileFields({ profile }: { profile: ImpressionProfile }) {
    return (
        <>
            {PROFILE_FIELDS.map(field => profile[field.id] ? (
                <div key={field.id} className="ts-12 leading-[1.7]" style={{ padding: "2px 0" }}>
                    <span className="text-secondary">{field.label}：</span>{profile[field.id]}
                </div>
            ) : null)}
        </>
    );
}

const ITEM_TEXT_LIMIT = MANUAL_ITEM_MAX_CHARS;
const iconButton = { border: "none", background: "transparent", color: "inherit", display: "flex", padding: 4 } as const;

function TextEditor({ draft, onDraft, onSubmit, onCancel, limit = ITEM_TEXT_LIMIT }: { draft: string; onDraft: (text: string) => void; onSubmit: () => void; onCancel: () => void; limit?: number }) {
    return (
        <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6 }}>
            <input
                className="ui-input"
                style={{ flex: 1, minWidth: 0 }}
                value={draft}
                maxLength={limit}
                autoFocus
                onChange={event => onDraft(event.target.value)}
                onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) onSubmit(); }}
            />
            <button aria-label="確定" onClick={onSubmit} disabled={!draft.trim()} style={iconButton}>
                <Check size={16} />
            </button>
            <button aria-label="取消" onClick={onCancel} style={iconButton}>
                <X size={16} />
            </button>
        </div>
    );
}

function ImpressionProfileCard({ characterId, onNotice }: { characterId: string; onNotice: (msg: string) => void }) {
    const [data, setData] = useState<ProfileState | null>(null);
    const [showPrevious, setShowPrevious] = useState(false);
    const [editing, setEditing] = useState<ProfileFieldId | null>(null);
    const [draft, setDraft] = useState("");
    const [clearing, setClearing] = useState<ProfileFieldId | null>(null);
    const shown = useRef(characterId);
    shown.current = characterId;
    useEffect(() => {
        let cancelled = false;
        setData(null);
        setEditing(null);
        setDraft("");
        setClearing(null);
        loadProfile(characterId).then(next => { if (!cancelled) setData(next); }).catch(() => undefined);
        return () => { cancelled = true; };
    }, [characterId]);
    if (!data) return null;
    const empty = Object.keys(data.profile).length === 0;
    const previous = data.history[data.history.length - 1];
    const save = async (field: ProfileFieldId, text: string) => {
        try {
            await saveProfile(characterId, { [field]: text }, { by: field });
            const next = await loadProfile(characterId);
            // 存的時候已經換到別的角色：不把這邊的放到那邊
            if (shown.current !== characterId) return;
            setData(next);
            setEditing(null);
        } catch {
            onNotice("儲存失敗，請再試一次");
        }
    };
    return (
        <>
        <div className="g-card memory-report-card mem-profile-card">
            <div className="mem-report-head">
                <span className="ts-12" style={{ fontWeight: "var(--float-weight, 400)" }}>對你的側寫</span>
                {data.updatedAt && !empty ? <span className="ts-11 text-secondary">{shortDate(data.updatedAt)} 更新</span> : null}
            </div>
            {empty ? <p className="ts-12 text-secondary">整理核心記憶時會一起寫，也可以自己先寫</p> : null}
            {PROFILE_FIELDS.map(field => {
                const text = data.profile[field.id];
                const submit = () => { if (draft.trim()) void save(field.id, draft); };
                return (
                    <div key={field.id} style={{ padding: "4px 0" }}>
                        {editing === field.id ? (
                            <>
                                <span className="ts-12 text-secondary">{field.label}</span>
                                <TextEditor draft={draft} onDraft={setDraft} onSubmit={submit} onCancel={() => setEditing(null)} limit={PROFILE_FIELD_MAX} />
                            </>
                        ) : (
                            <div style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
                                <div className="ts-12 leading-[1.7]" style={{ flex: 1, minWidth: 0 }}>
                                    <span className="text-secondary">{field.label}：{text ? "" : "還沒有內容"}</span>{text}
                                    {text && data.manual.includes(field.id) ? <span className="mem-origin-badge is-manual" style={{ marginLeft: 6 }}>手動</span> : null}
                                </div>
                                <button aria-label={`編輯${field.label}`} onClick={() => { setEditing(field.id); setDraft(text ?? ""); }} style={iconButton}>
                                    <Edit3 size={14} />
                                </button>
                                {text ? (
                                    <button aria-label={`清空${field.label}`} onClick={() => setClearing(field.id)} style={{ ...iconButton, color: "#e5484d" }}>
                                        <Trash2 size={14} />
                                    </button>
                                ) : null}
                            </div>
                        )}
                    </div>
                );
            })}
            {previous ? (
                <>
                    <button type="button" className="mem-profile-toggle ts-12 text-secondary" onClick={() => setShowPrevious(value => !value)}>
                        {showPrevious ? "收起" : `看 ${shortDate(previous.at)} 的樣子`}
                    </button>
                    {showPrevious ? <div className="mem-profile-previous"><ProfileFields profile={previous.profile} /></div> : null}
                </>
            ) : null}
        </div>
            {clearing ? (
                <ConfirmDialog
                    title={`清空「${PROFILE_FIELDS.find(field => field.id === clearing)!.label}」？`}
                    message="清掉的內容不會再被寫回來，之後有新的事才會重新寫。"
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="清空"
                    onConfirm={() => { const field = clearing; setClearing(null); void save(field, ""); }}
                    onCancel={() => setClearing(null)}
                />
            ) : null}
        </>
    );
}

export function MemoryCognitionPanel({ characterId, onNotice }: { characterId: string; onNotice: (msg: string) => void }) {
    const [state, setState] = useState<State | null>(null);
    const [adding, setAdding] = useState<CognitionBlockId | null>(null);
    const [editing, setEditing] = useState<{ block: CognitionBlockId; index: number } | null>(null);
    const [draft, setDraft] = useState("");
    const [confirmDelete, setConfirmDelete] = useState<{ block: CognitionBlockId; index: number; text: string } | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const shown = useRef(characterId);
    shown.current = characterId;

    useEffect(() => {
        let cancelled = false;
        setState(null);
        setFailed(false);
        setConfirmDelete(null);
        // 換角色時寫到一半的不帶過去，不然會存到另一個角色
        setAdding(null);
        setEditing(null);
        setDraft("");
        loadCognitionState(characterId, { shown: true })
            .then(next => { if (!cancelled) setState(next as State); })
            .catch(() => { if (!cancelled) setFailed(true); });
        return () => { cancelled = true; };
    }, [characterId, attempt]);

    const persist = useCallback(async (blockId: CognitionBlockId, items: Item[]): Promise<boolean> => {
        try {
            // 約定是照現在的記憶算的：存的時候說清楚畫面上原本列了哪些，存完重讀一次
            const promises = blockId === "promises";
            await saveCognitionBlock(characterId, blockId, items, promises ? state?.promises : undefined);
            const next = promises ? (await loadCognitionState(characterId, { shown: true })).promises : items;
            if (shown.current !== characterId) return false;
            setState(prev => prev ? { ...prev, [blockId]: next } : prev);
            return true;
        } catch {
            onNotice("儲存失敗，請再試一次");
            return false;
        }
    }, [characterId, onNotice, state?.promises]);

    const closeEditor = () => { setAdding(null); setEditing(null); setDraft(""); };

    if (failed) {
        return (
            <div className="text-center ts-14 mt-10 text-secondary">
                <p>常駐認知沒有讀出來</p>
                <button className="ui-btn ui-btn-outline mt-2" onClick={() => setAttempt(value => value + 1)}>再試一次</button>
            </div>
        );
    }

    if (!state) {
        return <p className="text-center ts-14 mt-10 text-secondary">載入中...</p>;
    }

    const submitAdd = async (blockId: CognitionBlockId, limit: number) => {
        const text = draft.trim();
        if (!text) return;
        const items = state[blockId] ?? [];
        if (items.filter(item => !item.derived).length >= limit) {
            onNotice(`這一塊最多 ${limit} 條，請先刪除一條`);
            return;
        }
        // 沒存成的話寫好的字留著，可以直接再試
        if (await persist(blockId, [...items, { text, manual: true, since: new Date().toISOString(), seen: 1 }])) closeEditor();
    };

    const submitEdit = async (blockId: CognitionBlockId, index: number) => {
        const text = draft.trim();
        if (!text) return;
        const items = (state[blockId] ?? []).map((item, i) => i === index ? editCognitionItem(item, text, new Date().toISOString()) : item);
        if (await persist(blockId, items)) closeEditor();
    };

    const removeItem = async (blockId: CognitionBlockId, index: number) => {
        if (await persist(blockId, (state[blockId] ?? []).filter((_, i) => i !== index))) closeEditor();
    };

    const renderEditor = (onSubmit: () => void) => <TextEditor draft={draft} onDraft={setDraft} onSubmit={onSubmit} onCancel={closeEditor} />;

    return (
        <>
            <ImpressionProfileCard characterId={characterId} onNotice={onNotice} />
            {COGNITION_BLOCKS.map(block => {
                const items = state[block.id] ?? [];
                return (
                    <div key={block.id} className="g-card memory-report-card">
                        <div className="mem-report-head">
                            <span className="ts-12" style={{ fontWeight: "var(--float-weight, 400)" }}>{block.label}</span>
                            <div className="mem-report-actions">
                                <span className="ts-11 text-secondary">{items.length}/{block.limit}</span>
                                <button
                                    aria-label={`新增${block.label}`}
                                    onClick={() => {
                                        if (items.filter(item => !item.derived).length >= block.limit) {
                                            onNotice(`這一塊最多 ${block.limit} 條，請先刪除一條`);
                                            return;
                                        }
                                        setEditing(null);
                                        setDraft("");
                                        setAdding(block.id);
                                    }}
                                    style={{ border: "none", background: "transparent", color: "inherit", display: "flex", padding: 4 }}
                                >
                                    <Plus size={16} />
                                </button>
                            </div>
                        </div>
                        {items.length === 0 && adding !== block.id && (
                            <p className="ts-12 text-secondary">還沒有內容</p>
                        )}
                        {items.map((item, index) => {
                            const isEditing = editing?.block === block.id && editing.index === index;
                            return (
                                <div key={`${index}-${item.text}`} style={{ padding: "4px 0" }}>
                                    {isEditing ? renderEditor(() => submitEdit(block.id, index)) : (
                                        <div style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
                                            <div className="ts-12 leading-[1.7]" style={{ flex: 1, minWidth: 0 }}>
                                                {item.text}
                                                {(item.manual || item.edited) && <span className="mem-origin-badge is-manual" style={{ marginLeft: 6 }}>{item.manual ? "手動" : "改過"}</span>}
                                                {itemMeta(item) ? <span className="mem-cog-meta ts-11 text-secondary">{itemMeta(item)}</span> : null}
                                            </div>
                                            <button
                                                aria-label="編輯"
                                                onClick={() => { setAdding(null); setEditing({ block: block.id, index }); setDraft(item.text); }}
                                                style={{ border: "none", background: "transparent", color: "inherit", display: "flex", padding: 4 }}
                                            >
                                                <Edit3 size={14} />
                                            </button>
                                            <button
                                                aria-label="刪除"
                                                onClick={() => setConfirmDelete({ block: block.id, index, text: item.text })}
                                                style={{ border: "none", background: "transparent", color: "#e5484d", display: "flex", padding: 4 }}
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                        {adding === block.id && renderEditor(() => submitAdd(block.id, block.limit))}
                    </div>
                );
            })}
            {confirmDelete && (
                <ConfirmDialog
                    title="刪除這條常駐認知？"
                    message={`「${confirmDelete.text}」刪掉後無法復原。`}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="刪除"
                    onConfirm={() => {
                        const { block, index } = confirmDelete;
                        setConfirmDelete(null);
                        void removeItem(block, index);
                    }}
                    onCancel={() => setConfirmDelete(null)}
                />
            )}
        </>
    );
}
