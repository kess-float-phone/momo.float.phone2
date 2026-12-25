"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Check, Edit3, Plus, Trash2, X } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { COGNITION_BLOCKS, type CognitionBlockId } from "@/lib/memory-types";
import { PROFILE_FIELDS, loadCognitionState, loadProfile, saveCognitionBlock, type CognitionItem, type ImpressionProfile } from "@/lib/memory-cognition";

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

function ImpressionProfileCard({ characterId }: { characterId: string }) {
    const [data, setData] = useState<ProfileState | null>(null);
    const [showPrevious, setShowPrevious] = useState(false);
    useEffect(() => {
        let cancelled = false;
        loadProfile(characterId).then(next => { if (!cancelled) setData(next); }).catch(() => undefined);
        return () => { cancelled = true; };
    }, [characterId]);
    if (!data) return null;
    const empty = Object.keys(data.profile).length === 0;
    const previous = data.history[data.history.length - 1];
    return (
        <div className="g-card memory-report-card mem-profile-card">
            <div className="mem-report-head">
                <span className="ts-12" style={{ fontWeight: 700 }}>對你的側寫</span>
                {data.updatedAt && !empty ? <span className="ts-11 text-secondary">{shortDate(data.updatedAt)} 更新</span> : null}
            </div>
            {empty ? <p className="ts-12 text-secondary">整理核心記憶時會一起寫</p> : <ProfileFields profile={data.profile} />}
            {previous ? (
                <>
                    <button type="button" className="mem-profile-toggle ts-12 text-secondary" onClick={() => setShowPrevious(value => !value)}>
                        {showPrevious ? "收起" : `看 ${shortDate(previous.at)} 的樣子`}
                    </button>
                    {showPrevious ? <div className="mem-profile-previous"><ProfileFields profile={previous.profile} /></div> : null}
                </>
            ) : null}
        </div>
    );
}

const ITEM_TEXT_LIMIT = 200;

export function MemoryCognitionPanel({ characterId, onNotice }: { characterId: string; onNotice: (msg: string) => void }) {
    const [state, setState] = useState<State | null>(null);
    const [adding, setAdding] = useState<CognitionBlockId | null>(null);
    const [editing, setEditing] = useState<{ block: CognitionBlockId; index: number } | null>(null);
    const [draft, setDraft] = useState("");
    const [confirmDelete, setConfirmDelete] = useState<{ block: CognitionBlockId; index: number; text: string } | null>(null);

    useEffect(() => {
        let cancelled = false;
        setState(null);
        setConfirmDelete(null);
        loadCognitionState(characterId)
            .then(next => { if (!cancelled) setState(next as State); })
            .catch(() => { if (!cancelled) setState(null); });
        return () => { cancelled = true; };
    }, [characterId]);

    const persist = useCallback(async (blockId: CognitionBlockId, items: Item[]) => {
        try {
            await saveCognitionBlock(characterId, blockId, items);
            setState(prev => prev ? { ...prev, [blockId]: items } : prev);
        } catch {
            onNotice("儲存失敗，請再試一次");
        }
    }, [characterId, onNotice]);

    const closeEditor = () => { setAdding(null); setEditing(null); setDraft(""); };

    if (!state) {
        return <p className="text-center ts-14 mt-10 text-secondary">載入中...</p>;
    }

    const submitAdd = async (blockId: CognitionBlockId, limit: number) => {
        const text = draft.trim();
        if (!text) return;
        const items = state[blockId] ?? [];
        if (items.length >= limit) {
            onNotice(`這一塊最多 ${limit} 條，請先刪除一條`);
            return;
        }
        await persist(blockId, [...items, { text, manual: true, since: new Date().toISOString(), seen: 1 }]);
        closeEditor();
    };

    const submitEdit = async (blockId: CognitionBlockId, index: number) => {
        const text = draft.trim();
        if (!text) return;
        const items = (state[blockId] ?? []).map((item, i) => i === index ? { ...item, text, manual: true } : item);
        await persist(blockId, items);
        closeEditor();
    };

    const removeItem = async (blockId: CognitionBlockId, index: number) => {
        await persist(blockId, (state[blockId] ?? []).filter((_, i) => i !== index));
        closeEditor();
    };

    const renderEditor = (onSubmit: () => void) => (
        <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6 }}>
            <input
                className="ui-input"
                style={{ flex: 1, minWidth: 0 }}
                value={draft}
                maxLength={ITEM_TEXT_LIMIT}
                autoFocus
                onChange={event => setDraft(event.target.value)}
                onKeyDown={event => { if (event.key === "Enter") onSubmit(); }}
            />
            <button aria-label="確定" onClick={onSubmit} disabled={!draft.trim()} style={{ border: "none", background: "transparent", color: "inherit", display: "flex", padding: 4 }}>
                <Check size={16} />
            </button>
            <button aria-label="取消" onClick={closeEditor} style={{ border: "none", background: "transparent", color: "inherit", display: "flex", padding: 4 }}>
                <X size={16} />
            </button>
        </div>
    );

    return (
        <>
            <ImpressionProfileCard characterId={characterId} />
            {COGNITION_BLOCKS.map(block => {
                const items = state[block.id] ?? [];
                return (
                    <div key={block.id} className="g-card memory-report-card">
                        <div className="mem-report-head">
                            <span className="ts-12" style={{ fontWeight: 700 }}>{block.label}</span>
                            <div className="mem-report-actions">
                                <span className="ts-11 text-secondary">{items.length}/{block.limit}</span>
                                <button
                                    aria-label={`新增${block.label}`}
                                    onClick={() => {
                                        if (items.length >= block.limit) {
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
                                                {item.manual && <span className="mem-origin-badge is-manual" style={{ marginLeft: 6 }}>手動</span>}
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
