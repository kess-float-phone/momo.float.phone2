"use client";

// 設定 › 角色顯示：上半排角色的先後（每個 App 都照這個），下半選每個 App 看得到誰。只管畫面，資料都不動。
import { useEffect, useState, type PointerEvent, type TouchEvent } from "react";
import { ArrowUpToLine, ChevronDown, ChevronUp, GripVertical } from "lucide-react";
import { SettingRow } from "@/components/ui/setting-row";
import { ConfirmDialog } from "@/components/ui/modal";
import { Avatar } from "@/components/ui/primitives";
import { useCharacterView } from "@/components/ui/use-character-view";
import { CHARACTERS_UPDATED_EVENT, loadCharacters } from "@/lib/character-storage";
import { VIEW_APPS, applyHiddenToAll, hasCustomOrder, isHiddenIn, orderCharacters, resetCharacterOrder, saveCharacterOrder, setHiddenIn, showAllEverywhere, type ViewApp } from "@/lib/character-view";
import { goAndComeBack } from "@/lib/mascot-events";
import { useTouchSort } from "@/lib/use-touch-sort";

export function CharacterViewPage() {
    useCharacterView();
    const [all, setAll] = useState(loadCharacters);
    useEffect(() => {
        const refresh = () => setAll(loadCharacters());
        window.addEventListener(CHARACTERS_UPDATED_EVENT, refresh);
        return () => window.removeEventListener(CHARACTERS_UPDATED_EVENT, refresh);
    }, []);
    const [open, setOpen] = useState<ViewApp | null>(null);
    const [ask, setAsk] = useState<{ kind: "copy"; app: (typeof VIEW_APPS)[number] } | { kind: "show" } | null>(null);
    const list = orderCharacters(all);
    const nameOf = (character: { name: string }) => character.name || "未命名";

    const move = (from: number, to: number) => {
        const ids = list.map(character => character.id);
        ids.splice(to, 0, ...ids.splice(from, 1));
        saveCharacterOrder(ids);
    };
    const { containerRef, onTouchStart, onTouchMove, onTouchEnd } = useTouchSort(move, 0);
    // 按住左邊的點就能拖；手指和滑鼠走同一條
    const grip = (event: PointerEvent) => ({ touches: [{ clientX: event.clientX, clientY: event.clientY }], cancelable: false }) as unknown as TouchEvent;

    const hiddenCount = (app: ViewApp) => all.filter(character => isHiddenIn(app, character.id)).length;
    const anyHidden = VIEW_APPS.some(app => hiddenCount(app.id) > 0);
    const statusOf = (count: number) => count === 0 ? "全部出現" : count === all.length ? "全部隱藏" : `隱藏 ${count} 位`;

    if (all.length === 0) return <p className="menu-group-desc mx-2">還沒有角色，先到「角色」建一個<button type="button" className="error-settings-link" onClick={() => goAndComeBack("characters", undefined, "characterView")}>去建角色</button></p>;
    return (
        <div className="auto-api-page character-view">
            <section className="settings-section">
                <h3 className="settings-menu-section-title">順序</h3>
                <p className="menu-desc character-view-note">每個 App 都照這個排。按住左邊的點可以拖，或用右邊的按鈕。</p>
                <div className="menu-group settings-paper" ref={containerRef}>
                    {list.map((character, index) => (
                        <div key={character.id} className="character-view-row" data-character={character.id}>
                            <span
                                className="character-view-grip"
                                aria-hidden="true"
                                onPointerDown={event => {
                                    if (event.button) return;
                                    event.preventDefault();
                                    event.currentTarget.setPointerCapture(event.pointerId);
                                    onTouchStart(index, grip(event));
                                }}
                                onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) onTouchMove(grip(event)); }}
                                onPointerUp={onTouchEnd}
                                onPointerCancel={onTouchEnd}
                            ><GripVertical size={18} strokeWidth={1.5} /></span>
                            <Avatar src={character.avatar || undefined} name={nameOf(character)} size="sm" />
                            <span className="menu-label character-view-name">{nameOf(character)}</span>
                            <span className="character-view-moves">
                                <button type="button" aria-label={`${nameOf(character)}移到最前`} disabled={index === 0} onClick={() => move(index, 0)}><ArrowUpToLine size={18} strokeWidth={1.5} /></button>
                                <button type="button" aria-label={`${nameOf(character)}上移`} disabled={index === 0} onClick={() => move(index, index - 1)}><ChevronUp size={20} strokeWidth={1.5} /></button>
                                <button type="button" aria-label={`${nameOf(character)}下移`} disabled={index === list.length - 1} onClick={() => move(index, index + 1)}><ChevronDown size={20} strokeWidth={1.5} /></button>
                            </span>
                        </div>
                    ))}
                </div>
                {hasCustomOrder() && <button type="button" className="ui-btn ui-btn-outline character-view-action" onClick={resetCharacterOrder}>恢復原本的順序</button>}
            </section>

            <section className="settings-section">
                <h3 className="settings-menu-section-title">每個 App 看得到誰</h3>
                <p className="menu-desc character-view-note">隱藏只是那個 App 裡不列他。紀錄都留著，聊天、記憶和自動做的事照常，打開就回來。</p>
                {anyHidden && <button type="button" className="ui-btn ui-btn-outline character-view-action" onClick={() => setAsk({ kind: "show" })}>全部 App 都恢復顯示</button>}
                <div className="menu-group settings-paper">
                    {VIEW_APPS.map(app => {
                        const expanded = open === app.id;
                        return (
                            <div key={app.id} className="auto-api-item character-view-app">
                                <button type="button" className="auto-api-open" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : app.id)}>
                                    <span className="settings-tools-menu-copy">
                                        <span className="menu-label">{app.label}</span>
                                        {"note" in app && <span className="menu-desc settings-tools-menu-desc">{app.note}</span>}
                                    </span>
                                    <span className="settings-row-status">{statusOf(hiddenCount(app.id))}</span>
                                    <ChevronDown size={16} className="auto-api-chevron" data-open={expanded || undefined} aria-hidden="true" />
                                </button>
                                {expanded && (
                                    <div className="character-view-people">
                                        {list.map(character => (
                                            <div key={character.id} className="auto-api-person">
                                                <SettingRow label={nameOf(character)} toggleLabel={`${nameOf(character)}出現在${app.label}`} checked={!isHiddenIn(app.id, character.id)} onChange={on => setHiddenIn(app.id, character.id, !on)} />
                                            </div>
                                        ))}
                                        <button type="button" className="ui-btn ui-btn-outline character-view-action" onClick={() => setAsk({ kind: "copy", app })}>每個 App 都跟這裡一樣</button>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            </section>

            {ask && (
                <ConfirmDialog
                    title={ask.kind === "show" ? "全部 App 都恢復顯示？" : `全部 App 都跟${ask.app.label}一樣？`}
                    message={ask.kind === "show" ? "每個 App 都會看得到全部角色。順序不變。" : `每個 App 都會改成${hiddenCount(ask.app.id) ? `隱藏這 ${hiddenCount(ask.app.id)} 位` : "全部角色都出現"}，原本各自的設定會蓋掉。`}
                    confirmLabel={ask.kind === "show" ? "恢復顯示" : "全部一起改"}
                    onConfirm={() => { if (ask.kind === "show") showAllEverywhere(); else applyHiddenToAll(ask.app.id); setAsk(null); }}
                    onCancel={() => setAsk(null)}
                />
            )}
        </div>
    );
}
