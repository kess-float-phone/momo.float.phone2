"use client";

import { firstChar } from "@/lib/first-char";
import { CHECKPHONE_EMPTY_HINT } from "@/lib/checkphone-config";
import { Gamepad2 as EmptyMark } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useScrollReturn } from "./use-scroll-return";
import { useCheckPhoneRefresh } from "@/lib/checkphone-refresh-tracker";
import { ChevronLeft, RefreshCw, Trash2 } from "lucide-react";
import { parseLooseDate } from "@/lib/chat-time";
import { CheckPhoneBilingualText } from "@/components/checkphone/checkphone-bilingual-text";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { ConfirmDialog } from "@/components/ui";
import type { Character } from "@/lib/character-types";
import { formatMoney } from "@/lib/checkphone-money";
import { resolveCharacterCurrency } from "@/lib/currency";
import type {
  CheckPhoneSnapshot,
  CheckPhoneSteamLibraryGame,
  CheckPhoneSteamPayload,
  CheckPhoneSteamRecentGame,
  CheckPhoneSteamWishlistGame,
} from "@/lib/checkphone-config";
import { generateCheckPhoneSteam } from "@/lib/checkphone-engine";
import { clearPhoneSnapshot, loadPhoneSnapshot, savePhoneSnapshot } from "@/lib/checkphone-storage";

type CheckPhoneSteamPageProps = {
  character: Character;
  onBack: () => void;
};

type SteamTabId = "recent" | "wishlist" | "library";

type SteamEntry =
  | (CheckPhoneSteamRecentGame & { section: "recent" })
  | (CheckPhoneSteamWishlistGame & { section: "wishlist" })
  | (CheckPhoneSteamLibraryGame & { section: "library" });

const STEAM_TABS: Array<{ id: SteamTabId; label: string }> = [
  { id: "recent", label: "最近在玩" },
  { id: "wishlist", label: "願望單" },
  { id: "library", label: "遊戲庫" },
];

const GAME_LIBRARY_ACCENTS = ["#f5a25b", "#e96b8f", "#5b9eff", "#5fd4a4", "#ef6c5b", "#a584ff"];

function formatSteamRelativeTime(iso: string): string {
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
  if (value >= todayStart) return `今天 ${hhmm}`;
  if (value >= yesterdayStart) return `昨天 ${hhmm}`;
  return value.toLocaleDateString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
  }).replace(/\//g, ".") + ` ${hhmm}`;
}

function formatSteamDaysAgo(iso: string): string {
  const value = parseLooseDate(iso);
  if (Number.isNaN(value.getTime())) return iso;
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const valueStart = new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  // 換夏令時間那天不是 24 小時，四捨五入才是日曆上的天數
  const diffDays = Math.max(0, Math.round((todayStart - valueStart) / 86400000));
  return `${diffDays}天前`;
}

/** 名稱的第一個字，表情整顆取 */
function getProfileInitial(name: string): string {
  return firstChar(name);
}

function formatHours(value: number): string {
  return `${Number.isInteger(value) ? value : value.toFixed(1).replace(/\.0$/, "")} 小時`;
}

function formatPrice(value: number, currency: string): string {
  return value <= 0 ? "免費" : formatMoney(value, currency);
}

function formatCompactHours(value: number): string {
  if (value <= 0) return "0h";
  return `${Number.isInteger(value) ? value : value.toFixed(1).replace(/\.0$/, "")}h`;
}

function getTabEntries(payload: CheckPhoneSteamPayload | null, tab: SteamTabId): SteamEntry[] {
  if (!payload) return [];
  if (tab === "recent") return payload.recentlyPlayed.map((item) => ({ ...item, section: "recent" }));
  if (tab === "wishlist") return payload.wishlist.map((item) => ({ ...item, section: "wishlist" }));
  return payload.library.map((item) => ({ ...item, section: "library" }));
}

function formatGameLibraryHeaderTitle(title: string | undefined): string {
  const trimmed = title?.trim();
  return !trimmed || trimmed === "Steam" ? "遊戲庫" : trimmed;
}

function getEntryAccent(entry: SteamEntry, index: number): string {
  const seed = entry.title.length + entry.genre.length + index;
  return GAME_LIBRARY_ACCENTS[seed % GAME_LIBRARY_ACCENTS.length];
}

function getEntryProgress(entry: SteamEntry): number {
  if (entry.section === "wishlist") return 0;
  const value = Number(entry.progressPercent);
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

function getEntryMetaLine(entry: SteamEntry): string {
  if (entry.section === "wishlist") return entry.reason;
  return entry.status;
}

function getEntrySideMetric(entry: SteamEntry, currency: string): string {
  if (entry.section === "wishlist") return formatPrice(entry.price, currency);
  if (entry.section === "recent") return formatCompactHours(entry.recentHours);
  return formatCompactHours(entry.totalHours);
}

function getEntrySubMetric(entry: SteamEntry): string | null {
  if (entry.section === "wishlist") return null;
  if (entry.section === "recent") return `總計 ${formatCompactHours(entry.totalHours)}`;
  return formatSteamDaysAgo(entry.lastPlayedAt);
}

export function CheckPhoneSteamPage({ character, onBack }: CheckPhoneSteamPageProps) {
  const currency = resolveCharacterCurrency(character.id).symbol;
  const [snapshot, setSnapshot] = useState<CheckPhoneSnapshot<CheckPhoneSteamPayload> | null>(null);
  const [selectedTab, setSelectedTab] = useState<SteamTabId>("recent");
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const listRef = useScrollReturn(selectedEntryId ? null : "list");
  const [loaded, setLoaded] = useState(false);
  // 換上新內容就加一；進頁讀到的舊結果晚到時不再套用
  const refreshSeqRef = useRef(0);
  const [loading, setLoading] = useCheckPhoneRefresh(character.id, "steam", setSnapshot, (message) => setError(message));
  const [error, setError] = useState<string | null>(null);
  const [debugRawOutput, setDebugRawOutput] = useState<string | null>(null);
  const [debugSanitizedOutput, setDebugSanitizedOutput] = useState<string | null>(null);
  const [debugParseMode, setDebugParseMode] = useState<"raw" | "sanitized" | "failed" | null>(null);
  const [debugParseError, setDebugParseError] = useState<string | null>(null);
  const [debugNormalizeError, setDebugNormalizeError] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setError(null);
    setSnapshot(null);
    setSelectedTab("recent");
    setSelectedEntryId(null);
    setDebugRawOutput(null);
    setDebugSanitizedOutput(null);
    setDebugParseMode(null);
    setDebugParseError(null);
    setDebugNormalizeError(null);
    (async () => {
      const seq = refreshSeqRef.current;
      const cached = await loadPhoneSnapshot<CheckPhoneSteamPayload>(character.id, "steam");
      if (cancelled || seq !== refreshSeqRef.current) return;
      setSnapshot(cached);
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
    } = await generateCheckPhoneSteam(character.id, snapshot?.payload ?? null, snapshot?.updatedAt);
    if (payload) {
      const now = new Date().toISOString();
      const nextSnapshot: CheckPhoneSnapshot<CheckPhoneSteamPayload> = {
        id: `${character.id}:steam`,
        characterId: character.id,
        appId: "steam",
        generatedAt: snapshot?.generatedAt ?? now,
        updatedAt: now,
        summary,
        payload,
      };
      refreshSeqRef.current += 1;
      await savePhoneSnapshot(nextSnapshot);
      setSnapshot(nextSnapshot);
      setSelectedEntryId(null);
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
    await clearPhoneSnapshot(character.id, "steam");
    setSnapshot(null);
    setSelectedTab("recent");
    setSelectedEntryId(null);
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
  const currentEntries = useMemo(() => getTabEntries(payload, selectedTab), [payload, selectedTab]);
  const allEntries = useMemo(
    () =>
      payload
        ? [
            ...payload.recentlyPlayed.map((item) => ({ ...item, section: "recent" as const })),
            ...payload.wishlist.map((item) => ({ ...item, section: "wishlist" as const })),
            ...payload.library.map((item) => ({ ...item, section: "library" as const })),
          ]
        : [],
    [payload],
  );
  const activeEntry = useMemo(
    () => allEntries.find((item) => item.id === selectedEntryId) ?? null,
    [allEntries, selectedEntryId],
  );
  const activeEntryIndex = activeEntry ? allEntries.findIndex((item) => item.id === activeEntry.id) : -1;
  // 最近在玩的遊戲通常也在遊戲庫裡，同名只算一款，時數取較大的
  const ownedHours = new Map<string, number>();
  for (const item of payload ? [...payload.recentlyPlayed, ...payload.library] : []) {
    const name = item.title.trim();
    ownedHours.set(name, Math.max(ownedHours.get(name) ?? 0, item.totalHours));
  }
  const totalOwnedCount = ownedHours.size;
  const totalHours = [...ownedHours.values()].reduce((sum, hours) => sum + hours, 0);
  const recentHours = payload
    ? payload.recentlyPlayed.reduce((sum, item) => sum + item.recentHours, 0)
    : 0;

  const subtitle = "遊玩記錄與收藏狀態概覽";

  return (
    <div className="cp-steam-module">
      <header className="cp-steam-appbar">
        <button type="button" className="cp-float-back" onClick={activeEntry ? () => setSelectedEntryId(null) : onBack} aria-label="返回">
          <ChevronLeft size={22} strokeWidth={2.5} />
        </button>
        <div className="cp-steam-header-stack">
          <div className="cp-steam-header-title">{formatGameLibraryHeaderTitle(payload?.headerTitle)}</div>
          <div className="cp-steam-header-subtitle">{subtitle}</div>
        </div>
        <div className="cp-appbar-actions">
          <button type="button" className="cp-float-refresh" onClick={handleRefresh} disabled={loading} aria-label="重新整理">
            <RefreshCw size={18} strokeWidth={2.5} className={loading ? "cp-spin" : ""} />
          </button>
          <button type="button" className="cp-float-clear" onClick={() => setConfirmClearOpen(true)} disabled={loading || !snapshot} aria-label="清除這頁內容">
            <Trash2 size={17} strokeWidth={2.25} />
          </button>
        </div>
      </header>

      {loading && (
        <div className="cp-refresh-indicator cp-refresh-indicator--floating" aria-live="polite">
          <span className="cp-refresh-indicator-text">正在重新整理遊戲庫</span>
          <span className="cp-refresh-indicator-dots" aria-hidden="true">
            <i></i><i></i><i></i>
          </span>
        </div>
      )}

      <div ref={listRef} className="cp-steam-body">
        {!loaded && <div className="cp-steam-status">正在同步遊戲庫檔案...</div>}

        {loaded && !payload && !loading && (
          <div className="cp-steam-status cp-empty-copy">
            <EmptyMark aria-hidden="true" className="cp-empty-mark" size={39} strokeWidth={1.15} />
            <p>還沒有遊戲庫內容</p>
            <span className="cp-steam-hint">{CHECKPHONE_EMPTY_HINT}</span>
          </div>
        )}

        {error ? (
          <CheckPhoneDebugErrorCard
            onRetry={handleRefresh}
            title="暫時無法解析遊戲庫內容。"
            error={error}
            debugParseMode={debugParseMode}
            debugParseError={debugParseError}
            debugNormalizeError={debugNormalizeError}
            debugRawOutput={debugRawOutput}
            debugSanitizedOutput={debugSanitizedOutput}
          />
        ) : null}

        {payload && !activeEntry && (
          <>
            <section className="cp-steam-profile-card">
              <div className="cp-steam-profile-main">
                <div className="cp-steam-avatar-shell" aria-hidden="true">
                  <div className="cp-steam-profile-avatar">{getProfileInitial(payload.profile.name) || "S"}</div>
                  <span className="cp-steam-profile-status-dot" />
                </div>
                <div className="cp-steam-profile-copy">
                  <div className="cp-steam-profile-name-row">
                    <h3>{payload.profile.name}</h3>
                    <span className="cp-steam-profile-badge">GAME ID</span>
                  </div>
                  <span className="cp-steam-profile-handle">{payload.profile.handle}</span>
                  <p><CheckPhoneBilingualText text={payload.profile.bio} tone="steam" /></p>
                </div>
              </div>
              <div className="cp-steam-profile-stats" aria-label="遊戲庫統計">
                <div>
                  <strong>{totalOwnedCount}</strong>
                  <span>遊戲數</span>
                </div>
                <div>
                  <strong>{formatCompactHours(totalHours)}</strong>
                  <span>總時長</span>
                </div>
                <div>
                  <strong>{formatCompactHours(recentHours)}</strong>
                  <span>兩週內</span>
                </div>
              </div>
            </section>

            <div className="cp-steam-tabs" role="tablist" aria-label="遊戲庫分類">
              {STEAM_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={`cp-steam-tab${selectedTab === tab.id ? " is-active" : ""}`}
                  onClick={() => setSelectedTab(tab.id)}
                  role="tab"
                  aria-selected={selectedTab === tab.id}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {currentEntries.length === 0 ? (
              <div className="cp-steam-status">
                <p>這個分類暫時沒有內容</p>
                <span className="cp-steam-hint">切換上方分類或重新整理同步新的遊戲記錄</span>
              </div>
            ) : (
              <div className="cp-steam-list">
                {currentEntries.map((entry, index) => {
                  const progress = entry.section === "wishlist" ? null : getEntryProgress(entry);
                  const subMetric = getEntrySubMetric(entry);
                  const cardStyle = {
                    "--entry-accent": getEntryAccent(entry, index),
                    "--entry-progress": `${progress ?? 0}%`,
                  } as CSSProperties;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className={`cp-steam-card${progress === null ? " cp-steam-card--no-progress" : ""}`}
                      style={cardStyle}
                      onClick={() => setSelectedEntryId(entry.id)}
                    >
                      <div className="cp-steam-card-cover" aria-hidden="true">
                        <span className="cp-steam-card-icon">{entry.icon}</span>
                        <span className="cp-steam-card-sheen" />
                      </div>
                      <div className="cp-steam-card-main">
                        <div className="cp-steam-card-head">
                          <strong><CheckPhoneBilingualText text={entry.title} tone="steam" /></strong>
                          <span className="cp-steam-card-genre">{entry.genre}</span>
                        </div>
                        {progress !== null ? (
                          <div className="cp-steam-card-meta">
                            <span>{`進度 ${progress}%`}</span>
                          </div>
                        ) : null}
                        <p><CheckPhoneBilingualText text={getEntryMetaLine(entry)} tone="steam" /></p>
                      </div>
                      <div className="cp-steam-card-side">
                        <strong>{getEntrySideMetric(entry, currency)}</strong>
                        {subMetric ? <span>{subMetric}</span> : null}
                      </div>
                      {progress !== null ? (
                        <div
                          className="cp-steam-card-progress"
                          role="progressbar"
                          aria-label={`${entry.title}進度`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={progress}
                        >
                          <span />
                        </div>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}

        {payload && activeEntry && (
          <div className="cp-steam-detail">
            <div
              className="cp-steam-detail-card"
              style={{
                "--entry-accent": getEntryAccent(activeEntry, Math.max(0, activeEntryIndex)),
                "--entry-progress": `${getEntryProgress(activeEntry)}%`,
              } as CSSProperties}
            >
              <div className="cp-steam-detail-cover" aria-hidden="true">
                <div className="cp-steam-detail-icon">{activeEntry.icon}</div>
              </div>
              <div className="cp-steam-detail-head">
                <div>
                  <h3><CheckPhoneBilingualText text={activeEntry.title} tone="steam" /></h3>
                  <div className="cp-steam-detail-meta">
                    <span>{activeEntry.genre}</span>
                    <span>
                      {activeEntry.section === "wishlist"
                        ? formatPrice(activeEntry.price, currency)
                        : formatSteamRelativeTime(activeEntry.lastPlayedAt)}
                    </span>
                  </div>
                </div>
              </div>

              {activeEntry.section !== "wishlist" ? (
                <section className="cp-steam-section">
                  <div className="cp-steam-section-title">遊玩記錄</div>
                  <div className="cp-steam-detail-progress" aria-hidden="true">
                    <span />
                  </div>
                  <div className="cp-steam-stats">
                    <div>
                      <strong>{formatHours(activeEntry.totalHours)}</strong>
                      <span>總時長</span>
                    </div>
                    {"recentHours" in activeEntry ? (
                      <div>
                        <strong>{formatHours(activeEntry.recentHours)}</strong>
                        <span>近兩週</span>
                      </div>
                    ) : null}
                  </div>
                </section>
              ) : (
                <section className="cp-steam-section">
                  <div className="cp-steam-section-title">價格</div>
                  <p>{formatPrice(activeEntry.price, currency)}</p>
                </section>
              )}

              <section className="cp-steam-section">
                <div className="cp-steam-section-title">{activeEntry.section === "wishlist" ? "想玩原因" : "狀態"}</div>
                <p><CheckPhoneBilingualText text={activeEntry.section === "wishlist" ? activeEntry.reason : activeEntry.status} tone="steam" /></p>
              </section>

              <section className="cp-steam-section">
                <div className="cp-steam-section-title">{activeEntry.section === "wishlist" ? "類型" : "感想"}</div>
                <p>{activeEntry.section === "wishlist" ? activeEntry.genre : <CheckPhoneBilingualText text={activeEntry.note} tone="steam" />}</p>
              </section>
            </div>
          </div>
        )}
      </div>

      {confirmClearOpen && (
        <ConfirmDialog
          title="清空遊戲庫內容？"
          message="確認後會清空這位角色已生成的遊戲庫快取。之後重新整理時，不會再帶入舊內容。"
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
