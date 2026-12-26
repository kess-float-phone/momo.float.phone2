"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
// CommonMark 的 flanking 規則會讓 **「加粗」** 這類緊貼全形標點的寫法解析失敗
// （** 後跟標點時要求前面是空格/標點，中文裡前面通常是漢字），中文訊息大量中招。
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkBreaks from "remark-breaks";
import { AppWindow, Send, History, BrushCleaning, Check, ChevronLeft, ChevronRight, Copy, Drama, FileCode2, FileText, Gamepad2, Github, Image as ImageIcon, Loader2, MoreVertical, Paperclip, Pencil, Pin, PinOff, Play, Plus, Square, Trash2, Wrench, X } from "lucide-react";
import { getQaApiLogs, clearQaApiLogs, type DebugInfo } from "@/lib/api-log-store";
import { QaFileCard } from "@/components/qa-file-card";
import { parseQaFileMarker } from "@/lib/qa-computer-tools";
import { CustomAppRunner } from "@/components/app-market/custom-app-runner";
import { CustomAppForegroundBoundary } from "@/components/app-market/custom-app-failure";
import { GameHubApp } from "@/components/game/game-hub-app";
import { BlackMarketApp } from "@/components/shopping/black-market-app";
import { getInstalledCustomApp } from "@/lib/custom-app-storage";
import type { QaCreatedContent } from "@/lib/qa-agent-tools";
import {
  applyQaCommit,
  cancelQaCommit,
  clearQaToolHistory,
  createQaSession,
  deleteQaSession,
  editAndResendQaMessage,
  getQaActiveContextChars,
  getQaChatSnapshot,
  getQaContextBudgetChars,
  getQaEditAndResendBlockReason,
  hasQaToolHistory,
  hydrateQaChat,
  QA_CONTEXT_BUDGET_MAX,
  QA_CONTEXT_BUDGET_MIN,
  QA_DEFAULT_CONTEXT_BUDGET_CHARS,
  QA_TEXT_ATTACHMENT_MAX_BYTES,
  QA_TEXT_ATTACHMENTS_MAX_COUNT,
  QA_TEXT_ATTACHMENTS_MAX_CHARS,
  setQaContextBudgetChars,
  retryQaMessage,
  renameQaSession,
  revertQaAppliedCommit,
  sendQaMessage,
  stopQaGeneration,
  subscribeQaChat,
  switchQaSession,
  toggleQaSessionPin,
  updateQaMessageContent,
  type QaMsg,
  type QaSession,
  type QaTextAttachment,
  type QaToolStatus,
} from "@/lib/qa-chat-store";
import {
  getQaPageChars,
  setQaPageChars,
  QA_DEFAULT_PAGE_CHARS,
  QA_PAGE_CHARS_MIN,
  QA_PAGE_CHARS_MAX,
  getQaMaxRounds,
  setQaMaxRounds,
  QA_DEFAULT_MAX_ROUNDS,
  QA_MAX_ROUNDS_MIN,
  QA_MAX_ROUNDS_MAX,
  getQaMaxOutputTokens,
  setQaMaxOutputTokens,
  QA_DEFAULT_MAX_OUTPUT_TOKENS,
  QA_MAX_OUTPUT_TOKENS_MIN,
  QA_MAX_OUTPUT_TOKENS_MAX,
} from "@/lib/qa-prefs";
import { resolveQaApiConfig } from "@/lib/qa-agent-engine";
import {
  loadQaGithubConfig,
  saveQaGithubConfig,
  clearQaGithubConfig,
  validateQaGithubConfig,
  type QaGithubConfig,
  type QaGithubValidation,
} from "@/lib/qa-github";
import "@/lib/qa-error-log";

type PhoneQaAppProps = {
  onClose: () => void;
  onNotice?: (msg: string) => void;
};

const SUGGESTIONS = [
  "怎麼新增我的 API？",
  "聊天沒有回覆怎麼排查？",
  "怎麼部署到 Netlify / Vercel？",
  "資料存在哪裡，怎麼備份？",
  "幫我寫個小遊戲裝到本機",
];

function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return "剛剛";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分鐘前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小時前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

// ── 程式碼塊（語言標籤 + 一鍵複製）─────────────────────

function QaCodeBlock({ className, children }: { className?: string; children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  const language = /language-(\w+)/.exec(className || "")?.[1] ?? "";
  const code = String(children ?? "").replace(/\n$/, "");

  const handleCopy = useCallback(() => {
    navigator.clipboard
      ?.writeText(code)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => {});
  }, [code]);

  return (
    <div className="qa-codeblock">
      <div className="qa-codeblock-head">
        <span className="qa-codeblock-lang">{language || "code"}</span>
        <button type="button" className="qa-codeblock-copy" onClick={handleCopy} aria-label="複製程式碼">
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

const QA_MARKDOWN_COMPONENTS = {
  pre({ children }: { children?: React.ReactNode }) {
    return <>{children}</>;
  },
  code(props: { className?: string; children?: React.ReactNode }) {
    const { className, children } = props;
    const isBlock = /language-/.test(className || "") || String(children ?? "").includes("\n");
    if (isBlock) return <QaCodeBlock className={className}>{children}</QaCodeBlock>;
    return <code className="qa-inline-code">{children}</code>;
  },
  a({ href, children }: { href?: string; children?: React.ReactNode }) {
    return (
      <a href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    );
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any;

// ── 提交提案卡片 ─────────────────────────────────────

function QaCommitCard({ msg }: { msg: QaMsg }) {
  const pending = msg.pendingCommit;
  const [busy, setBusy] = useState(false);
  if (!pending) return null;
  const { proposal, status, result, error } = pending;
  const files = proposal.files;

  const apply = async () => {
    setBusy(true);
    await applyQaCommit(msg.id);
    setBusy(false);
  };
  const revert = async () => {
    setBusy(true);
    await revertQaAppliedCommit(msg.id);
    setBusy(false);
  };

  return (
    <div className={`qa-commit-card status-${status}`}>
      <div className="qa-commit-head">
        <span className="qa-commit-title">
          {status === "applied" ? "已提交" : status === "reverted" ? "已撤銷" : status === "canceled" ? "已取消" : "修改提案"}
        </span>
        <span className="qa-commit-branch">{proposal.branch || "預設分支"} · {files.length + (proposal.deletes?.length ?? 0)} 個檔案</span>
      </div>
      <div className="qa-commit-msg">{proposal.message}</div>
      <ul className="qa-commit-files">
        {files.map((f) => (
          <li key={f.path}>{f.path}</li>
        ))}
        {(proposal.deletes ?? []).map((path) => (
          <li key={`del-${path}`} className="qa-commit-file-delete">− {path}（刪除）</li>
        ))}
      </ul>
      {error && <div className="qa-commit-error">{error}</div>}
      {status === "pending" && (
        <div className="qa-commit-actions">
          <button type="button" className="qa-commit-btn is-primary" onClick={apply} disabled={busy}>
            {busy ? <Loader2 size={13} className="qa-spin" /> : "套用"}
          </button>
          <button type="button" className="qa-commit-btn" onClick={() => cancelQaCommit(msg.id)} disabled={busy}>
            取消
          </button>
        </div>
      )}
      {(status === "applying" || status === "reverting") && (
        <div className="qa-commit-actions">
          <span className="qa-commit-progress">
            <Loader2 size={13} className="qa-spin" /> {status === "applying" ? "提交中…" : "撤銷中…"}
          </span>
        </div>
      )}
      {status === "applied" && result && (
        <div className="qa-commit-actions">
          <a className="qa-commit-link" href={result.htmlUrl} target="_blank" rel="noreferrer noopener">
            檢視 commit {result.sha.slice(0, 7)}
          </a>
          <button type="button" className="qa-commit-btn is-danger" onClick={revert} disabled={busy}>
            撤銷
          </button>
        </div>
      )}
    </div>
  );
}

// ── 訊息渲染 ─────────────────────────────────────────

// 工具呼叫行：摺疊的單行摘要，點開展開引數與結果（Claude Code 風格）
function QaToolRow({ tool }: { tool: QaToolStatus }) {
  const [open, setOpen] = useState(false);
  // 「電腦檔案 op=send」的結果裡帶檔案卡標記：卡片常顯，標記從結果文本中剝離
  const { text: resultText, file } = parseQaFileMarker(tool.result || "");
  const hasDetail = Boolean(tool.detail || resultText);
  const summary = tool.running ? `正在${tool.name}…` : tool.success === false ? `${tool.name}失敗` : tool.name;
  return (
    <div className={`qa-tool-row ${tool.running ? "is-running" : tool.success === false ? "is-fail" : "is-done"}`}>
      <button
        type="button"
        className="qa-tool-row-head"
        onClick={() => hasDetail && setOpen((v) => !v)}
        disabled={!hasDetail}
      >
        {tool.running ? <Loader2 size={13} className="qa-spin" /> : <Wrench size={13} />}
        <span className="qa-tool-row-summary">
          {summary}
          {tool.subtitle && <span className="qa-tool-row-sub">{tool.subtitle}</span>}
        </span>
        {hasDetail && <ChevronRight size={14} className={`qa-tool-row-chevron ${open ? "is-open" : ""}`} />}
      </button>
      {open && hasDetail && (
        <div className="qa-tool-row-body">
          {tool.detail && (
            <>
              <div className="qa-tool-row-label">參數</div>
              <pre className="qa-tool-row-pre">{tool.detail}</pre>
            </>
          )}
          {resultText && (
            <>
              <div className="qa-tool-row-label">結果</div>
              <pre className="qa-tool-row-pre">{resultText}</pre>
            </>
          )}
        </div>
      )}
      {file && <QaFileCard file={file} />}
    </div>
  );
}

// 已完成文本的 Markdown 渲染：memo 快取——流式期間每次增量都全文重排 remark 是
// 低端機 WebView OOM 崩潰的主因（幾萬字 × 每秒多次解析）。文本不變就不重渲。
const QaMarkdownBlock = memo(function QaMarkdownBlock({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks, remarkCjkFriendly]} components={QA_MARKDOWN_COMPONENTS}>
      {text}
    </ReactMarkdown>
  );
});

// 正在生長的活躍段：純文本渲染（零解析成本），生成結束後換回完整 Markdown
function QaStreamingText({ text }: { text: string }) {
  return (
    <>
      <div className="qa-stream-text">{text}</div>
      <span className="qa-cursor" />
    </>
  );
}

const QaMessageItem = memo(function QaMessageItem({
  msg,
  isStreaming,
  onRetry,
  onViewImage,
  onCopy,
  onEdit,
}: {
  msg: QaMsg;
  isStreaming: boolean;
  onRetry: (id: string) => void;
  onViewImage: (url: string) => void;
  onCopy: (content: string) => void;
  onEdit: (msg: QaMsg) => void;
}) {
  const thinkingOnly = isStreaming && !msg.content && (!msg.tools || msg.tools.length === 0);
  // 訊息操作（複製原始內容 / 編輯原始內容——前端渲染會吞掉一些特殊標籤，
  // 溝通時看不到原文）常駐在氣泡下方，不用長按觸發：長按要跟系統的選詞、
  // 取詞、劃詞搜尋搶同一個手勢，在移動端幾乎必然打架。
  // 生成中不顯示（內容還不完整，複製/編輯都沒有意義）。
  const showActions = !isStreaming && !thinkingOnly;
  const msgWrap = (node: ReactNode) => (
    <div className="qa-msg-wrap">
      {node}
      {showActions && (
        <div className="qa-msg-actions" data-role={msg.role}>
          <button type="button" className="qa-msg-action" aria-label="複製原始內容" title="複製" onClick={() => onCopy(msg.content)}>
            <Copy size={14} strokeWidth={2} />
          </button>
          <button type="button" className="qa-msg-action" aria-label="修改原始內容" title="修改" onClick={() => onEdit(msg)}>
            <Pencil size={14} strokeWidth={2} />
          </button>
        </div>
      )}
    </div>
  );
  // 時序分段渲染：文字與工具行按實際發生順序交錯（連續工具行合併成一組）；
  // 舊訊息沒有 segments 時回退「工具在頂、文字在下」佈局。
  // hooks 必須在 user 分支 early-return 之前呼叫（rules-of-hooks）
  const segmentBlocks = useMemo(() => {
    if (!msg.segments?.length) return null;
    const blocks: Array<{ kind: "text"; text: string } | { kind: "tools"; tools: QaToolStatus[] }> = [];
    for (const seg of msg.segments) {
      const last = blocks[blocks.length - 1];
      if (seg.kind === "tool") {
        if (last?.kind === "tools") last.tools.push(seg.tool);
        else blocks.push({ kind: "tools", tools: [seg.tool] });
      } else if (seg.text.trim()) {
        if (last?.kind === "text") last.text += seg.text;
        else blocks.push({ kind: "text", text: seg.text });
      }
    }
    return blocks.length ? blocks : null;
  }, [msg.segments]);

  if (msg.role === "user") {
    return msgWrap(
      <div className="qa-msg-user-row">
        <div className="qa-msg-user">
          {msg.images && msg.images.length > 0 && (
            <div className="qa-msg-images">
              {msg.images.map((url, i) => (
                <button key={i} type="button" className="qa-msg-image" onClick={() => onViewImage(url)} aria-label="檢視圖片">
                  <img src={url} alt="" />
                </button>
              ))}
            </div>
          )}
          {msg.files && msg.files.length > 0 && (
            <div className="qa-msg-files">
              {msg.files.map((file) => (
                <span className="qa-file-chip" key={file.name} title={file.name}>
                  <FileText size={13} />
                  <span>{file.name}</span>
                </span>
              ))}
            </div>
          )}
          {msg.content}
        </div>
      </div>,
    );
  }

  return msgWrap(
    <div className="qa-msg-assistant">
      {segmentBlocks ? (
        segmentBlocks.map((block, i) =>
          block.kind === "tools" ? (
            <div className="qa-tools" key={i}>
              {block.tools.map((tool, j) => (
                <QaToolRow key={`${tool.name}-${j}`} tool={tool} />
              ))}
            </div>
          ) : isStreaming && i === segmentBlocks.length - 1 ? (
            <div className="qa-markdown" key={i}>
              <QaStreamingText text={block.text} />
            </div>
          ) : (
            <div className="qa-markdown" key={i}>
              <QaMarkdownBlock text={block.text} />
            </div>
          ),
        )
      ) : (
        <>
          {msg.tools && msg.tools.length > 0 && (
            <div className="qa-tools">
              {msg.tools.map((tool, i) => (
                <QaToolRow key={`${tool.name}-${i}`} tool={tool} />
              ))}
            </div>
          )}
          {thinkingOnly ? (
            <div className="qa-thinking">{msg.toolDrafting ? "正在編寫工具呼叫…" : msg.reasoning ? "正在思考…" : "正在生成…"}</div>
          ) : isStreaming ? (
            <div className="qa-markdown">
              <QaStreamingText text={msg.content} />
            </div>
          ) : (
            <div className="qa-markdown">
              <QaMarkdownBlock text={msg.content} />
            </div>
          )}
        </>
      )}
      {isStreaming && msg.toolDrafting && !thinkingOnly && (
        <div className="qa-thinking qa-tool-drafting">正在編寫工具呼叫…</div>
      )}
      {msg.streamNote && <div className="qa-msg-note">{msg.streamNote}</div>}
      {msg.pendingCommit && <QaCommitCard msg={msg} />}
      {msg.aborted && <div className="qa-msg-note">已停止生成</div>}
      {msg.error && (
        <div className="qa-msg-error">
          <div className="qa-msg-error-text">{msg.error}</div>
          <button type="button" className="qa-retry-btn" onClick={() => onRetry(msg.id)}>
            重試
          </button>
        </div>
      )}
    </div>,
  );
});

// ── 會話抽屜 ─────────────────────────────────────────

function QaSessionDrawer({
  sessions,
  activeId,
  onSelect,
  onDelete,
  onCreate,
  onOpenSettings,
  onRenameRequest,
  open,
}: {
  sessions: QaSession[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string, title: string) => void;
  onCreate: () => void;
  onOpenSettings: () => void;
  onRenameRequest: (id: string, title: string) => void;
  open: boolean;
}) {
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);

  // 置頂的排最前，其餘保持時間序。只在渲染層排，儲存順序不動
  const sortedSessions = useMemo(() => {
    return [...sessions].sort((a, b) => {
      if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }, [sessions]);

  return (
    // 收起時抽屜在舞臺底下看不到，按鈕不該還能被鍵盤／讀屏點到
    <aside className="qa-drawer" inert={!open}>
      <div className="qa-drawer-head">
        <span className="qa-drawer-title">對話記錄</span>
      </div>
      <div
        className="qa-drawer-list hide-scrollbar"
        onClick={() => { if (menuOpenId) setMenuOpenId(null); }}
      >
        {sortedSessions.length === 0 && <div className="qa-drawer-empty">還沒有對話</div>}
        {sortedSessions.map((session) => (
          <div
            key={session.id}
            className={`qa-drawer-item ${session.id === activeId ? "is-active" : ""}`}
            onClick={() => onSelect(session.id)}
          >
            <div className="qa-drawer-item-main">
              <span className="qa-drawer-item-title">
                {session.isPinned && <Pin size={12} className="qa-drawer-pin-mark" aria-label="已置頂" />}
                {session.title}
              </span>
              <span className="qa-drawer-item-time">{formatRelativeTime(session.updatedAt)}</span>
            </div>
            <button
              type="button"
              className="qa-icon-btn qa-drawer-item-more"
              aria-label="更多操作"
              aria-expanded={menuOpenId === session.id}
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpenId(menuOpenId === session.id ? null : session.id);
              }}
            >
              <MoreVertical size={14} />
            </button>

            {menuOpenId === session.id && (
              <div className="qa-drawer-item-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="qa-drawer-menu-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleQaSessionPin(session.id);
                    setMenuOpenId(null);
                  }}
                >
                  {session.isPinned ? <PinOff size={14} /> : <Pin size={14} />}
                  {session.isPinned ? "取消置頂" : "置頂"}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="qa-drawer-menu-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRenameRequest(session.id, session.title);
                    setMenuOpenId(null);
                  }}
                >
                  <Pencil size={14} /> 重新命名
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="qa-drawer-menu-btn is-danger"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(session.id, session.title);
                    setMenuOpenId(null);
                  }}
                >
                  <Trash2 size={14} /> 刪除
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="qa-drawer-foot">
        <button type="button" className="qa-drawer-new qa-drawer-settings" onClick={onOpenSettings}>
          <Wrench size={15} strokeWidth={2} />
          <span>工坊配置</span>
        </button>
        <button type="button" className="qa-drawer-new" onClick={onCreate}>
          <Plus size={16} strokeWidth={2} />
          <span>新對話</span>
        </button>
      </div>
    </aside>
  );
}

// ── 工坊配置面板 ─────────────────────────────────────

function QaSettingsSheet({ onClose, onNotice }: { onClose: () => void; onNotice?: (msg: string) => void }) {
  const [budget, setBudget] = useState(() => String(getQaContextBudgetChars()));
  const [pageChars, setPageChars] = useState(() => String(getQaPageChars()));
  const [maxRounds, setMaxRounds] = useState(() => String(getQaMaxRounds()));
  const [maxOutTokens, setMaxOutTokens] = useState(() => {
    const v = getQaMaxOutputTokens();
    return v == null ? "" : String(v);
  });
  const usedChars = getQaActiveContextChars();
  const pct = Math.round((usedChars / getQaContextBudgetChars()) * 100);

  const save = () => {
    const parsed = Number(budget);
    if (!Number.isFinite(parsed) || parsed < QA_CONTEXT_BUDGET_MIN || parsed > QA_CONTEXT_BUDGET_MAX) {
      onNotice?.(`預算需為 ${QA_CONTEXT_BUDGET_MIN.toLocaleString()} - ${QA_CONTEXT_BUDGET_MAX.toLocaleString()} 之間的數字。`);
      return;
    }
    const parsedPage = Number(pageChars);
    if (!Number.isFinite(parsedPage) || parsedPage < QA_PAGE_CHARS_MIN || parsedPage > QA_PAGE_CHARS_MAX) {
      onNotice?.(`單頁字元數需為 ${QA_PAGE_CHARS_MIN.toLocaleString()} - ${QA_PAGE_CHARS_MAX.toLocaleString()} 之間的數字。`);
      return;
    }
    const parsedRounds = Number(maxRounds);
    if (!Number.isFinite(parsedRounds) || parsedRounds < QA_MAX_ROUNDS_MIN || parsedRounds > QA_MAX_ROUNDS_MAX) {
      onNotice?.(`工具呼叫上限需為 ${QA_MAX_ROUNDS_MIN} - ${QA_MAX_ROUNDS_MAX} 之間的數字。`);
      return;
    }
    const trimmedTokens = maxOutTokens.trim();
    const parsedTokens = trimmedTokens ? Number(trimmedTokens) : null;
    if (parsedTokens != null && (!Number.isFinite(parsedTokens) || parsedTokens < QA_MAX_OUTPUT_TOKENS_MIN || parsedTokens > QA_MAX_OUTPUT_TOKENS_MAX)) {
      onNotice?.(`單次最大輸出 token 需留空或為 ${QA_MAX_OUTPUT_TOKENS_MIN.toLocaleString()} - ${QA_MAX_OUTPUT_TOKENS_MAX.toLocaleString()} 之間的數字。`);
      return;
    }
    setQaContextBudgetChars(parsed);
    setQaPageChars(parsedPage);
    setQaMaxRounds(parsedRounds);
    // 留空 = 顯式不傳 max_tokens（0 哨兵），與"沒設定用預設值"區分開
    setQaMaxOutputTokens(trimmedTokens ? parsedTokens : 0);
    onNotice?.("已儲存工坊配置。");
    onClose();
  };

  const reset = () => {
    setQaContextBudgetChars(null);
    setQaPageChars(null);
    setQaMaxRounds(null);
    setQaMaxOutputTokens(null);
    setBudget(String(QA_DEFAULT_CONTEXT_BUDGET_CHARS));
    setPageChars(String(QA_DEFAULT_PAGE_CHARS));
    setMaxRounds(String(QA_DEFAULT_MAX_ROUNDS));
    setMaxOutTokens(String(QA_DEFAULT_MAX_OUTPUT_TOKENS));
    onNotice?.("已恢復預設配置。");
  };

  return (
    <div className="qa-devnotice-backdrop" onClick={onClose}>
      <div className="qa-devnotice" role="dialog" aria-label="工坊配置" onClick={(e) => e.stopPropagation()}>
        <div className="qa-devnotice-title">工坊配置</div>
        <label className="qa-settings-field">
          <span>上下文預算（字元）</span>
          <input
            type="number"
            inputMode="numeric"
            min={QA_CONTEXT_BUDGET_MIN}
            max={QA_CONTEXT_BUDGET_MAX}
            step={1000}
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
        </label>
        <div className="qa-settings-hint">
          上下文滿 100% 時自動壓縮成摘要並重新累計。中文約 1 字元 ≈ 1 token；預設 {QA_DEFAULT_CONTEXT_BUDGET_CHARS.toLocaleString()}，小上下文（32k）模型建議 30000–50000。
        </div>
        <div className="qa-settings-hint">目前會話已用 {usedChars.toLocaleString()} 字元（約 {pct}%）。</div>
        <label className="qa-settings-field">
          <span>單頁讀取字元數</span>
          <input
            type="number"
            inputMode="numeric"
            min={QA_PAGE_CHARS_MIN}
            max={QA_PAGE_CHARS_MAX}
            step={1000}
            value={pageChars}
            onChange={(e) => setPageChars(e.target.value)}
          />
        </label>
        <div className="qa-settings-hint">
          小坊翻頁讀答疑文件 / 本機內容 / 倉庫原始碼時，每頁返回的字元數。預設 {QA_DEFAULT_PAGE_CHARS.toLocaleString()}；調大讀得快但更占上下文，小上下文模型建議調小。
        </div>
        <label className="qa-settings-field">
          <span>單輪工具呼叫上限（次）</span>
          <input
            type="number"
            inputMode="numeric"
            min={QA_MAX_ROUNDS_MIN}
            max={QA_MAX_ROUNDS_MAX}
            step={1}
            value={maxRounds}
            onChange={(e) => setMaxRounds(e.target.value)}
          />
        </label>
        <div className="qa-settings-hint">
          一次提問裡小坊最多連續執行多少輪工具，用完會提示「回覆繼續」。預設 {QA_DEFAULT_MAX_ROUNDS}；複雜任務（寫遊戲、改程式碼）可調大，想控制 token 消耗可調小。
        </div>
        <label className="qa-settings-field">
          <span>單次最大輸出 token</span>
          <input
            type="number"
            inputMode="numeric"
            min={QA_MAX_OUTPUT_TOKENS_MIN}
            max={QA_MAX_OUTPUT_TOKENS_MAX}
            step={1000}
            placeholder="留空 = 不傳"
            value={maxOutTokens}
            onChange={(e) => setMaxOutTokens(e.target.value)}
          />
        </label>
        <div className="qa-settings-hint">
          輸出長度護欄：每次請求帶 max_tokens，小坊會按該預算分段寫大檔案，寫超被安全截斷後自動續接，不再整輪報廢。預設 {QA_DEFAULT_MAX_OUTPUT_TOKENS.toLocaleString()}；留空 = 不傳該參數（部分模型/中轉不支援 max_tokens 時請留空）。
        </div>
        <div className="qa-devnotice-actions is-row">
          <button type="button" className="qa-devnotice-btn" onClick={reset}>恢復預設</button>
          <button type="button" className="qa-devnotice-btn is-primary" onClick={save}>儲存</button>
        </div>
      </div>
    </div>
  );
}

// ── GitHub 倉庫配置面板 ──────────────────────────────

function QaRepoSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const existing = useMemo(() => loadQaGithubConfig(), []);
  const [owner, setOwner] = useState(existing?.owner ?? "");
  const [repo, setRepo] = useState(existing?.repo ?? "");
  const [branch, setBranch] = useState(existing?.branch ?? "");
  const [token, setToken] = useState(existing?.token ?? "");
  const [writeMode, setWriteMode] = useState<"confirm" | "auto">(existing?.writeMode ?? "confirm");
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<QaGithubValidation | null>(null);

  const buildConfig = useCallback((): QaGithubConfig => {
    const cfg: QaGithubConfig = { owner: owner.trim(), repo: repo.trim(), writeMode };
    if (branch.trim()) cfg.branch = branch.trim();
    if (token.trim()) cfg.token = token.trim();
    if (existing?.apiBase) cfg.apiBase = existing.apiBase;
    return cfg;
  }, [owner, repo, branch, token, writeMode, existing]);

  const handleVerify = useCallback(async () => {
    if (!owner.trim() || !repo.trim()) {
      setResult({ ok: false, error: "請填寫 owner 和 repo。" });
      return;
    }
    setChecking(true);
    setResult(null);
    const validation = await validateQaGithubConfig(buildConfig());
    setResult(validation);
    setChecking(false);
  }, [owner, repo, buildConfig]);

  const handleSave = useCallback(() => {
    if (!owner.trim() || !repo.trim()) return;
    saveQaGithubConfig(buildConfig());
    onSaved();
    onClose();
  }, [owner, repo, buildConfig, onSaved, onClose]);

  const handleDisconnect = useCallback(() => {
    clearQaGithubConfig();
    onSaved();
    onClose();
  }, [onSaved, onClose]);

  return (
    <div className="qa-sheet-backdrop" onClick={onClose}>
      <div className="qa-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="qa-sheet-head">
          <span className="qa-sheet-title">
            <Github size={16} /> 連線 GitHub 倉庫
          </span>
          <button type="button" className="qa-icon-btn" onClick={onClose} aria-label="關閉">
            <X size={16} />
          </button>
        </div>
        <div className="qa-sheet-body hide-scrollbar">
          <p className="qa-sheet-note">
            連線後可以讓工坊查閱這個倉庫的程式碼來回答問題。配置只儲存在你的瀏覽器本地，不會上傳。公開倉庫可不填 PAT。
          </p>
          <label className="qa-field">
            <span className="qa-field-label">Owner（使用者名稱 / 組織）</span>
            <input className="qa-input" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="例：octocat" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          </label>
          <label className="qa-field">
            <span className="qa-field-label">Repo（倉庫名）</span>
            <input className="qa-input" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="例：hello-world" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          </label>
          <label className="qa-field">
            <span className="qa-field-label">分支（可選，預設倉庫預設分支）</span>
            <input className="qa-input" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          </label>
          <label className="qa-field">
            <span className="qa-field-label">Fine-grained PAT（私有倉庫或搜尋程式碼需要）</span>
            <input className="qa-input" type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            <span className="qa-field-hint">
              GitHub → Settings → Menu 按鈕 → Developer settings → Personal access tokens → Fine-grained tokens。建立時 Repository access 記得勾選目標倉庫；Permissions 裡：Contents——只查程式碼選 Read-only，要讓工坊改程式碼選 Read and write；要用「建立PR」再加 Pull requests 的 Read and write（Metadata 會自動帶上，其餘權限都不用勾）。
            </span>
          </label>
          <div className="qa-field">
            <span className="qa-field-label">改程式碼時的模式</span>
            <div className="qa-segment">
              <button type="button" className={`qa-segment-btn ${writeMode === "confirm" ? "is-active" : ""}`} onClick={() => setWriteMode("confirm")}>
                確認後提交
              </button>
              <button type="button" className={`qa-segment-btn ${writeMode === "auto" ? "is-active" : ""}`} onClick={() => setWriteMode("auto")}>
                全自動
              </button>
            </div>
            <span className="qa-field-hint">
              {writeMode === "confirm"
                ? "工坊改程式碼前會先展示改動，你按「套用」才真正提交。推薦。"
                : "工坊說完直接提交推送，不再逐次確認。仍可事後一鍵撤銷。僅在信任後開啟。"}
            </span>
          </div>
          {result && (
            <div className={`qa-verify ${result.ok ? "is-ok" : "is-fail"}`}>
              {result.ok
                ? `✓ 已連線 ${result.fullName}（${result.private ? "私有" : "公開"}，預設分支 ${result.defaultBranch}）`
                : `✗ ${result.error}`}
            </div>
          )}
        </div>
        <div className="qa-sheet-actions">
          {existing && (
            <button type="button" className="qa-sheet-btn is-danger" onClick={handleDisconnect}>
              斷開
            </button>
          )}
          <button type="button" className="qa-sheet-btn" onClick={handleVerify} disabled={checking}>
            {checking ? <Loader2 size={14} className="qa-spin" /> : "驗證"}
          </button>
          <button type="button" className="qa-sheet-btn is-primary" onClick={handleSave} disabled={!owner.trim() || !repo.trim()}>
            儲存
          </button>
        </div>
      </div>
    </div>
  );
}

// ── App 本體 ─────────────────────────────────────────

export function PhoneQaApp({ onClose, onNotice }: PhoneQaAppProps) {
  const snapshot = useSyncExternalStore(subscribeQaChat, getQaChatSnapshot, getQaChatSnapshot);
  const [input, setInput] = useState("");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [repoSheetOpen, setRepoSheetOpen] = useState(false);
  const [repoConnected, setRepoConnected] = useState(false);
  const [clearToolsOpen, setClearToolsOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [apiLogOpen, setApiLogOpen] = useState(false);
  /** 會話重新命名彈窗：抽屜選單裡點「重新命名」開啟 */
  const [renameTarget, setRenameTarget] = useState<{ id: string; title: string } | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [pendingImages, setPendingImages] = useState<string[]>([]);
  const [pendingFiles, setPendingFiles] = useState<QaTextAttachment[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  // 點選單以外的地方就收起來
  useEffect(() => {
    if (!attachMenuOpen) return;
    const close = (event: PointerEvent) => {
      if (!(event.target as Element | null)?.closest(".qa-attach-menu-wrap")) setAttachMenuOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [attachMenuOpen]);
  const [viewerImage, setViewerImage] = useState<string | null>(null);
  const [editingMsg, setEditingMsg] = useState<QaMsg | null>(null);
  const [editText, setEditText] = useState("");
  const [editImages, setEditImages] = useState<string[]>([]);
  const [editFiles, setEditFiles] = useState<QaTextAttachment[]>([]);
  const [editAttachMenuOpen, setEditAttachMenuOpen] = useState(false);
  const [visionEnabled, setVisionEnabled] = useState(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const editImageInputRef = useRef<HTMLInputElement | null>(null);
  const editFileInputRef = useRef<HTMLInputElement | null>(null);
  const [apiReady, setApiReady] = useState(true);
  const [modelName, setModelName] = useState("");
  const [repoWritable, setRepoWritable] = useState(false);
  const [writeMode, setWriteMode] = useState<"confirm" | "auto">("confirm");
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const stickToBottomRef = useRef(true);

  const refreshComposerMeta = useCallback(() => {
    setApiReady(resolveQaApiConfig() != null);
    setModelName(resolveQaApiConfig()?.defaultModel ?? "");
    setVisionEnabled(resolveQaApiConfig()?.enableImageRecognition === true);
    const gh = loadQaGithubConfig();
    setRepoConnected(gh != null);
    setRepoWritable(Boolean(gh?.token));
    setWriteMode(gh?.writeMode ?? "confirm");
  }, []);

  useEffect(() => {
    void hydrateQaChat();
    refreshComposerMeta();
  }, [refreshComposerMeta]);

  // 清理原生 tool 呼叫歷史（防報錯）：與小卷同款——移除上下文裡的工具記錄與原生後設資料
  const handleClearToolHistory = useCallback(() => {
    if (snapshot.isGenerating) {
      onNotice?.("小坊正在執行，完成後再清理。");
      return;
    }
    if (!hasQaToolHistory()) {
      onNotice?.("沒有可清理的工具呼叫歷史。");
      return;
    }
    setClearToolsOpen(true);
  }, [snapshot.isGenerating, onNotice]);

  const confirmClearToolHistory = useCallback(() => {
    setClearToolsOpen(false);
    const result = clearQaToolHistory();
    onNotice?.(result && result.removed + result.cleaned > 0
      ? `已清理 ${result.removed} 條工具記錄，整理 ${result.cleaned} 條訊息。`
      : "沒有可清理的工具呼叫歷史。");
  }, [onNotice]);

  const toggleWriteMode = useCallback(() => {
    const gh = loadQaGithubConfig();
    if (!gh) return;
    const next = gh.writeMode === "auto" ? "confirm" : "auto";
    saveQaGithubConfig({ ...gh, writeMode: next });
    setWriteMode(next);
  }, []);

  const activeSession = useMemo(
    () => snapshot.sessions.find((s) => s.id === snapshot.activeSessionId) ?? null,
    [snapshot.sessions, snapshot.activeSessionId],
  );
  const messages = useMemo(() => activeSession?.messages ?? [], [activeSession]);
  const createdContent = useMemo(() => activeSession?.createdContent ?? [], [activeSession]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewItem, setPreviewItem] = useState<QaCreatedContent | null>(null);
  const previewApp = useMemo(
    () => (previewItem?.type === "app" ? getInstalledCustomApp(previewItem.refId) : null),
    [previewItem],
  );

  // 自動滾動：使用者上滾閱讀時不拉回底部
  const handleScroll = useCallback(() => {
    const el = bodyRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }, []);

  useEffect(() => {
    const el = bodyRef.current;
    if (el && stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  const autoGrow = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, []);

  const handleSend = useCallback(() => {
    const text = input.trim();
    if ((!text && pendingImages.length === 0 && pendingFiles.length === 0) || snapshot.isGenerating || snapshot.isCompacting) return;
    setInput("");
    const images = pendingImages;
    const files = pendingFiles;
    setPendingImages([]);
    setPendingFiles([]);
    setAttachMenuOpen(false);
    stickToBottomRef.current = true;
    requestAnimationFrame(autoGrow);
    void sendQaMessage(text, images.length ? images : undefined, files.length ? files : undefined);
  }, [input, pendingImages, pendingFiles, snapshot.isGenerating, snapshot.isCompacting, autoGrow]);

  // 附加圖片：僅識圖已開啟的 API 顯示入口；讀為 dataURL，單張限 4MB
  const handlePickImages = useCallback((files: FileList | null, target: "composer" | "edit") => {
    if (!files?.length) return;
    const setter = target === "edit" ? setEditImages : setPendingImages;
    for (const file of Array.from(files).slice(0, 6)) {
      if (file.size > 4 * 1024 * 1024) {
        onNotice?.(`「${file.name}」超過 4MB，已跳過。`);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const url = typeof reader.result === "string" ? reader.result : "";
        if (url) setter((current) => (current.length >= 6 ? current : [...current, url]));
      };
      reader.readAsDataURL(file);
    }
  }, [onNotice]);

  const handlePickTextFiles = useCallback((files: FileList | null, target: "composer" | "edit") => {
    if (!files?.length) return;
    const setter = target === "edit" ? setEditFiles : setPendingFiles;
    const allowedExtensions = [".txt", ".md", ".json", ".csv", ".js", ".ts", ".tsx", ".jsx", ".html", ".css"];
    for (const file of Array.from(files).slice(0, QA_TEXT_ATTACHMENTS_MAX_COUNT)) {
      const lowerName = file.name.toLowerCase();
      if (!allowedExtensions.some((extension) => lowerName.endsWith(extension))) {
        const extension = lowerName.includes(".") ? `.${lowerName.split(".").pop()}` : "無後綴";
        onNotice?.(`不支援 ${extension} 檔案，只能讀取純文本或程式碼附件。`);
        continue;
      }
      if (file.size > QA_TEXT_ATTACHMENT_MAX_BYTES) {
        onNotice?.(`「${file.name}」超過 1MB，已跳過。`);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const content = typeof reader.result === "string" ? reader.result : "";
        setter((current) => {
          if (current.length >= QA_TEXT_ATTACHMENTS_MAX_COUNT || current.some((candidate) => candidate.name === file.name)) return current;
          const next = [...current, { name: file.name, content }];
          const totalChars = next.reduce((sum, candidate) => sum + candidate.name.length + candidate.content.length, 0);
          if (totalChars > QA_TEXT_ATTACHMENTS_MAX_CHARS) {
            onNotice?.(`附件文本合計不能超過 ${Math.floor(QA_TEXT_ATTACHMENTS_MAX_CHARS / 1000)}K 字元。`);
            return current;
          }
          return next;
        });
      };
      reader.readAsText(file);
    }
  }, [onNotice]);

  const handleRetry = useCallback((assistantMsgId: string) => {
    stickToBottomRef.current = true;
    void retryQaMessage(assistantMsgId);
  }, []);

  const handleCopyMessage = useCallback((content: string) => {
    void navigator.clipboard?.writeText(content).then(
      () => onNotice?.("已複製原始內容"),
      () => onNotice?.("複製失敗"),
    );
  }, [onNotice]);

  const handleEditMessage = useCallback((msg: QaMsg) => {
    setEditingMsg(msg);
    setEditText(msg.content);
    setEditImages(msg.images ?? []);
    setEditFiles(msg.files ?? []);
    setEditAttachMenuOpen(false);
  }, []);

  const handleSaveEdit = useCallback((andResend: boolean) => {
    if (!editingMsg || !snapshot.activeSessionId) return;
    const result = andResend
      ? editAndResendQaMessage(
          snapshot.activeSessionId,
          editingMsg.id,
          editText,
          editImages.length ? editImages : undefined,
          editFiles.length ? editFiles : undefined,
        )
      : updateQaMessageContent(
          snapshot.activeSessionId,
          editingMsg.id,
          editText,
          editingMsg.role === "user" && editImages.length ? editImages : undefined,
          editingMsg.role === "user" && editFiles.length ? editFiles : undefined,
        );
    if (!result.ok) {
      onNotice?.(result.reason);
      return;
    }
    setEditingMsg(null);
    onNotice?.(andResend ? "已修改並重新發送" : "已儲存訊息內容");
  }, [editingMsg, editText, editImages, editFiles, snapshot.activeSessionId, onNotice]);

  const editResendBlockReason = editingMsg?.role === "user" && snapshot.activeSessionId
    ? getQaEditAndResendBlockReason(snapshot.activeSessionId, editingMsg.id)
    : null;
  const editIsEmpty = !editText.trim() && editImages.length === 0 && editFiles.length === 0;

  const streamingMsgId =
    snapshot.isGenerating && messages.length > 0 && messages[messages.length - 1].role === "assistant"
      ? messages[messages.length - 1].id
      : null;

  return (
    <div className="qa-app-shell" data-quiet={messages.length === 0 || undefined}>
      <QaSessionDrawer
        open={drawerOpen}
        sessions={snapshot.sessions}
        activeId={snapshot.activeSessionId}
        onSelect={(id) => {
          switchQaSession(id);
          setDrawerOpen(false);
        }}
        onDelete={(id, title) => setDeleteTarget({ id, title })}
        onCreate={() => {
          createQaSession();
          setDrawerOpen(false);
        }}
        onOpenSettings={() => {
          setSettingsOpen(true);
          setDrawerOpen(false);
        }}
        onRenameRequest={(id, title) => {
          setRenameTarget({ id, title });
          setRenameTitle(title);
        }}
      />
      <div className={`qa-stage ${drawerOpen ? "is-pushed" : ""}`}>

      <header className="qa-header">
        <div className="qa-header-left">
          <button type="button" className="qa-icon-btn" onClick={onClose} aria-label="返回">
            <ChevronLeft size={34} strokeWidth={1.16} />
          </button>
        </div>
        <button type="button" className="qa-header-center" aria-label="連線倉庫" onClick={() => setRepoSheetOpen(true)}>
          <span className="qa-header-title">工坊</span>
          {repoConnected && <span className="qa-header-sub">已連線倉庫</span>}
        </button>
        <div className="qa-header-right">
          <button
            type="button"
            className="qa-icon-btn"
            onClick={() => setApiLogOpen(true)}
            aria-label="呼叫記錄"
            title="檢視工坊的 AI 呼叫記錄"
          >
            <History size={24} strokeWidth={1.42} />
          </button>
          <button type="button" className="qa-icon-btn" onClick={() => setDrawerOpen((v) => !v)} aria-label="對話記錄">
            <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 3.5h12a3.5 3.5 0 0 1 3.5 3.5v8a3.5 3.5 0 0 1-3.5 3.5H9L4 22v-4.2A3.5 3.5 0 0 1 2.5 15V7A3.5 3.5 0 0 1 6 3.5Z" />
              <path d="M7 9h10M7 13h6" />
            </svg>
          </button>
        </div>
      </header>

      <div className="qa-body hide-scrollbar" ref={bodyRef} onScroll={handleScroll}>
        {messages.length === 0 ? (
          <div className="qa-welcome">
            <div className="qa-welcome-title">有什麼問題？</div>
            {!apiReady && <div className="qa-api-hint" role="status">還沒有可用的 API，請先到設定新增。</div>}
          </div>
        ) : (
          <div className="qa-messages">
            {messages.map((msg) => (
              <QaMessageItem key={msg.id} msg={msg} isStreaming={msg.id === streamingMsgId} onRetry={handleRetry} onViewImage={setViewerImage} onCopy={handleCopyMessage} onEdit={handleEditMessage} />
            ))}
          </div>
        )}
      </div>

      <footer className="qa-composer-wrap">
        <div
          className={`qa-composer ${snapshot.isGenerating ? "is-generating" : ""}`}
          // 打字時輸入列會往下貼；按鈕搶走焦點會讓整列彈回去，這一下就按空了
          onMouseDown={(e) => { if ((e.target as Element).closest("button")) e.preventDefault(); }}
        >
          {pendingImages.length > 0 && (
            <div className="qa-attach-strip">
              {pendingImages.map((url, i) => (
                <div key={i} className="qa-attach-thumb">
                  <button type="button" className="qa-attach-view" onClick={() => setViewerImage(url)} aria-label="檢視圖片">
                    <img src={url} alt="" />
                  </button>
                  <button
                    type="button"
                    className="qa-attach-remove"
                    onClick={() => setPendingImages((current) => current.filter((_, idx) => idx !== i))}
                    aria-label="移除圖片"
                  >
                    <X size={11} strokeWidth={2.4} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {pendingFiles.length > 0 && (
            <div className="qa-file-strip">
              {pendingFiles.map((file) => (
                <span className="qa-file-chip is-removable" key={file.name} title={file.name}>
                  <FileText size={13} />
                  <span>{file.name}</span>
                  <button
                    type="button"
                    onClick={() => setPendingFiles((current) => current.filter((candidate) => candidate.name !== file.name))}
                    aria-label={`移除附件 ${file.name}`}
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
          {repoWritable && (
            <button type="button" className="qa-mode-pill" onClick={toggleWriteMode}>
              {writeMode === "auto" ? "全自動" : "確認後提交"}
            </button>
          )}
          <textarea
            ref={textareaRef}
            className="qa-composer-input hide-scrollbar"
            aria-label="輸入你的問題" placeholder={messages.length ? "輸入你的問題…" : ""}
            rows={1}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              autoGrow();
            }}
          />
          <div className="qa-composer-toolbar">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.json,.csv,.js,.ts,.tsx,.jsx,.html,.css"
              multiple
              hidden
              onChange={(event) => {
                handlePickTextFiles(event.target.files, "composer");
                event.currentTarget.value = "";
              }}
            />
            {visionEnabled && (
              <input
                ref={imageInputRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(event) => {
                  handlePickImages(event.target.files, "composer");
                  event.currentTarget.value = "";
                }}
              />
            )}
            <div className="qa-attach-menu-wrap">
              <button
                type="button"
                className="qa-circle-btn qa-attach-btn"
                onClick={() => setAttachMenuOpen((open) => !open)}
                aria-label="新增附件或圖片" title="附件、倉庫與工具"
                aria-expanded={attachMenuOpen}
              >
                <Plus size={24} strokeWidth={1.2} />
              </button>
              {attachMenuOpen && (
                <div className="qa-attach-menu" onKeyDown={(e) => { if (e.key === "Escape") setAttachMenuOpen(false); }}>
                  <button type="button" onClick={() => { setAttachMenuOpen(false); setRepoSheetOpen(true); }}>
                    <Github size={16} />連線倉庫
                  </button>
                  <button type="button" onClick={() => { setAttachMenuOpen(false); handleClearToolHistory(); }} title="清理工具呼叫記錄（防報錯）">
                    <BrushCleaning size={16} />清理工具呼叫記錄
                  </button>
                  <button type="button" onClick={() => { fileInputRef.current?.click(); setAttachMenuOpen(false); }}>
                    <Paperclip size={15} />
                    上傳附件
                  </button>
                  {visionEnabled && (
                    <button type="button" onClick={() => { imageInputRef.current?.click(); setAttachMenuOpen(false); }}>
                      <ImageIcon size={15} />
                      新增圖片
                    </button>
                  )}
                  {modelName && <span className="qa-model-pill">{modelName}</span>}
                  {messages.length === 0 && (
                    <details className="qa-examples">
                      <summary>工坊說明與範例</summary>
                      <div className="qa-welcome-sub">
                        我是小坊，工坊的駐場工程師。使用問題、報錯排查、部署配置，都可以問我。
                        <br />
                        我還能動手：寫小遊戲 / APP / 劇場直接裝進本機試玩；連線倉庫後我會查原始碼答疑，填了有寫權限的 PAT 還能幫你改程式碼。
                        <br />
                        想創作角色、世界書或美化桌面，找桌面上的小卷更合適。
                      </div>
                      {!apiReady && (
                        <div className="qa-welcome-warn">還沒有可用的 API：請先到「設定 → API 設定」新增 LLM API。</div>
                      )}
                      <div className="qa-suggestions">
                        {SUGGESTIONS.map((text) => (
                          <button
                            key={text}
                            type="button"
                            className="qa-suggestion"
                            onClick={() => {
                              setAttachMenuOpen(false);
                              stickToBottomRef.current = true;
                              void sendQaMessage(text);
                            }}
                          >
                            {text}
                          </button>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              )}
            </div>
            {createdContent.length > 0 && (
              <button
                type="button"
                className="qa-circle-btn qa-preview-btn"
                onClick={() => setPreviewOpen(true)}
                aria-label="預覽本輪建立的內容"
              >
                <Play size={16} />
              </button>
            )}

            {snapshot.isGenerating ? (
              <button type="button" className="qa-circle-btn qa-send-btn is-stop" onClick={stopQaGeneration} aria-label="停止生成">
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                className="qa-circle-btn qa-send-btn"
                onClick={handleSend}
                disabled={(!input.trim() && pendingImages.length === 0 && pendingFiles.length === 0) || snapshot.isCompacting}
                aria-label={snapshot.isCompacting ? "正在整理上下文" : "傳送"}
              >
                <Send size={21} strokeWidth={1.25} />
              </button>
            )}
          </div>
          {(messages.length > 0 || snapshot.isCompacting) && <div
            className={`qa-context-meter ${snapshot.isCompacting ? "is-compacting" : ""}`}
            title="上下文用量：滿 100% 時自動壓縮成摘要並從頭累計"
          >
            <div className="qa-context-meter-track" aria-hidden>
              <i style={{ width: `${Math.min(100, Math.round(snapshot.contextUsage * 100))}%` }} />
            </div>
            <span className="qa-context-meter-label">
              {snapshot.isCompacting ? "壓縮中" : `${Math.min(999, Math.round(snapshot.contextUsage * 100))}%`}
            </span>
          </div>}
        </div>
      </footer>

      {drawerOpen && (
        <button
          type="button"
          className="qa-stage-scrim"
          aria-label="關閉對話列表"
          onClick={() => setDrawerOpen(false)}
        />
      )}
      </div>

      {renameTarget && (
        <div className="qa-rename-backdrop" role="presentation" onClick={() => setRenameTarget(null)}>
          <form
            className="qa-rename-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="qa-rename-dialog-title"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const title = renameTitle.trim();
              if (!title) return;
              renameQaSession(renameTarget.id, title);
              setRenameTarget(null);
            }}
          >
            <div id="qa-rename-dialog-title" className="qa-rename-title">重新命名對話</div>
            <input
              className="qa-rename-input"
              autoFocus
              value={renameTitle}
              maxLength={80}
              aria-label="新對話名稱"
              onChange={(e) => setRenameTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") setRenameTarget(null); }}
            />
            <div className="qa-rename-actions">
              <button type="button" className="qa-rename-cancel" onClick={() => setRenameTarget(null)}>取消</button>
              <button type="submit" className="qa-drawer-new qa-rename-confirm" disabled={!renameTitle.trim()}>確認</button>
            </div>
          </form>
        </div>
      )}

      {deleteTarget && (
        <div className="qa-devnotice-backdrop" onClick={() => setDeleteTarget(null)}>
          <div className="qa-devnotice" role="alertdialog" aria-label="刪除對話確認" onClick={(e) => e.stopPropagation()}>
            <div className="qa-devnotice-title">刪除這個對話？</div>
            <div className="qa-devnotice-text">「{deleteTarget.title}」裡的訊息會全部刪除，無法復原。</div>
            <div className="qa-devnotice-actions is-row">
              <button type="button" className="qa-devnotice-btn" onClick={() => setDeleteTarget(null)}>
                取消
              </button>
              <button
                type="button"
                className="qa-devnotice-btn qa-delete-session"
                onClick={() => {
                  deleteQaSession(deleteTarget.id);
                  setDeleteTarget(null);
                }}
              >
                刪除
              </button>
            </div>
          </div>
        </div>
      )}

      {clearToolsOpen && (
        <div className="qa-devnotice-backdrop" onClick={() => setClearToolsOpen(false)}>
          <div className="qa-devnotice" role="alertdialog" aria-label="清理工具歷史確認" onClick={(e) => e.stopPropagation()}>
            <div className="qa-devnotice-title">清理工具呼叫歷史？</div>
            <div className="qa-devnotice-text">
              將移除本會話上下文中的工具呼叫與工具結果記錄，用於修復原生工具協議的報錯。普通對話內容不會刪除，之前的工具結論仍保留在小坊的回覆文字裡。
            </div>
            <div className="qa-devnotice-actions is-row">
              <button type="button" className="qa-devnotice-btn" onClick={() => setClearToolsOpen(false)}>
                取消
              </button>
              <button type="button" className="qa-devnotice-btn is-primary" onClick={confirmClearToolHistory}>
                清理
              </button>
            </div>
          </div>
        </div>
      )}

      {viewerImage && (
        <div className="qa-image-viewer" role="presentation" onClick={() => setViewerImage(null)}>
          <img src={viewerImage} alt="" />
          <button type="button" className="qa-image-viewer-close" aria-label="關閉" onClick={() => setViewerImage(null)}>
            <X size={20} />
          </button>
        </div>
      )}

      {editingMsg && (
        <div className="qa-edit-backdrop" onClick={() => setEditingMsg(null)}>
          <div className="qa-edit-dialog" role="dialog" aria-label="修改訊息" onClick={(e) => e.stopPropagation()}>
            <div className="qa-edit-head">
              <span className="qa-edit-title">修改訊息（原始內容）</span>
              <button type="button" className="qa-icon-btn" onClick={() => setEditingMsg(null)} aria-label="關閉">
                <X size={16} />
              </button>
            </div>
            <textarea
              className="qa-edit-textarea"
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              spellCheck={false}
              autoFocus
              aria-label="訊息原始內容"
              placeholder="這裡顯示的是訊息的原始內容，不會被前端渲染，可放心檢視特殊標籤。"
            />
            {editingMsg.role === "user" && editImages.length > 0 && (
              <div className="qa-attach-strip">
                {editImages.map((url, index) => (
                  <div className="qa-attach-thumb" key={index}>
                    <button type="button" className="qa-attach-view" onClick={() => setViewerImage(url)} aria-label="檢視圖片">
                      <img src={url} alt="" />
                    </button>
                    <button
                      type="button"
                      className="qa-attach-remove"
                      onClick={() => setEditImages((current) => current.filter((_, candidateIndex) => candidateIndex !== index))}
                      aria-label="移除圖片"
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {editingMsg.role === "user" && editFiles.length > 0 && (
              <div className="qa-file-strip">
                {editFiles.map((file) => (
                  <span className="qa-file-chip is-removable" key={file.name} title={file.name}>
                    <FileText size={13} />
                    <span>{file.name}</span>
                    <button
                      type="button"
                      onClick={() => setEditFiles((current) => current.filter((candidate) => candidate.name !== file.name))}
                      aria-label={`移除附件 ${file.name}`}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {editingMsg.role === "user" && (
              <div className="qa-edit-attachment-row">
                <input
                  ref={editFileInputRef}
                  type="file"
                  accept=".txt,.md,.json,.csv,.js,.ts,.tsx,.jsx,.html,.css"
                  multiple
                  hidden
                  onChange={(event) => {
                    handlePickTextFiles(event.target.files, "edit");
                    event.currentTarget.value = "";
                  }}
                />
                {visionEnabled && (
                  <input
                    ref={editImageInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={(event) => {
                      handlePickImages(event.target.files, "edit");
                      event.currentTarget.value = "";
                    }}
                  />
                )}
                <div className="qa-attach-menu-wrap">
                  <button
                    type="button"
                    className="qa-circle-btn qa-attach-btn"
                    onClick={() => setEditAttachMenuOpen((open) => !open)}
                    aria-label="新增附件或圖片"
                    aria-expanded={editAttachMenuOpen}
                  >
                    <Plus size={17} />
                  </button>
                  {editAttachMenuOpen && (
                    <div className="qa-attach-menu is-edit">
                      <button type="button" onClick={() => { editFileInputRef.current?.click(); setEditAttachMenuOpen(false); }}>
                        <Paperclip size={15} />
                        上傳附件
                      </button>
                      {visionEnabled && (
                        <button type="button" onClick={() => { editImageInputRef.current?.click(); setEditAttachMenuOpen(false); }}>
                          <ImageIcon size={15} />
                          新增圖片
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
            {editingMsg.role === "user" && editResendBlockReason && (
              <div className="qa-edit-warning" role="status">{editResendBlockReason}</div>
            )}
            {editingMsg.role === "user" && !editResendBlockReason && (
              <div className="qa-edit-hint">儲存並傳送會刪除這則訊息和後面的回覆，再依修改後的內容重新產生。</div>
            )}
            <div className="qa-edit-actions">
              <button type="button" className="qa-devnotice-btn" onClick={() => setEditingMsg(null)}>
                取消
              </button>
              <button
                type="button"
                className={`qa-devnotice-btn ${editingMsg.role === "assistant" ? "is-primary" : ""}`}
                onClick={() => handleSaveEdit(false)}
                disabled={editIsEmpty || snapshot.isGenerating || snapshot.isCompacting}
              >
                儲存
              </button>
              {editingMsg.role === "user" && (
                <button
                  type="button"
                  className="qa-devnotice-btn is-primary"
                  onClick={() => handleSaveEdit(true)}
                  disabled={editIsEmpty || Boolean(editResendBlockReason) || snapshot.isGenerating || snapshot.isCompacting}
                >
                  儲存並傳送
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {settingsOpen && (
        <QaSettingsSheet onClose={() => setSettingsOpen(false)} onNotice={onNotice} />
      )}

      {apiLogOpen && (
        <QaApiLogSheet onClose={() => setApiLogOpen(false)} onNotice={onNotice} />
      )}

      {repoSheetOpen && (
        <QaRepoSheet onClose={() => setRepoSheetOpen(false)} onSaved={refreshComposerMeta} />
      )}

      {previewOpen && !previewItem && (
        <div className="qa-sheet-backdrop" onClick={() => setPreviewOpen(false)}>
          <div className="qa-sheet qa-preview-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="qa-sheet-head">
              <span className="qa-sheet-title">
                <Play size={16} /> 預覽本輪建立
              </span>
              <button type="button" className="qa-icon-btn" onClick={() => setPreviewOpen(false)} aria-label="關閉">
                <X size={16} />
              </button>
            </div>
            <div className="qa-sheet-body">
              <p className="qa-sheet-note">本次對話裡建立/更新的內容，點開直接測試，返回後回到聊天。</p>
              {createdContent.map((item) => (
                <button
                  key={`${item.type}-${item.refId}`}
                  type="button"
                  className="qa-preview-item"
                  onClick={() => setPreviewItem(item)}
                >
                  {item.type === "app" ? <AppWindow size={17} /> : item.type === "game" ? <Gamepad2 size={17} /> : <Drama size={17} />}
                  <span className="qa-preview-item-title">{item.title}</span>
                  <span className="qa-preview-item-type">
                    {item.type === "app" ? "應用" : item.type === "game" ? "遊戲" : "劇場"}
                  </span>
                  <ChevronRight size={15} />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {previewItem && (
        <div className="qa-preview-runtime">
          {previewItem.type === "app" ? (
            previewApp ? (
              <CustomAppForegroundBoundary
                key={previewApp.id}
                appName={previewApp.name}
                appId={previewApp.id}
                appVersion={previewApp.version}
                manifestId={previewApp.manifest?.id}
                closeLabel="返回"
                onClose={() => setPreviewItem(null)}
              >
                <CustomAppRunner app={previewApp} onClose={() => setPreviewItem(null)} />
              </CustomAppForegroundBoundary>
            ) : (
              <div className="qa-preview-missing">
                <p>這個應用已被解除安裝或找不到了。</p>
                <button type="button" className="qa-sheet-btn is-primary" onClick={() => setPreviewItem(null)}>
                  返回
                </button>
              </div>
            )
          ) : previewItem.type === "game" ? (
            <GameHubApp onClose={() => setPreviewItem(null)} autoOpenLocalId={previewItem.refId} />
          ) : (
            <BlackMarketApp onClose={() => setPreviewItem(null)} autoOpenLocalId={previewItem.refId} />
          )}
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════
   工坊呼叫記錄面板：右上角「呼叫記錄」按鈕進入，
   只展示工坊自己的 LLM 呼叫（與聊天頁底層日誌完全獨立）。
   ══════════════════════════════════════════ */
function QaApiLogSheet({ onClose, onNotice }: { onClose: () => void; onNotice?: (msg: string) => void }) {
  const [logs, setLogs] = useState<DebugInfo[]>(() => [...getQaApiLogs()].reverse());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const refresh = useCallback(() => setLogs([...getQaApiLogs()].reverse()), []);
  useEffect(() => { refresh(); }, [refresh]);

  const handleClear = () => {
    clearQaApiLogs();
    setLogs([]);
    setConfirming(false);
    onNotice?.("已清空工坊呼叫記錄");
  };

  const formatTime = (ts: string) => {
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
  };

  return (
    <div className="qa-sheet-backdrop" onClick={onClose}>
      <div className="qa-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="qa-sheet-head">
          <span className="qa-sheet-title">
            <FileCode2 size={16} /> 呼叫記錄
          </span>
          <div className="qa-sheet-head-actions">
            {logs.length > 0 && (
              <button type="button" className="qa-sheet-btn" onClick={() => (confirming ? handleClear() : setConfirming(true))}>
                <Trash2 size={14} /> {confirming ? "再按一次清空" : "清空"}
              </button>
            )}
            <button type="button" className="qa-icon-btn" onClick={onClose} aria-label="關閉">
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="qa-sheet-body hide-scrollbar qa-log-body">
          {logs.length === 0 ? (
            <p className="qa-sheet-note">
              還沒有工坊的 AI 呼叫記錄。呼叫過模型後，這裡會顯示每次請求的 Prompt 與 AI 原始回覆（含思維鏈），供排查用。
            </p>
          ) : (
            <>
              <p className="qa-sheet-note">
                工坊每次呼叫大模型的記錄，與聊天頁「底層呼叫大模型日誌」互相獨立，互不混入。
              </p>
              <div className="qa-log-list">
                {logs.map((log) => {
                  const isOpen = expandedId === log.id;
                  return (
                    <div key={log.id} className="qa-log-item">
                      <button
                        type="button"
                        className="qa-log-item-head"
                        onClick={() => setExpandedId(isOpen ? null : log.id)}
                      >
                        <div className="qa-log-item-meta">
                          <span className="qa-log-item-time">{formatTime(log.timestamp)}</span>
                          <span className="qa-log-item-detail">
                            {log.model ? `Model: ${log.model}` : ""}
                            {log.model && log.messages.length ? " · " : ""}
                            {log.messages.length} 條訊息
                            {log.usage ? ` · Tokens: ${log.usage.prompt_tokens ?? "—"} / ${log.usage.completion_tokens ?? "—"} / ${log.usage.total_tokens ?? "—"}` : ""}
                          </span>
                        </div>
                        <ChevronRight size={15} className={isOpen ? "qa-log-chevron-open" : ""} />
                      </button>
                      {isOpen && (
                        <div className="qa-log-item-body">
                          <div className="qa-log-label">Prompt（{log.messages.length} 條訊息）</div>
                          {log.messages.map((m, i) => (
                            <div key={i} className="qa-log-entry" data-role={m.role}>
                              <div className="qa-log-entry-role">[{i}] {m.role}</div>
                              <div className="qa-log-entry-content">{m.content}</div>
                            </div>
                          ))}
                          {log.reasoning && (
                            <>
                              <div className="qa-log-label">思維鏈（Reasoning）</div>
                              <pre className="qa-log-response">{log.reasoning}</pre>
                            </>
                          )}
                          <div className="qa-log-label is-danger">AI 原始回覆</div>
                          <pre className="qa-log-response">{log.rawResponse}</pre>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
