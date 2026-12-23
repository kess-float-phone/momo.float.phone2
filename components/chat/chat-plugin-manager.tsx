"use client";

// 聊天外掛管理頁：安裝（貼上/選檔案）/ 啟停 / 設定 / 解除安裝 / 錯誤日誌 / 安全模式。
// 入口：聊天設定 →「擴充套件外掛」。UI 使用 app 統一的 page-menu / menu-group / menu-item 設計語言。
// 方案 B（無沙箱直接執行）：安裝非官方來源外掛前給一次明確的風險確認。

import { useVisibleInterval } from "@/lib/use-visible-timer";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, ChevronUp, FileText, Puzzle, ScrollText, Settings2, Download } from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { Toggle } from "@/components/ui/form";
import type { ChatPluginSettingField, InstalledChatPlugin } from "@/lib/chat-plugin-types";
import {
    CHAT_PLUGINS_CHANGED_EVENT,
    CHAT_PLUGIN_ERROR_EVENT,
    clearChatPluginErrors,
    loadChatPluginErrors,
    loadChatPlugins,
    setChatPluginEnabled,
    uninstallChatPlugin,
    updateChatPluginSettings,
} from "@/lib/chat-plugin-storage";
import { installChatPluginFromCode } from "@/lib/chat-plugin-loader";
import { getChatPluginRuntime, isChatPluginSafeMode, setChatPluginSafeMode } from "@/lib/chat-plugin-runtime";
import { ChatPluginSlot } from "@/components/chat/chat-plugin-slot";
import { CHAT_PLUGIN_FULL_DOC } from "@/lib/chat-plugin-docs";

const INSTALL_WARNING = "外掛將與應用本身擁有相同的能力（包括訪問你的 API 配置與全部聊天資料）。只安裝你信任來源的外掛。確認安裝嗎？";

function iconWrap(color: string) {
    return { background: `color-mix(in srgb, ${color} 15%, transparent)`, color } as const;
}

export function ChatPluginManager({ onBack }: { onBack: () => void }) {
    const [plugins, setPlugins] = useState<InstalledChatPlugin[]>(() => loadChatPlugins());
    const [errors, setErrors] = useState(() => loadChatPluginErrors());
    const [safeMode, setSafeMode] = useState(() => isChatPluginSafeMode());
    const [showGuide, setShowGuide] = useState(false);
    const [showErrors, setShowErrors] = useState(false);
    const [installing, setInstalling] = useState(false);
    const [hint, setHint] = useState<{ ok: boolean; text: string } | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [updateHint, setUpdateHint] = useState<{ id: string; ok: boolean; text: string } | null>(null);
    const [updating, setUpdating] = useState(false);
    /** 隱藏檔案選擇框當前服務的目標："import"（匯入面板）或某個外掛 id（更新） */
    const fileTargetRef = useRef<string>("import");
    const [settingsOpenId, setSettingsOpenId] = useState<string | null>(null);
    const [docCopied, setDocCopied] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [runtimeState, setRuntimeState] = useState<{ started: boolean; activeIds: string[] }>({ started: false, activeIds: [] });

    useEffect(() => {
        const sync = () => {
            const runtime = getChatPluginRuntime();
            setRuntimeState({ started: runtime.isStarted(), activeIds: runtime.activePluginIds() });
        };
        sync();
    }, []);
    useVisibleInterval(() => {
        const runtime = getChatPluginRuntime();
        setRuntimeState({ started: runtime.isStarted(), activeIds: runtime.activePluginIds() });
    }, 1000);

    useEffect(() => {
        const refresh = () => setPlugins(loadChatPlugins());
        const refreshErrors = () => setErrors(loadChatPluginErrors());
        window.addEventListener(CHAT_PLUGINS_CHANGED_EVENT, refresh);
        window.addEventListener(CHAT_PLUGIN_ERROR_EVENT, refreshErrors);
        return () => {
            window.removeEventListener(CHAT_PLUGINS_CHANGED_EVENT, refresh);
            window.removeEventListener(CHAT_PLUGIN_ERROR_EVENT, refreshErrors);
        };
    }, []);

    const handleCopyDoc = async () => {
        try {
            await navigator.clipboard.writeText(CHAT_PLUGIN_FULL_DOC);
            setDocCopied(true);
            setTimeout(() => setDocCopied(false), 2000);
        } catch {
            setDocCopied(false);
        }
    };

    const handleInstall = async (code: string) => {
        if (!window.confirm(INSTALL_WARNING)) return;
        setInstalling(true);
        try {
            const result = await installChatPluginFromCode(code);
            if (result.ok) {
                const vers = result.upgraded && result.fromVersion && result.toVersion && result.fromVersion !== result.toVersion
                    ? ` v${result.fromVersion} → v${result.toVersion}`
                    : "";
                setHint({
                    ok: true,
                    text: result.upgraded
                        ? `已升級「${result.name}」${vers}，配置與資料已保留`
                        : `已安裝「${result.name}」`,
                });
            } else {
                setHint({ ok: false, text: result.error || "安裝失敗" });
            }
        } finally {
            setInstalling(false);
        }
    };

    const handlePickFile = (target: string = "import") => {
        fileTargetRef.current = target;
        fileInputRef.current?.click();
    };

    // 檔案選擇器不設 accept：iOS 把從其他 App 存進「檔案」的 .js（或沒有副檔名的檔）標成一般資料，
    // 設了 accept 會反灰選不了。改成選了再檢查：太大或看起來不是文字就擋，其餘交給安裝時的原始碼驗證。
    const handleFileChosen = async (file: File | undefined) => {
        if (!file) return;
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (file.size > 5 * 1024 * 1024) {
            window.alert("檔案太大（超過 5MB），不像是美化外掛，請確認選對檔案。");
            return;
        }
        const text = await file.text();
        if (!text.trim() || text.includes("\u0000")) {
            window.alert("這個檔案不是文字檔，請選外掛的 .js 檔。");
            return;
        }
        if (fileTargetRef.current === "import") await handleInstall(text);
        else await handleUpdate(fileTargetRef.current, text);
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    /** 就地更新：同 id 覆蓋安裝（配置與資料保留），並校驗原始碼 id 與本外掛一致 */
    const handleUpdate = async (id: string, code: string) => {
        if (!code.trim()) return;
        if (!window.confirm(INSTALL_WARNING)) return;
        setUpdating(true);
        try {
            const result = await installChatPluginFromCode(code, { expectedId: id });
            if (result.ok) {
                const vers = result.fromVersion && result.toVersion && result.fromVersion !== result.toVersion
                    ? ` v${result.fromVersion} → v${result.toVersion}`
                    : "";
                setUpdateHint({ id, ok: true, text: `已更新${vers}，配置與資料已保留` });
                window.setTimeout(() => setUpdateHint(cur => (cur?.id === id && cur.ok ? null : cur)), 5000);
            } else {
                setUpdateHint({ id, ok: false, text: result.error || "更新失敗" });
            }
        } finally {
            setUpdating(false);
        }
    };

    const handleDelete = (id: string) => {
        if (confirmDeleteId !== id) {
            setConfirmDeleteId(id);
            return;
        }
        uninstallChatPlugin(id);
        setConfirmDeleteId(null);
    };

    const pluginErrors = (pluginId: string) => errors.filter(e => e.pluginId === pluginId && e.level === "error").length;
    const statusText = safeMode
        ? "安全模式 · 外掛全部未載入"
        : runtimeState.started
            ? `執行時已啟動 · ${runtimeState.activeIds.length} 個外掛執行中`
            : "執行時啟動中…";
    const statusColor = safeMode ? "#f59e0b" : runtimeState.started ? "var(--c-success)" : "var(--c-icon)";

    return (
        <PageShell title="擴充套件外掛" onBack={onBack} className="absolute inset-0 z-[100]">
            <div className="page-menu" style={{ paddingBottom: 40 }}>

                {/* 安全模式 */}
                {safeMode && (
                    <div className="menu-group">
                        <div className="menu-item" style={{ cursor: "default" }}>
                            <div className="menu-icon" style={iconWrap("#f59e0b")}>
                                <AlertTriangle size={17} strokeWidth={1.8} />
                            </div>
                            <div className="menu-label-group">
                                <span className="menu-label">安全模式已開啟</span>
                                <span className="menu-desc">所有外掛已跳過載入。先停用有問題的外掛，再退出安全模式。</span>
                            </div>
                        </div>
                        <button
                            className="menu-item"
                            onClick={() => { setChatPluginSafeMode(false); setSafeMode(false); setHint({ ok: true, text: "已退出安全模式，重新整理頁面後外掛恢復載入" }); }}
                        >
                            <div className="menu-label-group"><span className="menu-label" style={{ color: "#f59e0b" }}>退出安全模式（重新整理後生效）</span></div>
                            <div className="menu-right"><ChevronRight size={16} /></div>
                        </button>
                    </div>
                )}

                {/* 已安裝外掛 */}
                <div>
                    <div className="settings-menu-section-title">已安裝外掛</div>
                    <span className="menu-desc" style={{ margin: "6px 8px 12px", display: "flex", alignItems: "center", gap: 6 }}>
                        <span style={{ width: 7, height: 7, borderRadius: 999, background: statusColor, flex: "0 0 auto" }} />
                        {statusText}
                    </span>

                    {plugins.length === 0 ? (
                        <div className="menu-group">
                            <div className="ui-empty">
                                <Puzzle size={30} strokeWidth={1.2} />
                                <div>
                                    <div style={{ color: "var(--c-text-title)" }}>還沒有安裝外掛</div>
                                    <div style={{ marginTop: 4, opacity: 0.8 }}>外掛可以攔截聊天管線、注入提示詞、自由渲染介面——玩法由你創造</div>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                            {plugins.map(p => {
                                const errorCount = pluginErrors(p.manifest.id);
                                const hasSettings = (p.manifest.settings?.length ?? 0) > 0;
                                const settingsOpen = settingsOpenId === p.manifest.id;
                                const running = p.enabled && !safeMode && runtimeState.activeIds.includes(p.manifest.id);
                                const notRunning = p.enabled && !safeMode && !running;
                                return (
                                    <div className="menu-group" key={p.manifest.id}>
                                        {/* 頭部 */}
                                        <div className="menu-item" style={{ cursor: "default", alignItems: "flex-start" }}>
                                            <div className="menu-icon" style={iconWrap("#8b5cf6")}>
                                                <Puzzle size={17} strokeWidth={1.6} />
                                            </div>
                                            <div className="menu-label-group">
                                                <span className="menu-label" style={{ fontWeight: 600 }}>
                                                    {p.manifest.name}
                                                    {p.manifest.version && <span style={{ opacity: 0.5, fontWeight: 400, marginLeft: 6 }}>v{p.manifest.version}</span>}
                                                    {p.manifest.author && <span style={{ opacity: 0.5, fontWeight: 400, marginLeft: 6 }}>{p.manifest.author}</span>}
                                                    {notRunning && <span style={{ color: "var(--c-danger)", fontWeight: 400, marginLeft: 6 }}>未執行</span>}
                                                </span>
                                                {p.manifest.description && <span className="menu-desc">{p.manifest.description}</span>}
                                                {p.manifest.id === "keep-keyboard-open" && (
                                                    <span className="menu-desc">Float 已內建「送出後鍵盤不收起」，這個外掛可以解除安裝。</span>
                                                )}
                                                {!!p.manifest.permissions?.length && <span className="menu-desc" style={{ opacity: 0.6 }}>宣告用途：{p.manifest.permissions.join("、")}</span>}
                                            </div>
                                            <div className="menu-right" style={{ gap: 8 }}>
                                                {hasSettings && (
                                                    <button
                                                        className="ui-btn ui-btn-ghost"
                                                        style={{ padding: 6 }}
                                                        onClick={() => setSettingsOpenId(settingsOpen ? null : p.manifest.id)}
                                                        aria-label="外掛設定"
                                                    >
                                                        <Settings2 size={17} strokeWidth={1.6} />
                                                    </button>
                                                )}
                                                <Toggle checked={p.enabled} onChange={(v: boolean) => setChatPluginEnabled(p.manifest.id, v)} />
                                            </div>
                                        </div>

                                        {/* 靜態設定表單 */}
                                        {settingsOpen && hasSettings && (
                                            <div style={{ padding: "12px 16px", display: "flex", flexDirection: "column", gap: 14, borderTop: "1px solid color-mix(in srgb, var(--c-card-border) 20%, transparent)" }}>
                                                {p.manifest.settings!.map(field => (
                                                    <PluginSettingRow
                                                        key={`${field.key}:${String(p.settings?.[field.key] ?? "")}`}
                                                        field={field}
                                                        value={p.settings?.[field.key]}
                                                        onChange={(value) => updateChatPluginSettings(p.manifest.id, { [field.key]: value })}
                                                    />
                                                ))}
                                            </div>
                                        )}

                                        {/* 外掛自繪設定區（settings.section 坑位）——歸屬到本外掛卡片 */}
                                        <ChatPluginSlot
                                            name="settings.section"
                                            pluginId={p.manifest.id}
                                            className="chat-plugin-settings-section"
                                        />

                                        {/* 更新/解除安裝的行內提示 */}
                                        {updateHint?.id === p.manifest.id && (
                                            <div style={{ padding: "10px 16px 0" }}>
                                                <span className="menu-desc" style={{ color: updateHint.ok ? "var(--c-success)" : "var(--c-danger)" }}>{updateHint.text}</span>
                                            </div>
                                        )}
                                        {confirmDeleteId === p.manifest.id && (
                                            <div style={{ padding: "10px 16px 0" }}>
                                                <span className="menu-desc" style={{ color: "var(--c-danger)" }}>解除安裝將清除該外掛的配置與資料；只是升級請點「更新」，配置會保留</span>
                                            </div>
                                        )}

                                        {/* 底部：更新 + 解除安裝，雙按鈕撐滿一排。更新 = 直接選新版 .js 檔案 */}
                                        <div style={{ display: "flex", gap: 10, padding: "12px 16px 14px" }}>
                                            <button
                                                className="ui-btn ui-btn-outline"
                                                style={{ flex: 1, minHeight: 40, fontWeight: 600 }}
                                                disabled={updating}
                                                onClick={() => {
                                                    setConfirmDeleteId(null);
                                                    setUpdateHint(null);
                                                    handlePickFile(p.manifest.id);
                                                }}
                                            >
                                                {updating ? "更新中…" : "更新"}
                                            </button>
                                            <button
                                                className={`ui-btn ${confirmDeleteId === p.manifest.id ? "ui-btn-danger" : "ui-btn-outline"}`}
                                                style={{ flex: 1, minHeight: 40, fontWeight: 600, ...(confirmDeleteId === p.manifest.id ? {} : { color: "var(--c-danger)", borderColor: "color-mix(in srgb, var(--c-danger) 45%, transparent)" }) }}
                                                onClick={() => handleDelete(p.manifest.id)}
                                                onBlur={() => setConfirmDeleteId(null)}
                                            >
                                                {confirmDeleteId === p.manifest.id ? "確認解除安裝" : "解除安裝"}
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* 安裝 */}
                <div>
                    <div className="settings-menu-section-title">安裝外掛</div>
                    <div className="menu-group" style={{ marginTop: 10 }}>
                        <button className="menu-item" disabled={installing} onClick={() => { setHint(null); handlePickFile(); }}>
                            <div className="menu-icon" style={iconWrap("#38bdf8")}>
                                <Download size={17} strokeWidth={1.6} />
                            </div>
                            <div className="menu-label-group"><span className="menu-label">{installing ? "安裝中…" : "匯入外掛"}</span><span className="menu-desc">選擇 .js 外掛檔案</span></div>
                            <div className="menu-right"><ChevronRight size={16} /></div>
                        </button>
                        {hint && (
                            <div style={{ padding: "10px 16px 0" }}>
                                <span className="menu-desc" style={{ color: hint.ok ? "var(--c-success)" : "var(--c-danger)" }}>{hint.text}</span>
                            </div>
                        )}
                        <input ref={fileInputRef} type="file" className="hidden" onChange={e => { void handleFileChosen(e.target.files?.[0]); }} />
                    </div>
                </div>

                {/* 執行日誌 */}
                <div>
                    <div className="settings-menu-section-title">執行日誌</div>
                    <div className="menu-group" style={{ marginTop: 10 }}>
                        <button className="menu-item" onClick={() => setShowErrors(v => !v)}>
                            <div className="menu-icon" style={iconWrap("#94a3b8")}>
                                <ScrollText size={17} strokeWidth={1.6} />
                            </div>
                            <div className="menu-label-group"><span className="menu-label">執行日誌</span></div>
                            <div className="menu-right">
                                {errors.length > 0 && <span className="menu-desc mr-1">{errors.length} 條</span>}
                                {showErrors ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                            </div>
                        </button>
                        {showErrors && (
                            <div style={{ padding: "0 16px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
                                {errors.length === 0 ? (
                                    <span className="menu-desc">暫無日誌</span>
                                ) : (
                                    <>
                                        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 256, overflowY: "auto" }}>
                                            {[...errors].reverse().map((e, i) => (
                                                <div key={i} style={{ fontSize: 11, lineHeight: 1.5, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", color: e.level === "error" ? "var(--c-danger)" : "var(--c-text)", opacity: e.level === "error" ? 1 : 0.65 }}>
                                                    <span style={{ opacity: 0.6 }}>{e.at.slice(5, 19).replace("T", " ")}</span>
                                                    {" "}[{e.pluginId}] {e.where}: {e.message}
                                                </div>
                                            ))}
                                        </div>
                                        <button className="ui-btn ui-btn-ghost" style={{ alignSelf: "flex-start", padding: "6px 12px" }} onClick={() => clearChatPluginErrors()}>清空日誌</button>
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* 製作說明 */}
                <div>
                    <div className="settings-menu-section-title">製作說明</div>
                    <div className="menu-group" style={{ marginTop: 10 }}>
                        <button className="menu-item" onClick={() => setShowGuide(v => !v)}>
                            <div className="menu-icon" style={iconWrap("#f472b6")}>
                                <FileText size={17} strokeWidth={1.6} />
                            </div>
                            <div className="menu-label-group"><span className="menu-label">開發文件</span><span className="menu-desc">複製給 AI 代寫外掛</span></div>
                            <div className="menu-right">{showGuide ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</div>
                        </button>
                        {showGuide && (
                            <div style={{ padding: "0 16px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
                                <p className="menu-desc" style={{ lineHeight: 1.6 }}>
                                    不會寫程式碼？把下面這份完整文件發給任意 AI，描述你想要的玩法，讓它生成外掛程式碼回來安裝。
                                    同 id 重複安裝視為升級覆蓋（保留設定）；外掛報錯自動記入執行日誌，連續失敗 5 次自動停用。
                                </p>
                                <textarea
                                    className="ui-textarea"
                                    value={CHAT_PLUGIN_FULL_DOC}
                                    rows={18}
                                    readOnly
                                    spellCheck={false}
                                    aria-label="外掛開發文件全文"
                                    style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 11.5, lineHeight: 1.55 }}
                                />
                                <button className="ui-btn ui-btn-primary" onClick={handleCopyDoc}>{docCopied ? "已複製 ✓" : "複製全文"}</button>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </PageShell>
    );
}

function PluginSettingRow({ field, value, onChange }: {
    field: ChatPluginSettingField;
    value: unknown;
    onChange: (value: string | number | boolean) => void;
}) {
    const current = value !== undefined ? value : field.default;
    if (field.type === "boolean") {
        return (
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <div className="menu-label-group">
                    <span className="menu-label">{field.label}</span>
                    {field.description && <span className="menu-desc">{field.description}</span>}
                </div>
                <Toggle checked={current === true} onChange={(v: boolean) => onChange(v)} />
            </div>
        );
    }
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span className="menu-label">{field.label}</span>
            {field.description && <span className="menu-desc">{field.description}</span>}
            {field.type === "text" && (
                <input className="ui-input" type="text" defaultValue={typeof current === "string" ? current : ""} onBlur={e => onChange(e.target.value)} />
            )}
            {field.type === "number" && (
                <input className="ui-input" type="number" style={{ width: 140 }} defaultValue={typeof current === "number" ? current : 0} onBlur={e => onChange(Number(e.target.value) || 0)} />
            )}
            {field.type === "select" && (
                <select className="ui-select" value={typeof current === "string" ? current : ""} onChange={e => onChange(e.target.value)}>
                    {(field.options ?? []).map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                </select>
            )}
        </div>
    );
}
