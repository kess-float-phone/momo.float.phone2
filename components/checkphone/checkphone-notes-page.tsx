"use client";

import { useEffect, useMemo, useState } from "react";
import { useCheckPhoneRefresh } from "@/lib/checkphone-refresh-tracker";
import { ChevronLeft, RefreshCw, Trash2 } from "lucide-react";
import { CheckPhoneBilingualText } from "@/components/checkphone/checkphone-bilingual-text";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { ConfirmDialog } from "@/components/ui";
import type { Character } from "@/lib/character-types";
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
  const [loading, setLoading] = useCheckPhoneRefresh(character.id, "notes", setSnapshot);
  const [error, setError] = useState<string | null>(null);
  const [debugRawOutput, setDebugRawOutput] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setError(null);
    setDebugRawOutput(null);
    setSnapshot(null);
    (async () => {
      const cached = await loadPhoneSnapshot<CheckPhoneNotesPayload>(
        character.id,
        "notes",
      );
      if (cancelled) return;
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
    setLoading(false);
    setLoaded(true);
  }

  async function handleClear() {
    if (loading) return;
    await clearPhoneSnapshot(character.id, "notes");
    setSnapshot(null);
    setError(null);
    setDebugRawOutput(null);
    setLoaded(true);
    setConfirmClearOpen(false);
  }

  const payload = snapshot?.payload ?? null;
  const notes = useMemo(() => payload?.notes ?? [], [payload]);

  return (
    <div
      className="cp-notes-module"
      style={{
        background: "var(--surface)",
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
              background: "var(--surface)",
              border: "1px solid var(--line)",
              borderRadius: "50%",
              width: "38px",
              height: "38px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 0,
              boxShadow: "none",
            }}
          >
            <ChevronLeft size={20} color="currentColor" strokeWidth={2} />
          </button>

          <div style={{ display: "flex", gap: "10px" }}>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading}
              aria-label="重新整理"
              style={{
                background: "var(--wash)",
                color: "var(--ink)",
                border: "none",
                width: "38px",
                height: "38px",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                boxShadow: "none",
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
                background: "var(--surface)",
                color: "var(--ink)",
                border: "1px solid var(--line)",
                width: "38px",
                height: "38px",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 0,
                boxShadow: "none",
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
              fontWeight: 900,
              fontStyle: "normal",
              color: "var(--ink)",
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
              fontSize: "max(11px, calc(12px*var(--app-text-scale,1)))",
              lineHeight: 1.65,
              color: "var(--muted)",
              fontStyle: "normal",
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
              color: "var(--muted)",
              fontSize: "calc(14px*var(--app-text-scale,1))",
              fontStyle: "normal",
            }}
          >
            Retrieving fragments...
          </div>
        )}

        {loaded && !payload && !loading && (
          <div className="cp-empty-copy">
            <p>還沒有備忘錄內容</p>
            <span>點重新整理同步備忘錄片段</span>
          </div>
        )}

        {error ? <CheckPhoneDebugErrorCard error={error} debugRawOutput={debugRawOutput} /> : null}

        {payload && (
          <div data-cp-list="">
            {notes.map((note) => {
              return (
                <article
                  key={note.id}
                  style={{
                    marginBottom: "20px",
                    background: "var(--surface)",
                    padding: "20px 18px 30px",
                    borderRadius: "16px",
                    boxShadow: "none",
                    border: "1px solid var(--line)",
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
                      background: "var(--wash)",
                      transform: "rotate(10deg)",
                      zIndex: 10,
                      boxShadow: "none",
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
                          background: "var(--wash)",
                          color: "var(--ink)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: "calc(14px*var(--app-text-scale,1))",
                          fontWeight: 800,
                        }}
                      >
                        {character.name.trim().slice(0, 1) || "?"}
                      </div>
                      <div style={{ display: "flex", flexDirection: "column" }}>
                        <span
                          style={{
                            fontSize: "max(11px, calc(12px*var(--app-text-scale,1)))",
                            fontWeight: 700,
                            color: "var(--ink)",
                          }}
                        >
                          {character.name}
                        </span>
                        <span style={{ fontSize: "max(11px, calc(10px*var(--app-text-scale,1)))", color: "var(--muted)" }}>
                          {note.updatedLabel}
                        </span>
                      </div>
                    </div>
                    {note.pinned ? (
                      <div
                        style={{
                          background: "var(--page)",
                          color: "var(--accent)",
                          fontSize: "max(11px, calc(10px*var(--app-text-scale,1)))",
                          padding: "3px 7px",
                          borderRadius: "4px",
                          fontWeight: 500,
                        }}
                      >
                        ✓ 置頂
                      </div>
                    ) : note.tagLabel ? (
                      <div
                        style={{
                          background: "var(--page)",
                          color: "var(--accent)",
                          fontSize: "max(11px, calc(10px*var(--app-text-scale,1)))",
                          padding: "3px 7px",
                          borderRadius: "4px",
                          fontWeight: 500,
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
                          fontSize: "calc(20px*var(--app-text-scale,1))",
                          fontWeight: 800,
                          color: "var(--ink)",
                          margin: 0,
                          lineHeight: 1.3,
                          position: "relative",
                          display: "inline-block",
                        }}
                      >
                        <span style={{ position: "relative", zIndex: 1 }}>
                          <CheckPhoneBilingualText text={note.title} tone="notes" />
                          <span
                            style={{
                              position: "absolute",
                              bottom: "2px",
                              left: 0,
                              right: 0,
                              height: "8px",
                              background: "var(--wash)",
                              zIndex: -1,
                            }}
                          />
                        </span>
                      </h2>
                    )}
                  </div>

                  <p
                    style={{
                      fontSize: "calc(13px*var(--app-text-scale,1))",
                      color: "var(--ink)",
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
                        background: "var(--wash)",
                        color: "var(--accent)",
                        fontSize: "max(11px, calc(11px*var(--app-text-scale,1)))",
                        fontStyle: "normal",
                        lineHeight: 1.55,
                        boxShadow: "none",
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
