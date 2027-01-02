"use client";

import { firstChar } from "@/lib/first-char";
import { CHECKPHONE_EMPTY_HINT } from "@/lib/checkphone-config";
import { Mail as EmptyMark } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useScrollReturn } from "./use-scroll-return";
import { useCheckPhoneRefresh } from "@/lib/checkphone-refresh-tracker";
import { ChevronLeft, Paperclip, RefreshCw, Star, Trash2, Menu, Edit2, Mail, Video, Archive, MoreVertical, ChevronDown, CornerUpLeft, CornerUpRight, Smile } from "lucide-react";
import { CheckPhoneBilingualText } from "@/components/checkphone/checkphone-bilingual-text";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { ConfirmDialog } from "@/components/ui";
import type { Character } from "@/lib/character-types";
import type {
  CheckPhoneEmailItem,
  CheckPhoneEmailPayload,
  CheckPhoneSnapshot,
} from "@/lib/checkphone-config";
import { generateCheckPhoneEmail } from "@/lib/checkphone-engine";
import { clearPhoneSnapshot, loadPhoneSnapshot, savePhoneSnapshot } from "@/lib/checkphone-storage";
import { normalizeBilingualTextInput, splitBilingualText } from "@/lib/bilingual-text";

type CheckPhoneEmailPageProps = {
  character: Character;
  onBack: () => void;
};

function parseEmailTimeLabel(label: string): Date | null {
  const match = label.match(/^(\d{1,2})月(\d{1,2})日\s+(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const [, monthRaw, dayRaw, hourRaw, minuteRaw] = match;
  const now = new Date();
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  const hour = Number(hourRaw);
  const minute = Number(minuteRaw);
  // 往回找最近有這一天的那年：2 月 29 日不會變成 3 月 1 日
  for (let year = now.getFullYear(); year > now.getFullYear() - 9; year -= 1) {
    const candidate = new Date(year, month - 1, day, hour, minute, 0, 0);
    if (new Date(year, month - 1, day).getDate() === day && candidate.getTime() - now.getTime() <= 36 * 60 * 60 * 1000) return candidate;
  }
  return null;
}

function formatEmailTimeLabel(label: string): string {
  const parsed = parseEmailTimeLabel(label);
  if (!parsed) return label;
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterdayStart = new Date(todayStart);
  yesterdayStart.setDate(todayStart.getDate() - 1);
  const hh = String(parsed.getHours()).padStart(2, "0");
  const mm = String(parsed.getMinutes()).padStart(2, "0");
  if (parsed >= new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)) return label;
  if (parsed >= todayStart) return `今天 ${hh}:${mm}`;
  if (parsed >= yesterdayStart) return `昨天 ${hh}:${mm}`;
  return label;
}

function getEmailListPlainText(text: string): string {
  const normalized = normalizeBilingualTextInput(text);
  return splitBilingualText(normalized)?.original ?? normalized;
}

export function CheckPhoneEmailPage({ character, onBack }: CheckPhoneEmailPageProps) {
  const [snapshot, setSnapshot] = useState<CheckPhoneSnapshot<CheckPhoneEmailPayload> | null>(null);
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const listRef = useScrollReturn("list");
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useCheckPhoneRefresh(character.id, "email", setSnapshot, (message) => setError(message));
  const [error, setError] = useState<string | null>(null);
  const [debugRawOutput, setDebugRawOutput] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const clearedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    clearedRef.current = false;
    setLoaded(false);
    setError(null);
    setDebugRawOutput(null);
    setSnapshot(null);
    setSelectedEmailId(null);
    (async () => {
      const cached = await loadPhoneSnapshot<CheckPhoneEmailPayload>(character.id, "email");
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
    const {
      payload,
      summary,
      error: nextError,
      debugRawOutput: nextDebugRawOutput,
    } = await generateCheckPhoneEmail(
      character.id,
      snapshot?.payload ?? null,
      snapshot?.updatedAt,
    );
    if (payload) {
      const now = new Date().toISOString();
      const nextSnapshot: CheckPhoneSnapshot<CheckPhoneEmailPayload> = {
        id: `${character.id}:email`,
        characterId: character.id,
        appId: "email",
        generatedAt: snapshot?.generatedAt ?? now,
        updatedAt: now,
        summary,
        payload,
      };
      await savePhoneSnapshot(nextSnapshot);
      setSnapshot(nextSnapshot);
      setSelectedEmailId(null);
    }
    setError(nextError ?? null);
    setDebugRawOutput(nextDebugRawOutput ?? null);
    setLoading(false, nextError);
    setLoaded(true);
  }

  async function handleClear() {
    if (loading) return;
    clearedRef.current = true;
    await clearPhoneSnapshot(character.id, "email");
    setSnapshot(null);
    setSelectedEmailId(null);
    setError(null);
    setDebugRawOutput(null);
    setLoaded(true);
    setConfirmClearOpen(false);
  }

  const payload = snapshot?.payload ?? null;
  const emails = useMemo(
    () =>
      (payload?.emails ?? [])
        .map((email, index) => ({
          ...email,
          displayTimeLabel: formatEmailTimeLabel(email.timeLabel),
          sortTimestamp: parseEmailTimeLabel(email.timeLabel)?.getTime() ?? Number.NEGATIVE_INFINITY,
          originalIndex: index,
        }))
        .sort((a, b) => {
          if (a.sortTimestamp !== b.sortTimestamp) return b.sortTimestamp - a.sortTimestamp;
          return a.originalIndex - b.originalIndex;
        }),
    [payload?.emails],
  );
  const activeEmail = useMemo(
    () => emails.find((email) => email.id === selectedEmailId) ?? null,
    [emails, selectedEmailId],
  );

  // A simple deterministic color generator for avatars
  const getAvatarColor = (name: string) => {
    const colors = [
      "#c62828", "#ad1457", "#7b1fa2", "#512da8", "#303f9f", // 白字要讀得到，都用深一階
      "#1565c0", "#00697a", "#00695c", "#2e7d32", "#4b6b1c",
      "#a14a00", "#bf360c", "#5d4037", "#455a64"
    ];
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
    return colors[Math.abs(hash) % colors.length];
  };

  return (
    <div className="cp-email-module">
      {/* 
        LIST VIEW 
      */}
      {!activeEmail && (
        <div className="cp-email-list-view">
          <header className="cp-email-md-appbar">
            <div className="cp-email-search-bar">
              <button 
                 className="cp-email-icon-btn" 
                 onClick={onBack} 
                 title="返回桌面"
                 aria-label="返回"
              >
                <ChevronLeft size={24} strokeWidth={2.5} color="#444746" />
              </button>
              <input type="text" placeholder="搜尋郵件" className="cp-email-search-input" readOnly />
              <button
                 className="cp-email-icon-btn"
                 onClick={handleRefresh}
                 disabled={loading}
                 title="重新整理郵件"
                 aria-label="重新整理"
              >
                <RefreshCw size={20} className={loading ? "cp-spin" : ""} color="#444746" />
              </button>
              <button
                 className="cp-email-icon-btn"
                 onClick={() => setConfirmClearOpen(true)}
                 disabled={loading}
                 title="清空快取"
                 aria-label="清除這頁內容"
              >
                <Trash2 size={20} color="#444746" />
              </button>
              <div className="cp-email-search-avatar">
                {character.name ? [...character.name][0].toUpperCase() : 'U'}
              </div>
            </div>
          </header>

          <div ref={listRef} className="cp-email-list-container">
            {payload ? <div className="cp-email-list-label">主要</div> : null}

            {loading && (
              <div className="cp-email-status">正在重新整理...</div>
            )}
            
            {loaded && !payload && !loading && (
              <div className="cp-email-status cp-empty-copy">
                <EmptyMark aria-hidden="true" className="cp-empty-mark" size={39} strokeWidth={1.15} />
                <p>還沒有郵件內容</p>
                <span>{CHECKPHONE_EMPTY_HINT}</span>
              </div>
            )}

            {error ? <CheckPhoneDebugErrorCard onRetry={handleRefresh} error={error} debugRawOutput={debugRawOutput} /> : null}

            {payload && (
              <div data-cp-list="" className="cp-email-list">
                {emails.map((email, index) => {
                  const avatarStyle = { background: getAvatarColor(email.senderName), color: "#fff" };

                  return (
                    <button
                      key={email.id}
                      type="button"
                      className={`cp-email-item ${email.unread ? "is-unread" : ""}`}
                      onClick={() => setSelectedEmailId(email.id)}
                      style={{ animationDelay: `${index * 0.03}s` }}
                    >
                      <div className="cp-email-item-avatar" style={avatarStyle}>
                        {firstChar(email.senderName).toUpperCase()}
                      </div>
                      <div className="cp-email-item-content">
                        <div className="cp-email-item-header">
                          <strong className="cp-email-item-sender">
                            {email.unread && /@([\w-]+\.)*google\.com$/i.test(email.senderAddress.trim()) && <span className="cp-email-check-icon">✅</span>}
                            {getEmailListPlainText(email.senderName)}
                          </strong>
                          <span className="cp-email-item-time">{email.displayTimeLabel}</span>
                        </div>
                        <div className="cp-email-item-subject">
                          {getEmailListPlainText(email.subject)}
                        </div>
                        <div className="cp-email-item-preview">
                          {getEmailListPlainText(email.preview)}
                        </div>
                      </div>
                      <div className="cp-email-item-actions">
                        <Star size={20} strokeWidth={email.starred ? 2.5 : 1.5} className={email.starred ? 'cp-email-star-active' : 'cp-email-star'} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button aria-hidden="true" tabIndex={-1} data-cp-deco="" className="cp-email-fab" type="button">
            <Edit2 size={20} strokeWidth={2.5} />
            <span style={{ fontWeight: "var(--float-weight, 400)" }}>寫郵件</span>
          </button>

          <nav className="cp-email-bottom-nav">
            <div className="cp-email-nav-item is-active">
              <div className="cp-email-nav-icon-wrapper">
                <Mail size={22} strokeWidth={2.4} />
              </div>
            </div>
            <div className="cp-email-nav-item">
              <div className="cp-email-nav-icon-wrapper">
                <Video size={24} strokeWidth={1.5} />
              </div>
            </div>
          </nav>
        </div>
      )}

      {/* 
        DETAIL VIEW 
      */}
      {payload && activeEmail && (
        <div className="cp-email-detail-view">
          <header className="cp-email-detail-topbar">
            <button className="cp-email-icon-btn" aria-label="返回" onClick={() => setSelectedEmailId(null)}>
               <ChevronLeft size={24} />
            </button>
            <div className="cp-email-detail-top-actions">
              <button aria-hidden="true" tabIndex={-1} data-cp-deco="" className="cp-email-icon-btn"><Archive size={20} /></button>
              <button aria-hidden="true" tabIndex={-1} data-cp-deco="" className="cp-email-icon-btn"><Mail size={20} /></button>
              <button aria-hidden="true" tabIndex={-1} data-cp-deco="" className="cp-email-icon-btn"><MoreVertical size={20} /></button>
            </div>
          </header>

          <div className="cp-email-detail-scroll">
            <div className="cp-email-detail-subject-row">
               <div className="cp-email-detail-subject-text">
                 <h2><CheckPhoneBilingualText text={activeEmail.subject} tone="email" variant="inline" /></h2>
                 <span className="cp-email-tag">收件箱</span>
               </div>
               <button aria-hidden="true" tabIndex={-1} data-cp-deco="" className="cp-email-star-btn">
                 <Star size={22} strokeWidth={activeEmail.starred ? 2.5 : 1.5} className={activeEmail.starred ? "cp-email-star-active" : undefined} />
               </button>
            </div>

            <div className="cp-email-detail-sender-row">
              <div className="cp-email-item-avatar" style={{ background: getAvatarColor(activeEmail.senderName), color: "#fff" }}>
                {firstChar(activeEmail.senderName).toUpperCase()}
              </div>
              <div className="cp-email-detail-sender-info">
                <div className="cp-email-sender-name-line">
                  <strong>{activeEmail.senderName}</strong>
                  <span className="cp-email-detail-time">{activeEmail.displayTimeLabel}</span>
                </div>
                <div className="cp-email-detail-to">
                  寄給我 <ChevronDown size={14} />
                </div>
              </div>
              <div className="cp-email-detail-sender-actions">
                <button aria-hidden="true" tabIndex={-1} data-cp-deco="" className="cp-email-icon-btn"><Smile size={20}/></button>
                <button aria-hidden="true" tabIndex={-1} data-cp-deco="" className="cp-email-icon-btn"><CornerUpLeft size={20}/></button>
                <button aria-hidden="true" tabIndex={-1} data-cp-deco="" className="cp-email-icon-btn"><MoreVertical size={20}/></button>
              </div>
            </div>

            <div className="cp-email-detail-body">
              <CheckPhoneBilingualText text={activeEmail.body} tone="email" />
              {activeEmail.attachmentLabel ? (
                <div className="cp-email-attachment">
                  <Paperclip size={14} />
                  {activeEmail.attachmentLabel}
                </div>
              ) : null}
            </div>
          </div>

          <div className="cp-email-detail-bottom-actions">
             <button aria-hidden="true" tabIndex={-1} data-cp-deco="" className="cp-email-action-pill"><CornerUpLeft size={16}/> 回覆</button>
             <button aria-hidden="true" tabIndex={-1} data-cp-deco="" className="cp-email-action-pill"><CornerUpRight size={16}/> 轉發</button>
             <button aria-hidden="true" tabIndex={-1} data-cp-deco="" className="cp-email-action-circle"><Smile size={18}/></button>
          </div>
        </div>
      )}

      {confirmClearOpen && (
        <ConfirmDialog
          title="清空信箱內容？"
          message="確認後會清空目前信箱快取。之後重新整理時，不會再帶入舊信箱內容。"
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
