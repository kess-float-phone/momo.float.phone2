"use client";

import { RowMenu } from "@/components/ui/row-menu";
import { useState, useEffect, useRef } from "react";
import { Plus, Trash2, Wifi, WifiOff, AlertCircle, MessageSquare, Loader2, RefreshCw, Cloud, CloudUpload, ChevronDown, PlayCircle } from "lucide-react";
import QRCode from "qrcode";
import {
    loadWeixinBots,
    addExclusiveWeixinBot,
    updateWeixinBot,
    removeWeixinBot,
    type WeixinBotConfig,
} from "@/lib/weixin-storage";
import {
    isWeixinCloudSupabaseReady,
    fetchWeixinCloudAssistantHeartbeat,
    setWeixinCloudAssistantScheduled,
    loadWeixinCloudSyncConfig,
    syncAllWeixinBotRuntimesToCloud,
    syncWeixinBotRuntimeToCloud,
    testWeixinCloudAssistantOnce,
    type WeixinCloudAssistantHeartbeat,
    type WeixinCloudSyncConfig,
} from "@/lib/weixin-cloud-sync";
import { getWeixinBotStatus } from "@/lib/use-weixin-bridge";
import { weixinNoReplyReason } from "@/lib/weixin-reply-hint";
import { getWeixinCloudDeployedAt, loadWeixinCloudScheduled, saveWeixinCloudScheduled } from "@/lib/cloud-deploy-status";
import { getLoginQrCode, pollQrCodeStatus, type QrLoginStatus } from "@/lib/weixin-bridge";
import { loadCharacters } from "@/lib/character-storage";
import { orderCharacters } from "@/lib/character-view";
import type { Character } from "@/lib/character-types";
import { Toggle, Select } from "@/components/ui/form";
import { ConfirmDialog, ContentDialog } from "@/components/ui/modal";
import { Alert } from "@/components/ui/feedback";

type AddStep = "select-character" | "scanning" | "done";

function formatCloudSyncBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatCloudSyncTime(value?: string): string {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function WeixinSettings({ onOpenCloudServices }: { onOpenCloudServices?: () => void } = {}) {
    const [bots, setBots] = useState<WeixinBotConfig[]>([]);
    const [characters, setCharacters] = useState<Character[]>([]);
    const [statusTick, setStatusTick] = useState(0);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [cloudSyncConfig, setCloudSyncConfig] = useState<WeixinCloudSyncConfig>(loadWeixinCloudSyncConfig);
    const [cloudSyncingId, setCloudSyncingId] = useState<string | null>(null);
    const [cloudSyncNotice, setCloudSyncNotice] = useState<{ ok: boolean; text: string } | null>(null);
    const [cloudScheduledOn, setCloudScheduledOn] = useState(() => loadWeixinCloudScheduled());
    const [cloudAssistantBusy, setCloudAssistantBusy] = useState<string | null>(null);
    const [showCloudAssistantNotes, setShowCloudAssistantNotes] = useState(false);
    const [cloudAssistantNotice, setCloudAssistantNotice] = useState<{ ok: boolean; text: string } | null>(null);
    const [cloudHeartbeat, setCloudHeartbeat] = useState<WeixinCloudAssistantHeartbeat | null>(null);
    const [cloudHeartbeatCheckedAt, setCloudHeartbeatCheckedAt] = useState<string | null>(null);

    // 新增流程
    const [addStep, setAddStep] = useState<AddStep | null>(null);
    const [newCharacterId, setNewCharacterId] = useState("");
    const [addError, setAddError] = useState("");

    // QR 碼狀態
    const [qrImgUrl, setQrImgUrl] = useState("");
    const [qrStatus, setQrStatus] = useState<QrLoginStatus | "loading">("loading");
    const qrAbort = useRef<AbortController | null>(null);

    useEffect(() => {
        setBots(loadWeixinBots());
        setCharacters(orderCharacters(loadCharacters()));
        setCloudSyncConfig(loadWeixinCloudSyncConfig());
    }, []);

    useEffect(() => {
        const refresh = () => {
            setBots(loadWeixinBots());
            setStatusTick(t => t + 1);
        };
        window.addEventListener("weixin-status-changed", refresh);
        window.addEventListener("weixin-config-changed", refresh);
        return () => {
            window.removeEventListener("weixin-status-changed", refresh);
            window.removeEventListener("weixin-config-changed", refresh);
        };
    }, []);

    // 清理 QR 輪詢
    useEffect(() => {
        return () => { qrAbort.current?.abort(); };
    }, []);

    const notifyChange = () => {
        window.dispatchEvent(new CustomEvent("weixin-config-changed"));
    };

    const handleSyncRuntime = async (botId: string) => {
        if (cloudSyncingId) return;
        setCloudSyncNotice(null);
        setCloudSyncingId(botId);
        try {
            const result = await syncWeixinBotRuntimeToCloud(botId);
            setCloudSyncConfig(loadWeixinCloudSyncConfig());
            setCloudSyncNotice({
                ok: true,
                text: `已同步「${result.snapshot.character.name}」執行包：${result.snapshot.stats.messageCount} 條訊息，${formatCloudSyncBytes(result.bytes)}。`,
            });
        } catch (err) {
            setCloudSyncNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
        } finally {
            setCloudSyncingId(null);
        }
    };

    const refreshCloudHeartbeat = async () => {
        const heartbeat = await fetchWeixinCloudAssistantHeartbeat();
        setCloudHeartbeat(heartbeat);
        setCloudHeartbeatCheckedAt(new Date().toISOString());
        return heartbeat;
    };

    const handleTestCloudAssistant = async () => {
        if (cloudAssistantBusy) return;
        setCloudAssistantNotice(null);
        setCloudAssistantBusy("test");
        try {
            const result = await testWeixinCloudAssistantOnce();
            await refreshCloudHeartbeat().catch(() => null);
            setCloudAssistantNotice({
                ok: !result.error,
                text: result.error
                    ? `雲端函式已執行，但輪詢報錯：${result.error}`
                    : "雲端測試成功！雲端函式已正常輪詢微信訊息。定時 SQL 執行後即可 24 小時自動回覆。",
            });
        } catch (err) {
            setCloudAssistantNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
        } finally {
            setCloudAssistantBusy(null);
        }
    };

    const handleSetCloudSchedule = async (enabled: boolean) => {
        if (cloudAssistantBusy) return;
        setCloudAssistantNotice(null);
        setCloudAssistantBusy(enabled ? "enable" : "disable");
        try {
            if (enabled) {
                const results = await syncAllWeixinBotRuntimesToCloud();
                if (results.length === 0) {
                    setCloudAssistantNotice({ ok: false, text: "沒有可同步的已啟用微信 Bot，請先新增並啟用微信 Bot。" });
                    return;
                }
                setCloudSyncConfig(loadWeixinCloudSyncConfig());
            }
            const { scheduled } = await setWeixinCloudAssistantScheduled(enabled);
            // 照雲端回報的記，不是照按下去的記
            saveWeixinCloudScheduled(scheduled);
            setCloudScheduledOn(scheduled);
            if (scheduled !== enabled) {
                setCloudAssistantNotice({ ok: false, text: `雲端說定時還是${scheduled ? "開著" : "關著"}，沒有切成功，等一下再按一次。` });
                return;
            }
            setCloudAssistantNotice({
                ok: true,
                text: enabled
                    ? "雲端輪詢已開啟，每 10 秒一次。剛開啟時微信恢復線上可能需要幾分鐘，之後回覆穩定在 10～60 秒。"
                    : "雲端輪詢已停用，不再消耗任何配額，隨時可再開啟，無需重新部署。",
            });
        } catch (err) {
            setCloudAssistantNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
        } finally {
            setCloudAssistantBusy(null);
        }
    };

    const handleRefreshCloudHeartbeat = async () => {
        if (cloudAssistantBusy) return;
        setCloudAssistantNotice(null);
        setCloudAssistantBusy("heartbeat");
        try {
            const heartbeat = await refreshCloudHeartbeat();
            if (!heartbeat) {
                setCloudAssistantNotice({ ok: false, text: "還沒有讀到雲端心跳。請確認雲端函式已部署、定時 SQL 已執行，稍等半分鐘再重新整理。" });
            }
        } catch (err) {
            setCloudAssistantNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
        } finally {
            setCloudAssistantBusy(null);
        }
    };

    const handleToggle = (id: string, enabled: boolean) => {
        updateWeixinBot(id, { enabled });
        setBots(loadWeixinBots());
        notifyChange();
    };

    const handleDelete = (id: string) => {
        removeWeixinBot(id);
        setBots(loadWeixinBots());
        notifyChange();
    };

    const cancelAdd = () => {
        qrAbort.current?.abort();
        setAddStep(null);
        setNewCharacterId("");
        setAddError("");
        setQrImgUrl("");
        setQrStatus("loading");
    };

    // 將 qrcode_img_content 轉為可顯示的 data URL
    const resolveQrImage = async (raw: string): Promise<string> => {
        // 已經是 data URI
        if (raw.startsWith("data:")) return raw;
        // 是 base64 圖片資料（無字首）
        if (!raw.startsWith("http") && raw.length > 100) return `data:image/png;base64,${raw}`;
        // 是 URL：需要生成二維碼圖片（使用者用微信掃這個 URL）
        return QRCode.toDataURL(raw, { width: 280, margin: 2 });
    };

    // 開始掃碼流程
    const startQrLogin = async () => {
        setAddError("");
        if (!newCharacterId) { setAddError("請選擇角色"); return; }

        setAddStep("scanning");
        setQrStatus("loading");
        // 一開始就能取消：取消、離開這一頁之後，晚到的二維碼和確認結果都不算
        qrAbort.current?.abort();
        const ctrl = new AbortController();
        qrAbort.current = ctrl;

        try {
            const qr = await getLoginQrCode();
            if (ctrl.signal.aborted) return;
            if (!qr.qrcode || !qr.qrcode_img_content) {
                throw new Error("取得 QR Code 失敗");
            }
            const imgUrl = await resolveQrImage(qr.qrcode_img_content);
            if (ctrl.signal.aborted) return;
            setQrImgUrl(imgUrl);
            setQrStatus("wait");

            // 開始輪詢掃碼狀態
            while (!ctrl.signal.aborted) {
                await new Promise(r => setTimeout(r, 2000));
                if (ctrl.signal.aborted) break;

                try {
                    const status = await pollQrCodeStatus(qr.qrcode);
                    if (ctrl.signal.aborted) return;
                    setQrStatus(status.status);

                    if (status.status === "confirmed" && status.bot_token) {
                        // 登入成功！儲存 bot 配置
                        const char = characters.find(c => c.id === newCharacterId);
                        addExclusiveWeixinBot({
                            characterId: newCharacterId,
                            botToken: status.bot_token,
                            enabled: true,
                            nickname: char?.name,
                        });
                        setBots(loadWeixinBots());
                        notifyChange();
                        setAddStep("done");
                        return;
                    }

                    if (status.status === "expired") {
                        setAddError("QR Code 已過期，請重試");
                        setAddStep("select-character");
                        return;
                    }
                } catch {
                    // 單次輪詢失敗，繼續
                }
            }
        } catch (err: unknown) {
            if (ctrl.signal.aborted) return;
            const msg = err instanceof Error ? err.message : String(err);
            setAddError(`登入失敗: ${msg}`);
            setAddStep("select-character");
        }
    };

    const statusDot = (id: string) => {
        void statusTick;
        const s = getWeixinBotStatus(id);
        if (s.status === "running") return <Wifi size={14} className="text-green-500" />;
        if (s.status === "error") return <AlertCircle size={14} className="text-red-500" />;
        return <WifiOff size={14} className="text-[var(--c-icon)]" />;
    };

    const statusLabel = (id: string) => {
        void statusTick;
        const bot = bots.find(item => item.id === id);
        if (cloudSyncConfig.enabled && bot?.enabled) return weixinCloudDeployed ? "雲端助手同步：小手機負責同步訊息，雲端負責自動回覆" : "本機助手同步：小手機負責同步訊息，本機電腦負責自動回覆";
        const s = getWeixinBotStatus(id);
        if (noReplyReason) return noReplyReason;
        if (s.status === "running") return "執行中";
        if (s.status === "error") return s.message ?? "錯誤";
        return "已停止";
    };

    const boundCharacterIds = new Set(bots.map(b => b.characterId));
    const availableCharacters = characters.filter(
        c => !boundCharacterIds.has(c.id) || c.id === newCharacterId
    );
    const cloudSupabaseReady = isWeixinCloudSupabaseReady();
    const weixinCloudDeployed = Boolean(getWeixinCloudDeployedAt()) || Boolean(cloudHeartbeat?.lastRunAt);

    const noReplyReason = weixinNoReplyReason(weixinCloudDeployed, cloudSyncConfig.enabled);

    const qrStatusText: Record<string, string> = {
        loading: "正在取得 QR Code…",
        wait: "請用微信掃描 QR Code",
        scaned: "已掃描，請在微信上確認登入",
        confirmed: "登入成功！",
        expired: "QR Code 已過期",
    };

    return (
        <div className="flex flex-col gap-[14px] h-full">
            <section className="settings-section">
            <div className="settings-section-head">
                <p className="settings-menu-section-title">微信 Bot</p>
                {!addStep && (
                    <button
                        className="settings-pill is-primary shrink-0"
                        onClick={() => { setAddStep("select-character"); setAddError(""); }}
                    >
                        <Plus size={14} strokeWidth={1.8} />
                        新增微信 Bot
                    </button>
                )}
            </div>

            {cloudSyncNotice && (
                <Alert variant={cloudSyncNotice.ok ? "success" : "danger"}>{cloudSyncNotice.text}</Alert>
            )}

            {/* 微信雲端助手 */}
            <div className="ui-group-card !items-stretch">
                <div className="flex items-start gap-3">
                    <div className="ui-icon-circle shrink-0"><Cloud size={20} /></div>
                    <div className="flex-1 flex flex-col gap-1">
                        <span className="menu-label">微信雲端助手</span>
                        <span className="menu-desc !mt-0">
                            部署到你自己的 Supabase，無需電腦常開，雲端每 10 秒自動回覆。
                        </span>
                    </div>
                </div>

                <div className="flex flex-col gap-3 mt-4">
                    <div className="flex items-center gap-3">
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${weixinCloudDeployed ? "bg-green-500" : "bg-black/20"}`} />
                        <span className="menu-label flex-1">{weixinCloudDeployed ? "已部署" : "未部署"}</span>
                        <button
                            type="button"
                            className="ui-btn ui-btn-small ui-btn-outline shrink-0 whitespace-nowrap"
                            onClick={() => onOpenCloudServices?.()}
                        >
                            <CloudUpload size={14} /> {weixinCloudDeployed ? "重新部署" : "去部署"}
                        </button>
                    </div>

                    <div className="flex items-center gap-3">
                        <div className="flex-1 flex flex-col">
                            <span className="menu-label">雲端輪詢</span>
                            <span className="menu-desc !mt-0">開著才會自動回覆；關掉零配額消耗</span>
                        </div>
                        {cloudAssistantBusy === "enable" || cloudAssistantBusy === "disable"
                            ? <Loader2 size={18} className="animate-spin shrink-0" />
                            : (
                                <Toggle
                                    checked={cloudScheduledOn}
                                    onChange={v => void handleSetCloudSchedule(v)}
                                    disabled={!cloudSupabaseReady || Boolean(cloudAssistantBusy)}
                                />
                            )}
                    </div>

                    <button
                        type="button"
                        className="ui-btn ui-btn-outline w-full"
                        disabled={!cloudSupabaseReady || Boolean(cloudAssistantBusy)}
                        onClick={() => void handleTestCloudAssistant()}
                    >
                        {cloudAssistantBusy === "test"
                            ? <><Loader2 size={15} className="animate-spin" /> 測試中…</>
                            : <><PlayCircle size={15} /> 雲端測試一次</>}
                    </button>

                    {/* 雲端心跳狀態行 */}
                    <div className="flex items-center gap-2">
                        <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                                cloudHeartbeat?.lastError
                                    ? "bg-red-500"
                                    : cloudHeartbeat?.lastRunAt && Date.now() - new Date(cloudHeartbeat.lastRunAt).getTime() < 60_000
                                        ? "bg-green-500"
                                        : "bg-black/20"
                            }`}
                        />
                        <span className="menu-desc !mt-0 flex-1">
                            {cloudHeartbeat?.lastRunAt
                                ? `雲端最近輪詢：${formatCloudSyncTime(cloudHeartbeat.lastRunAt)}${cloudHeartbeat.lastError ? `（錯誤：${cloudHeartbeat.lastError}）` : ""}`
                                : cloudHeartbeatCheckedAt
                                    ? "未讀到雲端心跳"
                                    : "雲端心跳：尚未檢查"}
                        </span>
                        <button
                            type="button"
                            className="ui-link-btn shrink-0"
                            data-variant="muted"
                            disabled={!cloudSupabaseReady || Boolean(cloudAssistantBusy)}
                            onClick={() => void handleRefreshCloudHeartbeat()}
                            title="重新整理雲端心跳"
                        >
                            {cloudAssistantBusy === "heartbeat" ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                        </button>
                    </div>

                    {cloudAssistantNotice && (
                        <Alert variant={cloudAssistantNotice.ok ? "success" : "danger"}>{cloudAssistantNotice.text}</Alert>
                    )}

                    <button
                        type="button"
                        className="flex h-11 w-full items-center justify-between rounded-[14px] border border-black/10 bg-black/[0.035] px-3 text-left text-[length:var(--type-help)] text-[var(--c-text)] transition-colors hover:bg-black/[0.055] active:scale-[0.99] focus:outline-none"
                        onClick={() => setShowCloudAssistantNotes(v => !v)}
                        aria-expanded={showCloudAssistantNotes}
                    >
                        <span>{showCloudAssistantNotes ? "收起使用說明" : "展開使用說明"}</span>
                        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/80 shadow-sm">
                            <ChevronDown
                                size={17}
                                className={`transition-transform ${showCloudAssistantNotes ? "rotate-180" : ""}`}
                            />
                        </span>
                    </button>
                    {showCloudAssistantNotes && (
                        <div className="flex flex-col gap-2 rounded-[18px] bg-black/[0.03] p-3">
                            <span className="menu-desc !mt-0">· 冷啟動：剛部署或停用較久後重新開啟時，微信側要幾分鐘才把 Bot 恢復為線上，期間回覆慢、可能顯示「暫無法連線」；停用期間收到的訊息不會補發。讓定時任務一直跑著就不會再遇到。</span>
                            <span className="menu-desc !mt-0">· 與本機助手共用同一套邏輯和防重複鎖，可同時開啟互為備份。</span>
                            <span className="menu-desc !mt-0">· 對方發來的圖片：在 API 設定開啟「影像識別」後角色可以看到並回應（遵循聊天資訊頁的傳入圖片數），圖片也會同步回小手機顯示；語音和檔案暫以文字佔位提示。</span>
                            <span className="menu-desc !mt-0">· 角色發出的媒體：支援生圖照片（遵循小手機「影像生成」設定）、表情包與語音（遵循語音設定），與本機助手一致。</span>
                            <span className="menu-desc !mt-0">· 微信 token 過期後仍需回到小手機重新掃碼。</span>
                            <span className="menu-desc !mt-0">· 角色、API、預設等變更後，記得重新同步執行包。</span>
                            <span className="menu-desc !mt-0">· 停用：關掉上方「雲端輪詢」開關即可，停用後零配額消耗。</span>
                        </div>
                    )}
                </div>
            </div>
            </section>

            {/* Bot 列表 */}
            {bots.length > 0 && (
                <div className="flex flex-col gap-2">
                    {bots.map(bot => {
                        const char = characters.find(c => c.id === bot.characterId);
                        const status = getWeixinBotStatus(bot.id);
                        return (
                            <div key={bot.id} className="ui-group-card !flex-row !items-center">
                                <div className="flex-1 flex flex-col gap-1">
                                    <div className="flex items-center gap-[6px]">
                                        {statusDot(bot.id)}
                                        <span className="menu-label">{char?.name ?? bot.nickname ?? bot.characterId}</span>
                                    </div>
                                    <span className={`menu-desc !mt-0 ${status.status === "running" ? "text-green-500" : status.status === "error" ? "text-red-500" : ""}`}>
                                        {statusLabel(bot.id)}
                                    </span>
                                </div>
                                <div className="flex items-center gap-3 shrink-0">
                                    <button
                                        className="ui-link-btn"
                                        data-variant="muted"
                                        onClick={() => void handleSyncRuntime(bot.id)}
                                        disabled={!cloudSupabaseReady || Boolean(cloudSyncingId)}
                                        title="同步本機助手執行包"
                                    >
                                        {cloudSyncingId === bot.id ? <Loader2 size={17} strokeWidth={1.6} className="animate-spin" /> : <CloudUpload size={17} strokeWidth={1.6} />}
                                    </button>
                                    <RowMenu title={char?.name ?? bot.nickname ?? "這個 Bot"} items={[{ label: "刪除 Bot", icon: Trash2, run: () => setConfirmDeleteId(bot.id) }]} />
                                    <Toggle checked={bot.enabled} onChange={v => handleToggle(bot.id, v)} />
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* 空狀態 */}
            {bots.length === 0 && !addStep && (
                <div className="ui-empty mt-2">
                    <div className="ui-icon-circle"><MessageSquare size={24} /></div>
                    <span className="menu-label">還沒有微信 Bot</span>
                    <span className="menu-desc max-w-[240px]">透過 iLink 協議，讓 AI 角色用實際的微信帳號回覆。</span>
                    <button className="ui-btn ui-btn-primary" onClick={() => { setAddStep("select-character"); setAddError(""); }}>
                        <Plus size={16} /> 新增 Bot
                    </button>
                </div>
            )}

            {/* 新增彈窗 */}
            {addStep && (
                <ContentDialog
                    title={addStep === "done" ? "新增成功" : "新增微信 Bot"}
                    confirmLabel={addStep === "select-character" ? "掃碼登入" : addStep === "done" ? "完成" : ""}
                    cancelLabel={addStep === "done" ? "" : "取消"}
                    onConfirm={() => {
                        if (addStep === "select-character") startQrLogin();
                        else cancelAdd();
                    }}
                    onCancel={cancelAdd}
                >
                    {addStep === "select-character" && (
                        <div className="flex flex-col gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">選擇角色</label>
                                <Select value={newCharacterId} onChange={e => setNewCharacterId(e.target.value)}>
                                    <option value="">請選擇…</option>
                                    {availableCharacters.map(c => (<option key={c.id} value={c.id}>{c.name}</option>))}
                                </Select>
                            </div>
                            {addError && <Alert variant="danger">{addError}</Alert>}
                        </div>
                    )}
                    {addStep === "scanning" && (
                        <div className="flex flex-col items-center gap-3">
                            <span className="menu-label">{characters.find(c => c.id === newCharacterId)?.name}</span>
                            <div className="w-48 h-48 rounded-lg bg-white flex items-center justify-center overflow-hidden">
                                {qrImgUrl ? (
                                    <img src={qrImgUrl} alt="微信登入 QR Code" className="w-full h-full object-contain" />
                                ) : (
                                    <Loader2 size={28} className="animate-spin opacity-30" />
                                )}
                            </div>
                            <span className={`menu-desc !mt-0 ${qrStatus === "scaned" ? "text-amber-500" : ""}`}>
                                {qrStatusText[qrStatus] ?? "等待中…"}
                            </span>
                            {qrStatus === "expired" && (
                                <button className="ui-btn" onClick={startQrLogin}>
                                    <RefreshCw size={12} /> 重新整理 QR Code 
                                </button>
                            )}
                        </div>
                    )}
                    {addStep === "done" && (
                        <div className="flex flex-col items-center gap-2">
                            <span className="menu-label text-green-500">登入成功！</span>
                            <span className="menu-desc">{characters.find(c => c.id === newCharacterId)?.name} 的微信 Bot 已啟用</span>
                            {noReplyReason && <span className="menu-desc">{noReplyReason}</span>}
                        </div>
                    )}
                </ContentDialog>
            )}

            {confirmDeleteId && (
                <ConfirmDialog
                    title="確認刪除？"
                    message="刪除此 Bot 設定？聊天記錄不會刪除。"
                    confirmLabel="確認刪除"
                    icon={AlertCircle}
                    variant="danger"
                    onConfirm={() => { handleDelete(confirmDeleteId); setConfirmDeleteId(null); }}
                    onCancel={() => setConfirmDeleteId(null)}
                />
            )}
        </div>
    );
}
