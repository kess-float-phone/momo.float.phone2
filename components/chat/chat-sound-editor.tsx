"use client";

// 提示音設定的共用 UI：音效種類列表 + 音訊來源編輯器（檔案 / URL / 試聽 / 清除）。
// 兩個設定頁共用：全域聊天資訊（全域提示音）與私聊聊天資訊（角色專屬提示音）。

import { useRef, useState } from "react";
import { AudioLines, MessageSquare, PhoneIncoming, PhoneOff, PhoneOutgoing, Play, Send, X, type LucideIcon } from "lucide-react";
import type { ChatSoundConfig, ChatSoundKind } from "@/lib/chat-storage";
import { saveChatAudioToIndexedDB } from "@/lib/chat-asset-storage";

export const SOUND_ITEMS: {
    kind: ChatSoundKind;
    icon: LucideIcon;
    label: string;
    desc: string;
}[] = [
    { kind: "newMessage", icon: MessageSquare, label: "新訊息音效", desc: "角色發來新訊息時播放" },
    { kind: "sendMessage", icon: Send, label: "傳送訊息音效", desc: "發出訊息時播放" },
    { kind: "incomingCall", icon: PhoneIncoming, label: "來電音效", desc: "來電等待接聽時循環播放" },
    { kind: "outgoingCall", icon: PhoneOutgoing, label: "致電音效", desc: "呼叫等待接通時循環播放" },
    { kind: "hangup", icon: PhoneOff, label: "結束通話音效", desc: "通話結束或結束通話時播放" },
];

/**
 * 音訊來源編輯器：選擇音訊檔案 / 填音訊 URL / 試聽 / 清除。
 * 只負責編輯傳入的 config，不關心它存在全域還是會話裡。
 */
export function ChatSoundSourceEditor({ config, emptyHint, canPreview, onPatch, onPreview }: {
    config: ChatSoundConfig;
    /** 沒有音訊時的提示文案（預設“未設定音訊”；會話頁全域配了音訊時提示沿用全域） */
    emptyHint?: string;
    /** 試聽按鈕是否可用（預設按 config.value 判斷；會話頁全域也配了音訊時允許試聽） */
    canPreview?: boolean;
    onPatch: (patch: Partial<ChatSoundConfig>) => void;
    onPreview: () => void;
}) {
    /** null＝沒有動過，照存著的顯示；空字串＝她自己清空了 */
    const [urlDraft, setUrlDraft] = useState<string | null>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const changeFile = async (file?: File) => {
        if (!file) return;
        if (file.size > 8 * 1024 * 1024) { alert("音訊檔案過大，請控制在 8MB 以內"); return; }
        try {
            const id = await saveChatAudioToIndexedDB(file);
            onPatch({ sourceType: "file", value: id });
        } catch { alert("音訊檔案儲存失敗，請換一個檔案重試"); }
    };

    const applyUrl = () => {
        const url = (urlDraft ?? "").trim();
        if (!url) return;
        if (!/^(https?:\/\/|data:audio)/i.test(url)) { alert("請輸入 http(s) 開頭的音訊連結"); return; }
        onPatch({ sourceType: "url", value: url });
    };

    const hasSource = Boolean(config.value);
    const previewEnabled = canPreview === undefined ? hasSource : canPreview;
    return (
        <>
            <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac"
                className="hidden"
                onChange={event => { void changeFile(event.target.files?.[0]); event.target.value = ""; }}
            />
            <div className="chat-sound-editor-row">
                <button className="ui-btn ui-btn-outline chat-sound-file-btn" onClick={() => fileInputRef.current?.click()}>
                    <AudioLines size={14} /> 選擇音訊檔案
                </button>
                <span className="chat-sound-source">
                    {config.sourceType === "file" ? "已用音訊檔案" : config.sourceType === "url" ? "已用音訊 URL" : (emptyHint || "未設定音訊")}
                </span>
                <div className="chat-sound-editor-actions">
                    <button className="ui-btn ui-btn-icon ui-btn-ghost" disabled={!previewEnabled} onClick={onPreview} aria-label="試聽" title="試聽"><Play size={14} /></button>
                    {hasSource ? (
                        <button className="ui-btn ui-btn-icon ui-btn-ghost" onClick={() => { setUrlDraft(null); onPatch({ sourceType: undefined, value: undefined }); }} aria-label="清除音訊" title="清除音訊"><X size={14} /></button>
                    ) : null}
                </div>
            </div>
            <div className="chat-sound-editor-row">
                <span className="chat-sound-or">或</span>
                <input
                    className="ui-input flex-1 h-8 ts-12"
                    placeholder="音訊網址（mp3、wav）"
                    value={urlDraft ?? (config.sourceType === "url" ? config.value || "" : "")}
                    onChange={event => setUrlDraft(event.target.value)}
                    inputMode="url"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                />
                <button className="ui-btn ui-btn-soft-action" onClick={applyUrl}>使用</button>
            </div>
        </>
    );
}
