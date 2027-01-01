"use client";

// 雲服務統一部署（三合一）：備份桶 / 微信接入 / 離線推送在此一站配置。
// 互動：中央黑色按鈕直達 Supabase 令牌頁 → 貼上 Access Token 點確認 →
// 彈窗選擇 Supabase 組織與部署範圍 → 自動建立專用專案並完成：
// 取回專案地址與 service_role key（寫入原雲備份配置儲存）、
// 建桶、部署微信/推送雲函式並自動執行定時任務 SQL。
// Token 與取回的 key 經站點代理透傳，不儲存不記錄。

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Check, ChevronRight, CloudUpload, ExternalLink, Loader2, MessageSquare, Satellite } from "lucide-react";
import {
    isCloudBackupConfigured,
    loadCloudBackupConfig,
    normalizeBackupUrl,
    saveCloudBackupConfig,
} from "@/lib/cloud-backup/config";
import { testCloudBackupConnection } from "@/lib/cloud-backup/storage-client";
import {
    buildWeixinCloudAssistantCronSql,
    deployWeixinCloudFunction,
    ensureWeixinCloudCronSecret,
    probeWeixinCloudDeployed,
    syncAllWeixinBotRuntimesToCloud,
} from "@/lib/weixin-cloud-sync";
import { connectPersonalPushCloud, deployPersonalPushCloud, isPersonalPushCloudActive } from "@/lib/personal-push-cloud";
import { clearPushCloudOutdated, isPushCloudOutdated } from "@/lib/personal-push-version";
import { ensurePersonalPushSubscription, getOfflinePushState, markAccountPushSubscribed } from "@/lib/push-client";
import { clearWeixinCloudDeployed, savedWeixinCloudScheduled, getWeixinCloudDeployedAt, markWeixinCloudDeployed, savePushCloudScheduled, saveWeixinCloudScheduled } from "@/lib/cloud-deploy-status";
import { Input, Select } from "@/components/ui/form";
import { Alert } from "@/components/ui/feedback";

const SUPABASE_TOKENS_URL = "https://supabase.com/dashboard/account/tokens";

/** 三列各自的設定頁：資料管理的雲端備份、微信接入、離線推送 */
export type CloudServicePage = "data" | "weixin" | "push";

/** 設定頁「雲服務部署」獨立條目的整頁形態。 */
export function CloudServicesPage({ onOpenPage }: { onOpenPage: (page: CloudServicePage) => void }) {
    return (
        <div className="page-menu">
            <div className="menu-group" style={{ padding: "18px 16px" }}>
                <CloudServicesSetup onOpenPage={onOpenPage} />
            </div>
        </div>
    );
}

type OrganizationOption = { id: string; slug: string; name: string };

function smartRegionForCurrentTimeZone(): "americas" | "emea" | "apac" {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    if (/^(America|Atlantic)\//.test(zone)) return "americas";
    if (/^(Europe|Africa)\//.test(zone)) return "emea";
    return "apac";
}

function projectRefFromUrl(value: string): string {
    try {
        return new URL(normalizeBackupUrl(value)).hostname.split(".")[0] || "";
    } catch {
        return "";
    }
}

function wait(ms: number): Promise<void> {
    return new Promise(resolve => window.setTimeout(resolve, ms));
}

function readableResponseDetail(raw: string): string {
    let parsed: unknown;
    try {
        parsed = raw ? JSON.parse(raw) : null;
    } catch {
        parsed = null;
    }

    const fromUnknown = (value: unknown): string => {
        if (typeof value === "string") return value;
        if (Array.isArray(value)) return value.map(fromUnknown).filter(Boolean).join("；");
        if (!value || typeof value !== "object") return "";
        const data = value as Record<string, unknown>;
        return ["error", "message", "detail", "details", "hint", "code"]
            .map(key => fromUnknown(data[key]))
            .filter(Boolean)
            .join("；");
    };

    return (fromUnknown(parsed) || raw)
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\bsbp_[a-z0-9_-]{8,}\b/gi, "sbp_[已隱藏]")
        .replace(/\bsb_secret_[a-z0-9_-]{8,}\b/gi, "sb_secret_[已隱藏]")
        .replace(/\beyJ[a-z0-9_-]*\.[a-z0-9_-]+\.[a-z0-9_-]+\b/gi, "[JWT 已隱藏]")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 600);
}

async function callSupabaseAdmin<T>(payload: Record<string, unknown>): Promise<T> {
    let res: Response;
    try {
        res = await fetch("/api/supabase-admin", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error([
            "無法連線本站的雲服務部署介面，請檢查目前網路後重試。",
            detail ? `瀏覽器原始提示：${detail}` : "瀏覽器沒有返回更多錯誤資訊。",
        ].join("\n"));
    }

    const raw = await res.text().catch(() => "");
    let data: (T & { ok?: boolean; error?: unknown }) | null = null;
    try {
        data = raw ? JSON.parse(raw) as T & { ok?: boolean; error?: unknown } : null;
    } catch {
        data = null;
    }
    if (!res.ok || data?.ok === false) {
        const detail = data && typeof data.error === "string"
            ? data.error
            : readableResponseDetail(raw);
        throw new Error(detail || [
            "雲服務部署介面沒有返回可識別的錯誤內容。",
            `本站介面狀態：HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}`,
        ].join("\n"));
    }
    if (!data) {
        throw new Error("雲服務部署介面回了空內容，請稍後重試。");
    }
    return data;
}

export function CloudServicesSetup({ onConfigChanged, onOpenPage }: { onConfigChanged?: () => void; onOpenPage: (page: CloudServicePage) => void }) {
    const [cloudReady, setCloudReady] = useState(false);
    const [pushActive, setPushActive] = useState(false);
    const [pushOutdated, setPushOutdated] = useState(false);
    const [weixinDeployed, setWeixinDeployed] = useState(false);
    const [token, setToken] = useState("");
    const [organizations, setOrganizations] = useState<OrganizationOption[]>([]);
    const [selectedOrganizationSlug, setSelectedOrganizationSlug] = useState("");
    const [selectedRef, setSelectedRef] = useState("");
    const [scopeBackup, setScopeBackup] = useState(true);
    const [scopeWeixin, setScopeWeixin] = useState(true);
    const [scopePush, setScopePush] = useState(true);
    const [dialogOpen, setDialogOpen] = useState(false);
    const [busy, setBusy] = useState<"organizations" | "deploy" | "connect" | null>(null);
    const [resultDialog, setResultDialog] = useState<{ title: string; text: string } | null>(null);
    const [progress, setProgress] = useState("");
    // 換裝置重連：填部署時的專案地址 + service_role key，探測既有云服務並恢復本機狀態
    const [connectOpen, setConnectOpen] = useState(false);
    const [connectUrl, setConnectUrl] = useState("");
    const [connectKey, setConnectKey] = useState("");
    const [connectError, setConnectError] = useState("");

    useEffect(() => {
        setCloudReady(isCloudBackupConfigured(loadCloudBackupConfig()));
        setPushActive(isPersonalPushCloudActive());
        setPushOutdated(isPushCloudOutdated());
        setWeixinDeployed(Boolean(getWeixinCloudDeployedAt()));
    }, []);

    const configuredUrl = normalizeBackupUrl(loadCloudBackupConfig().url);

    const refreshStatus = () => {
        setCloudReady(isCloudBackupConfigured(loadCloudBackupConfig()));
        setPushActive(isPersonalPushCloudActive());
        setPushOutdated(isPushCloudOutdated());
        setWeixinDeployed(Boolean(getWeixinCloudDeployedAt()));
        onConfigChanged?.();
    };

    const openScopeDialog = async () => {
        if (busy) return;
        setResultDialog(null);
        setBusy("organizations");
        try {
            const config = loadCloudBackupConfig();
            const configuredRef = projectRefFromUrl(config.url);
            const managedRef = config.managedProjectRef === configuredRef ? configuredRef : "";
            if (managedRef) {
                // 本應用建立過的專用專案允許原地重新部署；舊版手填/誤選專案沒有標記，
                // 一律走新建流程，絕不把這次釋出寫回已有業務庫。
                setSelectedRef(managedRef);
                setOrganizations([]);
                setSelectedOrganizationSlug(config.managedOrganizationSlug || "");
            } else {
                const data = await callSupabaseAdmin<{ organizations: OrganizationOption[] }>({ action: "organizations", token });
                if (data.organizations.length === 0) {
                    throw new Error([
                        "Supabase 已接受這個 Access Token，但在它可以存取的範圍內沒有返回任何組織。",
                        token.trim().toLowerCase().startsWith("sbp_fc")
                            ? "這是細粒度 Token：請在 Supabase 權杖頁把目標組織加入授權範圍，並開啟 Organizations 的讀取權限。"
                            : "請確認目前 Supabase 帳號已加入至少一個組織；如果剛建立 Token，可稍等片刻後再試。",
                    ].join("\n"));
                }
                setOrganizations(data.organizations);
                setSelectedOrganizationSlug(data.organizations.length === 1 ? data.organizations[0].slug : "");
                setSelectedRef("");
            }
            setScopeBackup(true);
            setScopeWeixin(true);
            setScopePush(true);
            setDialogOpen(true);
        } catch (err) {
            setResultDialog({ title: "Access Token 驗證失敗", text: err instanceof Error ? err.message : String(err) });
        } finally {
            setBusy(null);
        }
    };

    const waitForProjectReady = async (projectRef: string): Promise<void> => {
        for (let attempt = 0; attempt < 90; attempt += 1) {
            const data = await callSupabaseAdmin<{ status: string }>({ action: "project_status", token, projectRef });
            if (data.status === "ACTIVE_HEALTHY") return;
            if (["INACTIVE", "REMOVED", "PAUSED"].includes(data.status)) {
                throw new Error(`新專案初始化停止（${data.status}），請到 Supabase Dashboard 檢視。`);
            }
            await wait(2_000);
        }
        throw new Error("新專案仍在初始化。專案已經建立，請稍後再次點選部署繼續。");
    };

    const waitForBackupStorageReady = async (): Promise<void> => {
        let lastError = "Storage 尚未就緒";
        for (let attempt = 0; attempt < 30; attempt += 1) {
            const bucket = await testCloudBackupConnection(loadCloudBackupConfig());
            if (bucket.ok) return;
            lastError = bucket.error || lastError;
            // 新專案可能先報告 ACTIVE_HEALTHY，Storage 的 tenant 配置稍後才就緒。
            // 只重試這個明確的初始化視窗；金鑰/許可權等真實錯誤立即反饋。
            if (!/TenantNotFound|Missing tenant config for tenant/i.test(lastError)) {
                throw new Error(`備份桶建立失敗：${lastError}`);
            }
            await wait(2_000);
        }
        throw new Error(`備份桶建立失敗：${lastError}。專案已建立，請稍後再次點選部署繼續。`);
    };

    const runDeploy = async () => {
        if (busy || (!selectedRef && !selectedOrganizationSlug) || (!scopeBackup && !scopeWeixin && !scopePush)) return;
        setResultDialog(null);
        setBusy("deploy");
        const done: string[] = [], waiting: string[] = [];
        try {
            let projectRef = selectedRef;
            if (!projectRef) {
                setProgress("建立專用專案…");
                const created = await callSupabaseAdmin<{ projectRef: string }>({
                    action: "create_project",
                    token,
                    organizationSlug: selectedOrganizationSlug,
                    regionCode: smartRegionForCurrentTimeZone(),
                });
                projectRef = created.projectRef;
                setSelectedRef(projectRef);
                // 先記住已建立的專案，網路中斷或初始化超時時可繼續，不會再建立第二個。
                saveCloudBackupConfig({
                    ...loadCloudBackupConfig(),
                    url: `https://${projectRef}.supabase.co`,
                    key: "",
                    managedProjectRef: projectRef,
                    managedOrganizationSlug: selectedOrganizationSlug,
                });
            }

            setProgress("等待專案初始化…");
            await waitForProjectReady(projectRef);

            // 在建桶、微信函式和推送函式中的任何寫入發生前做總閘檢查。
            setProgress("確認獨立專案…");
            await callSupabaseAdmin({ action: "assert_dedicated_project", token, projectRef });
            await callSupabaseAdmin({
                action: "run_sql",
                token,
                projectRef,
                sql: `create table if not exists public.ai_phone_cloud_meta (
                    id text primary key,
                    schema_version integer not null default 1,
                    created_at timestamptz not null default now(),
                    updated_at timestamptz not null default now()
                );
                insert into public.ai_phone_cloud_meta (id, schema_version, updated_at)
                values ('personal-cloud', 3, now())
                on conflict (id) do update set schema_version = excluded.schema_version, updated_at = excluded.updated_at;`,
            });

            // 取回金鑰，寫入原雲備份配置（保留自動備份等既有設定項）
            setProgress("取回專案金鑰…");
            const keys = await callSupabaseAdmin<{ serviceRoleKey: string }>({ action: "api_keys", token, projectRef });
            saveCloudBackupConfig({
                ...loadCloudBackupConfig(),
                url: `https://${projectRef}.supabase.co`,
                key: keys.serviceRoleKey,
                managedProjectRef: projectRef,
                managedOrganizationSlug: selectedOrganizationSlug || loadCloudBackupConfig().managedOrganizationSlug,
            });

            if (scopeBackup) {
                setProgress("建立備份桶…");
                await waitForBackupStorageReady();
                done.push("雲備份");
            }

            if (scopeWeixin) {
                setProgress("部署微信雲端函式…");
                // 部署不依賴 Bot：沒有 Bot 時函式空轉待命，建 Bot 後執行包自動同步。
                // 這裡只是順手把已有 Bot 的執行包傳上去，失敗不阻塞部署。
                await syncAllWeixinBotRuntimesToCloud().catch(() => []);
                const cronSecret = await ensureWeixinCloudCronSecret();
                await deployWeixinCloudFunction(token);
                setProgress("寫入微信定時任務…");
                await callSupabaseAdmin({
                    action: "run_sql",
                    token,
                    projectRef,
                    sql: buildWeixinCloudAssistantCronSql(cronSecret),
                });
                markWeixinCloudDeployed();
                saveWeixinCloudScheduled(true);
                done.push("微信接入");
            }

            if (scopePush) {
                setProgress("部署離線推送…");
                const pushWasEnabled = await getOfflinePushState() === "on";
                const deployed = await deployPersonalPushCloud(token);
                clearPushCloudOutdated();
                if (pushWasEnabled) {
                    const subscription = await ensurePersonalPushSubscription();
                    if (!subscription.ok) {
                        throw new Error(`離線推送已部署，但本裝置訂閱遷移失敗：${subscription.error || "未知錯誤"}。請到推送設定裡重新開啟離線推送。`);
                    }
                } else {
                    markAccountPushSubscribed(false);
                }
                savePushCloudScheduled(true);
                if (deployed.healthStatus === "ready") done.push("離線推送");
                else waiting.push("離線推送");
            }

            setToken("");
            setDialogOpen(false);
            setResultDialog({ title: "部署完成", text: [done.length ? `${done.join("、")} 已就緒` : "", waiting.length ? `${waiting.join("、")}已部署，還沒連上，過幾分鐘再到推送設定看一次` : ""].filter(Boolean).join("。") });
        } catch (err) {
            setDialogOpen(false);
            setResultDialog({ title: "部署失敗", text: err instanceof Error ? err.message : String(err) });
        } finally {
            setProgress("");
            setBusy(null);
            refreshStatus();
        }
    };

    const openConnectDialog = () => {
        if (busy) return;
        const config = loadCloudBackupConfig();
        setConnectUrl(normalizeBackupUrl(config.url));
        setConnectKey(config.key || "");
        setConnectError("");
        setConnectOpen(true);
    };

    /** 換裝置重連：零 Access Token、零重新部署。逐項探測既有云服務並恢復本機狀態。 */
    const runConnect = async () => {
        if (busy) return;
        setBusy("connect");
        setConnectError("");
        const lines: string[] = [];
        try {
            // ① 雲備份：測通即寫入配置（保留自動備份等既有設定項）
            setProgress("連線雲備份…");
            const nextConfig = {
                ...loadCloudBackupConfig(),
                url: normalizeBackupUrl(connectUrl),
                key: connectKey.trim(),
            };
            const switched = nextConfig.url !== normalizeBackupUrl(loadCloudBackupConfig().url);
            const test = await testCloudBackupConnection(nextConfig);
            if (!test.ok) throw new Error(`雲備份連線失敗：${test.error}`);
            saveCloudBackupConfig(nextConfig);
            lines.push("雲備份：已連線 ✓");

            // ② 離線推送：健康檢查通過就地恢復狀態，並遷移本裝置的推送訂閱
            setProgress("探測離線推送…");
            try {
                const push = await connectPersonalPushCloud();
                if (push.status === "connected") {
                    const pushWasEnabled = await getOfflinePushState() === "on";
                    if (pushWasEnabled) {
                        const subscription = await ensurePersonalPushSubscription();
                        if (!subscription.ok) {
                            lines.push(`離線推送：已連線 ✓（但本裝置訂閱註冊失敗：${subscription.error || "未知錯誤"}，請到推送設定裡重新開啟）`);
                        } else {
                            lines.push("離線推送：已連線 ✓");
                        }
                    } else {
                        markAccountPushSubscribed(false);
                        lines.push("離線推送：已連線 ✓（本裝置推送未開啟，需要時到推送設定裡開啟）");
                    }
                    if (push.note) lines.push(`　注意：${push.note}`);
                } else {
                    lines.push(`離線推送：未偵測到部署${push.error ? `（${push.error}）` : ""}，如需使用請走上方部署流程`);
                }
            } catch (err) {
                lines.push(`離線推送：探測失敗（${err instanceof Error ? err.message : String(err)}）`);
            }

            // ③ 微信接入：備份桶裡有 cron 金鑰即為部署過
            setProgress("探測微信接入…");
            try {
                if (await probeWeixinCloudDeployed()) {
                    markWeixinCloudDeployed();
                    // 只探得到有部署，探不到定時開著沒：同一個專案照手機記的，沒記過才當作部署時的預設（開）
                    if (switched || savedWeixinCloudScheduled() === null) saveWeixinCloudScheduled(true);
                    lines.push("微信接入：已連線 ✓");
                } else {
                    if (switched) clearWeixinCloudDeployed();
                    lines.push("微信接入：未偵測到部署，如需使用請走上方部署流程");
                }
            } catch (err) {
                lines.push(`微信接入：探測失敗（${err instanceof Error ? err.message : String(err)}）`);
            }

            setConnectOpen(false);
            setResultDialog({ title: "連線完成", text: lines.join("\n") });
        } catch (err) {
            // 視窗和填的內容留著，改一改就能再試
            setConnectError([err instanceof Error ? err.message : String(err), ...lines].join("\n"));
        } finally {
            setProgress("");
            setBusy(null);
            refreshStatus();
        }
    };

    const scopeRow = (
        label: string,
        checked: boolean,
        onChange: (v: boolean) => void,
        deployed: boolean,
    ) => (
        <label className="flex items-center gap-3 rounded-[14px] bg-black/[0.03] px-3 py-2.5">
            <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
            <span className="menu-label flex-1">{label}</span>
            {deployed && <span className="text-[length:var(--type-note)] text-green-600">已部署</span>}
        </label>
    );

    const statusCard = (
        page: CloudServicePage,
        icon: ReactNode,
        label: string,
        deployed: boolean,
        deployedText: string,
        outdated = false,
    ) => (
        <button type="button" className="flex w-full items-center gap-3 rounded-[16px] bg-black/[0.03] px-3.5 py-3 text-left" onClick={() => onOpenPage(page)}>
            <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white shadow-sm"
                style={{ color: deployed ? "var(--c-success, #16a34a)" : "var(--c-text, #999)" } as CSSProperties}
            >
                {icon}
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
                <span className="menu-label">{label}{outdated && <span className="ui-badge ml-2" data-variant="warning">有新版</span>}</span>
                <span className="menu-desc !mt-0 min-w-0 truncate">{deployed ? deployedText : "未部署"}</span>
            </div>
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${deployed ? "bg-green-500" : "bg-black/15"}`} />
            <ChevronRight size={16} className="settings-account-chevron" aria-hidden="true" />
        </button>
    );

    return (
        <div className="cloud-setup flex flex-col gap-4">
            {/* 中央主按鈕：直達令牌頁 */}
            <div className="flex flex-col items-center justify-center gap-2 pt-1">
                <button
                    type="button"
                    className="settings-pill is-primary"
                    onClick={() => window.open(SUPABASE_TOKENS_URL, "_blank", "noopener")}
                >
                    <ExternalLink size={15} strokeWidth={1.8} />
                    開啟 Supabase 權杖頁
                </button>
                <p className="text-center text-[length:calc(var(--type-note)*var(--app-text-scale,1))] leading-relaxed text-gray-400">
                    生成 Access Token 後複製貼上；只用一次，不儲存<br />
                    sbp_fc… 細粒度 Token 需要授權目標組織及部署權限
                </p>
            </div>

            {/* token 輸入 + 圓形確認鈕 */}
            <div className="flex items-center gap-2">
                <Input
                    type="password"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="sbp_… Access Token"
                    spellCheck={false}
                    className="flex-1 min-w-0"
                />
                <button
                    type="button"
                    aria-label="確認並選擇 Supabase 組織與部署範圍"
                    className="ui-btn ui-btn-primary ui-btn-icon shrink-0"
                    onClick={() => void openScopeDialog()}
                    disabled={Boolean(busy) || !token.trim()}
                >
                    {busy === "organizations" ? <Loader2 size={17} className="animate-spin" /> : <Check size={18} strokeWidth={2.2} />}
                </button>
            </div>

            {/* 換裝置重連：雲端服務還活著，只是本機丟了連線標記——不需要重新部署 */}
            <button
                type="button"
                className="text-link self-center"
                onClick={openConnectDialog}
                disabled={Boolean(busy)}
            >
                已經部署過？換了裝置只需重新連線 →
            </button>

            {/* 三項狀態 */}
            <div className="flex flex-col gap-2">
                {statusCard("data", <CloudUpload size={17} strokeWidth={1.9} />, "雲備份", cloudReady, `已部署 · ${configuredUrl.replace(/^https?:\/\//, "").replace(/\.supabase\.co$/, "")}`)}
                {statusCard("weixin", <MessageSquare size={17} strokeWidth={1.9} />, "微信接入", weixinDeployed, "雲端函式與定時任務已部署")}
                {statusCard("push", <Satellite size={17} strokeWidth={1.9} />, "離線推送", pushActive, "已部署到你的 Supabase", pushOutdated)}
            </div>

            {/* 結果彈窗（成功/失敗統一） */}
            {resultDialog && (
                <div className="modal-overlay" data-ui="modal" onClick={() => setResultDialog(null)}>
                    <div
                        className="modal-dialog"
                        role="alertdialog"
                        aria-modal="true"
                        aria-label={resultDialog.title}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-body flex flex-col gap-2">
                            <h3 className="modal-title">{resultDialog.title}</h3>
                            <p className="menu-desc !mt-0" style={{ wordBreak: "break-word", whiteSpace: "pre-line" }}>{resultDialog.text}</p>
                        </div>
                        <div className="modal-footer">
                            <button type="button" className="ui-btn ui-btn-primary" onClick={() => setResultDialog(null)}>
                                知道了
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 換裝置重連彈窗 */}
            {connectOpen && (
                <div className="modal-overlay" data-ui="modal" onClick={() => { if (busy !== "connect") setConnectOpen(false); }}>
                    <div
                        className="modal-dialog"
                        role="dialog"
                        aria-modal="true"
                        aria-label="連線已有雲服務"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-body flex flex-col gap-3">
                            <h3 className="modal-title">連線已有雲服務</h3>
                            <div className="menu-desc !mt-0 rounded-[14px] bg-black/[0.03] px-3 py-2.5">
                                雲端的專案、函式和資料都還在，換裝置只是本機丟了連線。填部署時的專案地址和
                                service_role key（Supabase 控制台 Settings → API 可查），一鍵探測並接上，
                                不需要 Access Token，也不會重新部署。
                            </div>
                            <label className="flex flex-col gap-1">
                                <span className="menu-desc !mt-0">Supabase 專案地址</span>
                                <Input
                                    value={connectUrl}
                                    onChange={(e) => setConnectUrl(e.target.value)}
                                    placeholder="https://xxxx.supabase.co"
                                    spellCheck={false}
                                />
                            </label>
                            <label className="flex flex-col gap-1">
                                <span className="menu-desc !mt-0">service_role key</span>
                                <Input
                                    type="password"
                                    value={connectKey}
                                    onChange={(e) => setConnectKey(e.target.value)}
                                    placeholder="eyJ…"
                                    spellCheck={false}
                                />
                            </label>
                            {connectError && (
                                <Alert variant="danger">
                                    <span style={{ wordBreak: "break-word", whiteSpace: "pre-line" }}>{connectError}</span>
                                </Alert>
                            )}
                        </div>
                        <div className="modal-footer">
                            <button
                                type="button"
                                className="ui-btn ui-btn-outline"
                                onClick={() => setConnectOpen(false)}
                                disabled={busy === "connect"}
                            >
                                取消
                            </button>
                            <button
                                type="button"
                                className={`ui-btn ui-btn-primary ${busy === "connect" ? "is-busy" : ""}`}
                                onClick={() => void runConnect()}
                                disabled={Boolean(busy) || !connectUrl.trim() || !connectKey.trim()}
                            >
                                {busy === "connect"
                                    ? <><Loader2 size={15} className="animate-spin" /> {progress || "連線中…"}</>
                                    : "探測並連線"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 部署範圍彈窗 */}
            {dialogOpen && (
                <div className="modal-overlay" data-ui="modal" onClick={() => { if (busy !== "deploy") setDialogOpen(false); }}>
                    <div
                        className="modal-dialog"
                        role="dialog"
                        aria-modal="true"
                        aria-label="建立個人雲專案並選擇部署範圍"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="modal-body flex flex-col gap-3">
                            <h3 className="modal-title">部署個人雲</h3>
                            {!selectedRef ? (
                                <div className="menu-desc !mt-0 rounded-[14px] bg-black/[0.03] px-3 py-2.5">
                                    將新建獨立的「AI Phone Personal Cloud」專案，不會寫入任何已有專案。
                                </div>
                            ) : (
                                <div className="menu-desc !mt-0 rounded-[14px] bg-black/[0.03] px-3 py-2.5">
                                    將更新此前由 AI Phone 建立的專用專案。
                                </div>
                            )}
                            {!selectedRef && (
                                <label className="flex flex-col gap-1">
                                    <span className="menu-desc !mt-0">建立到哪個 Supabase 組織</span>
                                    <Select value={selectedOrganizationSlug} onChange={(e) => setSelectedOrganizationSlug(e.target.value)}>
                                        <option value="" disabled>請選擇…</option>
                                        {organizations.map(org => (
                                            <option key={org.slug} value={org.slug}>
                                                {org.name || org.slug}
                                            </option>
                                        ))}
                                    </Select>
                                </label>
                            )}
                            {scopeRow("雲備份", scopeBackup, setScopeBackup, cloudReady)}
                            {scopeRow("微信接入", scopeWeixin, setScopeWeixin, weixinDeployed)}
                            {scopeRow("離線推送", scopePush, setScopePush, pushActive)}
                        </div>
                        <div className="modal-footer">
                            <button
                                type="button"
                                className="ui-btn ui-btn-outline"
                                onClick={() => setDialogOpen(false)}
                                disabled={busy === "deploy"}
                            >
                                取消
                            </button>
                            <button
                                type="button"
                                className={`ui-btn ui-btn-primary ${busy === "deploy" ? "is-busy" : ""}`}
                                onClick={() => void runDeploy()}
                                disabled={Boolean(busy) || (!selectedRef && !selectedOrganizationSlug) || (!scopeBackup && !scopeWeixin && !scopePush)}
                            >
                                {busy === "deploy"
                                    ? <><Loader2 size={15} className="animate-spin" /> {progress || "部署中…"}</>
                                    : selectedRef ? "開始部署" : "建立並部署"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
