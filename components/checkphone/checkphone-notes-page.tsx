"use client";

import { CHECKPHONE_EMPTY_HINT } from "@/lib/checkphone-config";
import { NotebookPen as EmptyMark } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCheckPhoneRefresh } from "@/lib/checkphone-refresh-tracker";
import { ChevronLeft, RefreshCw, Trash2 } from "lucide-react";
import { CheckPhoneBilingualText } from "@/components/checkphone/checkphone-bilingual-text";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { ConfirmDialog } from "@/components/ui";
import type { Character } from "@/lib/character-types";
import { formatCheckPhoneTimeLabel } from "@/lib/checkphone-text-compat";
import type {
  CheckPhoneNotesPayload,
  CheckPhoneSnapshot,
} from "@/lib/checkphone-config";
import { generateCheckPhoneNotes } from "@/lib/checkphone-engine";
import {
  clearPhoneSnapshot,
  loadPhoneSnapshot,
  savePhoneSnapshot,
} from "@/lib/checkphone-storage";

type CheckPhoneNotesPageProps = {
  character: Character;
  onBack: () => void;
};

export function CheckPhoneNotesPage({
  character,
  onBack,
}: CheckPhoneNotesPageProps) {
  const [snapshot, setSnapshot] =
    useState<CheckPhoneSnapshot<CheckPhoneNotesPayload> | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useCheckPhoneRefresh(character.id, "notes", setSnapshot, (message) => setError(message));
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
    (async () => {
      const cached = await loadPhoneSnapshot<CheckPhoneNotesPayload>(
        character.id,
        "notes",
      );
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
    } = await generateCheckPhoneNotes(
      character.id,
      snapshot?.payload ?? null,
      snapshot?.updatedAt,
    );
    if (payload) {
      const now = new Date().toISOString();
      const nextSnapshot: CheckPhoneSnapshot<CheckPhoneNotesPayload> = {
        id: `${character.id}:notes`,
        characterId: character.id,
        appId: "notes",
        generatedAt: snapshot?.generatedAt ?? now,
        updatedAt: now,
        summary,
        payload,
      };
      await savePhoneSnapshot(nextSnapshot);
      setSnapshot(nextSnapshot);
    }
    setError(nextError ?? null);
    setDebugRawOutput(nextDebugRawOutput ?? null);
    setLoading(false, nextError);
    setLoaded(true);
  }

  async function handleClear() {
    if (loading) return;
    clearedRef.current = true;
    await clearPhoneSnapshot(character.id, "notes");
    setSnapshot(null);
    setError(null);
    setDebugRawOutput(null);
    setLoaded(true);
    setConfirmClearOpen(false);
  }

  const payload = snapshot?.payload ?? null;
  const notes = useMemo(() => {
    const all = payload?.notes ?? [];
    return [...all.filter((note) => note.pinned), ...all.filter((note) => !note.pinned)];
  }, [payload]);

  return (
    <div
      className="cp-notes-module"
      style={{
        background: "#fffced",
        minHeight: "100%",
        display: "flex",
        flexDirection: "column",
        fontFamily: "'Inter', sans-serif",
      }}
    >
      <header
        style={{
          padding: "var(--cp-appbar-safe-top) 24px 12px",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <button
            type="button"
            onClick={onBack}
            aria-label="返回"
            style={{
              background: "#fff",
              border: "1px solid #e0e0e0",
              borderRadius: "50%",
              width: "38px",
              height: "38px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 0,
              boxShadow: "0 4px 12px rgba(0,0,0,0.06)",
            }}
          >
            <ChevronLeft size={20} color="#111" strokeWidth={2} />
          </button>

          <div style={{ display: "flex", gap: "10px" }}>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading}
              aria-label="重新整理"
              style={{
                background: "var(--memo-tape)",
                color: "var(--cph-ink)",
                border: "none",
                width: "38px",
                height: "38px",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                boxShadow: "0 4px 12px rgba(0,0,0,0.1)",
                padding: 0,
              }}
            >
              <RefreshCw
                size={17}
                strokeWidth={2.5}
                className={loading ? "cp-spin" : ""}
              />
            </button>
            <button
              type="button"
              onClick={() => setConfirmClearOpen(true)}
              disabled={loading || !snapshot}
              aria-label="清除這頁內容"
              style={{
                background: "#fff",
                color: "var(--cph-ink)",
                border: "1px solid #e0e0e0",
                width: "38px",
                height: "38px",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 0,
                boxShadow: "0 4px 12px rgba(0,0,0,0.06)",
              }}
            >
              <Trash2 size={17} strokeWidth={2} />
            </button>
          </div>
        </div>
      </header>

      {loading && (
        <div
          className="cp-refresh-indicator cp-refresh-indicator--floating"
          aria-live="polite"
        >
          <span className="cp-refresh-indicator-text">正在重新整理備忘錄</span>
          <span className="cp-refresh-indicator-dots" aria-hidden="true">
            <i></i>
            <i></i>
            <i></i>
          </span>
        </div>
      )}

      <div style={{ flex: 1, padding: "0 16px 48px", overflowY: "auto" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "4px", margin: "0 8px 20px" }}>
          <h1
            style={{
              fontSize: "calc(36px*var(--app-text-scale,1))",
              fontWeight: "var(--float-weight, 400)",
              fontStyle: "italic",
              color: "var(--cph-ink)",
              margin: 0,
              letterSpacing: 0,
              lineHeight: 1,
            }}
          >
            Memos
          </h1>
          <div
            style={{
              maxWidth: "100%",
              fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
              lineHeight: 1.65,
              color: "var(--cph-text)",
              fontStyle: "italic",
            }}
          >
            PRIVATE FRAGMENTS
          </div>
        </div>

        {!loaded && (
          <div
            style={{
              padding: "48px 24px",
              textAlign: "center",
              color: "var(--cph-text)",
              fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
              fontStyle: "italic",
            }}
          >
            讀取中…
          </div>
        )}

        {loaded && !payload && !loading && (
          <div className="cp-empty-copy">
            <EmptyMark aria-hidden="true" className="cp-empty-mark" size={39} strokeWidth={1.15} />
            <p>還沒有備忘錄內容</p>
            <span>{CHECKPHONE_EMPTY_HINT}</span>
          </div>
        )}

        {error ? <CheckPhoneDebugErrorCard onRetry={handleRefresh} error={error} debugRawOutput={debugRawOutput} /> : null}

        {payload && (
          <div data-cp-list="">
            {notes.map((note) => {
              return (
                <article
                  key={note.id}
                  style={{
                    marginBottom: "20px",
                    background: "#fff",
                    padding: "20px 18px 22px",
                    borderRadius: "16px",
                    boxShadow: "0 10px 30px rgba(60, 45, 20, 0.075)",
                    border: "1px solid #f9f9f9",
                    position: "relative",
                    display: "flex",
                    flexDirection: "column",
                  }}
                >
                  <div
                    style={{
                      position: "absolute",
                      top: "-8px",
                      right: "-8px",
                      width: "54px",
                      height: "20px",
                      background: "var(--memo-tape)",
                      transform: "rotate(10deg)",
                      zIndex: 10,
                      boxShadow: "0 2px 4px rgba(0,0,0,0.05)",
                      opacity: 0.55,
                      borderRadius: "2px",
                    }}
                  />

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: "18px",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "10px",
                      }}
                    >
                      <div
                        style={{
                          width: "32px",
                          height: "32px",
                          borderRadius: "50%",
                          background: "#111",
                          color: "#fff",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                          fontWeight: "var(--float-weight, 400)",
                        }}
                      >
                        {[...character.name.trim()][0] || "?"}
                      </div>
                      <div style={{ display: "flex", flexDirection: "column" }}>
                        <span
                          style={{
                            fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                            fontWeight: "var(--float-weight, 400)",
                            color: "var(--cph-ink)",
                          }}
                        >
                          {character.name}
                        </span>
                        <span style={{ fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))", color: "var(--cph-text)" }}>
                          {formatCheckPhoneTimeLabel(note.updatedLabel)}
                        </span>
                      </div>
                    </div>
                    {note.pinned ? (
                      <div
                        style={{
                          background: "var(--memo-tag)",
                          color: "var(--memo-tag-text)",
                          fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                          padding: "3px 7px",
                          borderRadius: "4px",
                          fontWeight: "var(--float-weight, 400)",
                        }}
                      >
                        ✓ 置頂{note.tagLabel ? " · " : ""}{note.tagLabel}
                      </div>
                    ) : note.tagLabel ? (
                      <div
                        style={{
                          background: "var(--memo-tag)",
                          color: "var(--memo-tag-text)",
                          fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                          padding: "3px 7px",
                          borderRadius: "4px",
                          fontWeight: "var(--float-weight, 400)",
                        }}
                      >
                        ✓ {note.tagLabel}
                      </div>
                    ) : null}
                  </div>

                  <div style={{ marginBottom: "10px" }}>
                    {note.title && (
                      <h2
                        style={{
                          fontSize: "calc(var(--type-large) * var(--app-text-scale, 1))",
                          fontWeight: "var(--float-weight, 400)",
                          color: "var(--cph-ink)",
                          margin: 0,
                          lineHeight: 1.3,
                          position: "relative",
                          display: "inline-block",
                        }}
                      >
                        <CheckPhoneBilingualText text={note.title} tone="notes" />
                      </h2>
                    )}
                  </div>

                  <p
                    style={{
                      fontSize: "calc(var(--type-help) * var(--app-text-scale, 1))",
                      color: "var(--cph-text)",
                      lineHeight: 1.95,
                      margin: 0,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                    }}
                  >
                    <CheckPhoneBilingualText text={note.body} tone="notes" />
                  </p>
                  {note.imageDescription && (
                    <div
                      style={{
                        alignSelf: "center",
                        width: "100%",
                        marginTop: "18px",
                        padding: "10px 12px",
                        background: "var(--memo-tag)",
                        color: "var(--memo-tag-text)",
                        fontSize: "calc(var(--type-note) * var(--app-text-scale, 1))",
                        fontStyle: "italic",
                        lineHeight: 1.55,
                        boxShadow: "0 2px 5px rgba(92, 73, 22, 0.035)",
                        borderRadius: "2px",
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                      }}
                    >
                      <CheckPhoneBilingualText text={note.imageDescription} tone="notes" />
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
      {confirmClearOpen && (
        <ConfirmDialog
          title="清空備忘錄內容？"
          message="確認後會清空目前備忘錄快取。之後重新整理時，不會再帶入舊備忘錄內容。"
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
