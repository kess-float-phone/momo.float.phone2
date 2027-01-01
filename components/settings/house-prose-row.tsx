"use client";

import { SettingRow } from "@/components/ui/setting-row";
// 設定 › 預設：內建文風。列表上一列，點進去看全文、改、恢復。存在聊天設定裡，跟著備份。
import { useState } from "react";
import { ChevronDown, ChevronRight, RotateCcw } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import { loadChatAppSettings, saveChatAppSettings } from "@/lib/chat-storage";
import { editedProse, HOUSE_PROSE_LEAD, houseProseEnabled, PROSE_DEFAULTS, PROSE_SECTIONS, proseText, saveProse, type ProseSection } from "@/lib/house-prose";

export function HouseProseRow({ onOpen }: { onOpen: () => void }) {
    const edited = PROSE_SECTIONS.filter(section => editedProse(section.id) !== undefined).length;
    return (
        <div className="menu-group">
            <button type="button" className="menu-item w-full bg-transparent border-none text-left cursor-pointer" onClick={onOpen}>
                <div className="menu-label-group">
                    <span className="menu-label">內建文風</span>
                    <span className="menu-desc">線下、劇情、日記、信這些長文都照同一套寫法，線上聊天不受影響</span>
                </div>
                <div className="menu-right">
                    <span className="menu-desc shrink-0 !mt-0">{houseProseEnabled() ? edited ? `改過 ${edited} 段` : "開" : "關"}</span>
                    <ChevronRight size={18} className="shrink-0 opacity-50" />
                </div>
            </button>
        </div>
    );
}

type Drafts = Partial<Record<ProseSection, string>>;
/** 每段打到一半還沒存的字：切到別段、離開這頁再回來都還在（關掉 App 就沒了） */
let unsaved: Drafts = {};

export function HouseProsePage() {
    const [on, setOn] = useState(houseProseEnabled);
    const [open, setOpen] = useState<ProseSection | null>(null);
    const [drafts, setDraftState] = useState(() => unsaved);
    const setDrafts = (next: (prev: Drafts) => Drafts) => { unsaved = next(unsaved); setDraftState(unsaved); };
    const [ask, setAsk] = useState<{ kind: "reset" | "empty"; id: ProseSection } | null>(null);
    const [, refresh] = useState(0);
    const change = (value: boolean) => {
        setOn(value);
        saveChatAppSettings({ ...loadChatAppSettings(), houseProse: value });
    };
    const store = (id: ProseSection, text: string | null) => {
        saveProse(id, text);
        setDrafts(({ [id]: _done, ...rest }) => rest);
        refresh(count => count + 1);
    };
    const labelOf = (id: ProseSection) => PROSE_SECTIONS.find(section => section.id === id)!.label;
    return (
        <div className="flex flex-col gap-4 pb-6">
            <div className="menu-group">
                <SettingRow label="內建文風" desc="長文都照這套寫，線上聊天和通話不帶。關掉後改過的內容還在" checked={on} onChange={change} />
                <div className="menu-item">
                    <div className="menu-label-group">
                        <span className="menu-label">先後順序</span>
                        <span className="menu-desc">固定放在最前面，不能改</span>
                        <p className="prose-lead">{HOUSE_PROSE_LEAD}</p>
                    </div>
                </div>
            </div>
            <div className="menu-group">
                {PROSE_SECTIONS.map(section => {
                    const edited = editedProse(section.id);
                    const saved = proseText(section.id);
                    const draft = drafts[section.id] ?? saved;
                    const expanded = open === section.id;
                    return (
                        <div key={section.id} className="prose-section">
                            <button type="button" className="menu-item w-full bg-transparent border-none text-left cursor-pointer" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : section.id)}>
                                <div className="menu-label-group">
                                    <span className="menu-label">{section.label}{edited !== undefined && <span className="prose-edited">{edited === "" ? "已清空" : "已修改"}</span>}</span>
                                    <span className="menu-desc">{section.where}</span>
                                </div>
                                <div className="menu-right"><ChevronDown size={18} className="shrink-0 opacity-50 prose-chevron" data-open={expanded || undefined} /></div>
                            </button>
                            {expanded && (
                                <div className="prose-body">
                                    {section.note && <p className="menu-desc !mt-0">{section.note}</p>}
                                    <textarea
                                        className="ui-textarea prose-text"
                                        aria-label={`${section.label}的內容`}
                                        value={draft}
                                        placeholder="這段是空的，不會送出"
                                        onChange={event => setDrafts(prev => ({ ...prev, [section.id]: event.target.value }))}
                                    />
                                    <div className="flex justify-end gap-2">
                                        {edited !== undefined && (
                                            <button type="button" className="ui-btn ui-btn-outline" onClick={() => setAsk({ kind: "reset", id: section.id })}>
                                                <RotateCcw size={15} strokeWidth={1.8} /> 恢復原本的
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            className="ui-btn ui-btn-primary"
                                            disabled={draft === saved}
                                            onClick={() => draft.trim() || !PROSE_DEFAULTS[section.id] ? store(section.id, draft) : setAsk({ kind: "empty", id: section.id })}
                                        >
                                            儲存
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
            {ask && (
                <ConfirmDialog
                    title={ask.kind === "reset" ? `恢復「${labelOf(ask.id)}」原本的內容？` : `「${labelOf(ask.id)}」要清空嗎？`}
                    message={ask.kind === "reset" ? "你改過的這一段會換回原本的，改過的字不會留著。" : "清空後，這一段就完全不送給模型。之後可以按「恢復原本的」拿回來。"}
                    confirmLabel={ask.kind === "reset" ? "恢復" : "清空"}
                    onConfirm={() => { store(ask.id, ask.kind === "reset" ? null : ""); setAsk(null); }}
                    onCancel={() => setAsk(null)}
                />
            )}
        </div>
    );
}
