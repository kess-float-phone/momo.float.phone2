"use client";

// 私聊聊天資訊 → 角色專屬提示音。
// 每種音效三檔：跟隨全域（預設）/ 專屬（該角色用自己的音訊）/ 關閉（該角色不播）。
// 解析規則見 lib/chat-storage.ts 的 resolveChatSoundConfig：
// 會話裡顯式設定的欄位覆蓋全域，其餘（音訊來源、子開關）繼承全域。

import { useState, type CSSProperties } from "react";
import { BellRing } from "lucide-react";
import {
    loadChatAppSettings,
    type ChatSession,
    type ChatSoundConfig,
    type ChatSoundKind,
    type ChatSoundsConfig,
} from "@/lib/chat-storage";
import { dispatchChatMessageNotice } from "@/lib/chat-notification-events";
import { previewChatSound } from "@/lib/chat-sound";
import { Toggle } from "@/components/ui/form";
import { ChatSoundSourceEditor, SOUND_ITEMS } from "./chat-sound-editor";

type SoundMode = "inherit" | "custom" | "off";

function soundModeOf(config?: ChatSoundConfig): SoundMode {
    if (config?.enabled === true) return "custom";
    if (config?.enabled === false) return "off";
    return "inherit";
}

const MODE_OPTIONS: [SoundMode, string][] = [
    ["inherit", "全域"],
    ["custom", "專屬"],
    ["off", "關閉"],
];

export function SessionChatSoundsSection({ session, accent, onUpdate }: {
    session: ChatSession;
    /** 圖示圓片顏色，與聊天資訊頁其它行保持一致 */
    accent: string;
    onUpdate: (updates: Partial<ChatSession>) => void;
}) {
    const [sounds, setSounds] = useState<ChatSoundsConfig>(() => session.sounds || {});
    const globalSounds = loadChatAppSettings().globalChatSounds || {};

    const changeSound = (kind: ChatSoundKind, patch: Partial<ChatSoundConfig>) => {
        setSounds(current => {
            const next: ChatSoundsConfig = { ...current, [kind]: { ...current[kind], ...patch } };
            onUpdate({ sounds: next });
            return next;
        });
    };

    const setMode = (kind: ChatSoundKind, mode: SoundMode) => {
        if (mode === "inherit") {
            // 跟隨全域：刪掉本會話對該種音效的全部覆蓋
            setSounds(current => {
                const next: ChatSoundsConfig = { ...current };
                delete next[kind];
                onUpdate({ sounds: next });
                return next;
            });
            return;
        }
        // 關閉只改開關，保留已配的音訊；切回專屬時還能接著用
        changeSound(kind, { enabled: mode === "custom" });
    };

    const clearSubToggle = (kind: ChatSoundKind, key: "muteActiveChat" | "notifyOncePerBurst") => {
        setSounds(current => {
            const own: ChatSoundConfig = { ...(current[kind] || {}) };
            delete own[key];
            const next: ChatSoundsConfig = { ...current, [kind]: own };
            onUpdate({ sounds: next });
            return next;
        });
    };

    // 新訊息音效“測試彈窗”：用當前角色會話模擬一條真實新訊息——
    // 播放該角色生效的音效（專屬優先全域）+ 彈桌面通知橫幅。
    const testNewMessageNotice = () => {
        void previewChatSound("newMessage", session);
        dispatchChatMessageNotice({
            sessionId: session.id,
            body: "【提示音測試】模擬收到一條新訊息",
            isTest: true,
        });
    };

    return (
        <div className="menu-group">
            {SOUND_ITEMS.map(({ kind, icon: Icon, label, desc }) => {
                const own: ChatSoundConfig = sounds[kind] || {};
                const globalConfig: ChatSoundConfig = globalSounds[kind] || {};
                const mode = soundModeOf(sounds[kind]);
                const globalOn = globalConfig.enabled === true && Boolean(globalConfig.value);
                return (
                    <div key={kind} className="chat-sound-block">
                        <div className="menu-item">
                            <span className="chat-info-icon" style={{ "--icon-color": accent } as CSSProperties}>
                                <Icon size={22} strokeWidth={1.75} />
                            </span>
                            <div className="menu-label-group">
                                <span className="menu-label">{label}</span>
                                <span className="menu-desc">
                                    {mode === "inherit"
                                        ? `跟隨全域${globalOn ? "（全域已開）" : "（全域未開）"}`
                                        : mode === "off"
                                            ? "該角色不播放此音效"
                                            : desc}
                                </span>
                            </div>
                            <div className="menu-right">
                                <div className="chat-sound-mode" role="group" aria-label={`${label}模式`}>
                                    {MODE_OPTIONS.map(([value, text]) => (
                                        <button
                                            key={value}
                                            type="button"
                                            className={mode === value ? "is-active" : ""}
                                            aria-pressed={mode === value}
                                            onClick={() => setMode(kind, value)}
                                        >
                                            {text}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>
                        {mode === "custom" ? (
                            <div className="chat-sound-editor chat-sound-editor-session">
                                <ChatSoundSourceEditor
                                    config={own}
                                    emptyHint={globalConfig.value ? "未單獨設定，將用全域音訊" : "未設定音訊"}
                                    canPreview={Boolean(own.value || globalConfig.value)}
                                    onPatch={patch => changeSound(kind, patch)}
                                    onPreview={() => void previewChatSound(kind, session)}
                                />
                                {kind === "newMessage" ? (
                                    <>
                                        <div className="chat-sound-subtoggles">
                                            <SubToggle
                                                label="即時聊天不通知"
                                                desc="正開啟該聊天時，角色新訊息不播放音效"
                                                checked={own.muteActiveChat ?? globalConfig.muteActiveChat ?? false}
                                                explicit={own.muteActiveChat !== undefined}
                                                onChange={checked => changeSound(kind, { muteActiveChat: checked })}
                                                onReset={() => clearSubToggle(kind, "muteActiveChat")}
                                            />
                                            <SubToggle
                                                label="多條訊息只通知1次"
                                                desc="同一角色連續多條訊息只在第一條時播放"
                                                checked={own.notifyOncePerBurst ?? globalConfig.notifyOncePerBurst ?? false}
                                                explicit={own.notifyOncePerBurst !== undefined}
                                                onChange={checked => changeSound(kind, { notifyOncePerBurst: checked })}
                                                onReset={() => clearSubToggle(kind, "notifyOncePerBurst")}
                                            />
                                        </div>
                                        {own.value || globalConfig.value ? (
                                            <div className="chat-sound-editor-row chat-sound-test-row">
                                                <button className="ui-btn ui-btn-outline chat-sound-file-btn" onClick={testNewMessageNotice}>
                                                    <BellRing size={14} /> 測試彈窗
                                                </button>
                                                <span className="chat-sound-source">模擬該角色發來一條新訊息：彈通知橫幅並播放音效</span>
                                            </div>
                                        ) : null}
                                    </>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                );
            })}
        </div>
    );
}

/** 新訊息音效子開關：未單獨設定時顯示繼承的全域值，可一鍵恢復跟隨全域 */
function SubToggle({ label, desc, checked, explicit, onChange, onReset }: {
    label: string;
    desc: string;
    checked: boolean;
    explicit: boolean;
    onChange: (checked: boolean) => void;
    onReset: () => void;
}) {
    return (
        <div className="chat-sound-subtoggle">
            <div className="menu-label-group">
                <span className="menu-label">{label}</span>
                <span className="menu-desc">{desc}{explicit ? "" : "（跟隨全域）"}</span>
            </div>
            <div className="menu-right gap-2">
                {explicit ? (
                    <button type="button" className="chat-sound-subreset" onClick={onReset}>跟隨全域</button>
                ) : null}
                <Toggle checked={checked} onChange={onChange} />
            </div>
        </div>
    );
}
