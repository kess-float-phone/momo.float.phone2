"use client";

import { firstChar } from "@/lib/first-char";
import { BackIcon } from "@/components/ui/back-icon";
import { readNumber } from "@/lib/number-draft";
import { splitDreamReading } from "@/lib/black-market-builtins";
import { useVisibleInterval } from "@/lib/use-visible-timer";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  Check,
    Copy,
  Eye,
  FileText,
  MessageSquareWarning,
  Pencil,
  Plus,
  MoreHorizontal,
  Download,
  Upload,
  PenLine,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
} from "lucide-react";
import { RewriteReason } from "@/components/ui/rewrite-reason";
import { downloadFile } from "@/lib/download-utils";
import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";

import {
  BLACK_MARKET_DAILY_CHECKIN_CREDITS,
  BLACK_MARKET_UPDATED_EVENT,
  copyBlackMarketTheaterToVault,
  discardBlackMarketSceneSession,
  deleteBlackMarketTheaterProjectionEvent,
  deleteBlackMarketOwnedTheater,
  formatShadowCredits,
  getBlackMarketCatalog,
  normalizeBlackMarketTheaterTemplate,
  getBlackMarketSceneSession,
  upsertLocalTestTheater,
  appendBlackMarketSceneMessage,
  blackMarketRecordText,
  loadAllBlackMarketTheaterProjectionEntries,
  loadBlackMarketSceneSessions,
  loadBlackMarketState,
  startBlackMarketSceneSession,
  syncBlackMarketWallet,
  syncOwnedBlackMarketTheaterSnapshot,
  updateBlackMarketSceneMessageAndTrimAfter,
} from "@/lib/black-market-storage";
import {
  expandBlackMarketMacros,
  generateBlackMarketSceneReply,
  summarizeAndRecordBlackMarketScene,
  withCurrentNames,
} from "@/lib/black-market-scene-engine";
import {
  BlackMarketRequestError,
  checkInBlackMarketCloud,
  deleteBlackMarketTheater,
  fetchBlackMarketTheater,
  fetchPurchasedBlackMarketTheatersCloud,
  fetchBlackMarketTheaters,
  fetchBlackMarketWallet,
  publishBlackMarketTheater,
  purchaseBlackMarketTheaterCloud,
  updateBlackMarketTheater,
} from "@/lib/black-market-client";
import { useAccount } from "@/lib/account-context";
import { loadCharacters } from "@/lib/character-storage";
import { isHiddenIn, visibleIdIn } from "@/lib/character-view";
import { useVisibleCharacters } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import type { Character } from "@/lib/character-types";
import { resolveUserIdentity } from "@/lib/settings-storage";
import type { BlackMarketOwnedTheater, BlackMarketPurchasedTheater, BlackMarketRenderRule, BlackMarketSceneSession, BlackMarketState, BlackMarketTheaterProjectionEntry, BlackMarketTheaterTemplate } from "@/lib/black-market-types";
import { IFRAME_ERROR_CAPTURE_SCRIPT } from "@/lib/qa-iframe-error-bridge";
import { pickDefaultCharacterId } from "@/lib/recent-character";
import { connectionErrorText } from "@/lib/connection-error-text";
import { ErrorText } from "@/components/ui/error-text";
import { RegenerateButton } from "@/components/ui/regenerate-button";

type BlackMarketAppProps = {
  onClose: () => void;
  /** 工坊預覽等場景：掛載後直接開啟該本機劇場的試演入口 */
  autoOpenLocalId?: string;
};

type BlackMarketTab = "market" | "vault" | "ledger" | "studio";
type BlackMarketStudioMode = "published" | "drafts" | "create";
type BlackMarketPreviewMode = "info" | "opening";
type BlackMarketSceneBusy = "reply" | "summary" | null;
type BlackMarketDeleteTarget =
  | { kind: "owned"; localId: string }
  | { kind: "published"; templateId: string }
  | { kind: "draft"; draftId: string }
  | { kind: "record"; entry: BlackMarketTheaterProjectionEntry };
type BlackMarketExternalCanvasRequest = "start" | "resume" | null;
type BlackMarketSceneConfirmAction = "return" | "archive" | "restart" | "summary" | "leaveDraft" | "newPrice";
type BlackMarketNotice = {
  id: number;
  tone: "success" | "error" | "info";
  text: string;
};

const MARKET_TABS: Array<{ id: BlackMarketTab; label: string }> = [
  { id: "market", label: "市場" },
  { id: "vault", label: "暗櫃" },
  { id: "ledger", label: "流水" },
  { id: "studio", label: "發布" },
];

const BLACK_MARKET_THEATER_FRAME_MIN_HEIGHT = 320;
const BLACK_MARKET_THEATER_FRAME_COLLAPSE_THRESHOLD = 900;
const BLACK_MARKET_THEATER_FRAME_COLLAPSED_HEIGHT = 620;
const BLACK_MARKET_REPLY_FRAME_MIN_HEIGHT = 90;
const BLACK_MARKET_STUDIO_DRAFTS_KEY = "ai_phone_black_market_studio_drafts_v1";
// 註冊 localStorage → kv-db 遷移：老版本存在 localStorage 裡的草稿在首次進入時收編進 kv
registerKvMigration(BLACK_MARKET_STUDIO_DRAFTS_KEY);
const BLACK_MARKET_STUDIO_TEST_USER_SAMPLE = "你剛才到底想隱瞞什麼？";
const BLACK_MARKET_STUDIO_TEST_ASSISTANT_SAMPLE = `*他猛地攥緊袖口，呼吸停了一拍。*

【秘密】我確實一直知道答案，只是我不想讓你聽見我親口承認。

\`\`\`html
<style>
  body{margin:0;background:#050608;color:#ecfdf5;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;padding:12px}
  .probe{border:1px solid rgba(0,255,102,.28);padding:12px;background:rgba(0,255,102,.06)}
  button{margin-top:10px;border:1px solid #00ff66;background:transparent;color:#00ff66;padding:8px 10px}
</style>
<div class="probe">
  <b>INTERACTION TEST</b>
  <p>這是一段 ASSISTANT 回覆中的 html 畫布。</p>
  <button data-action="繼續追問這個秘密">繼續追問</button>
</div>
\`\`\``;

type TheaterDraft = {
  title: string;
  codeName: string;
  subtitle: string;
  synopsis: string;
  storyText: string;
  tagsText: string;
  price: string;
  authorName: string;
  openingHtml: string;
  allowExternalControl: boolean;
  aiInstruction: string;
  outputContract: string;
  renderRulesText: string;
  renderCss: string;
  memorySummaryPrompt: string;
};

type BlackMarketStudioDraft = {
  id: string;
  title: string;
  draft: TheaterDraft;
  sourceTemplateId?: string;
  sourceTemplateTitle?: string;
  /** 關聯釋出檔案後,本機又存過草稿但還沒提交更新時為 true;更新發布成功後清除 */
  hasUnpublishedChanges?: boolean;
  /**
   * 來源標記:從資源集市匯入時記錄集市裡的檔案路徑。別人的作品,本機可用,
   * 但不能上架到黑市。存草稿、匯出再匯入都會帶著它,防止洗掉出處。
   */
  importedFrom?: string;
  createdAt: string;
  updatedAt: string;
};

/** 連線問題說中文，其他的照原本的原因 */
const failureText = (err: unknown, fallback: string) => connectionErrorText(err) ?? (err instanceof Error ? err.message : fallback);

function formatBlackMarketDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    // 不是今年的寫出年份，才分得出是哪一年
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" as const }),
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function generateBlackMarketFileNumber(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const prefix = letters[Math.floor(Math.random() * letters.length)] || "X";
  const slot = Math.floor(Math.random() * 10);
  const suffix = Date.now().toString(36).slice(-3).toUpperCase();
  return `${prefix}${slot}-${suffix}`;
}

function getBlackMarketFileNumber(template: BlackMarketTheaterTemplate): string {
  return template.fileNumber?.trim() || "AUTO";
}

function isFullBlackMarketTheater(template: BlackMarketTheaterTemplate): boolean {
  return Boolean(template.openingHtml && template.aiInstruction);
}

function escapeSceneHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeRenderHtml(value: string): string {
  return value
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/\son\w+=(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "");
}

function sanitizeRenderCss(value: string): string {
  return value.replace(/<\/?style\b[^>]*>/gi, "").replace(/<\/?script\b[^>]*>/gi, "");
}

function preserveRenderedHtmlSegment(value: string): string {
  return escapeSceneHtml(value).replace(/\n/g, "<br />");
}

function restoreRenderedHtmlMarkers(html: string, renderedSegments: Array<{ marker: string; html: string }>): string {
  let restored = html;
  for (let pass = 0; pass <= renderedSegments.length; pass += 1) {
    let changed = false;
    for (const segment of renderedSegments) {
      if (!restored.includes(segment.marker)) continue;
      restored = restored.split(segment.marker).join(segment.html);
      changed = true;
    }
    if (!changed) break;
  }
  return restored.replace(/\uE000BM_RENDER_\d+\uE000/g, "");
}

type BlackMarketReplySegment =
  | { type: "text"; content: string }
  | { type: "html"; content: string };

/** 畫布以外的文字：拿掉多包的程式碼框、沒寫完的畫布和截斷的標記，不讓代碼露在內文裡 */
function cleanSceneText(text: string): string {
  return text
    .replace(/```html[\s\S]*$/i, "")
    .replace(/^[ \t]*```[a-z]*[ \t]*$/gim, "")
    .replace(/\n[ \t]*【[^】]*$/, "");
}

function splitBlackMarketReplyContent(content: string): BlackMarketReplySegment[] {
  const segments: BlackMarketReplySegment[] = [];
  const regex = /```html[^\n]*\n([\s\S]*?)```/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    const before = cleanSceneText(content.slice(lastIndex, match.index));
    if (before.trim()) segments.push({ type: "text", content: before });
    const html = match[1]?.trim();
    if (html) segments.push({ type: "html", content: html });
    lastIndex = match.index + match[0].length;
  }

  const rest = cleanSceneText(content.slice(lastIndex));
  if (rest.trim()) segments.push({ type: "text", content: rest });
  return segments.length > 0 ? segments : [{ type: "text", content: content.trim() ? "這一輪的畫面沒有寫完，再生成一次就好。" : "" }];
}

function normalizeRegexFlags(flags: string): string {
  const unique = Array.from(new Set(flags.split("").filter(flag => "dgimsuvy".includes(flag))));
  if (!unique.includes("g")) unique.push("g");
  return unique.join("");
}

function createBlackMarketTheaterFrameSrcDoc(html: string, frameId: string): string {
  const body = html.trim();
  const base = /<html[\s>]/i.test(body)
    ? body
    : `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
</head>
<body>
${body}
</body>
</html>`;

  const bridge = `<style>
html,body{
  overflow:hidden!important;
  -webkit-overflow-scrolling:touch;
  min-height:0!important;
}
</style>
<script>
(function(){
  var frameId = ${JSON.stringify(frameId)};
  function measureHeight(){
    var body = document.body;
    if (!body) return ${BLACK_MARKET_THEATER_FRAME_MIN_HEIGHT};
    var bodyRect = body.getBoundingClientRect();
    var height = bodyRect.height;
    for (var i = 0; i < body.children.length; i++) {
      var child = body.children[i];
      var rect = child.getBoundingClientRect();
      if (rect.width || rect.height) height = Math.max(height, rect.bottom - bodyRect.top);
    }
    return Math.max(Math.ceil(height), ${BLACK_MARKET_THEATER_FRAME_MIN_HEIGHT});
  }
  function sendHeight(){
    var height = measureHeight();
    parent.postMessage({ source: 'black-market-theater-frame', type: 'resize', id: frameId, height: height }, '*');
  }
  function scheduleHeight(){
    requestAnimationFrame(function(){
      sendHeight();
      requestAnimationFrame(sendHeight);
    });
  }
  var existing = window.Theater || {};
  window.Theater = Object.assign({
    startScene: function(payload){ parent.postMessage({ source:'black-market-theater', type:'startScene', payload: payload || {} }, '*'); },
    sendUserAction: function(text){ parent.postMessage({ source:'black-market-theater', type:'sendUserAction', text: text || '' }, '*'); },
    endScene: function(){ parent.postMessage({ source:'black-market-theater', type:'endScene' }, '*'); }
  }, existing);
  window.addEventListener('load', scheduleHeight);
  window.addEventListener('resize', scheduleHeight);
  document.addEventListener('click', scheduleHeight, true);
  document.addEventListener('toggle', scheduleHeight, true);
  document.addEventListener('transitionend', scheduleHeight, true);
  document.addEventListener('animationend', scheduleHeight, true);
  if (window.MutationObserver) {
    new MutationObserver(scheduleHeight).observe(document.documentElement, {
      attributes: true,
      childList: true,
      subtree: true,
      characterData: true
    });
  }
  if (window.ResizeObserver) {
    var ro = new ResizeObserver(scheduleHeight);
    ro.observe(document.documentElement);
    if (document.body) ro.observe(document.body);
  }
  setTimeout(sendHeight, 80);
  setTimeout(sendHeight, 500);
  setTimeout(sendHeight, 1600);
})();
</script>`;

  return /<\/body>/i.test(base) ? base.replace(/<\/body>/i, `${IFRAME_ERROR_CAPTURE_SCRIPT}${bridge}</body>`) : `${base}${IFRAME_ERROR_CAPTURE_SCRIPT}${bridge}`;
}

function createBlackMarketReplyFrameSrcDoc(html: string, frameId: string): string {
  const body = html.trim();
  const base = /<html[\s>]/i.test(body)
    ? body
    : `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
</head>
<body>
${body}
</body>
</html>`;

  const bridge = `<script>
(function(){
  var frameId = ${JSON.stringify(frameId)};
  function measureHeight(){
    var body = document.body;
    if (!body) return ${BLACK_MARKET_REPLY_FRAME_MIN_HEIGHT};
    var bodyRect = body.getBoundingClientRect();
    var height = bodyRect.height;
    for (var i = 0; i < body.children.length; i++) {
      var child = body.children[i];
      var rect = child.getBoundingClientRect();
      if (rect.width || rect.height) height = Math.max(height, rect.bottom - bodyRect.top);
    }
    return Math.max(Math.ceil(height), ${BLACK_MARKET_REPLY_FRAME_MIN_HEIGHT});
  }
  function sendHeight(){
    var height = measureHeight();
    parent.postMessage({ source: 'black-market-reply-canvas', type: 'resize', id: frameId, height: height }, '*');
  }
  function scheduleHeight(){
    requestAnimationFrame(function(){
      sendHeight();
      requestAnimationFrame(sendHeight);
    });
  }
  window.Theater = window.Theater || {
    startScene: function(payload){ parent.postMessage({ source:'black-market-theater', type:'startScene', payload: payload || {} }, '*'); },
    sendUserAction: function(text){ parent.postMessage({ source:'black-market-theater', type:'sendUserAction', text: text || '' }, '*'); },
    endScene: function(){ parent.postMessage({ source:'black-market-theater', type:'endScene' }, '*'); }
  };
  document.addEventListener('click', function(event){
    var target = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
    if (!target) return;
    event.preventDefault();
    parent.postMessage({ source:'black-market-theater', type:'sendUserAction', text: target.getAttribute('data-action') || target.textContent || '' }, '*');
  }, true);
  window.addEventListener('load', scheduleHeight);
  window.addEventListener('resize', scheduleHeight);
  document.addEventListener('click', scheduleHeight, true);
  document.addEventListener('toggle', scheduleHeight, true);
  document.addEventListener('transitionend', scheduleHeight, true);
  document.addEventListener('animationend', scheduleHeight, true);
  if (window.MutationObserver) {
    new MutationObserver(scheduleHeight).observe(document.documentElement, {
      attributes: true,
      childList: true,
      subtree: true,
      characterData: true
    });
  }
  if (window.ResizeObserver) {
    var ro = new ResizeObserver(scheduleHeight);
    ro.observe(document.documentElement);
    if (document.body) ro.observe(document.body);
  }
  setTimeout(sendHeight, 80);
  setTimeout(sendHeight, 500);
  setTimeout(sendHeight, 1600);
})();
</script>`;

  return /<\/body>/i.test(base) ? base.replace(/<\/body>/i, `${IFRAME_ERROR_CAPTURE_SCRIPT}${bridge}</body>`) : `${base}${IFRAME_ERROR_CAPTURE_SCRIPT}${bridge}`;
}

/** 找到最近的縱向滾動祖先（用於 iframe 高度變化時的手動滾動錨定） */
function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const style = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY)) return node;
    node = node.parentElement;
  }
  return null;
}

/**
 * iframe 高度非同步上報（載入後 80/500/1600ms 修正）時，若 iframe 整體位於
 * 滾動視口上方，內容會被向下頂、視口裡的內容瞬間上移（iOS 無滾動錨定）。
 * 這裡手動補償 scrollTop 保持視覺穩定；配套 CSS 已關掉原生 overflow-anchor，
 * 避免 Chrome 雙重補償。返回 setter：記下補償量再更新高度。
 */
function useAnchoredFrameHeight(
  iframeRef: { current: HTMLIFrameElement | null },
  minHeight: number,
): [number, (next: number) => void] {
  const [height, setHeight] = useState(minHeight);
  const heightRef = useRef(minHeight);
  const pendingAdjustRef = useRef(0);

  const applyHeight = (raw: number) => {
    const next = Math.max(minHeight, Math.round(raw));
    const prev = heightRef.current;
    if (next === prev) return;
    const el = iframeRef.current;
    const scroller = findScrollParent(el);
    if (el && scroller) {
      if (next < prev) {
        // 貼底鉗位保護：縮小會減短 scrollHeight，若剩餘可滾距離不夠，
        // scrollTop 會被瀏覽器鉗位、視口瞬間上跳——此時放棄本次縮小，
        // 等橋接指令碼下次上報（離開底部後）再收緊。
        const slack = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
        if (prev - next > slack - 4) return;
      }
      const frameBottom = el.getBoundingClientRect().bottom;
      const viewTop = scroller.getBoundingClientRect().top;
      if (frameBottom <= viewTop + 1) pendingAdjustRef.current += next - prev;
    }
    heightRef.current = next;
    setHeight(next);
  };

  useLayoutEffect(() => {
    if (!pendingAdjustRef.current) return;
    const scroller = findScrollParent(iframeRef.current);
    if (scroller) scroller.scrollTop += pendingAdjustRef.current;
    pendingAdjustRef.current = 0;
  });

  return [height, applyHeight];
}

/** 終端時鐘（獨立元件：避免每秒把整個黑市頁拉著重渲染） */
function BlackMarketTerminalClock() {
  const [time, setTime] = useState("00:00:00");
  useEffect(() => {
    const tick = () => {
      const date = new Date();
      const pad = (value: number) => String(value).padStart(2, "0");
      setTime(`${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`);
    };
    tick();
  }, []);
  useVisibleInterval(() => {
    const date = new Date();
    const pad = (value: number) => String(value).padStart(2, "0");
    setTime(`${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`);
  }, 1000);
  return <>{time}</>;
}

/** 假延遲數字（獨立元件：避免每 2.6 秒整頁重渲染） */
function BlackMarketLatencyMeter() {
  const [latency, setLatency] = useState(147);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setLatency(118 + Math.floor(Math.random() * 74));
    }, 2600);
    return () => window.clearInterval(timer);
  }, []);
  return <>{latency}ms</>;
}

function BlackMarketTheaterHtmlFrame({
  html,
  title,
  allowExternalControl = false,
  collapsible = false,
}: {
  html: string;
  title: string;
  allowExternalControl?: boolean;
  collapsible?: boolean;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [frameId] = useState(() => `bm_theater_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const [height, applyHeight] = useAnchoredFrameHeight(iframeRef, BLACK_MARKET_THEATER_FRAME_MIN_HEIGHT);
  const applyHeightRef = useRef(applyHeight);
  applyHeightRef.current = applyHeight;
  const [collapsed, setCollapsed] = useState(false);
  const srcDoc = useMemo(() => createBlackMarketTheaterFrameSrcDoc(html, frameId), [frameId, html]);
  const canCollapse = collapsible && height > BLACK_MARKET_THEATER_FRAME_COLLAPSE_THRESHOLD;
  const displayedHeight = canCollapse && collapsed
    ? Math.min(height, BLACK_MARKET_THEATER_FRAME_COLLAPSED_HEIGHT)
    : height;

  useEffect(() => {
    setCollapsed(false);
  }, [html]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;
      const record = data as Record<string, unknown>;
      const isBridgeResize = record.source === "black-market-theater-frame" && record.type === "resize" && record.id === frameId;
      const isLegacyResize = record.source === "black-market-theater" && record.type === "resize";
      if (!isBridgeResize && !isLegacyResize) return;
      const nextHeight = Number(record.height);
      if (!Number.isFinite(nextHeight)) return;
      applyHeightRef.current(nextHeight);
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [frameId]);

  return (
    <div className="cp-black-market-frame-wrap">
      <iframe
        ref={iframeRef}
        title={title}
        className="cp-black-market-preview-frame"
        sandbox={allowExternalControl ? "allow-scripts allow-same-origin" : "allow-scripts"}
        allow="autoplay"
        scrolling="no"
        srcDoc={srcDoc}
        style={{ height: displayedHeight, touchAction: "pan-y" }}
      />
      {canCollapse ? (
        <button
          type="button"
          className="cp-black-market-frame-toggle"
          onClick={() => setCollapsed(value => !value)}
        >
          {collapsed ? "展開完整開場" : "收起開場"}
        </button>
      ) : null}
    </div>
  );
}

function renderSceneMessageHtml(content: string, template?: BlackMarketTheaterTemplate): string {
  let text = content;
  const renderedSegments: Array<{ marker: string; html: string }> = [];
  if (!template || template.renderRules.length === 0) return escapeSceneHtml(text).replace(/\n/g, "<br />");
  for (const rule of template.renderRules) {
    try {
      const regex = new RegExp(rule.pattern, normalizeRegexFlags(rule.flags));
      text = text.replace(regex, (...args: unknown[]) => {
        const full = String(args[0] ?? "");
        const hasNamedGroups = typeof args[args.length - 1] === "object" && args[args.length - 1] !== null;
        const captureEnd = hasNamedGroups ? args.length - 3 : args.length - 2;
        const captures = args.slice(1, captureEnd).map(value => String(value ?? ""));
        const namedGroups = hasNamedGroups ? args[args.length - 1] as Record<string, unknown> : null;
        let output = rule.template || "<span>$&</span>";
        // 一次換完：角色回覆裡自己寫的「$2」不再被當成欄位，$10 也不會被當成 $1 加一個 0
        output = output.replace(/\$(?:&|<([^>]+)>|(\d{1,2}))/g, (token, name: string | undefined, digits: string | undefined) => {
          if (token === "$&") return preserveRenderedHtmlSegment(full);
          if (name !== undefined) return namedGroups ? preserveRenderedHtmlSegment(String(namedGroups[name] ?? "")) : token;
          for (const key of [digits!, digits!.slice(0, 1)]) {
            if (Number(key) >= 1 && Number(key) <= captures.length) return preserveRenderedHtmlSegment(captures[Number(key) - 1]) + digits!.slice(key.length);
          }
          return token;
        });
        const marker = `\uE000BM_RENDER_${renderedSegments.length}\uE000`;
        renderedSegments.push({ marker, html: sanitizeRenderHtml(output) });
        return marker;
      });
    } catch {
      continue;
    }
  }
  const html = escapeSceneHtml(text).replace(/\n/g, "<br />");
  return restoreRenderedHtmlMarkers(html, renderedSegments);
}

/** 有象徵解讀的回覆：先看到夢，解讀收在最後，點了才展開 */
function renderSceneReplyHtml(content: string, template?: BlackMarketTheaterTemplate): string {
  const { dream, reading } = splitDreamReading(content);
  if (!reading || !template?.renderRules.some(rule => rule.id === "sym")) return renderSceneMessageHtml(content, template);
  return `${renderSceneMessageHtml(dream, template)}<details class="cp-bm-reading"><summary>看看可能的解讀</summary>${renderSceneMessageHtml(reading, template)}</details>`;
}

function BlackMarketReplyHtmlFrame({ html, title, allowExternalControl = false }: { html: string; title: string; allowExternalControl?: boolean }) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [frameId] = useState(() => `bm_reply_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  const [height, applyHeight] = useAnchoredFrameHeight(iframeRef, BLACK_MARKET_REPLY_FRAME_MIN_HEIGHT);
  const applyHeightRef = useRef(applyHeight);
  applyHeightRef.current = applyHeight;
  const srcDoc = useMemo(() => createBlackMarketReplyFrameSrcDoc(html, frameId), [frameId, html]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;
      const record = data as Record<string, unknown>;
      if (record.source !== "black-market-reply-canvas" || record.type !== "resize" || record.id !== frameId) return;
      const nextHeight = Number(record.height);
      if (!Number.isFinite(nextHeight)) return;
      applyHeightRef.current(nextHeight);
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [frameId]);

  return (
    <iframe
      ref={iframeRef}
      title={title}
      className="cp-black-market-reply-frame"
      sandbox={allowExternalControl ? "allow-scripts allow-same-origin" : "allow-scripts"}
      allow="autoplay"
      srcDoc={srcDoc}
      style={{ height }}
    />
  );
}

function BlackMarketSceneMessageContent({
  content,
  template,
  characterName,
  userName,
  messageId,
  allowExternalControl = false,
}: {
  content: string;
  template: BlackMarketTheaterTemplate;
  characterName: string;
  userName: string;
  messageId: string;
  allowExternalControl?: boolean;
}) {
  const segments = useMemo(() => splitBlackMarketReplyContent(content), [content]);

  return (
    <div className="cp-black-market-scene-message-body">
      {segments.map((segment, index) => {
        if (segment.type === "html") {
          return (
            <BlackMarketReplyHtmlFrame
              key={`${messageId}-html-${index}`}
              title={`小劇場回覆畫布 ${index + 1}`}
              html={expandBlackMarketMacros(segment.content, characterName, userName)}
              allowExternalControl={allowExternalControl}
            />
          );
        }
        return (
          <div
            key={`${messageId}-text-${index}`}
            className="cp-black-market-scene-text-segment"
            dangerouslySetInnerHTML={{ __html: renderSceneReplyHtml(segment.content, template) }}
          />
        );
      })}
    </div>
  );
}

function resolveOwnedTemplateIds(state: BlackMarketState): Set<string> {
  return new Set(state.ownedTheaters.map(item => item.remoteTemplateId));
}

function createStarterOpeningHtml(title = "自定義夜間檔案", codeName = "CUSTOM_THEATER"): string {
  return String.raw`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <style>
    *{box-sizing:border-box}
    html,body{margin:0;background:#050608;color:#ecfdf5;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
    body{min-height:100%;display:grid;place-items:center;padding:18px}
    .card{width:min(100%,360px);background:#080c0a;border:1px solid rgba(82,255,158,.22);padding:18px;box-shadow:0 22px 60px rgba(0,0,0,.42)}
    .label{font-size: calc(10px*var(--app-text-scale,1));color:#52ff9e;letter-spacing:.12em}
    h1{margin:9px 0 4px;font-size: calc(23px*var(--app-text-scale,1));line-height:1}
    p{margin:0;color:#a8b7b0;font:calc(13px*var(--app-text-scale,1))/1.7 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;white-space:pre-wrap}
    button{margin-top:16px;min-height:38px;border:0;background:#52ff9e;color:#050608;font:800 calc(12px*var(--app-text-scale,1)) ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;padding:0 14px;cursor:pointer}
  </style>
</head>
<body>
  <main class="card">
    <div class="label">${codeName} // OPENING CANVAS</div>
    <h1>${title}</h1>
    <p>在這裡寫 {{user}} 點選“啟封檔案”後看到的開場劇情、按鈕、動畫和互動。
可以使用 {{char}} 和 {{user}} 宏；真正啟封時會替換為目前角色和綁定使用者人設名。</p>
    <button onclick="Theater.startScene({custom:true})">啟封劇情</button>
  </main>
  <script>
    window.Theater = window.Theater || {
      startScene: function(payload){ parent.postMessage({ source:'black-market-theater', type:'startScene', payload: payload || {} }, '*'); },
      sendUserAction: function(text){ parent.postMessage({ source:'black-market-theater', type:'sendUserAction', text: text || '' }, '*'); },
      endScene: function(){ parent.postMessage({ source:'black-market-theater', type:'endScene' }, '*'); }
    };
    parent.postMessage({ source:'black-market-theater', type:'resize', height: document.documentElement.scrollHeight }, '*');
  </script>
</body>
</html>`;
}

function createDefaultDraft(): TheaterDraft {
  const defaultIntro = "寫一段抓人的檔案介紹：事件起源、開場局面、{{user}} 為什麼會被捲進去。";
  return {
    title: "未命名夜間檔案",
    codeName: "CUSTOM_THEATER",
    subtitle: "",
    synopsis: defaultIntro,
    storyText: defaultIntro,
    tagsText: "劇情,互動,自定義",
    price: "120",
    authorName: "匿名賣家",
    openingHtml: createStarterOpeningHtml(),
    allowExternalControl: false,
    aiInstruction: [
      "【當前劇情背景】{{user}} 剛剛啟封了一份自定義夜間檔案，{{char}} 被捲入這段劇情。請根據開場劇情繼續演繹。",
      "【狀態強制鎖定】在本次夜間通道中，你必須遵守作者設定的劇情規則，不要跳出角色，不要解釋系統。",
      "【行為演繹】結合你原本的人設、與玩家的關係、當前事件壓力，給出有動作、有情緒、有推進的回應。",
      "【下一步行動】回應玩家剛剛說的話，並把劇情往下一步推動。",
    ].join("\n"),
    outputContract: "動作描寫用 *動作* 包裹。重要心理活動可使用【失控】或【秘密】標記，便於自定義樣式渲染。需要完整互動回覆時，可以輸出 ```html 程式碼塊```，該程式碼塊會作為獨立回覆畫布渲染。",
    renderRulesText: JSON.stringify([
      {
        id: "stage",
        name: "舞臺動作",
        pattern: "\\*([^*]{1,160})\\*",
        flags: "g",
        className: "bm-stage-action",
        template: "<span class=\"bm-stage-action\">$1</span>",
      },
      {
        id: "secret",
        name: "秘密揭露",
        pattern: "【秘密】\\s*([\\s\\S]*?)(?=\\n?【(?:失控|秘密|反應)】|$)",
        flags: "g",
        className: "bm-secret-line",
        template: "<div class=\"bm-secret-line\">$1</div>",
      },
    ], null, 2),
    renderCss: [
      ".bm-stage-action{color:#6b7280;font-style:italic;}",
      ".bm-secret-line{margin:8px 0;padding:10px 12px;background:#111827;color:#f9fafb;font-size: calc(13px*var(--app-text-scale,1));line-height:1.55;}",
    ].join("\n"),
    memorySummaryPrompt: "請總結本次夜間通道中發生的關鍵事件、角色暴露出的態度變化、玩家做出的重要選擇，寫成 1 條短期記憶。",
  };
}

function createStudioDraftId(): string {
  return `bm_draft_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeStudioDraftPayload(value: unknown): TheaterDraft {
  const fallback = createDefaultDraft();
  if (!value || typeof value !== "object") return fallback;
  const record = value as Record<string, unknown>;
  return {
    title: String(record.title ?? fallback.title),
    codeName: String(record.codeName ?? fallback.codeName),
    subtitle: String(record.subtitle ?? fallback.subtitle),
    synopsis: String(record.synopsis ?? fallback.synopsis),
    storyText: String(record.storyText ?? fallback.storyText),
    tagsText: String(record.tagsText ?? fallback.tagsText),
    price: String(record.price ?? fallback.price),
    authorName: String(record.authorName ?? fallback.authorName),
    openingHtml: String(record.openingHtml ?? fallback.openingHtml),
    allowExternalControl: record.allowExternalControl === true,
    aiInstruction: String(record.aiInstruction ?? fallback.aiInstruction),
    outputContract: String(record.outputContract ?? fallback.outputContract),
    renderRulesText: String(record.renderRulesText ?? fallback.renderRulesText),
    renderCss: String(record.renderCss ?? fallback.renderCss),
    memorySummaryPrompt: String(record.memorySummaryPrompt ?? fallback.memorySummaryPrompt),
  };
}

function normalizeStudioDraftRecord(value: unknown): BlackMarketStudioDraft | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = String(record.id ?? "").trim();
  if (!id) return null;
  const draft = normalizeStudioDraftPayload(record.draft);
  const now = new Date().toISOString();
  return {
    id,
    title: String(record.title ?? draft.title ?? "未命名草稿").trim() || "未命名草稿",
    draft,
    sourceTemplateId: String(record.sourceTemplateId ?? "").trim() || undefined,
    sourceTemplateTitle: String(record.sourceTemplateTitle ?? "").trim() || undefined,
    hasUnpublishedChanges: record.hasUnpublishedChanges === true ? true : undefined,
    importedFrom: String(record.importedFrom ?? "").trim().slice(0, 400) || undefined,
    createdAt: String(record.createdAt ?? now),
    updatedAt: String(record.updatedAt ?? now),
  };
}

function loadBlackMarketStudioDrafts(): BlackMarketStudioDraft[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(kvGet(BLACK_MARKET_STUDIO_DRAFTS_KEY) || "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeStudioDraftRecord)
      .filter((item): item is BlackMarketStudioDraft => Boolean(item))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

function saveBlackMarketStudioDrafts(items: BlackMarketStudioDraft[]): BlackMarketStudioDraft[] {
  // 不設上限：以前存第 81 份時會悄悄丟掉最舊的草稿
  const next = [...items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (typeof window !== "undefined") {
    kvSet(BLACK_MARKET_STUDIO_DRAFTS_KEY, JSON.stringify(next));
  }
  return next;
}

function createDraftFromTemplate(template: BlackMarketTheaterTemplate): TheaterDraft {
  return {
    title: template.title,
    codeName: template.codeName,
    subtitle: template.subtitle,
    synopsis: template.synopsis,
    storyText: template.storyText,
    tagsText: template.tags.join(","),
    price: String(template.price),
    authorName: template.authorName,
    openingHtml: template.openingHtml,
    allowExternalControl: template.allowExternalControl,
    aiInstruction: template.aiInstruction,
    outputContract: template.outputContract,
    renderRulesText: JSON.stringify(template.renderRules, null, 2),
    renderCss: template.renderCss,
    memorySummaryPrompt: template.memorySummaryPrompt,
  };
}

function parseDraftRenderRules(source: string): BlackMarketRenderRule[] {
  const parsed = JSON.parse(source) as unknown;
  if (!Array.isArray(parsed)) throw new Error("渲染規則必須是 JSON 陣列。");
  return parsed.map((item, index) => {
    if (!item || typeof item !== "object") throw new Error(`第 ${index + 1} 條渲染規則格式錯誤。`);
    const record = item as Record<string, unknown>;
    const id = String(record.id ?? "").trim();
    const pattern = String(record.pattern ?? "").trim();
    if (!id || !pattern) throw new Error(`第 ${index + 1} 條渲染規則缺少 id 或 pattern。`);
    const flags = String(record.flags ?? "g").trim().slice(0, 12) || "g";
    try {
      new RegExp(pattern, normalizeRegexFlags(flags));
    } catch {
      throw new Error(`第 ${index + 1} 條渲染規則的 pattern 寫錯了，套用不到畫面上。`);
    }
    return {
      id,
      name: String(record.name ?? "渲染規則").trim().slice(0, 80),
      pattern,
      flags,
      className: String(record.className ?? "bm-render-rule").trim().slice(0, 120) || "bm-render-rule",
      template: String(record.template ?? "<span>$&</span>").trim().slice(0, 2000) || "<span>$&</span>",
    };
  });
}

function createDraftPreviewTemplate(draft: TheaterDraft, renderRules: BlackMarketRenderRule[]): BlackMarketTheaterTemplate {
  return {
    id: "draft_preview",
    title: draft.title || "測試夜間檔案",
    codeName: draft.codeName || "DRAFT_PREVIEW",
    fileNumber: "AUTO",
    subtitle: draft.subtitle,
    synopsis: draft.synopsis,
    storyText: draft.storyText,
    tags: draft.tagsText.split(/[,\s，、]+/).map(item => item.trim()).filter(Boolean).slice(0, 8),
    rarity: "common",
    glyph: "◆",
    price: readNumber(draft.price) ?? 0,
    authorId: "draft_preview",
    authorName: draft.authorName || "匿名賣家",
    source: "local",
    version: 1,
    durationTurns: 8,
    allowExternalControl: draft.allowExternalControl,
    openingHtml: draft.openingHtml,
    aiInstruction: draft.aiInstruction,
    outputContract: draft.outputContract,
    renderRules,
    renderCss: draft.renderCss,
    memorySummaryPrompt: draft.memorySummaryPrompt,
    purchaseCount: 0,
    rating: 0,
    createdAt: "",
    updatedAt: "",
  };
}

/** 暫存或返回時還沒送出的那句，照場次記著，繼續時放回輸入框；只留在這次開啟期間 */
const sceneDrafts = new Map<string, string>();

/** 還在等的那幾場（回覆或總結）：離開再進來看得到還在寫，不會再送一次 */
const sceneJobs = new Map<string, { kind: "reply" | "summary"; done: Promise<void> }>();
function beginSceneJob(sessionId: string, kind: "reply" | "summary"): () => void {
  let finish!: () => void;
  const job = { kind, done: new Promise<void>(resolve => { finish = resolve; }) };
  sceneJobs.set(sessionId, job);
  return () => {
    if (sceneJobs.get(sessionId) === job) sceneJobs.delete(sessionId);
    finish();
  };
}

export function BlackMarketApp({ onClose, autoOpenLocalId }: BlackMarketAppProps) {
  const { account } = useAccount();
  const [state, setState] = useState<BlackMarketState>(() => loadBlackMarketState());
  const [theaterRecords, setTheaterRecords] = useState<BlackMarketTheaterProjectionEntry[]>(() => loadAllBlackMarketTheaterProjectionEntries());
  const [selectedTab, setSelectedTab] = useState<BlackMarketTab>("market");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [selectedTemplateMode, setSelectedTemplateMode] = useState<BlackMarketPreviewMode>("info");
  const [notice, setNotice] = useState<BlackMarketNotice | null>(null);
  const [communityTheaters, setCommunityTheaters] = useState<BlackMarketTheaterTemplate[]>([]);
  const [communityLoading, setCommunityLoading] = useState(false);
  const [communityError, setCommunityError] = useState<string | null>(null);
  const [communityErrorDialog, setCommunityErrorDialog] = useState<string | null>(null);
  const dismissedCommunityErrorRef = useRef<string | null>(null);
  const [walletBusy, setWalletBusy] = useState<"sync" | "checkin" | "purchase" | null>(null);
  const [studioMode, setStudioMode] = useState<BlackMarketStudioMode>("published");
  const defaultDraft = useMemo(() => createDefaultDraft(), []);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  // 當前編輯的草稿來自資源集市時是集市路徑，否則 null。別人的作品只能本機用，不能上架。
  const [editingImportedFrom, setEditingImportedFrom] = useState<string | null>(null);
  const [studioDrafts, setStudioDrafts] = useState<BlackMarketStudioDraft[]>(() => loadBlackMarketStudioDrafts());
  const studioDraftFileInputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState<TheaterDraft>(() => createDefaultDraft());
  const [publishing, setPublishing] = useState(false);
  const [deletingTemplateId, setDeletingTemplateId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BlackMarketDeleteTarget | null>(null);
  const [recordMenuId, setRecordMenuId] = useState<string | null>(null);
  const [previewNonce, setPreviewNonce] = useState(0);
  const [launchOwnedId, setLaunchOwnedId] = useState<string | null>(null);
  const [launchCharacterId, setLaunchCharacterId] = useState("");
  const [activeScene, setActiveScene] = useState<BlackMarketSceneSession | null>(null);
  const [externalCanvasAllowed, setExternalCanvasAllowed] = useState(false);
  const [externalCanvasRequest, setExternalCanvasRequest] = useState<BlackMarketExternalCanvasRequest>(null);
  const [sceneConfirmAction, setSceneConfirmAction] = useState<BlackMarketSceneConfirmAction | null>(null);
  /** 按下購買後才發現賣家改過價：問過才照新的價格買 */
  const [newPrice, setNewPrice] = useState<{ template: BlackMarketTheaterTemplate; price: number } | null>(null);
  /** 重試時寫的「哪裡不對」：照那則記著，沒重寫成時還在；只放記憶體，不存 */
  const rewriteDraftsRef = useRef(new Map<string, string>());
  const [rewriteReason, setRewriteReason] = useState("");
  const [rewriteTargetId, setRewriteTargetId] = useState<string | null>(null);
  const [sceneInput, setSceneInput] = useState("");
  const [editingSceneMessageId, setEditingSceneMessageId] = useState<string | null>(null);
  const [sceneBusy, setSceneBusy] = useState<BlackMarketSceneBusy>(null);
  /** 上一次沒寫成的原因；messageId 是重寫哪一則沒寫成（她送出的那句不用記） */
  const [sceneFailure, setSceneFailure] = useState<{ sessionId: string; text: string; messageId?: string } | null>(null);
  const [studioTestUserMessage, setStudioTestUserMessage] = useState(BLACK_MARKET_STUDIO_TEST_USER_SAMPLE);
  const [studioTestAssistantMessage, setStudioTestAssistantMessage] = useState(BLACK_MARKET_STUDIO_TEST_ASSISTANT_SAMPLE);
  const fullTheaterRequestsRef = useRef<Record<string, Promise<BlackMarketTheaterTemplate>>>({});

  const builtinCatalog = useMemo(() => getBlackMarketCatalog(), []);
  const characters = useMemo(() => loadCharacters(), []);
  const pickable = useVisibleCharacters("blackmarket", characters);
  const shownRecords = theaterRecords.filter(entry => !isHiddenIn("blackmarket", entry.characterId));
  const catalog = useMemo(() => {
    const seen = new Set<string>();
    return [...communityTheaters, ...builtinCatalog].filter(item => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }, [builtinCatalog, communityTheaters]);
  const ownedTemplateIds = useMemo(() => resolveOwnedTemplateIds(state), [state]);
  const publishedTheaters = useMemo(
    () => communityTheaters.filter(item => item.authorId === account.id || item.authorId === "local_user"),
    [account.id, communityTheaters],
  );
  const selectedTemplate = useMemo(
    // 下架了、或只在本機的：看暗櫃裡存著的那一份
    () => catalog.find(item => item.id === selectedTemplateId)
      ?? state.ownedTheaters.find(item => item.remoteTemplateId === selectedTemplateId)?.templateSnapshot ?? null,
    [catalog, selectedTemplateId, state.ownedTheaters],
  );
  /** 畫面上的名字照現在的：演到一半改了名，標籤和畫布裡的都跟著 */
  const sceneNames = useMemo(() => activeScene && withCurrentNames(activeScene), [activeScene]);
  const launchOwnedTheater = useMemo(
    () => state.ownedTheaters.find(item => item.localId === launchOwnedId) ?? null,
    [launchOwnedId, state.ownedTheaters],
  );
  const selectedOwnedTheater = useMemo(
    () => selectedTemplate ? state.ownedTheaters.find(item => item.remoteTemplateId === selectedTemplate.id) ?? null : null,
    [selectedTemplate, state.ownedTheaters],
  );
  const pendingDeleteOwned = useMemo(
    () => deleteTarget?.kind === "owned"
      ? state.ownedTheaters.find(item => item.localId === deleteTarget.localId) ?? null
      : null,
    [deleteTarget, state.ownedTheaters],
  );
  const pendingDeletePublished = useMemo(
    () => deleteTarget?.kind === "published"
      ? communityTheaters.find(item => item.id === deleteTarget.templateId) ?? null
      : null,
    [deleteTarget, communityTheaters],
  );
  const launchCharacter = useMemo(
    () => characters.find(item => item.id === launchCharacterId) ?? null,
    [characters, launchCharacterId],
  );
  const editingTemplate = useMemo(
    () => editingTemplateId ? communityTheaters.find(item => item.id === editingTemplateId) ?? null : null,
    [communityTheaters, editingTemplateId],
  );
  const editingStudioDraft = useMemo(
    () => editingDraftId ? studioDrafts.find(item => item.id === editingDraftId) ?? null : null,
    [editingDraftId, studioDrafts],
  );
  const resumableLaunchScene = useMemo(() => {
    if (!launchOwnedTheater || !launchCharacterId) return null;
    return loadBlackMarketSceneSessions().find(session =>
      session.localTheaterId === launchOwnedTheater.localId
      && session.characterId === launchCharacterId
      && session.status === "active"
    ) ?? null;
  }, [launchCharacterId, launchOwnedTheater, state]);
  const launchActiveCharacterIds = useMemo(() => {
    if (!launchOwnedTheater) return new Set<string>();
    return new Set(loadBlackMarketSceneSessions()
      .filter(session => session.localTheaterId === launchOwnedTheater.localId && session.status === "active")
      .map(session => session.characterId));
  }, [launchOwnedTheater, state]);
  const draftPreviewRenderRules = useMemo(() => {
    try {
      return parseDraftRenderRules(draft.renderRulesText);
    } catch {
      return [];
    }
  }, [draft.renderRulesText]);
  const draftPreviewTemplate = useMemo(
    () => createDraftPreviewTemplate(draft, draftPreviewRenderRules),
    [draft, draftPreviewRenderRules],
  );

  useEffect(() => {
    const syncState = () => {
      setState(loadBlackMarketState());
      setTheaterRecords(loadAllBlackMarketTheaterProjectionEntries());
    };
    window.addEventListener(BLACK_MARKET_UPDATED_EVENT, syncState);
    return () => window.removeEventListener(BLACK_MARKET_UPDATED_EVENT, syncState);
  }, []);

  useEffect(() => {
    if (!recordMenuId) return undefined;
    const closeRecordMenu = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".cp-black-market-record-menu")) return;
      setRecordMenuId(null);
    };
    document.addEventListener("pointerdown", closeRecordMenu);
    return () => document.removeEventListener("pointerdown", closeRecordMenu);
  }, [recordMenuId]);

  useEffect(() => {
    void loadCommunityTheaters();
  }, []);

  useEffect(() => {
    let active = true;
    setWalletBusy("sync");
    Promise.all([fetchBlackMarketWallet(), fetchPurchasedBlackMarketTheatersCloud()])
      .then(([wallet, purchasedTheaters]) => {
        if (!active) return;
        syncBlackMarketWallet(wallet);
        const added = copyPurchasedTheatersToVault(purchasedTheaters);
        if (added > 0) {
          setNotice({ id: Date.now(), tone: "info", text: `已恢復 ${added} 份已購夜間檔案` });
        }
      })
      .catch(err => {
        if (!active) return;
        setNotice({ id: Date.now(), tone: "error", text: `錢包沒有同步到：${failureText(err, "黑市錢包同步失敗")}` });
      })
      .finally(() => {
        if (active) setWalletBusy(null);
      });
    return () => {
      active = false;
    };
  }, [account.id]);

  // 雲端同步失敗改為一次性彈窗（同一條錯誤只彈一次），不再常駐橫幅——自部署無雲端時介面保持乾淨
  useEffect(() => {
    if (communityError && dismissedCommunityErrorRef.current !== communityError) {
      dismissedCommunityErrorRef.current = communityError;
      setCommunityErrorDialog(communityError);
    }
  }, [communityError]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== "object") return;
      const record = data as Record<string, unknown>;
      if (record.source !== "black-market-theater") return;
      if (record.type === "resize") return;
      if (record.type === "startScene") {
        setNotice({ id: Date.now(), tone: "info", text: activeScene ? "開場畫布已就緒，請輸入你的行動。" : "請先選擇角色並進入小劇場。" });
      }
      if (record.type === "sendUserAction") {
        const text = String(record.text ?? "").trim();
        if (text) {
          if (activeScene) {
            void handleSceneSubmit(text);
          } else {
            setSceneInput(text);
            setNotice({ id: Date.now(), tone: "info", text: "已讀取畫布行動，請先選擇角色進入小劇場。" });
          }
        }
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [activeScene, sceneBusy, sceneInput]);

  /** 每次從最新的存檔改起：畫面上那份可能是舊的，整個存回去會蓋掉別處剛存的 */
  function changeStudioDrafts(change: (latest: BlackMarketStudioDraft[]) => BlackMarketStudioDraft[]): void {
    setStudioDrafts(saveBlackMarketStudioDrafts(change(loadBlackMarketStudioDrafts())));
  }

  function showNotice(tone: BlackMarketNotice["tone"], text: string): void {
    setNotice({ id: Date.now(), tone, text });
  }

  async function ensureFullTheaterTemplate(template: BlackMarketTheaterTemplate): Promise<BlackMarketTheaterTemplate> {
    if (template.source !== "community" || isFullBlackMarketTheater(template)) return template;
    const current = communityTheaters.find(item => item.id === template.id);
    if (current && isFullBlackMarketTheater(current)) return current;
    let request = fullTheaterRequestsRef.current[template.id];
    if (!request) {
      request = fetchBlackMarketTheater(template.id).finally(() => {
        delete fullTheaterRequestsRef.current[template.id];
      });
      fullTheaterRequestsRef.current[template.id] = request;
    }
    const fullTemplate = await request;
    setCommunityTheaters(currentTheaters => [fullTemplate, ...currentTheaters.filter(item => item.id !== fullTemplate.id)]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
    return fullTemplate;
  }

  function copyPurchasedTheatersToVault(theaters: BlackMarketPurchasedTheater[]): number {
    const known = new Set(loadBlackMarketState().ownedTheaters.map(item => item.remoteTemplateId));
    let added = 0;
    for (const theater of theaters) {
      if (known.has(theater.id)) continue;
      const result = copyBlackMarketTheaterToVault(theater, theater.purchasedAt);
      if (result.ok) {
        known.add(theater.id);
        added += 1;
      }
    }
    setState(loadBlackMarketState());
    return added;
  }

  async function restorePurchasedTheatersFromCloud(): Promise<number> {
    const purchased = await fetchPurchasedBlackMarketTheatersCloud();
    return copyPurchasedTheatersToVault(purchased);
  }

  function closeTemplatePreview(): void {
    setSelectedTemplateId(null);
    setSelectedTemplateMode("info");
  }

  function openTemplateInfo(templateId: string): void {
    setSelectedTemplateMode("info");
    setSelectedTemplateId(templateId);
    const template = catalog.find(item => item.id === templateId);
    if (template && template.source === "community" && !isFullBlackMarketTheater(template)) {
      void ensureFullTheaterTemplate(template).catch(err => {
        showNotice("error", failureText(err, "夜間檔案詳情載入失敗"));
      });
    }
  }

  function resolveSceneUserName(character?: Character | null): string {
    if (!character) return "使用者";
    return resolveUserIdentity(character.id, "black_market")?.name?.trim()
      || resolveUserIdentity(character.id, "chat")?.name?.trim()
      || "使用者";
  }

  function expandForNeutralPreview(text: string): string {
    return expandBlackMarketMacros(text, "角色", "使用者");
  }

  function isOwnPublishedTemplate(template: BlackMarketTheaterTemplate): boolean {
    return template.authorId === account.id || template.authorId === "local_user";
  }

  function requiresExternalCanvasPermission(item?: BlackMarketOwnedTheater | null): boolean {
    return item?.templateSnapshot.allowExternalControl === true;
  }

  // 工坊預覽等場景：帶 autoOpenLocalId 開啟時，掛載後直接進入該劇場的試演入口
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (!autoOpenLocalId || autoOpenedRef.current) return;
    const item = loadBlackMarketState().ownedTheaters.find(owned => owned.localId === autoOpenLocalId);
    if (!item) return;
    autoOpenedRef.current = true;
    setSelectedTab("studio");
    setStudioMode("drafts");
    openSceneLauncher(item);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenLocalId]);

  function openSceneLauncher(item: BlackMarketOwnedTheater): void {
    const existing = loadBlackMarketSceneSessions().find(session =>
      session.localTheaterId === item.localId && session.status === "active"
    );
    setLaunchOwnedId(item.localId);
    // 那場的角色已經刪掉的：照平常預選
    const partner = existing && characters.some(item => item.id === existing.characterId) ? existing.characterId : "";
    setLaunchCharacterId((partner && visibleIdIn("blackmarket", partner, characters)) || pickDefaultCharacterId(pickable));
    setExternalCanvasAllowed(false);
    setExternalCanvasRequest(null);
    setActiveScene(null);
    setSceneInput("");
    setEditingSceneMessageId(null);
    setSelectedTemplateId(null);
    setSelectedTemplateMode("info");
  }

  /** 現在這一輪等待：離開或換場之後，舊的那輪回來不動畫面 */
  const sceneRunRef = useRef(0);
  /** 晚到的結果只更新同一場；已經離開或換到別場就不切回去 */
  const showSceneIfSame = (session: BlackMarketSceneSession) => setActiveScene(current => current?.id === session.id ? session : current);

  function closeSceneLayer(): void {
    sceneRunRef.current += 1;
    if (activeScene) {
      // 正在改舊的那句不算：那句本來就在劇情裡
      const unsent = activeScene.status === "active" && !editingSceneMessageId ? sceneInput : "";
      if (unsent.trim()) sceneDrafts.set(activeScene.id, unsent);
      else sceneDrafts.delete(activeScene.id);
    }
    setLaunchOwnedId(null);
    setActiveScene(null);
    setExternalCanvasAllowed(false);
    setExternalCanvasRequest(null);
    setSceneConfirmAction(null);
    setRewriteTargetId(null);
    setSceneInput("");
    setSceneBusy(null);
  }

  function getSceneConfirmMeta(action: BlackMarketSceneConfirmAction): { code: string; title: string; body: string; hint: string; confirmLabel: string; danger?: boolean } {
    if (action === "return") {
      return {
        code: "RETURN_TO_MARKET",
        title: "返回黑市？",
        body: "將關閉目前小劇場視窗，未結束的小劇場對話會保留，之後可從暗櫃繼續。",
        hint: "不會寫入短期記憶，也不會刪除目前進度。",
        confirmLabel: "確認返回",
      };
    }
    if (action === "archive") {
      return {
        code: "SAVE_FOR_LATER",
        title: "稍後繼續？",
        body: "將暫存目前小劇場並返回黑市，之後可從暗櫃重新進入繼續。",
        hint: "目前對話記錄會保留在本機小劇場對話中。",
        confirmLabel: "確認暫存",
      };
    }
    if (action === "restart") {
      return {
        code: "RESTART_SCENE",
        title: "重新開始？",
        body: "這會丟棄目前未結束的小劇場對話，並重新載入開場。",
        hint: "已經寫入短期記憶的總結不會被刪除；目前未總結的劇情會被清空。",
        confirmLabel: "確認重開",
        danger: true,
      };
    }
    if (action === "newPrice" && newPrice) {
      return {
        code: "PRICE_CHANGED",
        title: "賣家改過價了",
        // 符號和數字不拆成兩行
        body: `「${newPrice.template.title}」原本 ${formatShadowCredits(newPrice.template.price).replace(" ", "\u00a0")}，現在是 ${formatShadowCredits(newPrice.price).replace(" ", "\u00a0")}。`,
        hint: "還沒有扣點。按取消就不買。",
        confirmLabel: `用 ${formatShadowCredits(newPrice.price)} 購買`,
      };
    }
    if (action === "leaveDraft") {
      return {
        code: "DRAFT_NOT_SAVED",
        title: "還沒存草稿，要離開嗎？",
        body: "這次在「建立發布」改的內容會不見。",
        hint: "想留著就先按「取消」，再到最下面按「存草稿」。",
        confirmLabel: "不存，離開",
        danger: true,
      };
    }
    return {
      code: "WRITE_MEMORY",
      title: "結束並寫入記憶？",
      body: "將根據目前小劇場記錄生成總結，並寫入該角色的短期記憶。",
      hint: "寫入後該小劇場會標記為已結束。",
      confirmLabel: "確認寫入",
    };
  }

  function requestSceneConfirm(action: BlackMarketSceneConfirmAction): void {
    if (!activeScene) return;
    if (action === "restart" && (sceneBusy || activeScene.status === "ended")) return;
    if (action === "summary" && (sceneBusy || activeScene.status === "ended" || activeScene.messages.length === 0)) return;
    setSceneConfirmAction(action);
  }

  function cancelSceneConfirm(): void {
    setSceneConfirmAction(null);
  }

  function confirmSceneAction(): void {
    const action = sceneConfirmAction;
    if (!action) return;
    setSceneConfirmAction(null);
    if (action === "newPrice") {
      if (newPrice) void handlePurchase({ ...newPrice.template, price: newPrice.price });
      return;
    }
    if (action === "leaveDraft") {
      onClose();
      return;
    }
    if (action === "return" || action === "archive") {
      closeSceneLayer();
      return;
    }
    if (action === "restart") {
      handleSceneRestart();
      return;
    }
    void handleSceneSummary();
  }

  function expandForScene(text: string): string {
    const characterName = sceneNames?.characterName || launchCharacter?.name || "角色";
    const userName = sceneNames?.userName || resolveSceneUserName(launchCharacter);
    return expandBlackMarketMacros(text, characterName, userName);
  }

  function activateSceneFromLauncher(): void {
    if (!launchOwnedTheater) return;
    if (!launchCharacter) {
      showNotice("error", "請先選擇一個角色。");
      return;
    }
    if (resumableLaunchScene) {
      const scene = getBlackMarketSceneSession(resumableLaunchScene.id) ?? resumableLaunchScene;
      setActiveScene(scene);
      setSceneInput(sceneDrafts.get(scene.id) ?? "");
      const job = sceneJobs.get(scene.id);
      if (job) {
        const run = ++sceneRunRef.current;
        setSceneBusy(job.kind);
        void job.done.then(() => {
          if (run !== sceneRunRef.current) return;
          setSceneBusy(null);
          const latest = getBlackMarketSceneSession(scene.id);
          if (latest) showSceneIfSame(latest);
        });
      }
      showNotice("info", "已繼續未結束的小劇場");
      return;
    }
    const result = startBlackMarketSceneSession({
      localTheaterId: launchOwnedTheater.localId,
      characterId: launchCharacter.id,
      characterName: launchCharacter.name,
      userName: resolveSceneUserName(launchCharacter),
    });
    setState(result.state);
    if (!result.ok || !result.session) {
      showNotice("error", result.error || "啟封失敗");
      return;
    }
    setActiveScene(result.session);
    showNotice("success", "小劇場已啟封");
  }

  function startSceneFromLauncher(): void {
    if (!launchOwnedTheater) return;
    if (!launchCharacter) {
      showNotice("error", "請先選擇一個角色。");
      return;
    }
    if (requiresExternalCanvasPermission(launchOwnedTheater) && !externalCanvasAllowed) {
      setExternalCanvasRequest(resumableLaunchScene ? "resume" : "start");
      return;
    }
    activateSceneFromLauncher();
  }

  function confirmExternalCanvasRequest(): void {
    setExternalCanvasAllowed(true);
    setExternalCanvasRequest(null);
    activateSceneFromLauncher();
  }

  function cancelExternalCanvasRequest(): void {
    setExternalCanvasRequest(null);
    showNotice("info", "已取消高階自由畫布啟封");
  }

  async function copySceneMessage(content: string): Promise<void> {
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) throw new Error("這個瀏覽器不能自動複製");
      await navigator.clipboard.writeText(content);
      showNotice("success", "已複製");
    } catch {
      showNotice("error", "複製失敗");
    }
  }

  function beginEditSceneUserMessage(message: BlackMarketSceneSession["messages"][number]): void {
    if (!activeScene || activeScene.status !== "active" || message.role !== "user" || sceneBusy) return;
    setEditingSceneMessageId(message.id);
    setSceneInput(message.content);
    showNotice("info", "編輯後傳送，將重寫這條後面的劇情。");
  }

  async function requestSceneReply(submittedSessionId: string, content: string, replaceFrom?: string, reason = ""): Promise<void> {
    if (sceneJobs.has(submittedSessionId)) return;
    const run = ++sceneRunRef.current;
    const endJob = beginSceneJob(submittedSessionId, "reply");
    setSceneBusy("reply");
    setSceneFailure(null);
    setSceneInput("");
    try {
      const result = await generateBlackMarketSceneReply(submittedSessionId, content, { replaceFrom, reason });
      if (replaceFrom) rewriteDraftsRef.current.delete(replaceFrom);
      showSceneIfSame(result.session);
    } catch (err) {
      // 原因留在最後那句下面，按得到重新生成
      if (run === sceneRunRef.current) setSceneFailure({ sessionId: submittedSessionId, text: failureText(err, "劇情生成失敗"), messageId: replaceFrom });
      const restored = getBlackMarketSceneSession(submittedSessionId);
      if (restored) showSceneIfSame(restored);
    } finally {
      endJob();
      if (run === sceneRunRef.current) setSceneBusy(null);
    }
  }

  /** 最後那句沒有回應、或上次重寫沒成：原因和重新生成放在劇情最後 */
  const unwrittenScene = (() => {
    if (!activeScene || activeScene.status !== "active" || sceneBusy || editingSceneMessageId) return null;
    const failure = sceneFailure?.sessionId === activeScene.id ? sceneFailure : null;
    const last = activeScene.messages[activeScene.messages.length - 1];
    const message = failure?.messageId ? activeScene.messages.find(item => item.id === failure.messageId) : last?.role === "user" ? last : undefined;
    return message ? { message, reason: failure?.text } : null;
  })();

  // 自己送出時捲到新訊息；回覆來時人還在底部才跟著捲，往上翻舊的不拉走
  const sceneFlowRef = useRef<HTMLDivElement>(null);
  const sceneAtBottomRef = useRef(false);
  useLayoutEffect(() => {
    const flow = sceneFlowRef.current;
    if (flow && sceneAtBottomRef.current) flow.scrollTop = flow.scrollHeight;
  }, [activeScene?.messages.length, sceneBusy]);

  async function handleSceneSubmit(text?: string): Promise<void> {
    const content = (text ?? sceneInput).trim();
    if (!activeScene || activeScene.status !== "active" || !content || sceneBusy) return;
    const submittedSessionId = activeScene.id;
    sceneAtBottomRef.current = true;

    const editingId = text === undefined ? editingSceneMessageId : null;
    if (editingId) {
      const target = activeScene.messages.find(message => message.id === editingId && message.role === "user");
      if (!target) {
        setEditingSceneMessageId(null);
        showNotice("error", "找不到要編輯的行動。");
        return;
      }
      const updated = updateBlackMarketSceneMessageAndTrimAfter(submittedSessionId, editingId, content);
      if (updated) setActiveScene(updated);
      setEditingSceneMessageId(null);
      await requestSceneReply(submittedSessionId, content);
      return;
    }

    const withUser = appendBlackMarketSceneMessage(submittedSessionId, "user", content);
    if (withUser) setActiveScene(withUser);
    setEditingSceneMessageId(null);
    await requestSceneReply(submittedSessionId, content);
  }

  async function retrySceneFromAssistantMessage(message: BlackMarketSceneSession["messages"][number], reason = ""): Promise<void> {
    if (!activeScene || activeScene.status !== "active" || message.role !== "assistant" || sceneBusy) return;
    const targetIndex = activeScene.messages.findIndex(item => item.id === message.id);
    if (targetIndex < 0) return;
    const previousUser = [...activeScene.messages.slice(0, targetIndex)].reverse().find(item => item.role === "user");
    if (!previousUser) {
      showNotice("error", "找不到可用於重試的行動。");
      return;
    }
    // 只有畫面先收起來；存檔等新的回覆寫得進去才換，失敗時後面的劇情都還在
    setActiveScene({ ...activeScene, messages: activeScene.messages.slice(0, targetIndex) });
    setEditingSceneMessageId(null);
    if (reason) rewriteDraftsRef.current.set(message.id, reason); else rewriteDraftsRef.current.delete(message.id);
    await requestSceneReply(activeScene.id, previousUser.content, message.id, reason);
  }

  async function retrySceneFromUserMessage(message: BlackMarketSceneSession["messages"][number]): Promise<void> {
    if (!activeScene || activeScene.status !== "active" || message.role !== "user" || sceneBusy) return;
    const isLastMessage = activeScene.messages[activeScene.messages.length - 1]?.id === message.id;
    if (!isLastMessage) return;
    const trimmed = updateBlackMarketSceneMessageAndTrimAfter(activeScene.id, message.id, message.content);
    if (trimmed) setActiveScene(trimmed);
    setEditingSceneMessageId(null);
    await requestSceneReply(activeScene.id, message.content);
  }

  async function handleSceneSummary(): Promise<void> {
    if (!activeScene || sceneBusy || sceneJobs.has(activeScene.id)) return;
    const run = ++sceneRunRef.current;
    const endJob = beginSceneJob(activeScene.id, "summary");
    setSceneBusy("summary");
    try {
      const result = await summarizeAndRecordBlackMarketScene(activeScene.id);
      showSceneIfSame(result.session);
      showNotice("success", "小劇場總結已寫入短期記憶");
    } catch (err) {
      if (run === sceneRunRef.current) showNotice("error", failureText(err, "記憶總結失敗"));
    } finally {
      endJob();
      if (run === sceneRunRef.current) setSceneBusy(null);
    }
  }

  function handleSceneRestart(): void {
    if (!activeScene || sceneBusy || activeScene.status === "ended") return;
    const previous = activeScene;
    const discarded = discardBlackMarketSceneSession(previous.id);
    // 新的一場照現在的名字和身分，不沿用舊場的
    const character = characters.find(item => item.id === previous.characterId);
    const result = startBlackMarketSceneSession({
      localTheaterId: previous.localTheaterId,
      characterId: previous.characterId,
      characterName: character?.name || previous.characterName,
      userName: character ? resolveSceneUserName(character) : previous.userName,
    });
    setState(result.state || discarded.state);
    setSceneInput("");
    setEditingSceneMessageId(null);
    setSceneBusy(null);
    if (!result.ok || !result.session) {
      setActiveScene(null);
      showNotice("error", result.error || "重新開始失敗");
      return;
    }
    setActiveScene(result.session);
    showNotice("success", "已重新開始，小劇場記錄已丟棄");
  }

  function handleDeleteOwned(item: BlackMarketOwnedTheater): void {
    const result = deleteBlackMarketOwnedTheater(item.localId);
    setState(result.state);
    if (!result.ok) {
      showNotice("error", result.error || "刪除失敗");
      return;
    }
    if (launchOwnedId === item.localId) closeSceneLayer();
    setDeleteTarget(null);
    showNotice("success", "已從暗櫃刪除");
  }

  function handleDeleteTheaterRecord(entry: BlackMarketTheaterProjectionEntry): void {
    const result = deleteBlackMarketTheaterProjectionEvent(entry.id);
    setRecordMenuId(null);
    setTheaterRecords(loadAllBlackMarketTheaterProjectionEntries());
    if (!result.ok) {
      showNotice("error", result.error || "刪除失敗");
      return;
    }
    showNotice("success", "已刪除該條小劇場記憶");
  }

  function closeDeleteConfirm(): void {
    if (deletingTemplateId) return;
    setDeleteTarget(null);
  }

  function confirmDeleteTarget(): void {
    if (deleteTarget?.kind === "owned" && pendingDeleteOwned) {
      handleDeleteOwned(pendingDeleteOwned);
      return;
    }
    if (deleteTarget?.kind === "published" && pendingDeletePublished) {
      void handleDeletePublished(pendingDeletePublished);
      return;
    }
    if (deleteTarget?.kind === "draft") handleDeleteStudioDraft(deleteTarget.draftId);
    if (deleteTarget?.kind === "record") handleDeleteTheaterRecord(deleteTarget.entry);
    setDeleteTarget(null);
  }

  /** 這次開著的時候自己發布、修改（theater）或刪除（null）過的：較早送出的清單晚回來時補上 */
  const ownChangesRef = useRef<{ id: string; theater: BlackMarketTheaterTemplate | null }[]>([]);
  const communityRunRef = useRef(0);

  async function loadCommunityTheaters(showResult = false): Promise<void> {
    setCommunityLoading(true);
    setCommunityError(null);
    const seen = ownChangesRef.current.length, run = ++communityRunRef.current;
    try {
      const fetched = await fetchBlackMarketTheaters();
      if (run !== communityRunRef.current) return;
      const theaters = ownChangesRef.current.slice(seen).reduce((list, change) => [
        ...(change.theater ? [change.theater] : []), ...list.filter(item => item.id !== change.id),
      ], fetched).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      setCommunityTheaters(theaters);
      if (showResult) showNotice("success", theaters.length > 0 ? `同步 ${theaters.length} 份夜間檔案` : "共享市場暫時為空");
    } catch (err) {
      const message = failureText(err, "共享市場暫時不可用");
      // 第一次用視窗說，同一個原因再發生時才用底下的提示，不兩個一起跳
      if (showResult && dismissedCommunityErrorRef.current === message) showNotice("error", message);
      setCommunityError(message);
    } finally {
      setCommunityLoading(false);
    }
  }

  async function handleCheckin(): Promise<void> {
    if (walletBusy) return;
    setWalletBusy("checkin");
    try {
      const wallet = await checkInBlackMarketCloud();
      setState(syncBlackMarketWallet(wallet));
      showNotice("success", `簽到成功，+${BLACK_MARKET_DAILY_CHECKIN_CREDITS} SC`);
    } catch (err) {
      showNotice("info", failureText(err, "今天已經簽到過了。"));
    } finally {
      setWalletBusy(null);
    }
  }

  /** 要付信用點的等錢包同步、簽到完；免費的不用等 */
  const purchaseBlocked = (template: BlackMarketTheaterTemplate) => walletBusy === "purchase" || (template.source === "community" && walletBusy !== null);

  async function handlePurchase(template: BlackMarketTheaterTemplate): Promise<void> {
    if (purchaseBlocked(template)) return;
    if (state.ownedTheaters.some(item => item.remoteTemplateId === template.id)) {
      showNotice("info", "已經收入暗櫃。");
      return;
    }
    const otherWork = walletBusy;
    if (!otherWork) setWalletBusy("purchase");
    try {
      const fullTemplate = await ensureFullTheaterTemplate(template);
      // Built-in / local theaters are not in the cloud catalog (the cloud
      // purchase RPC would return theater_not_found), and they are operator
      // freebies — copy them straight into the vault at no cost.
      if (template.source !== "community") {
        const localResult = copyBlackMarketTheaterToVault(fullTemplate);
        if (!localResult.ok) {
          showNotice("error", localResult.error ?? "領取失敗");
          return;
        }
        setState(localResult.state);
        setSelectedTab("vault");
        showNotice("success", "已免費收入暗櫃");
        return;
      }
      const result = await purchaseBlackMarketTheaterCloud(template.id, template.price);
      const copied = copyBlackMarketTheaterToVault(normalizeBlackMarketTheaterTemplate(result.theater) ?? {
        ...fullTemplate,
        purchaseCount: fullTemplate.purchaseCount + 1,
      });
      setState(result.wallet ? syncBlackMarketWallet(result.wallet) : loadBlackMarketState());
      if (copied.ok) {
        setCommunityTheaters(current => current.map(item => item.id === template.id ? { ...item, purchaseCount: item.purchaseCount + 1 } : item));
      }
      setSelectedTab("vault");
      showNotice("success", result.wallet ? "已複製進暗櫃" : "已複製進暗櫃，餘額這次沒更新到");
      return;
    } catch (err) {
      const price = err instanceof BlackMarketRequestError ? err.price : undefined;
      if (price !== undefined) {
        setCommunityTheaters(current => current.map(item => item.id === template.id ? { ...item, price } : item));
        setNewPrice({ template, price });
        setSceneConfirmAction("newPrice");
        return;
      }
      const message = failureText(err, "購買失敗");
      if (message.includes("已經收入暗櫃")) {
        try {
          await restorePurchasedTheatersFromCloud();
        } catch { /* 清單讀不到：下面用手上的內容補 */ }
        const fullTemplate = await ensureFullTheaterTemplate(template);
        // 補回來的可能只有別份：這一份不在暗櫃就用手上的內容補（已經在的不會重複）
        const copied = copyBlackMarketTheaterToVault(fullTemplate);
        try {
          const wallet = await fetchBlackMarketWallet();
          setState(syncBlackMarketWallet(wallet));
        } catch {
          setState(copied.state);
        }
        if (copied.ok) {
          setSelectedTab("vault");
          showNotice("info", "已從購買記錄恢復到暗櫃。");
          return;
        }
      }
      showNotice("error", message);
    } finally {
      if (!otherWork) setWalletBusy(null);
    }
  }

  async function handleOwnTemplateUnseal(template: BlackMarketTheaterTemplate): Promise<void> {
    const existing = state.ownedTheaters.find(item => item.remoteTemplateId === template.id);
    if (existing) {
      openSceneLauncher(existing);
      return;
    }
    let fullTemplate = template;
    try {
      fullTemplate = await ensureFullTheaterTemplate(template);
    } catch (err) {
      showNotice("error", failureText(err, "夜間檔案詳情載入失敗"));
      return;
    }
    const result = copyBlackMarketTheaterToVault(fullTemplate);
    setState(result.state);
    if (result.ok && result.ownedTheater) {
      showNotice("success", "已複製進暗櫃");
      openSceneLauncher(result.ownedTheater);
      return;
    }
    showNotice("error", result.error ?? "啟封失敗");
  }

  async function handleTemplatePrimaryAction(template: BlackMarketTheaterTemplate): Promise<void> {
    if (isOwnPublishedTemplate(template)) {
      await handleOwnTemplateUnseal(template);
      return;
    }
    await handlePurchase(template);
  }

  // 改了還沒存草稿；離開黑市前要先問
  const draftTouchedRef = useRef(false);
  /** 正在編輯的內容換過、改過幾次：慢慢載入的舊內容回來時不蓋掉 */
  const draftSeqRef = useRef(0);

  function updateDraft<K extends keyof TheaterDraft>(key: K, value: TheaterDraft[K]): void {
    draftTouchedRef.current = true;
    draftSeqRef.current += 1;
    setDraft(current => ({ ...current, [key]: value }));
  }

  function clearDraftSampleOnFocus<K extends keyof TheaterDraft>(key: K): void {
    if (editingTemplateId) return;
    const sample = defaultDraft[key];
    setDraft(current => current[key] === sample ? { ...current, [key]: "" } as TheaterDraft : current);
  }

  function clearDraftDescriptionOnFocus(): void {
    if (editingTemplateId) return;
    setDraft(current => (
      current.synopsis === defaultDraft.synopsis || current.storyText === defaultDraft.storyText
        ? { ...current, synopsis: "", storyText: "" }
        : current
    ));
  }

  function updateDraftDescription(value: string): void {
    draftTouchedRef.current = true;
    draftSeqRef.current += 1;
    setDraft(current => ({
      ...current,
      synopsis: value.trim().slice(0, 180),
      storyText: value,
    }));
  }

  function resetDraft(): void {
    draftTouchedRef.current = false;
    draftSeqRef.current += 1;
    setEditingTemplateId(null);
    setEditingDraftId(null);
    setEditingImportedFrom(null);
    setDraft(createDefaultDraft());
    setPreviewNonce(value => value + 1);
  }

  async function beginEditPublished(template: BlackMarketTheaterTemplate): Promise<void> {
    let fullTemplate = template;
    const seq = ++draftSeqRef.current;
    try {
      fullTemplate = await ensureFullTheaterTemplate(template);
    } catch (err) {
      showNotice("error", failureText(err, "夜間檔案詳情載入失敗"));
      return;
    }
    if (seq !== draftSeqRef.current) return;
    setEditingTemplateId(fullTemplate.id);
    setEditingDraftId(null);
    setEditingImportedFrom(null);
    draftTouchedRef.current = false;
    setDraft(createDraftFromTemplate(fullTemplate));
    setStudioMode("create");
    setPreviewNonce(value => value + 1);
  }

  function beginEditStudioDraft(item: BlackMarketStudioDraft): void {
    draftSeqRef.current += 1;
    setEditingTemplateId(null);
    setEditingDraftId(item.id);
    setEditingImportedFrom(item.importedFrom || null);
    draftTouchedRef.current = false;
    setDraft(item.draft);
    setStudioMode("create");
    setPreviewNonce(value => value + 1);
  }

  function handleSaveStudioDraft(): void {
    draftTouchedRef.current = false;
    const now = new Date().toISOString();
    const id = editingDraftId || createStudioDraftId();
    const title = draft.title.trim() || "未命名草稿";
    const existingDraft = editingDraftId ? studioDrafts.find(item => item.id === editingDraftId) : null;
    const sourceTemplateId = editingTemplate?.id || existingDraft?.sourceTemplateId;
    const sourceTemplateTitle = editingTemplate?.title || existingDraft?.sourceTemplateTitle;
    changeStudioDrafts(current => {
      const existing = current.find(item => item.id === id);
      return [
        {
          id,
          title,
          draft,
          sourceTemplateId,
          sourceTemplateTitle,
          // 關聯草稿存了新內容但還沒提交更新：卡片在「已釋出」旁提示有未釋出改動
          hasUnpublishedChanges: sourceTemplateId ? true : undefined,
          // 來源標記跟著草稿走：改了內容再存也洗不掉，否則禁上架形同虛設
          importedFrom: editingImportedFrom || existing?.importedFrom,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
        },
        ...current.filter(item => item.id !== id),
      ];
    });
    // 之後再存、再發布都是同一份，不會多出一張
    setEditingTemplateId(null);
    setEditingDraftId(id);
    showNotice("success", "草稿已儲存");
  }

  function handleDeleteStudioDraft(id: string): void {
    changeStudioDrafts(current => current.filter(item => item.id !== id));
    if (editingDraftId === id) {
      setEditingDraftId(null);
    }
    showNotice("info", "草稿已刪除");
  }

  // 匯出劇場草稿為 JSON 檔案（blob 下載，不觸發頁面重新整理），可發給別人「從檔案匯入」
  async function exportStudioDraftFile(item: BlackMarketStudioDraft): Promise<void> {
    try {
      // 帶上來源標記：集市來的作品匯出再匯入依然禁上架，不能靠轉一手洗掉出處
      const payload = { type: "ai-phone-theater-draft", version: 1, title: item.title, draft: item.draft, importedFrom: item.importedFrom };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      await downloadFile(blob, `${item.title.trim() || "劇場草稿"}.json`);
      showNotice("success", "草稿已匯出為檔案");
    } catch (err) {
      showNotice("error", failureText(err, "匯出失敗"));
    }
  }

  // 已釋出檔案直接匯出為草稿檔案（拉全量模板轉換，不經過建立表單）
  async function exportPublishedTemplateFile(template: BlackMarketTheaterTemplate): Promise<void> {
    try {
      const fullTemplate = await ensureFullTheaterTemplate(template);
      const payload = {
        type: "ai-phone-theater-draft",
        version: 1,
        title: fullTemplate.title,
        draft: createDraftFromTemplate(fullTemplate),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      await downloadFile(blob, `${fullTemplate.title.trim() || "劇場草稿"}.json`);
      showNotice("success", "已匯出為草稿檔案");
    } catch (err) {
      showNotice("error", failureText(err, "匯出失敗"));
    }
  }

  // 匯入草稿 JSON：整張建立表單自動填好（入口在「建立釋出」表單頂部）
  const importRunRef = useRef(0);
  async function importStudioDraftFile(file: File): Promise<void> {
    const run = ++importRunRef.current, seq = draftSeqRef.current;
    try {
      const payload = JSON.parse(await file.text()) as { type?: string; draft?: unknown; title?: string; importedFrom?: unknown };
      if (run !== importRunRef.current) return; // 又選了另一份：用後來那份
      if (seq !== draftSeqRef.current) {
        showNotice("info", "讀檔的時候內容改過了，所以沒有匯入，要匯入再選一次。");
        return;
      }
      if (payload?.type !== "ai-phone-theater-draft" || !payload.draft || typeof payload.draft !== "object" || Array.isArray(payload.draft)) {
        throw new Error("不是有效的劇場草稿檔案（需要從草稿箱「EXPORT」生成）");
      }
      const importedFrom = typeof payload.importedFrom === "string" && payload.importedFrom.trim()
        ? payload.importedFrom.trim().slice(0, 400)
        : null;
      const importedDraft = normalizeStudioDraftPayload(payload.draft);
      draftSeqRef.current += 1;
      setEditingDraftId(null);
      setEditingImportedFrom(importedFrom);
      setEditingTemplateId(null);
      setDraft(importedDraft);
      const title = (typeof payload.title === "string" && payload.title.trim()) || importedDraft.title.trim() || "匯入的劇場";
      showNotice("success", importedFrom
        ? `已匯入草稿「${title}」，這是集市來的作品，可本機使用但不能上架`
        : `已匯入草稿「${title}」，檢查後可存草稿或發布`);
    } catch (err) {
      showNotice("error", failureText(err, "匯入失敗"));
    }
  }

  function buildDraftTemplate(existing?: BlackMarketTheaterTemplate | null): BlackMarketTheaterTemplate {
    const title = draft.title.trim();
    const openingHtml = draft.openingHtml.trim();
    const aiInstruction = draft.aiInstruction.trim();
    if (!title) throw new Error("商品標題不能為空。");
    if (!openingHtml) throw new Error("開場畫布不能為空。");
    if (!aiInstruction) throw new Error("劇情指令不能為空。");
    // 空著是免費；看不懂的、負的不當成免費
    if (draft.price.trim() && !((readNumber(draft.price) ?? -1) >= 0)) throw new Error("定價看不懂，寫成 120 或 1,200 都可以");
    const now = new Date().toISOString();
    return {
      id: existing?.id || `bm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      title,
      codeName: draft.codeName.trim() || "CUSTOM_THEATER",
      fileNumber: existing?.fileNumber?.trim() || generateBlackMarketFileNumber(),
      subtitle: draft.subtitle.trim() || draft.synopsis.trim().slice(0, 56),
      synopsis: draft.synopsis.trim() || draft.storyText.trim().slice(0, 180),
      storyText: draft.storyText.trim() || draft.synopsis.trim(),
      tags: draft.tagsText.split(/[,\s，、]+/).map(tag => tag.trim()).filter(Boolean).slice(0, 8),
      rarity: "common",
      glyph: "◆",
      price: Math.min(500, Math.max(0, Math.round(readNumber(draft.price) ?? 0))),
      authorId: existing?.authorId || account.id,
      authorName: draft.authorName.trim() || account.displayName || "匿名賣家",
      source: "community",
      version: existing ? existing.version + 1 : 1,
      durationTurns: existing?.durationTurns ?? 8,
      allowExternalControl: draft.allowExternalControl,
      openingHtml,
      aiInstruction,
      outputContract: draft.outputContract.trim(),
      renderRules: parseDraftRenderRules(draft.renderRulesText),
      renderCss: draft.renderCss.trim(),
      memorySummaryPrompt: draft.memorySummaryPrompt.trim(),
      purchaseCount: existing?.purchaseCount ?? 0,
      rating: existing?.rating ?? 0,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
  }

  function localTestDraft(): void {
    try {
      const template = { ...buildDraftTemplate(editingTemplate), source: "local" as const };
      // 穩定 key：優先用草稿 id；若是未儲存的新草稿，先存草稿再測，保證重複測試冪等
      let draftId = editingDraftId;
      if (!draftId) {
        draftId = createStudioDraftId();
        const now = new Date().toISOString();
        const title = draft.title.trim() || "未命名草稿";
        setEditingDraftId(draftId);
        // 集市來的作品自動存成草稿也要帶著出處，不然重開就能上架
        changeStudioDrafts(current => [
          {
            id: draftId as string, title, draft, importedFrom: editingImportedFrom || undefined, createdAt: now, updatedAt: now,
            // 從已發布的作品改來的：跟「存草稿」一樣記著是哪一份
            ...(editingTemplate ? { sourceTemplateId: editingTemplate.id, sourceTemplateTitle: editingTemplate.title, hasUnpublishedChanges: true } : {}),
          },
          ...current.filter(item => item.id !== draftId),
        ]);
      }
      const result = upsertLocalTestTheater(draftId, template);
      if (!result.ok || !result.ownedTheater) {
        showNotice("error", result.error || "目前草稿無法測試");
        return;
      }
      setState(result.state);
      openSceneLauncher(result.ownedTheater);
    } catch (err) {
      showNotice("error", failureText(err, "目前草稿無法測試"));
    }
  }

  async function handlePublishDraft(): Promise<void> {
    // 集市匯入的是別人的作品：本機隨便用，但不能借道這裡上架到黑市
    if (editingImportedFrom) {
      showNotice("error", "這是從資源集市匯入的作品，只能本機使用，不能上架");
      return;
    }
    setPublishing(true);
    const seq = draftSeqRef.current;
    try {
      // 關聯釋出：修改已釋出模式用該檔案；否則草稿帶關聯時解析出原檔案 → 同步更新同一條目
      let existingTemplate = editingTemplate;
      const linkedId = !existingTemplate ? editingStudioDraft?.sourceTemplateId?.trim() : undefined;
      if (!existingTemplate && linkedId) {
        try {
          const known = communityTheaters.find(item => item.id === linkedId);
          existingTemplate = known ? await ensureFullTheaterTemplate(known) : await fetchBlackMarketTheater(linkedId);
        } catch (err) {
          // 原檔案已不存在：退化為釋出新檔案，成功後改寫關聯。只是連不上的不能當成不存在，會多出一份
          if (!(err instanceof BlackMarketRequestError) || err.status !== 404) throw err;
          existingTemplate = null;
        }
      }
      const template = buildDraftTemplate(existingTemplate);
      const published = existingTemplate
        ? await updateBlackMarketTheater(template)
        : await publishBlackMarketTheater(template);
      const snapshotSync = existingTemplate
        ? syncOwnedBlackMarketTheaterSnapshot(published)
        : null;
      if (snapshotSync?.updatedCount) {
        setState(snapshotSync.state);
      }
      // 釋出後保留草稿並寫入關聯：標籤變「已釋出」，下次釋出即同步更新，不產生新檔案
      if (editingDraftId) {
        const now = new Date().toISOString();
        changeStudioDrafts(current => current.map(item =>
          item.id === editingDraftId
            ? {
                ...item,
                title: draft.title.trim() || item.title,
                draft,
                sourceTemplateId: published.id,
                sourceTemplateTitle: published.title,
                hasUnpublishedChanges: undefined,
                updatedAt: now,
              }
            : item,
        ));
      }
      ownChangesRef.current.push({ id: published.id, theater: published });
      setCommunityTheaters(current => [published, ...current.filter(item => item.id !== published.id)]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
      setSelectedTab("studio");
      setSelectedTemplateId(published.id);
      if (seq === draftSeqRef.current) {
        draftTouchedRef.current = false;
        setEditingDraftId(null);
        setEditingTemplateId(null);
      } else if (!editingDraftId) {
        // 等的時候又改了：那些還沒存，離開前照樣提醒；再發布就更新這一份
        setEditingTemplateId(published.id);
      }
      setStudioMode("published");
      showNotice(
        "success",
        existingTemplate
          ? snapshotSync?.updatedCount
            ? `夜間檔案已同步修改，並更新 ${snapshotSync.updatedCount} 份暗櫃副本`
            : "夜間檔案已同步修改"
          : "夜間檔案已送入黑市",
      );
    } catch (err) {
      showNotice("error", failureText(err, "發布失敗"));
    } finally {
      setPublishing(false);
    }
  }

  async function handleDeletePublished(template: BlackMarketTheaterTemplate): Promise<void> {
    if (deletingTemplateId) return;
    setDeletingTemplateId(template.id);
    try {
      await deleteBlackMarketTheater({ id: template.id, authorId: template.authorId });
      ownChangesRef.current.push({ id: template.id, theater: null });
      setCommunityTheaters(current => current.filter(item => item.id !== template.id));
      // 清掉指向該檔案的草稿關聯：標籤回「未釋出」，之後釋出會作為新檔案
      if (loadBlackMarketStudioDrafts().some(item => item.sourceTemplateId === template.id)) {
        changeStudioDrafts(current => current.map(item => item.sourceTemplateId === template.id
          ? { ...item, sourceTemplateId: undefined, sourceTemplateTitle: undefined, hasUnpublishedChanges: undefined }
          : item));
      }
      if (selectedTemplateId === template.id) setSelectedTemplateId(null);
      if (editingTemplateId === template.id) resetDraft();
      setDeleteTarget(null);
      showNotice("success", "已從共享市場刪除");
    } catch (err) {
      showNotice("error", failureText(err, "刪除失敗"));
    } finally {
      setDeletingTemplateId(null);
    }
  }

  function renderMarketCard(template: BlackMarketTheaterTemplate) {
    const owned = ownedTemplateIds.has(template.id);
    const own = isOwnPublishedTemplate(template);
    return (
      <article key={template.id} className="cp-black-market-card">
        <div className="cp-black-market-card-top">
          <span className="cp-black-market-id">{getBlackMarketFileNumber(template)}</span>
        </div>
        <div className="cp-black-market-card-title">
          <div>
            <strong>{template.title}</strong>
            <em>賣家 · {template.authorName.trim() || "匿名賣家"}</em>
          </div>
        </div>
        <div className="cp-black-market-card-divider" />
        <p>{expandForNeutralPreview(template.synopsis)}</p>
        <div className="cp-black-market-tags">
          {template.tags.slice(0, 3).map(tag => <span key={tag}>{tag}</span>)}
        </div>
        <div className="cp-black-market-card-actions">
          <button type="button" onClick={() => openTemplateInfo(template.id)}>
            <Eye size={15} />
            介紹
          </button>
          <button
            type="button"
            className="is-primary"
            onClick={() => own ? void handleOwnTemplateUnseal(template) : void handlePurchase(template)}
            disabled={!own && (owned || purchaseBlocked(template))}
          >
            {own ? <Play size={15} /> : owned ? <Check size={15} /> : <Copy size={15} />}
            {own ? "啟封" : owned ? "已擁有" : template.source === "community" ? `購買 · ${formatShadowCredits(template.price)}` : "免費"}
          </button>
        </div>
      </article>
    );
  }

  function renderOwnedCard(item: BlackMarketOwnedTheater) {
    const template = item.templateSnapshot;
    return (
      <article key={item.localId} className="cp-black-market-owned-card">
        <div>
          <span>VAULT ITEM</span>
          <strong>{template.title}</strong>
          <p>{expandForNeutralPreview(template.subtitle || template.synopsis)}</p>
        </div>
        <div className="cp-black-market-owned-meta">
          <span>{getBlackMarketFileNumber(template)}</span>
          <span>{formatBlackMarketDate(item.purchasedAt)}</span>
          <span>{item.useCount > 0 ? `已啟封 ${item.useCount} 次` : "未啟封"}</span>
        </div>
        <div className="cp-black-market-owned-actions">
          <button type="button" onClick={() => openTemplateInfo(template.id)}>介紹</button>
          <button type="button" className="is-primary" onClick={() => openSceneLauncher(item)}>啟封</button>
          <button type="button" className="is-danger" onClick={() => setDeleteTarget({ kind: "owned", localId: item.localId })}>刪除</button>
        </div>
      </article>
    );
  }

  function renderTheaterRecord(entry: BlackMarketTheaterProjectionEntry) {
    const character = characters.find(item => item.id === entry.characterId);
    const menuOpen = recordMenuId === entry.id;
    return (
      <article key={entry.id} className="cp-black-market-record-card">
        <div className="cp-black-market-record-main">
          <span>THEATER MEMORY</span>
          <strong>{entry.theaterTitle || "未命名小劇場"}</strong>
          <p>{blackMarketRecordText(entry.content)}</p>
          <div className="cp-black-market-record-meta">
            <span>{character?.name || entry.characterId}</span>
            <span>{formatBlackMarketDate(entry.timestamp)}</span>
          </div>
        </div>
        <div className="cp-black-market-record-menu">
          <button
            type="button"
            aria-label={`${entry.theaterTitle || "小劇場"} 記錄操作`}
            onClick={() => setRecordMenuId(menuOpen ? null : entry.id)}
          >
            <MoreHorizontal size={16} />
          </button>
          {menuOpen ? (
            <div className="cp-black-market-record-pop">
              <button type="button" onClick={() => { setRecordMenuId(null); setDeleteTarget({ kind: "record", entry }); }}>
                刪除
              </button>
            </div>
          ) : null}
        </div>
      </article>
    );
  }

  const pendingDeleteTitle = pendingDeleteOwned?.templateSnapshot.title || pendingDeletePublished?.title
    || (deleteTarget?.kind === "draft" ? studioDrafts.find(item => item.id === deleteTarget.draftId)?.title : "")
    || (deleteTarget?.kind === "record" ? deleteTarget.entry.theaterTitle || "未命名小劇場" : "")
    || "";
  const pendingDeleteBusy = deleteTarget?.kind === "published" && pendingDeletePublished
    ? deletingTemplateId === pendingDeletePublished.id
    : false;
  const rewriteTarget = rewriteTargetId ? activeScene?.messages.find(message => message.id === rewriteTargetId) : undefined;
  const sceneConfirmMeta = sceneConfirmAction ? getSceneConfirmMeta(sceneConfirmAction) : null;

  return (
    <div className="cp-black-market-root">
      <div className="cp-black-market-noise" />
      <div className="cp-black-market-scanlines" />

      <header className="cp-black-market-header">
        <button type="button" aria-label="返回購物" onClick={() => draftTouchedRef.current ? setSceneConfirmAction("leaveDraft") : onClose()}>
          <BackIcon />
        </button>
        <div>
          <span>STYGIAN CHANNEL</span>
          <strong>BLACK MARKET</strong>
        </div>
        <button
          type="button"
          aria-label="重新整理黑市劇場"
          onClick={() => void loadCommunityTheaters(true)}
          disabled={communityLoading}
        >
          <RefreshCw size={18} strokeWidth={2.4} className={communityLoading ? "cp-spin" : ""} />
        </button>
      </header>

      <main className="cp-black-market-scroll">
        <section className="cp-black-market-statusbar" aria-label="黑市連線狀態">
          <span className="cp-black-market-led" />
          <span className="is-green">CONNECTED</span>
          <span>·</span>
          <span>TOR://night-channel.onion</span>
          <b><BlackMarketTerminalClock /></b>
          <span>·</span>
          <span><BlackMarketLatencyMeter /></span>
        </section>

        <div className="cp-black-market-warning">△ THIS SESSION IS BEING MONITORED △</div>

        <section className="cp-black-market-title-block">
          <div className="cp-black-market-title-prefix">v2.4.1 // STYGIAN · 夜間通道 · SANDBOX</div>
          <h1 className="cp-black-market-brand" data-text="BLACK MARKET">BLACK MARKET</h1>
          <div className="cp-black-market-title-sub">── // ACCESS GRANTED · WELCOME BACK ──────</div>
        </section>

        <section className="cp-black-market-operator">
          <span className="cp-black-market-corner is-tl" />
          <span className="cp-black-market-corner is-tr" />
          <span className="cp-black-market-corner is-bl" />
          <span className="cp-black-market-corner is-br" />
          <div className="cp-black-market-camera" aria-hidden="true">
            <span className="cp-black-market-camera-rec">● REC</span>
            <span className="cp-black-market-camera-sig">SIG -72dB</span>
            <span className="cp-black-market-camera-id">OPERATOR_03 / <BlackMarketTerminalClock /></span>
          </div>
          <div className="cp-black-market-operator-info">
            <div className="cp-black-market-operator-label">OPERATOR_03</div>
            <div className="cp-black-market-operator-status">{communityLoading ? "正在校準共享訊號." : communityError ? "訊號不穩." : "等你說出第一個念頭."}</div>
            <div className="cp-black-market-operator-meta">
              <span>· 職能&nbsp;&nbsp;<b>創作中介</b></span>
              <span>· 信任&nbsp;&nbsp;<b>★★☆☆☆</b></span>
              <span>· 真實來源&nbsp;&nbsp;<i>████████</i></span>
            </div>
            <div className="cp-black-market-operator-actions">
              <button type="button" className="cp-black-market-talk-btn" disabled>
                {"// TALK · 尚未開放"}
              </button>
              <button type="button" className="cp-black-market-sync-btn" onClick={() => void loadCommunityTheaters(true)} disabled={communityLoading}>
                {communityLoading ? "// 同步中" : "// 重新整理市場 ->"}
              </button>
            </div>
          </div>
        </section>

        <section className="cp-black-market-wallet">
          <div>
            <span>WALLET</span>
            <strong>{formatShadowCredits(state.wallet.balance)}</strong>
            <em>SHADOW CREDITS · ENCRYPTED ✓</em>
          </div>
          <button type="button" onClick={() => void handleCheckin()} disabled={walletBusy !== null}>
            {walletBusy === "sync" ? "同步中" : walletBusy === "checkin" ? "簽到中" : `簽到 +${BLACK_MARKET_DAILY_CHECKIN_CREDITS}`}
          </button>
        </section>

        <nav className="cp-black-market-tabs" aria-label="黑市導航">
          {MARKET_TABS.map(tab => (
            <button
              key={tab.id}
              type="button"
              className={selectedTab === tab.id ? "is-active" : ""}
              onClick={() => setSelectedTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="cp-black-market-inventory-head">
          <span>──[ INVENTORY · {selectedTab === "market" ? catalog.length : selectedTab === "vault" ? state.ownedTheaters.length : selectedTab === "ledger" ? state.wallet.transactions.length : studioMode === "published" ? publishedTheaters.length : studioMode === "drafts" ? studioDrafts.length : 1} ENTRIES ]</span>
          <b>[{selectedTab.toUpperCase()}]</b>
        </div>

        {selectedTab === "market" ? (
          <section className="cp-black-market-grid">
            {catalog.map(renderMarketCard)}
          </section>
        ) : null}

        {selectedTab === "vault" ? (
          <section className="cp-black-market-list">
            <div className="cp-black-market-section-head">
              <Archive size={16} />
              <span>本機暗櫃</span>
              <b>{state.ownedTheaters.length}</b>
            </div>
            {state.ownedTheaters.length === 0 ? (
              <div className="cp-black-market-empty">暗櫃裡還沒有可啟封的夜間檔案。</div>
            ) : state.ownedTheaters.map(renderOwnedCard)}
            <div className="cp-black-market-section-head cp-black-market-record-head">
              <FileText size={16} />
              <span>最近記錄</span>
              <b>{shownRecords.length}</b>
            </div>
            {shownRecords.length === 0 ? (
              <div className="cp-black-market-empty cp-black-market-record-empty">沒有小劇場回傳記錄</div>
            ) : (
              <div className="cp-black-market-record-list" aria-label="小劇場回傳記錄">
                {shownRecords.slice(0, 20).map(renderTheaterRecord)}
              </div>
            )}
          </section>
        ) : null}

        {selectedTab === "ledger" ? (
          <section className="cp-black-market-list">
            <div className="cp-black-market-section-head">
              <FileText size={16} />
              <span>暗影信用點流水</span>
              <b>{state.wallet.transactions.length}</b>
            </div>
            {state.wallet.transactions.map(transaction => (
              <article key={transaction.id} className="cp-black-market-ledger-row">
                <div>
                  <strong>{transaction.title}</strong>
                  <span>{transaction.detail}</span>
                  <time>{formatBlackMarketDate(transaction.createdAt)}</time>
                </div>
                <b className={transaction.amount >= 0 ? "is-plus" : "is-minus"}>
                  {transaction.amount >= 0 ? "+" : ""}{transaction.amount} SC
                </b>
              </article>
            ))}
          </section>
        ) : null}

        {selectedTab === "studio" ? (
          <section className="cp-black-market-studio">
            <div className="cp-black-market-section-head">
              <PenLine size={16} />
              <span>夜間檔案工坊</span>
              <b>{publishedTheaters.length} 份已發布 · {studioDrafts.length} 份草稿</b>
            </div>

            <div className="cp-black-market-studio-tabs" role="tablist" aria-label="發布管理">
              <button
                type="button"
                role="tab"
                aria-selected={studioMode === "published"}
                className={studioMode === "published" ? "is-active" : ""}
                onClick={() => setStudioMode("published")}
              >
                已發布
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={studioMode === "create"}
                className={studioMode === "create" ? "is-active" : ""}
                onClick={() => setStudioMode("create")}
              >
                建立發布
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={studioMode === "drafts"}
                className={studioMode === "drafts" ? "is-active" : ""}
                onClick={() => setStudioMode("drafts")}
              >
                草稿箱
              </button>
            </div>

            {studioMode === "published" ? (
              <div className="cp-black-market-studio-panel">
                <h3>我的共享檔案</h3>
                <p className="cp-black-market-studio-hint">這裡顯示本機發布到雲端共享市場的夜間檔案。修改或刪除只影響共享市場，已經被購買的本機副本不會變化。</p>
                {publishedTheaters.length === 0 ? (
                  <div className="cp-black-market-empty">還沒有發布過夜間檔案。</div>
                ) : (
                  <div className="cp-black-market-published-list">
                    {publishedTheaters.map(template => (
                      <article key={template.id} className="cp-black-market-published-card">
                        <div>
                          <span>{getBlackMarketFileNumber(template)}</span>
                          <strong>{template.title}</strong>
                          <p>{expandForNeutralPreview(template.subtitle || template.synopsis || template.storyText)}</p>
                          <time>{formatBlackMarketDate(template.updatedAt)}</time>
                        </div>
                        <div className="cp-black-market-published-actions">
                          <button type="button" onClick={() => openTemplateInfo(template.id)}>
                            <Eye size={14} />
                            介紹
                          </button>
                          <button type="button" onClick={() => void beginEditPublished(template)}>
                            <Pencil size={14} />
                            修改
                          </button>
                          <button type="button" onClick={() => void exportPublishedTemplateFile(template)}>
                            <Download size={14} />
                            匯出
                          </button>
                          <button
                            type="button"
                            className="is-danger"
                            disabled={deletingTemplateId === template.id}
                            onClick={() => setDeleteTarget({ kind: "published", templateId: template.id })}
                          >
                            <Trash2 size={14} />
                            {deletingTemplateId === template.id ? "刪除中" : "刪除"}
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            {studioMode === "drafts" ? (
              <div className="cp-black-market-studio-panel">
                <h3>草稿箱</h3>
                <p className="cp-black-market-studio-hint">草稿只儲存在目前裝置，不會進入共享市場。</p>
                {studioDrafts.length === 0 ? (
                  <div className="cp-black-market-empty">還沒有儲存過草稿。</div>
                ) : (
                  <div className="cp-black-market-published-list">
                    {studioDrafts.map(item => (
                      <article key={item.id} className="cp-black-market-published-card">
                        <div>
                          {item.importedFrom
                            ? <span data-pub="no">集市作品·不可上架</span>
                            : <span data-pub={item.sourceTemplateId ? "yes" : "no"}>{item.sourceTemplateId ? "已發布" : "未發布"}</span>}
                          {item.sourceTemplateId && item.hasUnpublishedChanges ? <i className="cp-bm-dirty-hint">有未發布改動</i> : null}
                          <strong>{item.title}</strong>
                          <p>{item.sourceTemplateId ? `關聯：${item.sourceTemplateTitle || "已發布檔案"}` : item.draft.subtitle || item.draft.synopsis || item.draft.storyText}</p>
                          <time>{formatBlackMarketDate(item.updatedAt)}</time>
                        </div>
                        <div className="cp-black-market-published-actions">
                          <button type="button" onClick={() => beginEditStudioDraft(item)}>
                            <Pencil size={14} />
                            編輯
                          </button>
                          <button type="button" onClick={() => void exportStudioDraftFile(item)}>
                            <Download size={14} />
                            匯出
                          </button>
                          <button type="button" className="is-danger" onClick={() => setDeleteTarget({ kind: "draft", draftId: item.id })}>
                            <Trash2 size={14} />
                            刪除
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            {studioMode === "create" ? (
              <>
                {editingTemplate ? (
                  <div className="cp-black-market-editing-banner">
                    <span>修改中</span>
                    <strong>{editingTemplate.title}</strong>
                    <button type="button" onClick={resetDraft}>取消修改</button>
                  </div>
                ) : null}
                {editingDraftId && !editingTemplate ? (
                  <div className="cp-black-market-editing-banner">
                    <span>{editingStudioDraft?.sourceTemplateId ? "已發布草稿" : "草稿中"}</span>
                    <strong>{editingStudioDraft?.title || "未命名草稿"}</strong>
                    <button type="button" onClick={resetDraft}>退出草稿</button>
                  </div>
                ) : null}

                <div className="cp-black-market-studio-panel">
                  <h3>商品檔案</h3>
                  <p className="cp-black-market-studio-hint">只需要填寫使用者會看到的標題和介紹；內部編號會自動處理，發布暱稱可每次單獨設定。</p>
                  <div className="cp-bm-draft-import-row">
                    <button type="button" onClick={() => studioDraftFileInputRef.current?.click()}>
                      <Upload size={14} /> 匯入草稿檔案
                    </button>
                    <input
                      ref={studioDraftFileInputRef}
                      type="file"
                      accept=".json,application/json"
                      style={{ display: "none" }}
                      onChange={event => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void importStudioDraftFile(file);
                      }}
                    />
                  </div>
                  <label>
                    檔案名字
                    <input value={draft.title} onFocus={() => clearDraftSampleOnFocus("title")} onChange={event => updateDraft("title", event.target.value)} />
                  </label>
                  <label>
                    發布暱稱
                    <input
                      value={draft.authorName}
                      maxLength={40}
                      placeholder="例如 匿名賣家 / 夜間檔案員"
                      onChange={event => updateDraft("authorName", event.target.value)}
                    />
                  </label>
                  <div className="cp-black-market-nickname-actions" aria-label="發布暱稱快捷操作">
                    <button type="button" onClick={() => updateDraft("authorName", account.displayName || "匿名賣家")}>使用帳號名</button>
                    <button type="button" onClick={() => updateDraft("authorName", "匿名賣家")}>匿名賣家</button>
                  </div>
                  <label>
                    檔案介紹
                    <textarea value={draft.storyText || draft.synopsis} onFocus={clearDraftDescriptionOnFocus} onChange={event => updateDraftDescription(event.target.value)} rows={5} />
                  </label>
                  <div className="cp-black-market-studio-row">
                    <label>
                      列表標籤
                      <input value={draft.tagsText} onFocus={() => clearDraftSampleOnFocus("tagsText")} onChange={event => updateDraft("tagsText", event.target.value)} />
                    </label>
                    <label>
                      價格
                      <input inputMode="numeric" value={draft.price} onChange={event => updateDraft("price", event.target.value)} />
                    </label>
                  </div>
                </div>

                <div className="cp-black-market-studio-panel">
                  <h3>開場畫布</h3>
                  <p className="cp-black-market-studio-hint">可用宏：{"{{char}}"} = 啟封角色名，{"{{user}}"} = 該角色綁定的使用者人設名。執行時會自動替換。</p>
                  <label className="cp-black-market-studio-check">
                    <input
                      type="checkbox"
                      checked={draft.allowExternalControl}
                      onChange={event => updateDraft("allowExternalControl", event.target.checked)}
                    />
                    <span>
                      <strong>啟用高階自由畫布</strong>
                      <em>允許小劇場程式碼與外層頁面同源通訊，用於固定音樂欄、側邊欄、全域浮層等效果。接收方每次啟封前都會看到風險確認。</em>
                    </span>
                  </label>
                  <textarea value={draft.openingHtml} onFocus={() => clearDraftSampleOnFocus("openingHtml")} onChange={event => updateDraft("openingHtml", event.target.value)} rows={12} spellCheck={false} />
                </div>

                <div className="cp-black-market-studio-panel">
                  <h3>劇情指令</h3>
                  <p className="cp-black-market-studio-hint">劇情指令、輸出契約、記憶總結提示詞同樣支援 {"{{char}}"} 和 {"{{user}}"}。</p>
                  <textarea value={draft.aiInstruction} onFocus={() => clearDraftSampleOnFocus("aiInstruction")} onChange={event => updateDraft("aiInstruction", event.target.value)} rows={10} />
                  <label>
                    輸出契約
                    <textarea value={draft.outputContract} onFocus={() => clearDraftSampleOnFocus("outputContract")} onChange={event => updateDraft("outputContract", event.target.value)} rows={4} />
                  </label>
                  <p className="cp-black-market-studio-hint">AI 回覆支援普通正則渲染，也支援輸出 ```html 程式碼區塊``` 作為獨立回覆畫布。畫布內可用 Theater.sendUserAction(&quot;文字&quot;) 或 data-action 按鈕把選擇回填到小劇場。</p>
                  <details className="cp-black-market-studio-advanced">
                    <summary>高階渲染設定</summary>
                    <label>
                      正則規則 JSON
                      <textarea value={draft.renderRulesText} onFocus={() => clearDraftSampleOnFocus("renderRulesText")} onChange={event => updateDraft("renderRulesText", event.target.value)} rows={8} spellCheck={false} />
                    </label>
                    <label>
                      渲染 CSS
                      <textarea value={draft.renderCss} onFocus={() => clearDraftSampleOnFocus("renderCss")} onChange={event => updateDraft("renderCss", event.target.value)} rows={5} spellCheck={false} />
                    </label>
                    <label>
                      記憶總結提示詞
                      <textarea value={draft.memorySummaryPrompt} onFocus={() => clearDraftSampleOnFocus("memorySummaryPrompt")} onChange={event => updateDraft("memorySummaryPrompt", event.target.value)} rows={4} />
                    </label>
                  </details>
                </div>

                <div className="cp-black-market-studio-panel">
                  <h3>測試執行</h3>
                  <BlackMarketTheaterHtmlFrame
                    key={previewNonce}
                    title="自定義夜間檔案測試畫布"
                    html={expandForNeutralPreview(draft.openingHtml)}
                    allowExternalControl={draft.allowExternalControl}
                  />
                  <div className="cp-black-market-studio-test">
                    <div className="cp-black-market-studio-test-head">
                      <h3>輸出契約測試</h3>
                      <span>LOCAL_RENDER_ONLY</span>
                    </div>
                    <p className="cp-black-market-studio-hint">這裡不請求 API。手動輸入使用者和角色的文字後，會按目前正則規則 JSON、渲染 CSS 和 ```html 程式碼區塊``` 邏輯即時渲染。</p>
                    <div className="cp-black-market-studio-test-grid">
                      <label>
                        使用者測試訊息
                        <textarea
                          value={studioTestUserMessage}
                          onChange={event => setStudioTestUserMessage(event.target.value)}
                          onFocus={() => {
                            if (studioTestUserMessage === BLACK_MARKET_STUDIO_TEST_USER_SAMPLE) setStudioTestUserMessage("");
                          }}
                          rows={8}
                          spellCheck={false}
                        />
                      </label>
                      <label>
                        角色測試訊息
                        <textarea
                          value={studioTestAssistantMessage}
                          onChange={event => setStudioTestAssistantMessage(event.target.value)}
                          onFocus={() => {
                            if (studioTestAssistantMessage === BLACK_MARKET_STUDIO_TEST_ASSISTANT_SAMPLE) setStudioTestAssistantMessage("");
                          }}
                          rows={8}
                          spellCheck={false}
                        />
                      </label>
                    </div>
                    {draft.renderCss ? <style>{sanitizeRenderCss(draft.renderCss)}</style> : null}
                    <div className="cp-black-market-scene-log cp-black-market-studio-render-preview" aria-label="輸出契約渲染預覽">
                      {studioTestUserMessage.trim() ? (
                        <article className="cp-black-market-scene-message is-user">
                          <span>使用者</span>
                          <BlackMarketSceneMessageContent
                            content={studioTestUserMessage}
                            template={draftPreviewTemplate}
                            characterName="角色"
                            userName="使用者"
                            messageId="studio-test-user"
                          />
                        </article>
                      ) : null}
                      {studioTestAssistantMessage.trim() ? (
                        <article className="cp-black-market-scene-message is-assistant">
                          <span>角色</span>
                          <BlackMarketSceneMessageContent
                            content={studioTestAssistantMessage}
                            template={draftPreviewTemplate}
                            characterName="角色"
                            userName="使用者"
                            messageId="studio-test-assistant"
                          />
                        </article>
                      ) : null}
                      {!studioTestUserMessage.trim() && !studioTestAssistantMessage.trim() ? (
                        <p className="cp-black-market-scene-empty">輸入測試訊息後，這裡會顯示輸出契約的最終渲染效果。</p>
                      ) : null}
                    </div>
                  </div>
                  <div className="cp-black-market-studio-actions">
                    <button type="button" onClick={resetDraft}>
                      <Plus size={14} />
                      新建
                    </button>
                    <button type="button" onClick={handleSaveStudioDraft}>
                      <FileText size={14} />
                      存草稿
                    </button>
                    <button type="button" onClick={() => setPreviewNonce(value => value + 1)}>
                      <Play size={14} />
                      重新整理預覽
                    </button>
                    <button type="button" onClick={localTestDraft}>
                      <Play size={14} />
                      本機測試
                    </button>
                    <button type="button" className="is-primary" disabled={publishing || Boolean(editingImportedFrom)}
                      title={editingImportedFrom ? "集市匯入的作品只能本機使用" : undefined}
                      onClick={() => void handlePublishDraft()}>
                      <Send size={14} />
                      {editingImportedFrom ? "集市作品·不可上架" : publishing ? "同步中" : editingTemplate ? "儲存修改" : editingStudioDraft?.sourceTemplateId ? "更新發布" : "發布共享"}
                    </button>
                  </div>
                  {editingImportedFrom ? (
                    <p className="cp-black-market-studio-hint">這是從資源集市匯入的作品，可以本機使用、改著自己玩，但不能上架到黑市。</p>
                  ) : null}
                </div>
              </>
            ) : null}
          </section>
        ) : null}
      </main>

      {notice ? (
        <div key={notice.id} className={`cp-black-market-toast cp-black-market-toast--${notice.tone}`} role="status">
          {notice.text}
        </div>
      ) : null}

      {communityErrorDialog ? (
        <div className="cp-black-market-modal cp-black-market-confirm-modal" role="presentation" onClick={() => setCommunityErrorDialog(null)}>
          <section className="cp-black-market-modal-card cp-black-market-confirm-card" role="alertdialog" aria-modal="true" aria-label="雲端同步失敗" onClick={event => event.stopPropagation()}>
            <div className="cp-black-market-modal-head">
              <div>
                <span>SYNC ERROR</span>
                <strong>雲端同步失敗</strong>
              </div>
              <button type="button" onClick={() => setCommunityErrorDialog(null)}>關閉</button>
            </div>
            <div className="cp-black-market-confirm-body">
              <div className="cp-black-market-confirm-code">OFFLINE_MODE</div>
              <p>{communityErrorDialog}</p>
              <span>本機暗櫃、內建檔案與本機測試不受影響。</span>
            </div>
            <div className="cp-black-market-modal-actions cp-black-market-confirm-actions">
              <button type="button" className="is-primary" onClick={() => setCommunityErrorDialog(null)}>知道了</button>
            </div>
          </section>
        </div>
      ) : null}

      {sceneConfirmMeta ? (
        <div className="cp-black-market-modal cp-black-market-confirm-modal" role="presentation" onClick={cancelSceneConfirm}>
          <section className="cp-black-market-modal-card cp-black-market-confirm-card" role="dialog" aria-modal="true" aria-label={sceneConfirmMeta.title} onClick={event => event.stopPropagation()}>
            <div className="cp-black-market-modal-head">
              <div>
                <span>SCENE ACTION</span>
                <strong>{sceneConfirmMeta.title}</strong>
              </div>
              <button type="button" onClick={cancelSceneConfirm}>關閉</button>
            </div>
            <div className="cp-black-market-confirm-body">
              <div className="cp-black-market-confirm-code">{sceneConfirmMeta.code}</div>
              <p>{sceneConfirmMeta.body}</p>
              <span>{sceneConfirmMeta.hint}</span>
            </div>
            <div className="cp-black-market-modal-actions cp-black-market-confirm-actions">
              <button type="button" onClick={cancelSceneConfirm}>取消</button>
              <button
                type="button"
                className={sceneConfirmMeta.danger ? "is-danger" : "is-primary"}
                onClick={confirmSceneAction}
              >
                {sceneConfirmMeta.confirmLabel}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {rewriteTarget ? (
        <div className="cp-black-market-modal cp-black-market-confirm-modal" role="presentation" onClick={() => setRewriteTargetId(null)}>
          <section className="cp-black-market-modal-card cp-black-market-confirm-card rewrite-host" role="dialog" aria-modal="true" aria-label="重寫這裡？" onClick={event => event.stopPropagation()}>
            <div className="cp-black-market-modal-head">
              <div>
                <span>SCENE ACTION</span>
                <strong>重寫這裡？</strong>
              </div>
              <button type="button" onClick={() => setRewriteTargetId(null)}>關閉</button>
            </div>
            <div className="cp-black-market-confirm-body">
              <p>這則和後面的會重新生成，沒寫成就放回原本的。</p>
              <RewriteReason value={rewriteReason} onChange={setRewriteReason} persona={characters.find(item => item.id === activeScene?.characterId)?.persona} />
            </div>
            <div className="cp-black-market-modal-actions cp-black-market-confirm-actions">
              <button type="button" onClick={() => setRewriteTargetId(null)}>取消</button>
              <button type="button" className="is-primary" onClick={() => { setRewriteTargetId(null); void retrySceneFromAssistantMessage(rewriteTarget, rewriteReason.trim()); }}>重寫</button>
            </div>
          </section>
        </div>
      ) : null}

      {deleteTarget ? (
        <div className="cp-black-market-modal cp-black-market-confirm-modal" role="presentation" onClick={closeDeleteConfirm}>
          <section className="cp-black-market-modal-card cp-black-market-confirm-card" role="dialog" aria-modal="true" aria-label="刪除確認" onClick={event => event.stopPropagation()}>
            <div className="cp-black-market-modal-head">
              <div>
                <span>{{ owned: "DELETE VAULT ITEM", published: "DELETE MARKET FILE", draft: "DELETE DRAFT", record: "DELETE MEMORY" }[deleteTarget.kind]}</span>
                <strong>{pendingDeleteTitle || "未知檔案"}</strong>
              </div>
              <button type="button" disabled={pendingDeleteBusy} onClick={closeDeleteConfirm}>關閉</button>
            </div>
            <div className="cp-black-market-confirm-body">
              <div className="cp-black-market-confirm-code">CONFIRM_PURGE</div>
              <p>
                {deleteTarget.kind === "owned"
                  ? "這會從本機暗櫃刪除該道具，並丟棄關聯的未完成小劇場對話。已經寫入短期記憶的劇情總結可在暗櫃的最近記錄裡單獨刪除。"
                  : deleteTarget.kind === "published"
                    ? "這會從共享市場刪除該發布檔案。已經被購買到本機暗櫃的副本不會受影響。"
                    : deleteTarget.kind === "draft"
                      ? "只刪這 1 份本機草稿，已經發布到共享市場的檔案不受影響。"
                      : "只刪這 1 則小劇場記憶，刪除後不會再進入該角色的短期記憶。"}
              </p>
              <span>{deleteTarget.kind === "draft" || deleteTarget.kind === "record" ? "刪除後無法復原。" : "此操作不會退還暗影信用點。"}</span>
            </div>
            <div className="cp-black-market-modal-actions cp-black-market-confirm-actions">
              <button type="button" disabled={pendingDeleteBusy} onClick={closeDeleteConfirm}>取消</button>
              <button type="button" className="is-danger" disabled={pendingDeleteBusy} onClick={confirmDeleteTarget}>
                {pendingDeleteBusy ? "刪除中" : "確認刪除"}
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {externalCanvasRequest && launchOwnedTheater ? (
        <div className="cp-black-market-modal cp-black-market-confirm-modal" role="presentation" onClick={cancelExternalCanvasRequest}>
          <section className="cp-black-market-modal-card cp-black-market-confirm-card cp-black-market-external-card" role="dialog" aria-modal="true" aria-label="高階自由畫布確認" onClick={event => event.stopPropagation()}>
            <div className="cp-black-market-modal-head">
              <div>
                <span>ADVANCED CANVAS</span>
                <strong>{launchOwnedTheater.templateSnapshot.title}</strong>
              </div>
              <button type="button" onClick={cancelExternalCanvasRequest}>關閉</button>
            </div>
            <div className="cp-black-market-confirm-body">
              <div className="cp-black-market-confirm-code">EXTERNAL_CONTROL_REQUEST</div>
              <p>該小劇場使用高階自由畫布，可能控制目前頁面顯示、播放音訊、存取這部裝置上的頁面資料。請僅啟封可信作者的作品。是否允許？</p>
              <span>本次授權只對目前開啟的小劇場生效；關閉後再次開啟仍會重新詢問。</span>
            </div>
            <div className="cp-black-market-modal-actions cp-black-market-confirm-actions">
              <button type="button" onClick={cancelExternalCanvasRequest}>取消</button>
              <button type="button" className="is-primary" onClick={confirmExternalCanvasRequest}>
                允許並啟封
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {selectedTemplate ? (
        <div className="cp-black-market-modal" role="presentation" onClick={closeTemplatePreview}>
          <section className="cp-black-market-modal-card" role="dialog" aria-modal="true" aria-label="夜間檔案預覽" onClick={event => event.stopPropagation()}>
            <div className="cp-black-market-modal-head">
              <div>
                <span>{selectedTemplateMode === "opening" ? "開場畫布" : "夜間檔案"}</span>
                <strong>{selectedTemplate.title}</strong>
              </div>
              <button type="button" onClick={closeTemplatePreview}>關閉</button>
            </div>
            {selectedTemplateMode === "opening" ? (
              <BlackMarketTheaterHtmlFrame
                title={`${selectedTemplate.title} 開場畫布`}
                html={expandForNeutralPreview(selectedTemplate.openingHtml)}
              />
            ) : (
              <>
                <section className="cp-black-market-info-flat" aria-label="夜間檔案資訊">
                  <div className="cp-black-market-info-meta">
                    <span>{getBlackMarketFileNumber(selectedTemplate)}</span>
                    <span>{selectedTemplate.tags.slice(0, 3).join(" / ") || "未分類"}</span>
                  </div>
                  <p className="cp-black-market-file-intro">{expandForNeutralPreview(selectedTemplate.storyText || selectedTemplate.synopsis)}</p>
                  <div className="cp-black-market-file-actions">
                    <button
                      type="button"
                      className="is-primary"
                      onClick={() => selectedOwnedTheater ? openSceneLauncher(selectedOwnedTheater) : void handleTemplatePrimaryAction(selectedTemplate)}
                      disabled={!selectedOwnedTheater && !isOwnPublishedTemplate(selectedTemplate) && purchaseBlocked(selectedTemplate)}
                    >
                      {selectedOwnedTheater || isOwnPublishedTemplate(selectedTemplate) ? "啟封檔案" : selectedTemplate.source === "community" ? `購買 · ${formatShadowCredits(selectedTemplate.price)}` : "免費領取"}
                    </button>
                    <button type="button" onClick={closeTemplatePreview}>先觀察</button>
                  </div>
                  <div className="cp-black-market-file-hint">{selectedOwnedTheater || isOwnPublishedTemplate(selectedTemplate) ? "啟封後會進入獨立小劇場，不寫入普通聊天。" : selectedTemplate.source === "community" ? "購買後會複製到暗櫃，再選擇角色啟封。" : "免費領取後會複製到暗櫃，再選擇角色啟封。"}</div>
                </section>
              </>
            )}
            {selectedTemplateMode === "opening" ? (
              <div className="cp-black-market-modal-actions">
                <button type="button" onClick={() => setSelectedTemplateMode("info")}>返回檔案</button>
                <button
                  type="button"
                  className="is-primary"
                  disabled={!isOwnPublishedTemplate(selectedTemplate) && (ownedTemplateIds.has(selectedTemplate.id) || purchaseBlocked(selectedTemplate))}
                  onClick={() => void handleTemplatePrimaryAction(selectedTemplate)}
                >
                  {isOwnPublishedTemplate(selectedTemplate) ? "啟封檔案" : ownedTemplateIds.has(selectedTemplate.id) ? "已擁有" : selectedTemplate.source === "community" ? `購買 · ${formatShadowCredits(selectedTemplate.price)}` : "免費領取"}
                </button>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {launchOwnedTheater ? (
        <div className={`cp-black-market-modal${activeScene ? " cp-black-market-scene-modal" : ""}`} role="presentation" onClick={closeSceneLayer}>
          <section className={`cp-black-market-modal-card cp-black-market-scene-card${activeScene ? " cp-black-market-scene-session-card" : ""}`} role="dialog" aria-modal="true" aria-label="啟封小劇場" onClick={event => event.stopPropagation()}>
            {!activeScene ? (
              <>
                <div className="cp-black-market-modal-head">
                  <div>
                    <span>SELECT TARGET</span>
                    <strong>{launchOwnedTheater.templateSnapshot.title}</strong>
                  </div>
                  <button type="button" onClick={closeSceneLayer}>關閉</button>
                </div>
                <p className="cp-black-market-modal-copy">選擇一個角色進入獨立小劇場。劇情過程不會寫入普通聊天，結束後可選擇總結進短期記憶。</p>
                <div className="cp-black-market-character-grid">
                  {pickable.length === 0 ? (
                    <div className="cp-black-market-empty"><NoOneHere hidden={characters.length > 0}>暫無可用角色。</NoOneHere></div>
                  ) : pickable.map(char => {
                    const canResume = launchActiveCharacterIds.has(char.id);
                    return (
                      <button
                        key={char.id}
                        type="button"
                        className={launchCharacterId === char.id ? "is-active" : ""}
                        onClick={() => setLaunchCharacterId(char.id)}
                      >
                        <span>{char.avatar ? <img src={char.avatar} alt="" /> : firstChar(char.name)}</span>
                        <strong>{char.name}</strong>
                        <em>{resolveSceneUserName(char)}{canResume ? " · 可繼續" : " · 新開"}</em>
                      </button>
                    );
                  })}
                </div>
                <div className="cp-black-market-modal-actions">
                  <button type="button" onClick={closeSceneLayer}>取消</button>
                  <button type="button" className="is-primary" disabled={!launchCharacter} onClick={startSceneFromLauncher}>
                    {resumableLaunchScene ? "繼續小劇場" : "進入開場"}
                  </button>
                </div>
              </>
            ) : (
              <>
                {launchOwnedTheater.templateSnapshot.renderCss ? (
                  <style>{sanitizeRenderCss(launchOwnedTheater.templateSnapshot.renderCss)}</style>
                ) : null}
                <div className="cp-black-market-scene-toolbar" aria-label="小劇場操作">
                  <div className="cp-black-market-scene-toolbar-group">
                    <button type="button" aria-label="返回黑市" onClick={() => requestSceneConfirm("return")}>
                      <BackIcon />
                    </button>
                    <button type="button" aria-label="稍後繼續" onClick={() => requestSceneConfirm("archive")}>
                      <Archive size={18} strokeWidth={2.35} />
                    </button>
                  </div>
                  <div className="cp-black-market-scene-toolbar-group">
                    <button
                      type="button"
                      aria-label="重新開始小劇場"
                      disabled={activeScene.status === "ended" || sceneBusy !== null}
                      onClick={() => requestSceneConfirm("restart")}
                    >
                      <RotateCcw size={18} strokeWidth={2.35} />
                    </button>
                    <button
                      type="button"
                      aria-label="結束並寫入記憶"
                      disabled={activeScene.status === "ended" || sceneBusy !== null || activeScene.messages.length === 0}
                      onClick={() => requestSceneConfirm("summary")}
                    >
                      <FileText size={18} strokeWidth={2.35} className={sceneBusy === "summary" ? "cp-spin" : ""} />
                    </button>
                  </div>
                </div>
                <div
                  className="cp-black-market-scene-flow"
                  ref={sceneFlowRef}
                  onScroll={event => {
                    const flow = event.currentTarget;
                    sceneAtBottomRef.current = flow.scrollHeight - flow.clientHeight - flow.scrollTop < 60;
                  }}
                >
                  {externalCanvasAllowed && launchOwnedTheater.templateSnapshot.allowExternalControl ? (
                    <div id="black-market-creator-layer" className="cp-black-market-creator-layer" />
                  ) : null}
                  <BlackMarketTheaterHtmlFrame
                    key={activeScene.id}
                    title={`${launchOwnedTheater.templateSnapshot.title} 開場畫布`}
                    html={expandForScene(launchOwnedTheater.templateSnapshot.openingHtml)}
                    allowExternalControl={externalCanvasAllowed && launchOwnedTheater.templateSnapshot.allowExternalControl}
                    collapsible
                  />
                  <div className="cp-black-market-scene-log">
                    {activeScene.messages.length === 0 ? (
                      <p className="cp-black-market-scene-empty">開場已載入。輸入第一句話或行動，讓角色接住這段劇情。</p>
                    ) : activeScene.messages.map(message => {
                      const isLastMessage = activeScene.messages[activeScene.messages.length - 1]?.id === message.id;
                      const canMutateScene = activeScene.status === "active" && sceneBusy === null;
                      const canRetryAssistant = canMutateScene && message.role === "assistant";
                      const canRetryUser = canMutateScene && message.role === "user" && isLastMessage;
                      return (
                        <article key={message.id} className={`cp-black-market-scene-message is-${message.role}`}>
                          <div className="cp-black-market-scene-message-head">
                            <span>{message.role === "assistant" ? (sceneNames ?? activeScene).characterName : (sceneNames ?? activeScene).userName}</span>
                            <span className="cp-black-market-scene-message-actions" aria-label="訊息操作">
                              <button
                                type="button"
                                onClick={() => void copySceneMessage(message.content)}
                                aria-label="複製原文"
                                title="複製"
                              >
                                <Copy size={12} />
                              </button>
                              {message.role === "user" ? (
                                <button
                                  type="button"
                                  onClick={() => beginEditSceneUserMessage(message)}
                                  disabled={!canMutateScene}
                                  aria-label="編輯並重回"
                                  title="編輯"
                                >
                                  <Pencil size={12} />
                                </button>
                              ) : null}
                              {canRetryAssistant ? (
                                <button
                                  type="button"
                                  onClick={() => void retrySceneFromAssistantMessage(message)}
                                  aria-label="重試以下"
                                  title="重試以下"
                                >
                                  <RotateCcw size={12} />
                                </button>
                              ) : null}
                              {canRetryAssistant ? (
                                <button
                                  type="button"
                                  onClick={() => { setRewriteReason(rewriteDraftsRef.current.get(message.id) ?? ""); setRewriteTargetId(message.id); }}
                                  aria-label="說哪裡不對"
                                  title="說哪裡不對"
                                >
                                  <MessageSquareWarning size={12} />
                                </button>
                              ) : null}
                              {canRetryUser ? (
                                <button
                                  type="button"
                                  onClick={() => void retrySceneFromUserMessage(message)}
                                  aria-label="重新生成"
                                  title="重新生成"
                                >
                                  <RotateCcw size={12} />
                                </button>
                              ) : null}
                            </span>
                          </div>
                          <BlackMarketSceneMessageContent
                            content={message.content}
                            template={launchOwnedTheater.templateSnapshot}
                            characterName={(sceneNames ?? activeScene).characterName}
                            userName={(sceneNames ?? activeScene).userName}
                            messageId={message.id}
                            allowExternalControl={externalCanvasAllowed && launchOwnedTheater.templateSnapshot.allowExternalControl}
                          />
                        </article>
                      );
                    })}
                    {sceneBusy === "reply" ? (
                      <article className="cp-black-market-scene-message is-assistant is-thinking" aria-live="polite">
                        <span>{(sceneNames ?? activeScene).characterName}</span>
                        <div className="cp-black-market-thinking-text">
                          正在思考中
                          <i aria-hidden="true" />
                          <i aria-hidden="true" />
                          <i aria-hidden="true" />
                        </div>
                      </article>
                    ) : null}
                    {unwrittenScene ? (
                      <p className="cp-black-market-scene-empty" role="status">
                        {unwrittenScene.reason ? <>沒寫成：<ErrorText text={unwrittenScene.reason} comeBack /></> : "這句還沒有回應。"}
                        <RegenerateButton onClick={() => void (unwrittenScene.message.role === "user" ? retrySceneFromUserMessage(unwrittenScene.message) : retrySceneFromAssistantMessage(unwrittenScene.message, rewriteDraftsRef.current.get(unwrittenScene.message.id)))} />
                      </p>
                    ) : null}
                  </div>
                  {activeScene.summary ? (
                    <div className="cp-black-market-scene-summary">
                      <span>RECENT_THEATER</span>
                      <p>{activeScene.summary}</p>
                    </div>
                  ) : null}
                </div>
                {activeScene.status === "active" ? (
                  <div className="cp-black-market-scene-input-wrap">
                    {editingSceneMessageId ? (
                      <div className="cp-black-market-scene-editing">
                        <span>正在編輯歷史行動</span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSceneMessageId(null);
                            setSceneInput("");
                          }}
                        >
                          取消
                        </button>
                      </div>
                    ) : null}
                    <div className="cp-black-market-scene-input">
                      <textarea
                        value={sceneInput}
                        onChange={event => setSceneInput(event.target.value)}
                        rows={3}
                        placeholder={editingSceneMessageId ? "修改後傳送，將重寫後續劇情..." : "輸入你的行動、臺詞或選擇..."}
                        disabled={sceneBusy !== null}
                      />
                      <button type="button" className="is-primary" disabled={!sceneInput.trim() || sceneBusy !== null} onClick={() => void handleSceneSubmit()}>
                        {sceneBusy === "reply" ? "生成中" : editingSceneMessageId ? "重寫" : "傳送"}
                      </button>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
