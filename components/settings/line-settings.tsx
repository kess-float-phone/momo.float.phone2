"use client";

import { useState, useEffect, type ChangeEvent } from "react";
import { Plus, Trash2, Wifi, WifiOff, AlertCircle, MessageSquare, Loader2, RefreshCw, Copy, Check } from "lucide-react";
import {
    loadLineBots,
    addExclusiveLineBot,
    updateLineBot,
    removeLineBot,
    loadLineServerConfig,
    type LineBotConfig,
    type LineServerConfigSnapshot,
} from "@/lib/line-storage";
import { getLineBotStatus } from "@/lib/use-line-bridge";
import { fetchLineServerConfig, saveLineWhitelistRemote, resetLineOwnerRemote } from "@/lib/line-bridge";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { Toggle, Select } from "@/components/ui/form";
import { ConfirmDialog, ContentDialog } from "@/components/ui/modal";
import { Alert } from "@/components/ui/feedback";

type ServerStatus = {
    configured: { secret: boolean; token: boolean; supabase: boolean };
    queuePending: number | null;
    ownerLocked: boolean;
} | null;

const inputCls = "ui-input";

export function LineSettings() {
    const [bots, setBots] = useState<LineBotConfig[]>([]);
    const [characters, setCharacters] = useState<Character[]>([]);
    const [statusRefreshing, setStatusRefreshing] = useState(false);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [confirmResetOwner, setConfirmResetOwner] = useState(false);
    const [serverStatus, setServerStatus] = useState<ServerStatus>(null);
    const [serverConfig, setServerConfig] = useState<LineServerConfigSnapshot | null>(null);
    const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    // 新增流程
    const [addOpen, setAddOpen] = useState(false);
    const [newCharacterId, setNewCharacterId] = useState("");
    const [newToken, setNewToken] = useState("");
    const [addError, setAddError] = useState("");

    // 白名單編輯（每行一個 userId）
    const [whitelistDraft, setWhitelistDraft] = useState("");

    const webhookUrl = typeof window !== "undefined" ? `${window.location.origin}/api/line` : "/api/line";

    const refresh = () => {
        setBots(loadLineBots());
    };

    const refreshServer = async () => {
        try {
            const res = await fetch("/api/line?action=status");
            if (res.ok) {
                const data = await res.json() as ServerStatus;
                setServerStatus(data);
            }
        } catch { /* ignore */ }
        const active = loadLineBots().find(b => b.enabled && b.channelAccessToken.trim());
        if (active) {
            const cfg = await fetchLineServerConfig(active.channelAccessToken);
            if (cfg) {
                setServerConfig({ ...cfg, updatedAt: new Date().toISOString() });
                if (whitelistDraft === "") setWhitelistDraft(cfg.whitelist.join("\n"));
            }
        } else {
            const snap = loadLineServerConfig();
            if (snap) {
                setServerConfig(snap);
                if (whitelistDraft === "") setWhitelistDraft(snap.whitelist.join("\n"));
            }
        }
    };

    useEffect(() => {
        setBots(loadLineBots());
        setCharacters(loadCharacters());
        setServerConfig(loadLineServerConfig());
        void refreshServer();
        const handler = () => refresh();
        window.addEventListener("line-status-changed", handler);
        window.addEventListener("line-config-changed", handler);
        return () => {
            window.removeEventListener("line-status-changed", handler);
            window.removeEventListener("line-config-changed", handler);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const notifyChange = () => {
        window.dispatchEvent(new CustomEvent("line-config-changed"));
    };

    const openAdd = () => {
        const list = loadCharacters();
        const def = list.find(c => c.name === "夏以晝") || list[0];
        setNewCharacterId(def?.id || "");
        setNewToken("");
        setAddError("");
        setAddOpen(true);
    };

    const handleAdd = () => {
        if (!newCharacterId) { setAddError("請先選擇角色。"); return; }
        if (!newToken.trim()) { setAddError("請貼上 channel access token（LINE Developers Console → Messaging API 分頁簽發的 long-lived token）。"); return; }
        // 新增即停用舊 Bot（一台小手機只留一個啟用的 LINE Bot）。
        addExclusiveLineBot({
            characterId: newCharacterId,
            channelAccessToken: newToken.trim(),
            enabled: true,
            nickname: characters.find(c => c.id === newCharacterId)?.name,
        });
        setAddOpen(false);
        setNewToken("");
        refresh();
        notifyChange();
        setNotice({ ok: true, text: "LINE Bot 已新增並啟用（舊的 Bot 已自動停用）。記得先在 Vercel 環境變數放 LINE_CHANNEL_SECRET，並在 LINE Developers 把 webhook 設成下面的網址。" });
    };

    const handleToggle = (id: string, v: boolean) => {
        // 一台小手機只留一個啟用的 Bot：打開這個就關掉其他。
        if (v) {
            for (const b of loadLineBots()) {
                if (b.id !== id && b.enabled) updateLineBot(b.id, { enabled: false });
            }
        }
        updateLineBot(id, { enabled: v });
        refresh();
        notifyChange();
    };

    const handleDelete = (id: string) => {
        removeLineBot(id);
        refresh();
        notifyChange();
    };

    const handleSaveWhitelist = async () => {
        const active = loadLineBots().find(b => b.enabled && b.channelAccessToken.trim());
        if (!active) { setNotice({ ok: false, text: "請先新增並啟用 LINE Bot。" }); return; }
        const list = whitelistDraft.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
        setBusy("whitelist");
        setNotice(null);
        try {
            const ok = await saveLineWhitelistRemote(active.channelAccessToken, list);
            if (!ok) throw new Error("儲存失敗，請檢查 Vercel 環境變數與 Supabase 是否設定好。");
            setNotice({ ok: true, text: "白名單已儲存。" });
            await refreshServer();
        } catch (err) {
            setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
        } finally {
            setBusy(null);
        }
    };

    const handleResetOwner = async () => {
        const active = loadLineBots().find(b => b.enabled && b.channelAccessToken.trim());
        if (!active) { setNotice({ ok: false, text: "請先新增並啟用 LINE Bot。" }); return; }
        setBusy("reset-owner");
        setNotice(null);
        try {
            const ok = await resetLineOwnerRemote(active.channelAccessToken);
            if (!ok) throw new Error("重設失敗，請檢查 Vercel 環境變數與 Supabase 是否設定好。");
            setNotice({ ok: true, text: "擁有者已清除，下一位傳訊的人會重新鎖定為擁有者。" });
            setConfirmResetOwner(false);
            await refreshServer();
        } catch (err) {
            setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
        } finally {
            setBusy(null);
        }
    };

    const copyWebhook = async () => {
        try {
            await navigator.clipboard.writeText(webhookUrl);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch { /* ignore */ }
    };

    const statusIcon = (id: string) => {
        const s = getLineBotStatus(id);
        if (s.status === "running") return <Wifi size={14} className="text-green-500" />;
        if (s.status === "error") return <AlertCircle size={14} className="text-red-500" />;
        return <WifiOff size={14} className="text-[var(--c-icon)]" />;
    };

    const statusText = (id: string) => {
        const s = getLineBotStatus(id);
        if (s.status === "running") return "輪詢中";
        if (s.status === "error") return s.message || "錯誤";
        return "已停止";
    };

    const flag = (on: boolean, label: string) => (
        <span className="menu-desc !mt-0">
            {on ? "✓" : "✗"} {label}
        </span>
    );

    return (
        <div>
            <p className="settings-menu-section-title">LINE Bot</p>
            <div className="menu-desc !mt-0" style={{ marginBottom: 12 }}>
                用 LINE 官方 Messaging API 讓 AI 角色以 LINE Bot 身份回覆訊息。
                一台小手機一個 Bot、吃同一台手機的記憶；別人部署是別人獨立的 Bot，互不相通。
                只有擁有者（白名單）能用。
            </div>

            {notice && (
                <div style={{ marginBottom: 12 }}>
                    <Alert variant={notice.ok ? "success" : "danger"}>{notice.text}</Alert>
                </div>
            )}

            {/* 伺服器狀態 */}
            <div className="settings-paper" style={{ marginBottom: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className="menu-label font-medium">伺服器狀態</span>
                    <button
                        type="button"
                        onClick={async () => {
                            if (statusRefreshing) return;
                            setStatusRefreshing(true);
                            // 狀態沒變時至少轉一下，才看得出有按到
                            try {
                                await Promise.all([refreshServer(), new Promise(resolve => setTimeout(resolve, 600))]);
                            } finally {
                                setStatusRefreshing(false);
                            }
                        }}
                        aria-label="重新整理狀態"
                        aria-busy={statusRefreshing}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center"
                        style={{ background: "none", border: "none", cursor: "pointer", color: "inherit" }}
                    >
                        <RefreshCw size={14} className={statusRefreshing ? "animate-spin" : undefined} />
                    </button>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
                    <span className="menu-desc !mt-0" style={{ wordBreak: "break-all", flex: 1 }}>{webhookUrl}</span>
                    <button type="button" onClick={() => void copyWebhook()} aria-label="複製 webhook 網址" style={{ background: "none", border: "none", cursor: "pointer", color: "inherit", display: "flex", alignItems: "center", gap: 4 }}>
                        {copied ? <Check size={14} /> : <Copy size={14} />}
                        <span className="menu-desc !mt-0">{copied ? "已複製" : "複製"}</span>
                    </button>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 2, marginTop: 6 }}>
                    {flag(!!serverStatus?.configured.secret, "Channel secret（Vercel 環境變數）")}
                    {flag(!!serverStatus?.configured.token, "Channel access token（Vercel 環境變數，後備）")}
                    {flag(!!serverStatus?.configured.supabase, "Supabase（佇列與擁有者儲存）")}
                    <span className="menu-desc !mt-0">
                        佇列待回覆：{serverStatus?.queuePending ?? "—"} 則
                        {serverStatus?.ownerLocked ? " · 擁有者已鎖定" : " · 擁有者尚未鎖定"}
                    </span>
                </div>
                <span className="menu-desc !mt-0">webhook 要先在 LINE Developers 設好並按 Verify 通過，上面三項才會全打勾。</span>
            </div>

            {/* 擁有者與白名單 */}
            <div className="settings-paper" style={{ marginBottom: 16 }}>
                <span className="menu-label font-medium">擁有者與白名單</span>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
                    <span className="menu-desc !mt-0">
                        擁有者：{serverConfig?.ownerUserId ? <code>{serverConfig.ownerUserId}</code> : "尚未鎖定（第一位傳訊的人會自動鎖定）"}
                    </span>
                    <span className="menu-desc !mt-0">
                        只有擁有者與下面白名單裡的 userId 能讓 Bot 回覆，其他人傳訊一律靜默忽略、不回覆。
                    </span>
                    <label className="menu-desc ml-1">白名單（每行一個 LINE userId，擁有者本人不用填）</label>
                    <textarea
                        className="ui-textarea"
                        rows={3}
                        value={whitelistDraft}
                        onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setWhitelistDraft(e.target.value)}
                        placeholder={"Uxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}
                    />
                    <div style={{ display: "flex", gap: 8 }}>
                        <button
                            type="button"
                            className="ui-btn ui-btn-outline"
                            disabled={busy === "whitelist"}
                            onClick={() => void handleSaveWhitelist()}
                        >
                            {busy === "whitelist" ? <Loader2 size={14} className="animate-spin" /> : null} 儲存白名單
                        </button>
                        <button
                            type="button"
                            className="ui-btn ui-btn-ghost"
                            disabled={busy === "reset-owner"}
                            onClick={() => setConfirmResetOwner(true)}
                        >
                            重新鎖定擁有者
                        </button>
                    </div>
                    <span className="menu-desc !mt-0">不知道自己的 userId？先加 Bot 好友傳一句話，擁有者鎖定後上面就會顯示你的 userId。</span>
                </div>
            </div>

            {/* Bot 列表 */}
            {bots.length === 0 ? (
                <div className="settings-paper" style={{ marginBottom: 16 }}>
                    <span className="menu-label font-semibold">還沒有 LINE Bot</span>
                    <span className="menu-desc max-w-[240px]">透過 LINE 官方 Messaging API，讓 AI 角色以 LINE Bot 身份回覆訊息。</span>
                    <div style={{ marginTop: 10 }}>
                        <button type="button" className="ui-btn ui-btn-primary" onClick={openAdd}>
                            <Plus size={16} /> 新增 Bot
                        </button>
                    </div>
                </div>
            ) : (
                <div className="settings-paper" style={{ marginBottom: 16 }}>
                    {bots.map(bot => {
                        const char = characters.find(c => c.id === bot.characterId);
                        const status = getLineBotStatus(bot.id);
                        return (
                            <div key={bot.id} className="menu-row" style={{ display: "flex", alignItems: "center", gap: 10 }}>
                                <MessageSquare size={18} />
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <span className="menu-label">{char?.name ?? bot.nickname ?? bot.characterId}</span>
                                    <span className={`menu-desc !mt-0 ${status.status === "running" ? "text-green-500" : status.status === "error" ? "text-red-500" : ""}`}>
                                        {statusText(bot.id)}{status.message ? `：${status.message}` : ""}
                                    </span>
                                </div>
                                {statusIcon(bot.id)}
                                <Toggle checked={bot.enabled} onChange={v => handleToggle(bot.id, v)} />
                                <button type="button" aria-label="刪除 Bot" onClick={() => setConfirmDeleteId(bot.id)} style={{ background: "none", border: "none", cursor: "pointer", color: "inherit" }}>
                                    <Trash2 size={16} />
                                </button>
                            </div>
                        );
                    })}
                    <div style={{ marginTop: 10 }}>
                        <button type="button" className="ui-btn ui-btn-outline" onClick={openAdd}>
                            <Plus size={16} /> 新增 Bot
                        </button>
                    </div>
                </div>
            )}

            {/* 注意事項 */}
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span className="menu-desc !mt-0">· 手機 App 開著時才會回覆；關掉後訊息會排進佇列，下次開 App 再回（replyToken 只有 1 分鐘，晚回的改走 Push，會吃每月免費 200 則額度）。</span>
                <span className="menu-desc !mt-0">· LINE 對話與手機裡同一角色的聊天共用同一份記憶；在 LINE 上他記得手機裡的事，反過來也一樣。</span>
                <span className="menu-desc !mt-0">· v1 只回文字；他發的圖片／語音在 LINE 上會變成文字描述，圖片本體在手機聊天記錄裡看得到。</span>
                <span className="menu-desc !mt-0">· 這是 Bot 帳號，不是登入你的個人 LINE；看不到你的 LINE 聊天記錄，也不能用你的身份發訊息。</span>
            </div>

            {/* 新增彈窗 */}
            {addOpen && (
                <ContentDialog
                    title="新增 LINE Bot"
                    confirmLabel="新增並啟用"
                    cancelLabel="取消"
                    onConfirm={handleAdd}
                    onCancel={() => setAddOpen(false)}
                >
                    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                        <div>
                            <label className="menu-desc ml-1">選擇角色</label>
                            <Select value={newCharacterId} onChange={e => setNewCharacterId(e.target.value)}>
                                <option value="">請選擇…</option>
                                {characters.map(c => (<option key={c.id} value={c.id}>{c.name}</option>))}
                            </Select>
                        </div>
                        <div>
                            <label className="menu-desc ml-1">Channel access token（long-lived）</label>
                            <input
                                type="password"
                                className={inputCls}
                                value={newToken}
                                onChange={(e: ChangeEvent<HTMLInputElement>) => setNewToken(e.target.value)}
                                placeholder="貼上 LINE Developers Console 簽發的 token"
                                autoComplete="off"
                            />
                            <span className="menu-desc !mt-0">在 LINE Developers Console → 你的 channel → Messaging API 分頁 → Channel access token → Issue（選 long-lived）。不要貼 channel secret。</span>
                        </div>
                        {addError && <Alert variant="danger">{addError}</Alert>}
                    </div>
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

            {confirmResetOwner && (
                <ConfirmDialog
                    title="重新鎖定擁有者？"
                    message="清除後，下一位傳訊的人會重新鎖定為擁有者。請確認是你本人先傳訊。"
                    confirmLabel="確認清除"
                    icon={AlertCircle}
                    variant="danger"
                    onConfirm={() => void handleResetOwner()}
                    onCancel={() => setConfirmResetOwner(false)}
                />
            )}
        </div>
    );
}
