"use client";

// 管理中心（僅管理員可見）：舉報佇列 / App 審核 / 使用者管理。
// 依賴 docs/moderation-supabase.sql（role 列 + content_reports 表）。

import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw, Search, ShieldCheck } from "lucide-react";

import { ConfirmDialog } from "../ui/modal";
import { Toggle } from "../ui/form";
import { fetchReports, moderationApi, type ContentReport } from "@/lib/moderation-client";
import { fetchCustomAppMarketAdminItems, reviewCustomAppMarketItem } from "@/lib/custom-app-market-client";
import type { CustomAppMarketItem } from "@/lib/custom-app-market-types";
import {
  approveShareClaim,
  approveShareSubmission,
  canManageShareRepo,
  fetchAutoApprove,
  setAutoApprove,
  fetchClaimProofFiles,
  fetchShareSubmissionFiles,
  listShareSubmissions,
  parseShareClaim,
  rejectShareSubmission,
  type ShareSubmission,
  type ShareSubmissionFile,
} from "@/lib/resource-hub-review";

const TYPE_LABELS: Record<string, string> = {
  market_app: "市場 App",
  game: "遊戲",
  game_comment: "遊戲評論",
  online_doc: "線上內容",
  online_room: "連線房間",
};

type Tab = "reports" | "review" | "share" | "users";

type FoundUser = { id: string; username: string; displayName: string; status: string };

export function ModerationCenter({ onNotice }: { onNotice?: (msg: string) => void }) {
  const [tab, setTab] = useState<Tab>("reports");
  const notice = useCallback((msg: string) => onNotice?.(msg), [onNotice]);

  // ── 舉報佇列 ──
  const [reportStatus, setReportStatus] = useState<"pending" | "resolved" | "dismissed">("pending");
  const [reports, setReports] = useState<ContentReport[]>([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [confirmAction, setConfirmAction] = useState<{ kind: "takedown" | "ban"; report: ContentReport } | null>(null);

  const [reportsFailed, setReportsFailed] = useState(false);
  /** 每次載入換一號，慢回來的舊結果不放進現在這一頁 */
  const reportTurnRef = useRef(0);
  const reportStatusRef = useRef(reportStatus);
  reportStatusRef.current = reportStatus;

  const loadReports = useCallback(async (status: "pending" | "resolved" | "dismissed") => {
    const turn = ++reportTurnRef.current;
    setReportsLoading(true);
    setReportsFailed(false);
    try {
      const list = await fetchReports(status);
      if (turn === reportTurnRef.current) setReports(list);
    } catch (err) {
      if (turn !== reportTurnRef.current) return;
      setReportsFailed(true);
      notice(err instanceof Error ? err.message : "檢舉列表載入失敗");
    } finally {
      if (turn === reportTurnRef.current) setReportsLoading(false);
    }
  }, [notice]);

  // 換了一頁：上一頁的先拿掉，載入失敗也不留著能按
  useEffect(() => { setReports([]); }, [tab, reportStatus]);

  useEffect(() => {
    if (tab === "reports") void loadReports(reportStatus);
  }, [tab, reportStatus, loadReports]);

  const runReportAction = async (report: ContentReport, body: Record<string, unknown>, successText: string) => {
    setBusyIds(current => ({ ...current, [report.id]: true }));
    try {
      await moderationApi(body);
      notice(successText);
      await loadReports(reportStatusRef.current);
    } catch (err) {
      notice(err instanceof Error ? err.message : "操作失敗");
    } finally {
      setBusyIds(current => {
        const next = { ...current };
        delete next[report.id];
        return next;
      });
    }
  };

  // ── App 審核 ──
  const [reviewItems, setReviewItems] = useState<CustomAppMarketItem[]>([]);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewBusyIds, setReviewBusyIds] = useState<Record<string, boolean>>({});

  const loadReviewItems = useCallback(async () => {
    setReviewLoading(true);
    try {
      setReviewItems(await fetchCustomAppMarketAdminItems({ adminKey: "", view: "pending" }));
    } catch (err) {
      notice(err instanceof Error ? err.message : "審核列表載入失敗（未開啟先審後發時通常為空）");
      setReviewItems([]);
    } finally {
      setReviewLoading(false);
    }
  }, [notice]);

  useEffect(() => {
    if (tab === "review") void loadReviewItems();
  }, [tab, loadReviewItems]);

  const reviewApp = async (item: CustomAppMarketItem, action: "approve" | "reject") => {
    setReviewBusyIds(current => ({ ...current, [item.id]: true }));
    try {
      await reviewCustomAppMarketItem({ adminKey: "", id: item.id, action });
      notice(action === "approve" ? `已通過「${item.name}」` : `已駁回「${item.name}」`);
      await loadReviewItems();
    } catch (err) {
      notice(err instanceof Error ? err.message : "審核操作失敗");
    } finally {
      setReviewBusyIds(current => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
    }
  };

  // ── 集市審核（share 倉庫待審投稿；許可權由 GitHub 服務端裁決）──
  const [shareItems, setShareItems] = useState<ShareSubmission[]>([]);
  const [shareLoading, setShareLoading] = useState(false);
  // 記錄正在進行的動作，按鈕上好顯示「上架中…/拒絕中…」
  const [shareBusy, setShareBusy] = useState<Record<number, "approve" | "reject">>({});
  const [shareExpanded, setShareExpanded] = useState<number | null>(null);
  const [shareFiles, setShareFiles] = useState<Record<number, ShareSubmissionFile[] | "loading">>({});
  const [shareRejectFor, setShareRejectFor] = useState<number | null>(null);
  const [shareRejectReason, setShareRejectReason] = useState("");
  const shareRejectForRef = useRef(shareRejectFor);
  shareRejectForRef.current = shareRejectFor;
  // 自動審核：開關存在資源倉庫裡，只有對倉庫有寫許可權的人才改得動
  const [autoApprove, setAutoApproveState] = useState(false);
  const [canManageRepo, setCanManageRepo] = useState(false);
  const [autoApproveBusy, setAutoApproveBusy] = useState(false);

  const loadShareItems = useCallback(async () => {
    setShareLoading(true);
    try {
      setShareItems(await listShareSubmissions());
    } catch (err) {
      notice(err instanceof Error ? err.message : "投稿列表載入失敗");
      setShareItems([]);
    } finally {
      setShareLoading(false);
    }
  }, [notice]);

  useEffect(() => {
    if (tab === "share") void loadShareItems();
  }, [tab, loadShareItems]);

  useEffect(() => {
    if (tab !== "share") return;
    let cancelled = false;
    void (async () => {
      const [manage, auto] = await Promise.all([
        canManageShareRepo(),
        fetchAutoApprove().catch(() => false),
      ]);
      if (cancelled) return;
      setCanManageRepo(manage);
      setAutoApproveState(auto);
    })();
    return () => { cancelled = true; };
  }, [tab]);

  const toggleAutoApprove = async (next: boolean) => {
    setAutoApproveBusy(true);
    try {
      await setAutoApprove(next);
      setAutoApproveState(next);
      onNotice?.(next ? "已開啟自動審核：新投稿會直接上架" : "已關閉自動審核：新投稿重新排隊等人工");
    } catch (error) {
      onNotice?.(error instanceof Error ? error.message : "改不動這個開關（需要資源倉庫的寫權限）");
    } finally {
      setAutoApproveBusy(false);
    }
  };

  const toggleShareDetail = async (item: ShareSubmission) => {
    if (shareExpanded === item.number) { setShareExpanded(null); return; }
    setShareExpanded(item.number);
    // 每次打開都重新讀：投稿的內容可能換過
    if (shareFiles[item.number] !== "loading") {
      setShareFiles(current => ({ ...current, [item.number]: "loading" }));
      try {
        // 找回申請的證明材料在私有保管庫裡，走專用讀取；普通投稿讀 PR 檔案
        const claim = parseShareClaim(item);
        const files = claim
          ? await fetchClaimProofFiles(item.number, claim)
          : await fetchShareSubmissionFiles(item.number);
        setShareFiles(current => ({ ...current, [item.number]: files }));
      } catch (err) {
        notice(err instanceof Error ? err.message : "內容載入失敗");
        setShareFiles(current => { const next = { ...current }; delete next[item.number]; return next; });
      }
    }
  };

  const runShareAction = async (item: ShareSubmission, action: "approve" | "reject", reason?: string) => {
    setShareBusy(current => ({ ...current, [item.number]: action }));
    try {
      if (action === "approve") {
        // 找回申請是特殊 PR：通過=改寫 .owner 並關閉，絕不合並（證明材料不進倉庫）
        const claim = parseShareClaim(item);
        if (claim) {
          await approveShareClaim(item.number, claim);
          notice(`已通過找回申請，「${claim.entryPath.split("/").pop()}」的所有權已重綁給 ${claim.nickname}`);
        } else {
          await approveShareSubmission(item.number);
          notice(`已上架「${item.title}」（CDN 快取重新整理後集市可見）`);
        }
      } else {
        await rejectShareSubmission(item.number, reason);
        notice(`已拒絕「${item.title}」`);
      }
      // 只收起處理完的這一筆，別筆正在看的、正在打的理由不動
      setShareExpanded(current => current === item.number ? null : current);
      if (shareRejectForRef.current === item.number) { setShareRejectFor(null); setShareRejectReason(""); }
      await loadShareItems();
    } catch (err) {
      notice(err instanceof Error ? err.message : "操作失敗");
    } finally {
      setShareBusy(current => { const next = { ...current }; delete next[item.number]; return next; });
    }
  };

  // ── 使用者管理 ──
  const [userQuery, setUserQuery] = useState("");
  const [foundUser, setFoundUser] = useState<FoundUser | null>(null);
  const [userSearched, setUserSearched] = useState(false);
  const [userBusy, setUserBusy] = useState(false);
  const userTurnRef = useRef(0);

  const searchUser = async () => {
    const username = userQuery.trim();
    if (!username) return;
    const turn = ++userTurnRef.current;
    setUserBusy(true);
    setFoundUser(null); // 上一個人先收掉，查不到時才不會按到他
    setUserSearched(false);
    try {
      const data = await moderationApi({ action: "findUser", username });
      if (turn !== userTurnRef.current) return;
      setFoundUser((data.user as FoundUser | null) ?? null);
      setUserSearched(true);
    } catch (err) {
      if (turn === userTurnRef.current) notice(err instanceof Error ? err.message : "查詢失敗");
    } finally {
      if (turn === userTurnRef.current) setUserBusy(false);
    }
  };

  const toggleBan = async (user: FoundUser) => {
    setUserBusy(true);
    try {
      const banning = user.status !== "disabled";
      await moderationApi({ action: banning ? "banUser" : "unbanUser", userId: user.id });
      notice(banning ? `已停權 @${user.username}（無法再登入）` : `已解除停權 @${user.username}`);
      setFoundUser(current => current?.id === user.id ? { ...user, status: banning ? "disabled" : "active" } : current);
    } catch (err) {
      notice(err instanceof Error ? err.message : "操作失敗");
    } finally {
      setUserBusy(false);
    }
  };

  const cardStyle: React.CSSProperties = {
    background: "var(--surface-card, rgba(255,255,255,.65))",
    border: "1px solid var(--border-soft, rgba(0,0,0,.06))",
    borderRadius: 14,
    padding: "12px 14px",
    marginBottom: 10,
    fontSize: "var(--type-help)",
    lineHeight: 1.6,
  };
  const subStyle: React.CSSProperties = { color: "var(--text-tertiary, #8a8f98)", fontSize: "var(--type-note)" };
  const btnStyle: React.CSSProperties = {
    border: "1px solid var(--border-soft, rgba(0,0,0,.1))",
    background: "none",
    borderRadius: 999,
    padding: "5px 12px",
    fontSize: "var(--type-note)",
    fontWeight: 600,
    cursor: "pointer",
    color: "inherit",
    whiteSpace: "nowrap",
    flexShrink: 0,
  };
  const dangerBtn: React.CSSProperties = { ...btnStyle, color: "var(--c-danger, #d9534f)", borderColor: "rgba(217,83,79,.4)" };
  const segStyle = (active: boolean): React.CSSProperties => ({
    ...btnStyle,
    border: "none",
    background: active ? "var(--seg-on, var(--c-text-title, #17181c))" : "var(--surface-inset, rgba(0,0,0,.05))",
    color: active ? "var(--seg-on-ink, var(--c-panel, #fff))" : "inherit",
  });

  return (
    <div style={{ padding: "4px 2px 24px" }}>
      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        <button type="button" style={segStyle(tab === "reports")} onClick={() => setTab("reports")}>檢舉佇列</button>
        <button type="button" style={segStyle(tab === "review")} onClick={() => setTab("review")}>App 審核</button>
        <button type="button" style={segStyle(tab === "share")} onClick={() => setTab("share")}>集市審核</button>
        <button type="button" style={segStyle(tab === "users")} onClick={() => setTab("users")}>使用者管理</button>
      </div>

      {tab === "reports" ? (
        <div>
          <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 12 }}>
            {(["pending", "resolved", "dismissed"] as const).map(status => (
              <button key={status} type="button" style={segStyle(reportStatus === status)} onClick={() => setReportStatus(status)}>
                {status === "pending" ? "待處理" : status === "resolved" ? "已處理" : "已駁回"}
              </button>
            ))}
            <button type="button" style={{ ...btnStyle, marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 4 }} onClick={() => void loadReports(reportStatus)}>
              <RefreshCw size={12} />重新整理
            </button>
          </div>
          {reportsLoading ? <p style={subStyle}><Loader2 size={13} className="animate-spin" style={{ verticalAlign: -2 }} /> 載入中…</p> : null}
          {!reportsLoading && reportsFailed && reports.length === 0 ? <p style={subStyle} role="alert">沒有讀到，按「重新整理」再試一次。</p> : null}
          {!reportsLoading && !reportsFailed && reports.length === 0 ? <p style={subStyle}>沒有{reportStatus === "pending" ? "待處理的" : ""}檢舉。</p> : null}
          {reports.map(report => (
            <div key={report.id} style={cardStyle}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <strong style={{ fontSize: "var(--type-help)" }}>[{TYPE_LABELS[report.contentType] ?? report.contentType}] {report.contentOwnerName || "未知作者"}</strong>
                <span style={subStyle}>{new Date(report.createdAt).toLocaleString("zh-TW")}</span>
              </div>
              <div style={{ margin: "4px 0", wordBreak: "break-all" }}>{report.contentPreview || "（無內容摘要）"}</div>
              <div style={subStyle}>檢舉人：{report.reporterName}{report.reason ? ` · 理由：${report.reason}` : ""}</div>
              {report.status === "pending" ? (
                <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                  <button type="button" style={dangerBtn} disabled={busyIds[report.id]} onClick={() => setConfirmAction({ kind: "takedown", report })}>下架內容</button>
                  {report.contentOwnerId ? (
                    <button type="button" style={dangerBtn} disabled={busyIds[report.id]} onClick={() => setConfirmAction({ kind: "ban", report })}>停權作者</button>
                  ) : null}
                  <button
                    type="button"
                    style={btnStyle}
                    disabled={busyIds[report.id]}
                    onClick={() => void runReportAction(report, { action: "dismiss", reportId: report.id }, "已駁回檢舉")}
                  >駁回</button>
                </div>
              ) : (
                <div style={{ ...subStyle, marginTop: 6 }}>
                  <ShieldCheck size={12} style={{ verticalAlign: -2 }} /> {report.resolution || report.status}{report.handledBy ? ` · ${report.handledBy}` : ""}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : null}

      {tab === "review" ? (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <span style={subStyle}>待審核的市場 App（需環境變數 APP_MARKET_REVIEW_ENABLED=true 開啟先審後發）</span>
            <button type="button" style={{ ...btnStyle, display: "inline-flex", alignItems: "center", gap: 4 }} onClick={() => void loadReviewItems()}><RefreshCw size={12} />重新整理</button>
          </div>
          {reviewLoading ? <p style={subStyle}><Loader2 size={13} className="animate-spin" style={{ verticalAlign: -2 }} /> 載入中…</p> : null}
          {!reviewLoading && reviewItems.length === 0 ? <p style={subStyle}>沒有待審核的 App。</p> : null}
          {reviewItems.map(item => (
            <div key={item.id} style={cardStyle}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <strong>{item.name} <span style={subStyle}>v{item.version}</span></strong>
                <span style={subStyle}>{item.authorName}</span>
              </div>
              <div style={{ margin: "4px 0" }}>{item.description || "（無簡介）"}</div>
              <div style={subStyle}>權限：{item.permissions.length > 0 ? item.permissions.join(", ") : "無"}</div>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button type="button" style={btnStyle} disabled={reviewBusyIds[item.id]} onClick={() => void reviewApp(item, "approve")}>通過</button>
                <button type="button" style={dangerBtn} disabled={reviewBusyIds[item.id]} onClick={() => void reviewApp(item, "reject")}>駁回</button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {tab === "share" ? (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <span style={subStyle}>待審投稿（通過=上架）與找回申請（通過=所有權重綁，證明材料在「檢視內容」裡）</span>
            <button type="button" style={{ ...btnStyle, display: "inline-flex", alignItems: "center", gap: 4 }} onClick={() => void loadShareItems()}><RefreshCw size={12} />重新整理</button>
          </div>
          {canManageRepo ? (
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 12px", marginBottom: 12, borderRadius: 12, background: "var(--surface-inset, rgba(0,0,0,.03))" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: "var(--type-help)", fontWeight: 600 }}>自動審核</div>
                <div style={{ ...subStyle, marginTop: 2 }}>
                  開啟後新投稿直接上架、不再排隊。任何人傳的東西都會立刻公開，只能事後下架。
                </div>
              </div>
              {autoApproveBusy
                ? <Loader2 size={16} className="animate-spin" />
                : <Toggle checked={autoApprove} onChange={next => void toggleAutoApprove(next)} />}
            </div>
          ) : null}
          {shareLoading ? <p style={subStyle}><Loader2 size={13} className="animate-spin" style={{ verticalAlign: -2 }} /> 載入中…</p> : null}
          {!shareLoading && shareItems.length === 0 ? <p style={subStyle}>沒有待審核的投稿。</p> : null}
          {shareItems.map(item => {
            const files = shareFiles[item.number];
            const expanded = shareExpanded === item.number;
            return (
              <div key={item.number} style={cardStyle}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <strong style={{ fontSize: "var(--type-help)" }}>{item.title}</strong>
                  <span style={subStyle}>{new Date(item.createdAt).toLocaleString("zh-TW")}</span>
                </div>
                <div style={subStyle}>提交帳號：{item.author}</div>
                {item.body ? <div style={{ margin: "4px 0", whiteSpace: "pre-wrap", wordBreak: "break-all", fontSize: "var(--type-note)" }}>{item.body}</div> : null}

                {expanded && files === "loading" ? <p style={subStyle}><Loader2 size={13} className="animate-spin" style={{ verticalAlign: -2 }} /> 內容載入中…</p> : null}
                {expanded && Array.isArray(files) ? (
                  <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
                    {files.map(file => (
                      <div key={file.path} style={{ border: "1px solid var(--border-soft, rgba(0,0,0,.08))", borderRadius: 10, padding: "6px 8px" }}>
                        <div style={{ fontSize: "var(--type-note)", fontWeight: 600, wordBreak: "break-all" }}>{file.path}</div>
                        {file.imageDataUrl ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={file.imageDataUrl} alt="" style={{ maxWidth: "100%", maxHeight: 220, borderRadius: 6, marginTop: 4 }} />
                        ) : null}
                        {file.textPreview ? (
                          <pre style={{ margin: "4px 0 0", whiteSpace: "pre-wrap", wordBreak: "break-all", fontSize: "var(--type-note)", maxHeight: 180, overflowY: "auto", fontFamily: "inherit" }}>{file.textPreview}</pre>
                        ) : null}
                        {file.note ? <div style={subStyle}>{file.note}</div> : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                {shareRejectFor === item.number ? (
                  <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                    <input
                      value={shareRejectReason}
                      onChange={event => setShareRejectReason(event.target.value)}
                      placeholder="拒絕理由（可選，投稿人可見）"
                      style={{ flex: 1, minWidth: 0, border: "1px solid var(--border-soft, rgba(0,0,0,.1))", borderRadius: 10, padding: "6px 10px", fontSize: "var(--type-note)", background: "var(--surface-inset, rgba(0,0,0,.03))", color: "inherit", outline: "none" }}
                    />
                    <button type="button" style={dangerBtn} disabled={!!shareBusy[item.number]} onClick={() => void runShareAction(item, "reject", shareRejectReason)}>
                      {shareBusy[item.number] === "reject"
                        ? <><Loader2 size={12} className="animate-spin" style={{ verticalAlign: -2 }} /> 拒絕中…</>
                        : "確認拒絕"}
                    </button>
                    <button type="button" style={btnStyle} onClick={() => { setShareRejectFor(null); setShareRejectReason(""); }}>取消</button>
                  </div>
                ) : (
                  <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                    <button type="button" style={btnStyle} disabled={!!shareBusy[item.number]} onClick={() => void toggleShareDetail(item)}>
                      {expanded ? "收起內容" : "檢視內容"}
                    </button>
                    <button type="button" style={btnStyle} disabled={!!shareBusy[item.number]} onClick={() => void runShareAction(item, "approve")}>
                      {shareBusy[item.number] === "approve"
                        ? <><Loader2 size={12} className="animate-spin" style={{ verticalAlign: -2 }} /> 處理中…</>
                        : parseShareClaim(item) ? "通過找回" : "通過並上架"}
                    </button>
                    <button type="button" style={dangerBtn} disabled={!!shareBusy[item.number]} onClick={() => { setShareRejectReason(""); setShareRejectFor(item.number); }}>拒絕</button>
                  </div>
                )}
              </div>
            );
          })}
          <p style={{ ...subStyle, marginTop: 8 }}>先在資源集市的設定（標題列齒輪）填好有倉庫寫權限的 GitHub Token；權限由 GitHub 伺服器驗證。</p>
        </div>
      ) : null}

      {tab === "users" ? (
        <div>
          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            <input
              value={userQuery}
              onChange={event => setUserQuery(event.target.value)}
              onKeyDown={event => { if (event.key === "Enter") void searchUser(); }}
              placeholder="輸入使用者名稱精確查詢"
              style={{ flex: 1, minWidth: 0, border: "1px solid var(--border-soft, rgba(0,0,0,.1))", borderRadius: 12, padding: "8px 12px", fontSize: "var(--type-help)", background: "var(--surface-inset, rgba(0,0,0,.03))", color: "inherit", outline: "none" }}
            />
            <button type="button" style={{ ...btnStyle, display: "inline-flex", alignItems: "center", gap: 4 }} disabled={userBusy} onClick={() => void searchUser()}>
              <Search size={13} />查詢
            </button>
          </div>
          {userSearched && !foundUser ? <p style={subStyle}>沒有找到該使用者名稱。</p> : null}
          {foundUser ? (
            <div style={cardStyle}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div>
                  <strong>{foundUser.displayName || foundUser.username}</strong>
                  <div style={subStyle}>@{foundUser.username} · {foundUser.status === "disabled" ? "已停權" : "正常"}</div>
                </div>
                <button type="button" style={foundUser.status === "disabled" ? btnStyle : dangerBtn} disabled={userBusy} onClick={() => void toggleBan(foundUser)}>
                  {foundUser.status === "disabled" ? "解除停權" : "停權"}
                </button>
              </div>
            </div>
          ) : null}
          <p style={{ ...subStyle, marginTop: 8 }}>停權後該帳號無法登入，發布與連線隨之失效；解除停權即恢復。管理員帳號不可被停權。</p>
        </div>
      ) : null}

      {confirmAction ? (
        <ConfirmDialog
          title={confirmAction.kind === "takedown" ? "下架內容" : "停權作者"}
          message={confirmAction.kind === "takedown"
            ? `確認下架該${TYPE_LABELS[confirmAction.report.contentType] ?? "內容"}？此操作會對所有使用者生效。`
            : `確認停權作者「${confirmAction.report.contentOwnerName || confirmAction.report.contentOwnerId}」？該帳號將無法登入。`}
          variant="danger"
          onConfirm={() => {
            const target = confirmAction;
            setConfirmAction(null);
            if (target.kind === "takedown") {
              void runReportAction(target.report, { action: "takedown", reportId: target.report.id }, "已下架並結案");
            } else {
              void runReportAction(target.report, { action: "banUser", userId: target.report.contentOwnerId }, `已停權 ${target.report.contentOwnerName || "該作者"}`);
            }
          }}
          onCancel={() => setConfirmAction(null)}
        />
      ) : null}
    </div>
  );
}
