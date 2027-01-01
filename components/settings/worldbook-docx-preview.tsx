"use client";

import { useState } from "react";
import { ArrowUpToLine, Languages, Trash2 } from "lucide-react";
import { BottomSheet } from "@/components/ui/modal";
import {
    convertDraftToTraditional,
    draftsToWorldBookEntries,
    mergeDraftWithPrevious,
    splitDraftKeys,
    type DocxEntryDraft,
    type DocxWorldBookDraft,
} from "@/lib/worldbook-docx";

/** Word 世界書匯入前的預覽：改書名、條目名稱、關鍵字、內容，合併或刪除，確認後才存。 */
export function WorldBookDocxPreview({
    fileName,
    initial,
    onCancel,
    onConfirm,
}: {
    fileName: string;
    initial: DocxWorldBookDraft;
    onCancel: () => void;
    onConfirm: (draft: DocxWorldBookDraft) => void;
}) {
    const [draft, setDraft] = useState<DocxWorldBookDraft>(initial);
    const [convertNote, setConvertNote] = useState<string | null>(null);
    const [converting, setConverting] = useState(false);

    const setEntries = (entries: DocxEntryDraft[]) => setDraft(d => ({ ...d, entries }));
    const updateEntry = (id: string, patch: Partial<DocxEntryDraft>) =>
        setDraft(d => ({ ...d, entries: d.entries.map(e => (e.id === id ? { ...e, ...patch } : e)) }));

    const convert = async () => {
        setConverting(true);
        try {
            const sent = draft;
            const { draft: next, changed } = await convertDraftToTraditional(sent);
            // 轉換要一會兒：這中間改過的欄位、刪掉的條目照現在的，只換沒動過的
            const pick = <T,>(now: T, before: T, after: T): T => now === before ? after : now;
            setDraft(now => ({
                ...now,
                name: pick(now.name, sent.name, next.name),
                entries: now.entries.map(entry => {
                    const before = sent.entries.find(item => item.id === entry.id), after = next.entries.find(item => item.id === entry.id);
                    return before && after ? { ...entry, title: pick(entry.title, before.title, after.title), keys: pick(entry.keys, before.keys, after.keys), content: pick(entry.content, before.content, after.content) } : entry;
                }),
            }));
            setConvertNote(changed ? "已轉成繁體" : "沒有需要轉換的簡體字");
        } catch {
            setConvertNote("轉換失敗，可以直接匯入後再手動修改");
        } finally {
            setConverting(false);
        }
    };

    const count = draftsToWorldBookEntries(draft.entries).length; // 名稱和內容都空白的不會匯入，不算
    const canSave = count > 0 && draft.name.trim().length > 0;

    return (
        <BottomSheet title="匯入 Word 世界書" onClose={onCancel}>
            <div className="flex flex-col gap-4" data-testid="docx-preview">
                <div className="flex flex-col gap-1">
                    <label className="menu-desc" htmlFor="docx-book-name">世界書名稱</label>
                    <input
                        id="docx-book-name"
                        type="text"
                        value={draft.name}
                        onChange={e => setDraft(d => ({ ...d, name: e.target.value }))}
                        className="ui-input ts-14"
                    />
                    <span className="menu-desc truncate">{fileName}・拆成 {count} 條</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="ui-btn ui-btn-outline" onClick={convert} disabled={converting}>
                        <Languages size={16} /> {converting ? "轉換中…" : "簡體轉繁體"}
                    </button>
                    {convertNote && <span className="menu-desc">{convertNote}</span>}
                </div>

                <p className="menu-desc m-0">照標題自動拆好了。關鍵字出現在聊天裡，那一條才會被讀到；沒有關鍵字的條目要補上，或打開「常駐」。</p>

                {count === 0 && <p className="menu-desc m-0">檔案裡沒有讀到文字。</p>}

                {draft.entries.map((entry, i) => {
                    const noKeys = !entry.constant && splitDraftKeys(entry.keys).length === 0;
                    return (
                        <div key={entry.id} className="ui-card flex flex-col gap-2 p-3" data-testid="docx-entry">
                            <div className="flex items-center gap-2">
                                <span className="menu-desc shrink-0">{i + 1}</span>
                                <input
                                    type="text"
                                    aria-label={`第 ${i + 1} 條名稱`}
                                    value={entry.title}
                                    onChange={e => updateEntry(entry.id, { title: e.target.value })}
                                    placeholder="條目名稱"
                                    className="ui-input ts-14 min-w-0 flex-1"
                                />
                            </div>
                            <input
                                type="text"
                                aria-label={`第 ${i + 1} 條關鍵字`}
                                value={entry.keys}
                                onChange={e => updateEntry(entry.id, { keys: e.target.value })}
                                placeholder={entry.constant ? "常駐條目不需要關鍵字" : "關鍵字，用逗號分隔"}
                                disabled={entry.constant}
                                className="ui-input ts-13"
                                style={{ opacity: entry.constant ? 0.5 : 1 }}
                            />
                            {noKeys && <span className="menu-desc" style={{ color: "var(--c-danger, #d14343)" }}>沒有關鍵字，聊天時不會讀到這條</span>}
                            <textarea
                                aria-label={`第 ${i + 1} 條內容`}
                                value={entry.content}
                                onChange={e => updateEntry(entry.id, { content: e.target.value })}
                                rows={4}
                                className="ui-textarea ts-13"
                            />
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <label className="flex min-h-[44px] cursor-pointer items-center gap-2 ts-13">
                                    <input
                                        type="checkbox"
                                        checked={entry.constant}
                                        onChange={e => updateEntry(entry.id, { constant: e.target.checked })}
                                        className="h-5 w-5"
                                    />
                                    常駐
                                </label>
                                <div className="flex items-center gap-2">
                                    {i > 0 && (
                                        <button
                                            type="button"
                                            className="ui-btn ui-btn-ghost"
                                            onClick={() => setEntries(mergeDraftWithPrevious(draft.entries, i))}
                                        >
                                            <ArrowUpToLine size={15} /> 併入上一條
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="ui-btn ui-btn-ghost"
                                        aria-label={`刪除第 ${i + 1} 條`}
                                        onClick={() => setEntries(draft.entries.filter(e => e.id !== entry.id))}
                                    >
                                        <Trash2 size={15} /> 刪除
                                    </button>
                                </div>
                            </div>
                        </div>
                    );
                })}

                <div className="flex gap-2 pb-2">
                    <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={onCancel}>取消</button>
                    <button
                        type="button"
                        className="ui-btn ui-btn-primary flex-1"
                        disabled={!canSave}
                        onClick={() => onConfirm({ ...draft, name: draft.name.trim() })}
                    >
                        匯入 {count} 條
                    </button>
                </div>
            </div>
        </BottomSheet>
    );
}
