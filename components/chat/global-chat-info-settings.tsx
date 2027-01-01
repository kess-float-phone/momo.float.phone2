"use client";

import { SettingRow } from "@/components/ui/setting-row";
import { useEffect, useRef, useState } from "react";
import { BellRing, ChevronRight, Code, Image as ImageIcon, LayoutPanelTop, Play, RotateCcw, User, X } from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { useDiscardGuard } from "./use-discard-guard";
import CSSSchemeBar from "@/components/ui/css-scheme-picker";
import { Toggle } from "@/components/ui/form";
import {
    MAX_VISION_IMAGE_PROMPT_LIMIT,
    getActiveChatSessionId,
    loadChatAppSettings,
    loadChatSessions,
    normalizeVisionImagePromptLimit,
    saveChatAppSettings,
    saveChatSessions,
    DEFAULT_MEETING_INVITE_CONTRACT,
    DEFAULT_MEETING_INVITE_PREVIEW,
    DEFAULT_MEETING_INVITE_RENDER,
    resolveMeetingInviteCardConfig,
    type ChatSoundConfig,
    type ChatSoundKind,
    type ChatSoundsConfig,
    type MeetingInviteCardConfig,
} from "@/lib/chat-storage";
import { getChatImageFromIndexedDB, saveChatImageToIndexedDB } from "@/lib/chat-asset-storage";
import { dispatchChatMessageNotice } from "@/lib/chat-notification-events";
import { ChatSoundSourceEditor, SOUND_ITEMS } from "./chat-sound-editor";
import { previewChatSound } from "@/lib/chat-sound";
import {
    GLOBAL_CHAT_STATUS_REGION_ID,
    getStatusRegionConfig,
    isCustomStatusRegionActive,
    saveStatusRegionConfig,
    STATUS_REGION_SCHEME_TARGET,
    type StatusRegionConfig,
} from "@/lib/chat-status-region";
import { CHAT_SESSION_CSS_EXAMPLE } from "@/lib/css-examples";
import { fileToUserAvatarDataUrl } from "@/lib/user-avatar-image";
import { CustomStatusFrame } from "./custom-status-frame";
import { GlobalTypingSpeed } from "./typing-speed-section";
import { GlobalReplyCount } from "./reply-count-section";

function saveSettings(patch: Record<string, unknown>) {
    saveChatAppSettings({ ...loadChatAppSettings(), ...patch });
}

// ── 提示音設定分割槽 ──────────────────────────────────────────────

export function ChatSoundsSection() {
    const [sounds, setSounds] = useState<ChatSoundsConfig>(() => loadChatAppSettings().globalChatSounds || {});

    const changeSound = (kind: ChatSoundKind, patch: Partial<ChatSoundConfig>) => {
        setSounds(current => {
            const next: ChatSoundsConfig = { ...current, [kind]: { ...current[kind], ...patch } };
            saveChatAppSettings({ ...loadChatAppSettings(), globalChatSounds: next });
            return next;
        });
    };

    // 新訊息音效“測試彈窗”：模擬一條真實新訊息——播提示音 + 彈桌面通知橫幅。
    // 橫幅挑最近活躍的會話來演（優先避開正開啟的那個），點選橫幅會跳進那個聊天。
    const testNewMessageNotice = () => {
        void previewChatSound("newMessage");
        const sessions = loadChatSessions()
            .slice()
            .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
        const activeId = getActiveChatSessionId();
        const target = sessions.find(s => s.id !== activeId) || sessions[0];
        if (!target) { alert("還沒有聊天對話，先和角色聊一句再測試彈窗"); return; }
        dispatchChatMessageNotice({
            sessionId: target.id,
            body: "【提示音測試】模擬收到一則新訊息",
            isTest: true,
        });
    };

    return (
        <div className="menu-group">
            {SOUND_ITEMS.map(({ kind, icon: Icon, label, desc }) => {
                const config: ChatSoundConfig = sounds[kind] || {};
                const enabled = config.enabled === true;
                return (
                    <div key={kind} className="chat-sound-block">
                        <SettingRow icon={<Icon size={20} className="text-[var(--c-icon)]" />} label={label} desc={desc} checked={enabled} onChange={checked => changeSound(kind, { enabled: checked })} />
                        {enabled ? (
                            <div className="chat-sound-editor">
                                <ChatSoundSourceEditor
                                    config={config}
                                    onPatch={patch => changeSound(kind, patch)}
                                    onPreview={() => void previewChatSound(kind)}
                                />
                                {kind === "newMessage" ? (
                                    <>
                                        <div className="chat-sound-subtoggles">
                                            <div className="chat-sound-subtoggle">
                                                <div className="menu-label-group"><span className="menu-label">即時聊天不通知</span><span className="menu-desc">正開啟該聊天時，角色新訊息不播放音效</span></div>
                                                <Toggle checked={config.muteActiveChat === true} onChange={checked => changeSound(kind, { muteActiveChat: checked })} />
                                            </div>
                                            <div className="chat-sound-subtoggle">
                                                <div className="menu-label-group"><span className="menu-label">多則訊息只通知1次</span><span className="menu-desc">同一角色連續多則訊息只在第一則時播放</span></div>
                                                <Toggle checked={config.notifyOncePerBurst === true} onChange={checked => changeSound(kind, { notifyOncePerBurst: checked })} />
                                            </div>
                                        </div>
                                        {config.value ? (
                                            <div className="chat-sound-editor-row chat-sound-test-row">
                                                <button className="ui-btn ui-btn-outline chat-sound-file-btn" onClick={testNewMessageNotice}>
                                                    <BellRing size={14} /> 測試彈窗
                                                </button>
                                                <span className="chat-sound-source">模擬一則新訊息：彈通知橫幅並播放音效</span>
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

export function GlobalChatInfoSettings({ onBack }: { onBack: () => void }) {
    const initial = loadChatAppSettings();
    const [avatar, setAvatar] = useState(initial.globalChatUserAvatar || "");
    const [background, setBackground] = useState(initial.globalChatBackgroundImage || "");
    const [backgroundPreview, setBackgroundPreview] = useState("");
    const [customCSS, setCustomCSS] = useState(initial.globalChatCustomCSS || "");
    const [visionLimit, setVisionLimit] = useState(() => normalizeVisionImagePromptLimit(initial.globalVisionImagePromptLimit));
    const [status, setStatus] = useState<StatusRegionConfig>(() => getStatusRegionConfig(GLOBAL_CHAT_STATUS_REGION_ID, false));
    const [meetingInvite, setMeetingInvite] = useState<MeetingInviteCardConfig>(() => resolveMeetingInviteCardConfig(initial));
    const [editingCSS, setEditingCSS] = useState(false);
    const [editingStatus, setEditingStatus] = useState(false);
    const [editingMeetingInvite, setEditingMeetingInvite] = useState(false);
    const [draftCSS, setDraftCSS] = useState(customCSS);
    const cssGuard = useDiscardGuard(draftCSS !== customCSS, () => setEditingCSS(false));
    const [draftStatus, setDraftStatus] = useState(status);
    const statusGuard = useDiscardGuard(JSON.stringify(draftStatus) !== JSON.stringify(status), () => setEditingStatus(false));
    const [draftMeetingInvite, setDraftMeetingInvite] = useState(meetingInvite);
    const meetingGuard = useDiscardGuard(JSON.stringify(draftMeetingInvite) !== JSON.stringify(meetingInvite), () => setEditingMeetingInvite(false));
    const [meetingPreviewHtml, setMeetingPreviewHtml] = useState(meetingInvite.renderHtml);
    const avatarInputRef = useRef<HTMLInputElement>(null);
    const backgroundInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        let cancelled = false;
        if (!background) { setBackgroundPreview(""); return; }
        if (background.startsWith("data:") || background.startsWith("http")) {
            setBackgroundPreview(background);
            return;
        }
        void getChatImageFromIndexedDB(background).then(url => {
            if (!cancelled) setBackgroundPreview(url || "");
        });
        return () => { cancelled = true; };
    }, [background]);

    /** 連著選兩張：只認最後選的那張 */
    const avatarPickRef = useRef(0);
    const backgroundPickRef = useRef(0);
    const changeAvatar = async (file?: File) => {
        if (!file) return;
        const pick = ++avatarPickRef.current;
        try {
            const value = await fileToUserAvatarDataUrl(file);
            if (pick !== avatarPickRef.current) return;
            setAvatar(value);
            saveSettings({ globalChatUserAvatar: value });
        } catch { alert("頭像圖片處理失敗，請換一張圖片重試"); }
    };

    const changeBackground = async (file?: File) => {
        if (!file) return;
        const pick = ++backgroundPickRef.current;
        try {
            const id = await saveChatImageToIndexedDB(file);
            if (pick !== backgroundPickRef.current) return;
            setBackground(id);
            saveSettings({ globalChatBackgroundImage: id });
        } catch { alert("背景圖片儲存失敗，請換一張圖片重試"); }
    };

    const changeVisionLimit = (value: unknown) => {
        const next = normalizeVisionImagePromptLimit(value);
        setVisionLimit(next);
        saveSettings({ globalVisionImagePromptLimit: next });
    };

    // 全部角色恢復預設：清空每個會話的單獨聊天室 CSS，全部回落到全域聊天室 CSS / 主頁外觀 CSS。
    // 逐個派發 chat-session-css-updated，讓正開啟的聊天室（含桌面小窗）立即生效。
    const resetAllSessionCSS = () => {
        const sessions = loadChatSessions();
        const withCSS = sessions.filter(s => (s.customCSS || "").trim());
        if (!withCSS.length) { alert("所有聊天都在跟隨全域樣式，沒有需要恢復的"); return; }
        if (!window.confirm(`將清除 ${withCSS.length} 個私聊/群聊的單獨 CSS，全部恢復為預設樣式（全域聊天室 CSS 不受影響）。確定繼續嗎？`)) return;
        saveChatSessions(sessions.map(s => (s.customCSS || "").trim() ? { ...s, customCSS: "" } : s));
        for (const s of withCSS) {
            window.dispatchEvent(new CustomEvent("chat-session-css-updated", { detail: { sessionId: s.id, css: "" } }));
        }
        alert(`已恢復 ${withCSS.length} 個聊天的預設樣式`);
    };

    const statusPayload = JSON.stringify({
        type: "ai-phone-status-region",
        version: 1,
        contract: draftStatus.contract,
        renderHtml: draftStatus.renderHtml,
        previewRaw: draftStatus.previewRaw || "",
    }, null, 2);

    const loadStatusPayload = (payload: string) => {
        try {
            const parsed = JSON.parse(payload) as Record<string, unknown>;
            if (typeof parsed.contract !== "string" && typeof parsed.renderHtml !== "string") throw new Error("not a status scheme");
            setDraftStatus(current => ({
                ...current,
                mode: "custom",
                contract: typeof parsed.contract === "string" ? parsed.contract : "",
                renderHtml: typeof parsed.renderHtml === "string" ? parsed.renderHtml : "",
                previewRaw: typeof parsed.previewRaw === "string" ? parsed.previewRaw : "",
            }));
        } catch { alert("匯入失敗：不是有效的狀態列方案"); }
    };

    const meetingInvitePayload = JSON.stringify({
        type: "ai-phone-meeting-invite-card",
        version: 1,
        contract: draftMeetingInvite.contract,
        renderHtml: draftMeetingInvite.renderHtml,
        previewRaw: draftMeetingInvite.previewRaw,
    }, null, 2);

    const loadMeetingInvitePayload = (payload: string) => {
        try {
            const parsed = JSON.parse(payload) as Record<string, unknown>;
            if (typeof parsed.contract !== "string" && typeof parsed.renderHtml !== "string") throw new Error("not an invite scheme");
            const next: MeetingInviteCardConfig = {
                mode: "custom",
                contract: typeof parsed.contract === "string" ? parsed.contract : DEFAULT_MEETING_INVITE_CONTRACT,
                renderHtml: typeof parsed.renderHtml === "string" ? parsed.renderHtml : DEFAULT_MEETING_INVITE_RENDER,
                previewRaw: typeof parsed.previewRaw === "string" ? parsed.previewRaw : DEFAULT_MEETING_INVITE_PREVIEW,
            };
            setDraftMeetingInvite(next);
            setMeetingPreviewHtml(next.renderHtml);
        } catch { alert("匯入失敗：不是有效的邀請見面卡片方案"); }
    };

    if (editingCSS) {
        return (
            <PageShell title="全域聊天室 CSS" onBack={cssGuard.back} className="absolute inset-0 z-[110]">
                {cssGuard.dialog}
                <div className="theme-section-page">
                    <p className="ts-13 text-[var(--c-text)] mb-3 leading-relaxed">作用於所有私聊和群聊；單獨對話 CSS 會覆蓋這裡，主頁「外觀 CSS」優先順序最低。</p>
                    <textarea className="ui-textarea font-mono ts-13 leading-relaxed flex-1" style={{ minHeight: 320, resize: "none" }} value={draftCSS} onChange={event => setDraftCSS(event.target.value)} spellCheck={false} placeholder={CHAT_SESSION_CSS_EXAMPLE} />
                    <div className="flex gap-2 mt-3 items-center">
                        <CSSSchemeBar target="chat_session" currentCSS={draftCSS} onLoad={setDraftCSS} />
                        <button className="ui-btn ui-btn-outline flex-1" onClick={() => setDraftCSS(CHAT_SESSION_CSS_EXAMPLE)}>範例</button>
                        <button className="ui-btn ui-btn-outline flex-1" onClick={() => setDraftCSS("")}>清除</button>
                        <button className="ui-btn ui-btn-soft-action flex-1" onClick={() => { setCustomCSS(draftCSS); saveSettings({ globalChatCustomCSS: draftCSS }); setEditingCSS(false); }}>套用</button>
                    </div>
                </div>
            </PageShell>
        );
    }

    if (editingMeetingInvite) {
        return (
            <PageShell title="邀請見面卡片 CSS 樣式" onBack={meetingGuard.back} className="absolute inset-0 z-[110]">
                {meetingGuard.dialog}
                <div className="theme-section-page flex flex-col gap-3">
                    <div className="menu-group shrink-0">
                        <div className="menu-item">
                            <div className="menu-label-group"><span className="menu-label">啟用自訂卡片</span><span className="menu-desc">關閉時使用 Float 預設邀請卡片</span></div>
                            <Toggle checked={draftMeetingInvite.mode === "custom"} onChange={checked => setDraftMeetingInvite(current => ({ ...current, mode: checked ? "custom" : "native" }))} />
                        </div>
                    </div>
                    {draftMeetingInvite.mode === "custom" ? <>
                        <div className="menu-group menu-group-field">
                            <p className="menu-group-title">輸出契約</p>
                            <textarea className="ui-textarea font-mono ts-12" style={{ minHeight: 130, resize: "vertical" }} value={draftMeetingInvite.contract} onChange={event => setDraftMeetingInvite(current => ({ ...current, contract: event.target.value }))} placeholder="告訴 AI 何時發起邀請，並列出卡片要填寫的 key=value 欄位" />
                        </div>
                        <div className="menu-group menu-group-field">
                            <p className="menu-group-title">輸出渲染</p>
                            <textarea className="ui-textarea font-mono ts-12" style={{ minHeight: 210, resize: "vertical" }} value={draftMeetingInvite.renderHtml} onChange={event => setDraftMeetingInvite(current => ({ ...current, renderHtml: event.target.value }))} placeholder="完整 HTML / CSS / JS；按鈕使用 data-meeting-action=accept 或 decline" />
                        </div>
                        <div className="menu-group menu-group-field">
                            <div className="flex items-center justify-between gap-2">
                                <p className="menu-group-title">預覽</p>
                                <button type="button" className="ui-btn ui-btn-icon ui-btn-ghost" onClick={() => setMeetingPreviewHtml(draftMeetingInvite.renderHtml)} aria-label="執行預覽" title="執行預覽"><Play size={15} /></button>
                            </div>
                            <textarea className="ui-textarea font-mono ts-12" style={{ minHeight: 100, resize: "vertical" }} value={draftMeetingInvite.previewRaw} onChange={event => setDraftMeetingInvite(current => ({ ...current, previewRaw: event.target.value }))} placeholder="可編輯的範例資料" />
                        </div>
                        {meetingPreviewHtml.trim() ? (
                            <div className="shrink-0 rounded-2xl border border-[var(--c-card-border)] p-3" style={{ maxHeight: "55vh", overflowY: "auto", WebkitOverflowScrolling: "touch" }}>
                                <CustomStatusFrame html={meetingPreviewHtml} raw={draftMeetingInvite.previewRaw} kind="meeting" title="邀請見面卡片預覽" />
                            </div>
                        ) : null}
                    </> : null}
                    <div className="flex gap-2 items-center">
                        <CSSSchemeBar target="meeting_invite_card" currentCSS={meetingInvitePayload} onLoad={loadMeetingInvitePayload} />
                        <button className="ui-btn ui-btn-outline flex-1" onClick={() => {
                            const next = { mode: "native", contract: DEFAULT_MEETING_INVITE_CONTRACT, renderHtml: DEFAULT_MEETING_INVITE_RENDER, previewRaw: DEFAULT_MEETING_INVITE_PREVIEW } as MeetingInviteCardConfig;
                            setDraftMeetingInvite(next);
                            setMeetingPreviewHtml(next.renderHtml);
                        }}>恢復預設</button>
                        <button className="ui-btn ui-btn-soft-action flex-1" onClick={() => {
                            setMeetingInvite(draftMeetingInvite);
                            saveSettings({ meetingInviteCard: draftMeetingInvite });
                            setEditingMeetingInvite(false);
                        }}>套用</button>
                    </div>
                </div>
            </PageShell>
        );
    }

    if (editingStatus) {
        return (
            <PageShell title="全域私聊狀態列" onBack={statusGuard.back} className="absolute inset-0 z-[110]">
                {statusGuard.dialog}
                <div className="theme-section-page flex flex-col gap-3">
                    <div className="menu-group shrink-0">
                        <div className="menu-item">
                            <div className="menu-label-group"><span className="menu-label">啟用自訂狀態列</span><span className="menu-desc">關閉時使用 Float 原生狀態列</span></div>
                            <Toggle checked={draftStatus.mode === "custom"} onChange={checked => setDraftStatus(current => ({ ...current, mode: checked ? "custom" : "native" }))} />
                        </div>
                    </div>
                    {draftStatus.mode === "custom" && <>
                        <div className="menu-group menu-group-field">
                            <p className="menu-group-title">輸出契約</p>
                            <textarea className="ui-textarea font-mono ts-12" style={{ minHeight: 150, resize: "vertical" }} value={draftStatus.contract} onChange={event => setDraftStatus(current => ({ ...current, contract: event.target.value }))} placeholder="告訴 AI 狀態列需要輸出哪些欄位與格式" />
                        </div>
                        <div className="menu-group menu-group-field">
                            <p className="menu-group-title">渲染 HTML</p>
                            <textarea className="ui-textarea font-mono ts-12" style={{ minHeight: 220, resize: "vertical" }} value={draftStatus.renderHtml} onChange={event => setDraftStatus(current => ({ ...current, renderHtml: event.target.value }))} placeholder="完整 HTML / CSS / JS" />
                        </div>
                    </>}
                    <div className="flex gap-2 items-center">
                        <CSSSchemeBar target={STATUS_REGION_SCHEME_TARGET} currentCSS={statusPayload} onLoad={loadStatusPayload} />
                        <button className="ui-btn ui-btn-outline flex-1" onClick={() => setDraftStatus({ mode: "native", contract: "", renderHtml: "", previewRaw: "" })}>恢復原生</button>
                        <button className="ui-btn ui-btn-soft-action flex-1" onClick={() => { setStatus(draftStatus); saveStatusRegionConfig(GLOBAL_CHAT_STATUS_REGION_ID, draftStatus); setEditingStatus(false); }}>套用</button>
                    </div>
                </div>
            </PageShell>
        );
    }

    return (
        <PageShell title="全域聊天資訊" onBack={onBack} className="absolute inset-0 z-[100]">
            <div className="page-menu chat-info-menu">
                <div className="px-4 pb-2 ts-12 text-[var(--c-text)] opacity-65">單獨對話設定優先於這裡；這裡只改變聊天室，不會修改主頁使用者資料。狀態列仍僅用於私聊。</div>
                <div className="menu-group">
                    <div className="menu-item cursor-pointer" role="button" tabIndex={0} onClick={() => avatarInputRef.current?.click()} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") avatarInputRef.current?.click(); }}>
                        <User size={20} className="text-[var(--c-icon)]" />
                        <div className="menu-label-group"><span className="menu-label">使用者頭像</span><span className="menu-desc">所有私聊和群聊預設使用</span></div>
                        <div className="menu-right gap-2">
                            {avatar ? <img src={avatar} className="h-9 w-9 rounded-full object-cover" alt="全域聊天頭像" /> : <span className="menu-desc">跟隨使用者資料</span>}
                            {avatar && <button aria-label="清除全域聊天頭像" onClick={event => { event.stopPropagation(); setAvatar(""); saveSettings({ globalChatUserAvatar: "" }); }}><X size={15} /></button>}
                            <ChevronRight size={16} />
                        </div>
                    </div>
                    <input ref={avatarInputRef} type="file" accept="image/*" className="hidden" onChange={event => { void changeAvatar(event.target.files?.[0]); event.target.value = ""; }} />
                    <button className="menu-item" onClick={() => { setDraftStatus(status); setEditingStatus(true); }}>
                        <LayoutPanelTop size={20} className="text-[var(--c-icon)]" />
                        <div className="menu-label-group"><span className="menu-label">私聊狀態列</span><span className="menu-desc">可從狀態列資源方案匯入</span></div>
                        <div className="menu-right"><span className="menu-desc mr-1">{isCustomStatusRegionActive(status) ? "自訂" : "原生"}</span><ChevronRight size={16} /></div>
                    </button>
                    <button className="menu-item" onClick={() => {
                        setDraftMeetingInvite(meetingInvite);
                        setMeetingPreviewHtml(meetingInvite.renderHtml);
                        setEditingMeetingInvite(true);
                    }}>
                        <LayoutPanelTop size={20} className="text-[var(--c-icon)]" />
                        <div className="menu-label-group"><span className="menu-label">邀請見面卡片 CSS 樣式</span><span className="menu-desc">自訂輸出契約、輸出渲染與預覽</span></div>
                        <div className="menu-right"><span className="menu-desc mr-1">{meetingInvite.mode === "custom" ? "自訂" : "預設"}</span><ChevronRight size={16} /></div>
                    </button>
                    <div className="menu-item cursor-pointer" role="button" tabIndex={0} onClick={() => backgroundInputRef.current?.click()} onKeyDown={event => { if (event.key === "Enter" || event.key === " ") backgroundInputRef.current?.click(); }}>
                        <ImageIcon size={20} className="text-[var(--c-icon)]" />
                        <div className="menu-label-group"><span className="menu-label">聊天背景</span><span className="menu-desc">所有私聊和群聊預設使用</span></div>
                        <div className="menu-right gap-2">
                            {backgroundPreview ? <img src={backgroundPreview} className="h-9 w-9 rounded-lg object-cover" alt="全域聊天背景" /> : <span className="menu-desc">未設定</span>}
                            {background && <button aria-label="清除全域聊天背景" onClick={event => { event.stopPropagation(); setBackground(""); saveSettings({ globalChatBackgroundImage: "" }); }}><X size={15} /></button>}
                            <ChevronRight size={16} />
                        </div>
                    </div>
                    <input ref={backgroundInputRef} type="file" accept="image/*" className="hidden" onChange={event => { void changeBackground(event.target.files?.[0]); event.target.value = ""; }} />
                    <button className="menu-item" onClick={() => { setDraftCSS(customCSS); setEditingCSS(true); }}>
                        <Code size={20} className="text-[var(--c-icon)]" />
                        <div className="menu-label-group"><span className="menu-label">聊天室自訂 CSS 樣式</span><span className="menu-desc">與單獨私聊共用資源方案</span></div>
                        <div className="menu-right"><span className="menu-desc mr-1">{customCSS ? "已設定" : "未設定"}</span><ChevronRight size={16} /></div>
                    </button>
                    <button className="menu-item" onClick={resetAllSessionCSS}>
                        <RotateCcw size={20} className="text-[var(--c-icon)]" />
                        <div className="menu-label-group"><span className="menu-label">全部角色恢復預設</span><span className="menu-desc">清除所有私聊和群聊的單獨 CSS，改用全域樣式</span></div>
                        <div className="menu-right" />
                    </button>
                    <div className="menu-item menu-item-stacked">
                        <ImageIcon size={20} className="text-[var(--c-icon)]" />
                        <div className="menu-label-group"><span className="menu-label">傳入最近圖片</span><span className="menu-desc">所有私聊和群聊的預設視覺上下文數量，可填 0 到 {MAX_VISION_IMAGE_PROMPT_LIMIT}</span></div>
                        <div className="menu-right gap-2">
                            <button className="ui-btn ui-btn-icon ui-btn-ghost" onClick={() => changeVisionLimit(visionLimit - 1)} disabled={visionLimit <= 0}>-</button>
                            <input type="number" min={0} max={MAX_VISION_IMAGE_PROMPT_LIMIT} value={visionLimit} onChange={event => changeVisionLimit(event.target.value)} className="ui-input num-field" />
                            <button className="ui-btn ui-btn-icon ui-btn-ghost" onClick={() => changeVisionLimit(visionLimit + 1)} disabled={visionLimit >= MAX_VISION_IMAGE_PROMPT_LIMIT}>+</button>
                        </div>
                    </div>
                </div>
                <GlobalTypingSpeed />
                <GlobalReplyCount />
                <div className="menu-group">
                    <p className="menu-group-title">提示音</p>
                    <SettingRow onClick={() => {
                            sessionStorage.setItem("mascot-settings-mode", "notification");
                            window.dispatchEvent(new CustomEvent("mascot-navigate", { detail: { app: "settings", mode: "notification" } }));
                        }} icon={<BellRing size={20} className="text-[var(--c-icon)]" />} label="已移到 設定 → 通知" desc="提示音、離線推送與背景保活都在那裡" />
                </div>
            </div>
        </PageShell>
    );
}
