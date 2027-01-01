"use client";

import { CHECKPHONE_EMPTY_HINT } from "@/lib/checkphone-config";
import { Utensils as EmptyMark } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCheckPhoneRefresh } from "@/lib/checkphone-refresh-tracker";
import { ChevronLeft, StickyNote, Search, RotateCcw, Eraser } from "lucide-react";
import { parseLooseDate } from "@/lib/chat-time";
import { CheckPhoneBilingualText } from "@/components/checkphone/checkphone-bilingual-text";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { ConfirmDialog } from "@/components/ui";
import type { Character } from "@/lib/character-types";
import { formatMoney } from "@/lib/checkphone-money";
import { resolveCharacterCurrency } from "@/lib/currency";
import type {
  CheckPhoneSnapshot,
  CheckPhoneTakeoutOrder,
  CheckPhoneTakeoutPayload,
} from "@/lib/checkphone-config";
import { checkPhoneUiLabel } from "@/lib/checkphone-config";
import { generateCheckPhoneTakeout } from "@/lib/checkphone-engine";
import { clearPhoneSnapshot, loadPhoneSnapshot, savePhoneSnapshot } from "@/lib/checkphone-storage";

type CheckPhoneTakeoutPageProps = {
  character: Character;
  onBack: () => void;
};

const TAKEOUT_TABS = ["美食", "飲品", "商超", "藥品", "其他"] as const;
const TAKEOUT_FILTERS = ["全部", ...TAKEOUT_TABS] as const;

type TakeoutFilter = (typeof TAKEOUT_FILTERS)[number];

function formatTakeoutTime(iso: string): string {
  const value = parseLooseDate(iso);
  if (Number.isNaN(value.getTime())) return iso;
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterdayStart = new Date(todayStart);
  yesterdayStart.setDate(yesterdayStart.getDate() - 1);
  const hhmm = value.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (value >= todayStart && value < tomorrowStart) return `今天 ${hhmm}`;
  if (value >= yesterdayStart && value < todayStart) return `昨天 ${hhmm}`;
  return value.toLocaleDateString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
  }).replace(/\//g, ".") + ` ${hhmm}`;
}

type RenderableTakeoutItem = CheckPhoneTakeoutOrder["items"][number] | string;

function getTakeoutItemName(item: RenderableTakeoutItem): string {
  return typeof item === "string" ? item : item.name;
}

function getTakeoutItemIcon(item: RenderableTakeoutItem, orderIcon: string): string {
  return typeof item === "string" ? orderIcon : item.icon;
}

function buildOrderPreview(order: CheckPhoneTakeoutOrder): string {
  if (order.items.length === 1) return getTakeoutItemName(order.items[0] ?? "");
  const first = getTakeoutItemName(order.items[0] ?? "");
  return `${first} 等 ${order.items.length} 件`;
}

export function CheckPhoneTakeoutPage({ character, onBack }: CheckPhoneTakeoutPageProps) {
  const currency = resolveCharacterCurrency(character.id).symbol;
  const [snapshot, setSnapshot] = useState<CheckPhoneSnapshot<CheckPhoneTakeoutPayload> | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<TakeoutFilter>("全部");
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useCheckPhoneRefresh(character.id, "takeout", setSnapshot, (message) => setError(message));
  const [error, setError] = useState<string | null>(null);
  const [debugRawOutput, setDebugRawOutput] = useState<string | null>(null);
  const [debugSanitizedOutput, setDebugSanitizedOutput] = useState<string | null>(null);
  const [debugParseMode, setDebugParseMode] = useState<"raw" | "sanitized" | "failed" | null>(null);
  const [debugParseError, setDebugParseError] = useState<string | null>(null);
  const [debugNormalizeError, setDebugNormalizeError] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const clearedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    clearedRef.current = false;
    setLoaded(false);
    setError(null);
    setSnapshot(null);
    setSelectedOrderId(null);
    setSelectedCategory("全部");
    setDebugRawOutput(null);
    setDebugSanitizedOutput(null);
    setDebugParseMode(null);
    setDebugParseError(null);
    setDebugNormalizeError(null);
    (async () => {
      const cached = await loadPhoneSnapshot<CheckPhoneTakeoutPayload>(character.id, "takeout");
      // 讀到之前已經清空，或已經有剛重新整理的，就不用這份舊的
      if (cancelled || clearedRef.current) return;
      setSnapshot((current) => current ?? cached);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [character.id]);

  async function handleRefresh() {
    if (loading) return;
    setLoading(true);
    setError(null);
    setDebugRawOutput(null);
    setDebugSanitizedOutput(null);
    setDebugParseMode(null);
    setDebugParseError(null);
    setDebugNormalizeError(null);
    const {
      payload,
      summary,
      error: nextError,
      debugRawOutput: nextDebugRawOutput,
      debugSanitizedOutput: nextDebugSanitizedOutput,
      debugParseMode: nextDebugParseMode,
      debugParseError: nextDebugParseError,
      debugNormalizeError: nextDebugNormalizeError,
    } = await generateCheckPhoneTakeout(character.id, snapshot?.payload ?? null, snapshot?.updatedAt);
    if (payload) {
      const now = new Date().toISOString();
      const nextSnapshot: CheckPhoneSnapshot<CheckPhoneTakeoutPayload> = {
        id: `${character.id}:takeout`,
        characterId: character.id,
        appId: "takeout",
        generatedAt: snapshot?.generatedAt ?? now,
        updatedAt: now,
        summary,
        payload,
      };
      await savePhoneSnapshot(nextSnapshot);
      setSnapshot(nextSnapshot);
      setSelectedOrderId(null);
      setSelectedCategory("全部");
    }
    setError(nextError ?? null);
    setDebugRawOutput(nextDebugRawOutput ?? null);
    setDebugSanitizedOutput(nextDebugSanitizedOutput ?? null);
    setDebugParseMode(nextDebugParseMode ?? null);
    setDebugParseError(nextDebugParseError ?? null);
    setDebugNormalizeError(nextDebugNormalizeError ?? null);
    setLoading(false, nextError);
    setLoaded(true);
  }

  async function handleClear() {
    if (loading) return;
    clearedRef.current = true;
    await clearPhoneSnapshot(character.id, "takeout");
    setSnapshot(null);
    setSelectedOrderId(null);
    setSelectedCategory("全部");
    setError(null);
    setDebugRawOutput(null);
    setDebugSanitizedOutput(null);
    setDebugParseMode(null);
    setDebugParseError(null);
    setDebugNormalizeError(null);
    setLoaded(true);
    setConfirmClearOpen(false);
  }

  const payload = snapshot?.payload ?? null;
  const orders = useMemo(() => payload?.orders ?? [], [payload?.orders]);
  const visibleOrders = useMemo(
    () => selectedCategory === "全部" ? orders : orders.filter((order) => order.category === selectedCategory),
    [orders, selectedCategory],
  );
  const activeOrder = useMemo(
    () => orders.find((order) => order.id === selectedOrderId) ?? null,
    [orders, selectedOrderId],
  );

  return (
    <div className="cp-takeout-module">
      <header
        style={{
          position: "relative",
          display: "flex",
          alignItems: "center",
          gap: "12px",
          padding: "var(--cp-appbar-safe-top) 16px 10px",
          background: "var(--cp-surface, #fff)",
          zIndex: 4,
        }}
      >
        <button
          type="button"
          onClick={activeOrder ? () => setSelectedOrderId(null) : onBack}
          aria-label="返回"
          style={{ background: "transparent", border: "none", color: "var(--cph-ink, #333)", padding: 0 }}
        >
          <ChevronLeft size={26} strokeWidth={2.5} />
        </button>
        <div
          style={{
            flex: 1,
            height: "36px",
            background: "var(--cp-control, #f5f5f5)",
            borderRadius: "18px",
            display: "flex",
            alignItems: "center",
            padding: "0 12px",
            color: "var(--cph-text, #999)",
            fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
            gap: "6px",
          }}
        >
          <Search size={16} />
          <span>{checkPhoneUiLabel(payload?.headerTitle || "搜尋我的訂單")}</span>
        </div>
        <div style={{ display: "flex", gap: "16px", marginLeft: "4px" }}>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading}
            aria-label="重新整理"
            style={{
              background: "transparent",
              border: "none",
              color: "var(--cph-ink, #333)",
              padding: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: "2px",
              fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
            }}
          >
            <RotateCcw size={18} strokeWidth={2} className={loading ? "cp-spin" : ""} />
            <span>重新整理</span>
          </button>
          <button
            type="button"
            onClick={() => setConfirmClearOpen(true)}
            disabled={loading || !snapshot}
            aria-label="清除"
            style={{
              background: "transparent",
              border: "none",
              color: "var(--cph-ink, #333)",
              padding: 0,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: "2px",
              fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
            }}
          >
            <Eraser size={18} strokeWidth={2} />
            <span>清空</span>
          </button>
        </div>
      </header>

      {loading && (
        <div className="cp-refresh-indicator cp-refresh-indicator--floating" aria-live="polite">
          <span className="cp-refresh-indicator-text">正在重新整理外送</span>
          <span className="cp-refresh-indicator-dots" aria-hidden="true">
            <i></i><i></i><i></i>
          </span>
        </div>
      )}

      <div className="cp-takeout-body" style={{ marginTop: 0 }}>
        {!loaded && <div className="cp-takeout-status">正在同步訂單...</div>}

        {loaded && !payload && !loading && (
          <div className="cp-takeout-status cp-empty-copy">
            <EmptyMark aria-hidden="true" className="cp-empty-mark" size={39} strokeWidth={1.15} />
            <p>還沒有外送內容</p>
            <span className="cp-takeout-hint">{CHECKPHONE_EMPTY_HINT}</span>
          </div>
        )}

        {error ? (
          <CheckPhoneDebugErrorCard
            onRetry={handleRefresh}
            title="暫時無法解析外送內容。"
            error={error}
            debugParseMode={debugParseMode}
            debugParseError={debugParseError}
            debugNormalizeError={debugNormalizeError}
            debugRawOutput={debugRawOutput}
            debugSanitizedOutput={debugSanitizedOutput}
          />
        ) : null}

        {payload && (
          <>
            <section className="cp-takeout-hero">
              <div className="cp-takeout-hero-copy">
                <h2>外送</h2>
                <p>生活的片段，藏在每一單裡。</p>
              </div>

              <div
                className="cp-takeout-tabs"
                role="tablist"
                aria-label="外送分類"
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 0,
                  padding: "12px 6px 6px",
                  overflow: "visible"
                }}
              >
                {TAKEOUT_FILTERS.map((category) => (
                  <button
                    key={category}
                    type="button"
                    className={`cp-takeout-tab${selectedCategory === category ? " is-active" : ""}`}
                    onClick={() => setSelectedCategory(category)}
                    role="tab"
                    aria-selected={selectedCategory === category}
                    style={{
                      fontSize: "var(--type-body)",
                      padding: "4px 8px"
                    }}
                  >
                    {category}
                  </button>
                ))}
              </div>
            </section>

            {visibleOrders.length === 0 ? (
              <div className="cp-takeout-status">
                <p>這個分類下暫時沒有訂單。</p>
                <span className="cp-takeout-hint">切換上方分類，或重新整理同步最近訂單。</span>
              </div>
            ) : (
          <div className="cp-takeout-list">
            {visibleOrders.map((order) => (
              <button
                key={order.id}
                type="button"
                className="cp-takeout-order-card"
                onClick={() => setSelectedOrderId(order.id)}
              >
                <div className="cp-takeout-order-head">
                  <div className="cp-takeout-order-shop">
                    <div className="cp-takeout-order-icon">{order.icon}</div>
                    <strong><CheckPhoneBilingualText text={order.shopName} tone="takeout" /></strong>
                    <span style={{ fontSize: 'calc(var(--type-help) * var(--app-text-scale, 1))', color: 'var(--cph-text, #999)', marginLeft: '2px' }}>&gt;</span>
                  </div>
                  <span className="cp-takeout-order-status">{order.status}</span>
                </div>
                <div className="cp-takeout-order-content">
                  <p><CheckPhoneBilingualText text={buildOrderPreview(order)} tone="takeout" /></p>
                  <div className="cp-takeout-order-price">{formatMoney(order.amount, currency)}</div>
                </div>
                <div className="cp-takeout-order-footer">
                  <div className="cp-takeout-order-time">下單: {formatTakeoutTime(order.createdAt)}</div>
                  <div className="cp-takeout-order-actions">
                    <div className="cp-takeout-btn">更多</div>
                    <div className="cp-takeout-btn cp-takeout-btn-primary">再來一單</div>
                  </div>
                </div>
              </button>
            ))}
          </div>
            )}
          </>
        )}

        {activeOrder ? (
          <div className="cp-takeout-detail-backdrop" onClick={() => setSelectedOrderId(null)}>
            <div className="cp-takeout-detail" onClick={(event) => event.stopPropagation()}>
              <div className="cp-takeout-detail-topbar" style={{ position: "sticky", top: 0, zIndex: 10, background: "var(--cp-control, #f5f5f5)" }}>
                <button type="button" onClick={() => setSelectedOrderId(null)} aria-label="返回">
                  <ChevronLeft size={24} strokeWidth={2.5} />
                </button>
                <div style={{ display: 'flex', gap: '16px' }}>
                  <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button" style={{ fontSize: 'calc(var(--type-help) * var(--app-text-scale, 1))', fontWeight: "var(--float-weight, 400)" }}>聯絡客服</button>
                </div>
              </div>

              <div className="cp-takeout-detail-status-header">
                {activeOrder.status === "已完成" ? "訂單已完成" :
                 activeOrder.status === "已取消" ? "訂單已取消" : activeOrder.status}
                <div style={{ fontSize: 'calc(var(--type-help) * var(--app-text-scale, 1))', color: 'var(--cph-text, #666)', marginTop: '4px', fontWeight: 'normal' }}>
                  感謝您對我們的信任，期待再次光臨。
                </div>
              </div>

              <div className="cp-takeout-detail-actions">
                <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button" className="cp-takeout-btn" style={{ whiteSpace: "nowrap", padding: "6px 8px", fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))" }}>更多</button>
                <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button" className="cp-takeout-btn" style={{ whiteSpace: "nowrap", padding: "6px 8px", fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))" }}>申請售後</button>
                <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button" className="cp-takeout-btn" style={{ whiteSpace: "nowrap", padding: "6px 8px", fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))" }}>聯絡商家</button>
                <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button" className="cp-takeout-btn" style={{ whiteSpace: "nowrap", padding: "6px 8px", fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))" }}>致電騎手</button>
                <button aria-hidden="true" tabIndex={-1} data-cp-deco="" type="button" className="cp-takeout-btn cp-takeout-btn-primary" style={{ whiteSpace: "nowrap", padding: "6px 8px", fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))" }}>再來一單</button>
              </div>

              <div className="cp-takeout-detail-card">
                <div className="cp-takeout-detail-shop">
                  <div className="cp-takeout-order-icon" style={{ width: 24, height: 24, fontSize: "calc(var(--type-body) * var(--app-text-scale, 1))" }}>{activeOrder.icon}</div>
                  <h3><CheckPhoneBilingualText text={activeOrder.shopName} tone="takeout" /> <span style={{ color: '#ccc', fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))", fontWeight: 'normal', marginLeft: 4 }}>&gt;</span></h3>
                </div>

                <div>
                  {activeOrder.items.map((item, index) => (
                    <div key={`${activeOrder.id}-${index}`} className="cp-takeout-detail-item">
                      <div className="cp-takeout-detail-item-img">
                        {getTakeoutItemIcon(item, activeOrder.icon)}
                      </div>
                      <div className="cp-takeout-detail-item-info">
                        <h4><CheckPhoneBilingualText text={getTakeoutItemName(item)} tone="takeout" /></h4>
                        <div className="cp-takeout-detail-item-qty">x 1</div>
                      </div>
                      <div className="cp-takeout-detail-item-price">
                      </div>
                    </div>
                  ))}
                </div>

                <div className="cp-takeout-detail-fee">
                  <span>打包費</span>
                  <span>已含</span>
                </div>
                <div className="cp-takeout-detail-fee">
                  <span>配送費</span>
                  <span>免配送費</span>
                </div>

                <div className="cp-takeout-detail-total">
                  {activeOrder.status === "已取消" ? "訂單金額" : "實付款"} <strong>{formatMoney(activeOrder.amount, currency)}</strong>
                </div>
              </div>

              {activeOrder.scenario || activeOrder.innerVoice ? (
                <div className="cp-takeout-detail-section">
                  {activeOrder.scenario && (
                    <>
                      <h4>情境記錄</h4>
                      <p style={{ marginBottom: '16px' }}><CheckPhoneBilingualText text={activeOrder.scenario} tone="takeout" /></p>
                    </>
                  )}
                  {activeOrder.innerVoice && (
                    <>
                      <h4>心聲</h4>
                      <p><CheckPhoneBilingualText text={activeOrder.innerVoice} tone="takeout" /></p>
                    </>
                  )}
                </div>
              ) : null}

              {activeOrder.note ? (
                <div className="cp-takeout-detail-section">
                  <h4>訂單備註</h4>
                  <p><CheckPhoneBilingualText text={activeOrder.note} tone="takeout" /></p>
                </div>
              ) : null}

              {activeOrder.review ? (
                <div className="cp-takeout-detail-section">
                  <h4>評價</h4>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'flex-start' }}>
                    <StickyNote size={14} style={{ marginTop: 2, flexShrink: 0, color: 'var(--cph-text, #999)' }} />
                    <p><CheckPhoneBilingualText text={activeOrder.review} tone="takeout" /></p>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {confirmClearOpen && (
        <ConfirmDialog
          title="清空外送內容？"
          message="確認後會清空這位角色已生成的外送快取。之後重新整理時，不會再帶入舊內容。"
          variant="danger"
          confirmLabel="確認清空"
          cancelLabel="取消"
          onConfirm={handleClear}
          onCancel={() => setConfirmClearOpen(false)}
        />
      )}
    </div>
  );
}
