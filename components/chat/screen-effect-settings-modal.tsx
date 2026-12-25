"use client";

// 全屏特效管理：底部全寬彈層，兩個 Tab——「表情雨」自定義觸發詞規則；
// 「全屏特效」內建玩法（煙花/愛心/禮花/炸彈/骰子）。全域配置，所有會話共用。

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Toggle } from "@/components/ui/form";
import { ConfirmDialog } from "@/components/ui/modal";
import {
    BUILTIN_SCREEN_EFFECTS,
    createChatScreenEffectRule,
    loadBuiltinScreenEffectSettings,
    loadChatScreenEffectRules,
    resetChatScreenEffectRules,
    saveBuiltinScreenEffectSettings,
    saveChatScreenEffectRules,
    type BuiltinScreenEffectSetting,
    type BuiltinScreenEffectType,
    type ChatScreenEffectRule,
} from "@/lib/chat-screen-effects";
import { ChatScreenEffectOverlay, type ActiveScreenEffect } from "./chat-screen-effect";

export function ScreenEffectSettingsModal({ onClose }: { onClose: () => void }) {
    const [tab, setTab] = useState<"rain" | "builtin">("rain");
    const [rules, setRules] = useState<ChatScreenEffectRule[]>(() => loadChatScreenEffectRules());
    const [builtins, setBuiltins] = useState<Record<BuiltinScreenEffectType, BuiltinScreenEffectSetting>>(
        () => loadBuiltinScreenEffectSettings(),
    );
    const [preview, setPreview] = useState<ActiveScreenEffect | null>(null);
    // "reset"＝恢復預設規則；其餘是要刪的規則 id
    const [confirming, setConfirming] = useState<string | null>(null);

    const updateRules = (next: ChatScreenEffectRule[]) => {
        setRules(next);
        saveChatScreenEffectRules(next);
    };
    const patchRule = (id: string, patch: Partial<ChatScreenEffectRule>) => {
        updateRules(rules.map(rule => (rule.id === id ? { ...rule, ...patch } : rule)));
    };
    const patchBuiltin = (type: BuiltinScreenEffectType, patch: Partial<BuiltinScreenEffectSetting>) => {
        const next = { ...builtins, [type]: { ...builtins[type], ...patch } };
        setBuiltins(next);
        saveBuiltinScreenEffectSettings(next);
    };
    const playPreview = (effect: ActiveScreenEffect["effect"], emojis: string) => {
        setPreview({ runId: `preview_${Date.now()}`, effect, emojis });
    };

    return (
        <>
        <div className="modal-overlay modal-overlay-bottom" onClick={onClose}>
            <div className="modal-sheet screen-fx-sheet" onClick={e => e.stopPropagation()}>
                <span className="screen-fx-grabber" aria-hidden="true" />
                <div className="screen-fx-titles">
                    <h2 className="screen-fx-title">全螢幕特效</h2>
                    <p className="screen-fx-subtitle">訊息包含觸發詞即自動播放，全部會話通用</p>
                </div>

                <div className="screen-fx-tabs" role="tablist">
                    <button role="tab" aria-selected={tab === "rain"} {...(tab === "rain" ? { "data-active": "" } : {})} onClick={() => setTab("rain")}>
                        表情雨
                    </button>
                    <button role="tab" aria-selected={tab === "builtin"} {...(tab === "builtin" ? { "data-active": "" } : {})} onClick={() => setTab("builtin")}>
                        全螢幕特效
                    </button>
                </div>

                <div className="screen-fx-list">
                    {tab === "rain" ? (
                        <>
                            <p className="screen-fx-note">觸發詞可用逗號分隔多個，從上到下取第一個命中</p>
                            {rules.length === 0 && <p className="screen-fx-note">還沒有規則，點下方按鈕新增</p>}
                            {rules.map(rule => (
                                <div key={rule.id} className="screen-fx-card" {...(rule.enabled ? { "data-enabled": "" } : {})}>
                                    <label className="screen-fx-field">
                                        <span>觸發詞</span>
                                        <input
                                            type="text"
                                            value={rule.keyword}
                                            onChange={e => patchRule(rule.id, { keyword: e.target.value.slice(0, 60) })}
                                            placeholder="如：生日快樂"
                                        />
                                    </label>
                                    <label className="screen-fx-field">
                                        <span>下落表情</span>
                                        <input
                                            type="text"
                                            value={rule.emojis}
                                            onChange={e => patchRule(rule.id, { emojis: e.target.value.slice(0, 16) })}
                                            placeholder="如：🎂🎉"
                                        />
                                    </label>
                                    <div className="screen-fx-card-actions">
                                        <button className="screen-fx-pill-btn" onClick={() => playPreview("emoji_rain", rule.emojis)}>
                                            預覽
                                        </button>
                                        <button className="screen-fx-icon-btn" aria-label="刪除規則" onClick={() => setConfirming(rule.id)}>
                                            <Trash2 size={17} />
                                        </button>
                                        <Toggle checked={rule.enabled} onChange={c => patchRule(rule.id, { enabled: c })} />
                                    </div>
                                </div>
                            ))}
                            <button className="screen-fx-add-btn" onClick={() => updateRules([...rules, createChatScreenEffectRule()])}>
                                <Plus size={17} /> 新增規則
                            </button>
                        </>
                    ) : (
                        <>
                            <p className="screen-fx-note">在表情面板的「特效」點一下就送出，或單獨傳一則只有圖示的訊息；圖示夾在文字裡不會觸發</p>
                            {BUILTIN_SCREEN_EFFECTS.map(effect => (
                                <div key={effect.type} className="screen-fx-card" {...(builtins[effect.type].enabled ? { "data-enabled": "" } : {})}>
                                    <div className="screen-fx-card-row">
                                        <span className="screen-fx-icon">{effect.icon}</span>
                                        <span className="screen-fx-name">{effect.name}</span>
                                        <button className="screen-fx-pill-btn" onClick={() => playPreview(effect.type, "")}>
                                            預覽
                                        </button>
                                        <Toggle
                                            checked={builtins[effect.type].enabled}
                                            onChange={c => patchBuiltin(effect.type, { enabled: c })}
                                        />
                                    </div>
                                </div>
                            ))}
                        </>
                    )}
                </div>

                <div className="screen-fx-footer">
                    {tab === "rain" && (
                        <button className="screen-fx-reset-link" onClick={() => setConfirming("reset")}>
                            恢復預設規則
                        </button>
                    )}
                    <button className="screen-fx-cta" onClick={onClose}>完成</button>
                </div>
            </div>
            <ChatScreenEffectOverlay active={preview} onDone={() => setPreview(null)} />
        </div>
        {confirming && (
            <ConfirmDialog
                title={confirming === "reset" ? "恢復預設規則？" : "刪除這條規則？"}
                message={confirming === "reset" ? "自己加的和改過的表情雨規則都會換回預設，無法復原。" : "刪除後無法復原。"}
                variant="danger"
                confirmLabel={confirming === "reset" ? "恢復預設" : "刪除"}
                onConfirm={() => {
                    if (confirming === "reset") setRules(resetChatScreenEffectRules());
                    else updateRules(rules.filter(r => r.id !== confirming));
                    setConfirming(null);
                }}
                onCancel={() => setConfirming(null)}
            />
        )}
        </>
    );
}
