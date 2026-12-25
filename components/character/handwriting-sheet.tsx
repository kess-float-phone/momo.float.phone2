"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, Trash2 } from "lucide-react";
import { BottomSheet, ConfirmDialog } from "@/components/ui/modal";
import { loadCharacters } from "@/lib/character-storage";
import { HAND_FONTS_UPDATED_EVENT, importOwnHandFont, loadOwnHandFonts, removeOwnHandFont } from "@/lib/hand-fonts";
import { ensureHandwriting, HANDWRITING_SAMPLE, handwritingFontFamily, isHandwritingReady, listHandwritings, loadHandwritingSamples, resolveHandwriting, type Handwriting } from "@/lib/handwriting";

function subscribe(onChange: () => void) {
  window.addEventListener(HAND_FONTS_UPDATED_EVENT, onChange);
  return () => window.removeEventListener(HAND_FONTS_UPDATED_EVENT, onChange);
}

/** 匯入的字型還在清單上，檔案卻不在這台手機（例：還原的是不含圖片的備份）。 */
export function useMissingHandFont(id?: string): boolean {
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let live = true;
    setMissing(false);
    if (resolveHandwriting(id).own) void ensureHandwriting(id).then(() => { if (live) setMissing(!isHandwritingReady(id)); });
    return () => { live = false; };
  }, [id]);
  return missing;
}

/** 挑筆跡：每一套用自己的字寫名字和一句話；也在這裡匯入、移除自己的字型。 */
export function HandwritingSheet({ name, value, onChange, onClose }: {
  name: string;
  value: string;
  onChange: (id: string | undefined) => void;
  onClose: () => void;
}) {
  useSyncExternalStore(subscribe, loadOwnHandFonts, loadOwnHandFonts);
  const hands = listHandwritings();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<Handwriting | null>(null);

  async function handleFile(file: File) {
    setBusy(true);
    setError("");
    try {
      onChange((await importOwnHandFont(file)).id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "這個字型存不起來，請再試一次");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(hand: Handwriting) {
    setRemoving(null);
    if (hand.id === value) onChange(undefined);
    try {
      await removeOwnHandFont(hand.id);
    } catch {
      setError("字型檔沒有清乾淨，可以到「資料管理」清理空間");
    }
  }

  const users = removing ? loadCharacters().filter(item => item.handwriting === removing.id).length : 0;

  return (
    <>
      <BottomSheet title="選一套筆跡" onClose={onClose}>
        <div className="hand-sheet">
          <div className="hand-sheet-list" role="radiogroup" aria-label="筆跡">
            {hands.map(hand => (
              <div className="hand-sheet-item" key={hand.id} data-checked={hand.id === value || undefined}>
                <button type="button" role="radio" aria-checked={hand.id === value} aria-label={hand.style ? `${hand.name}，${hand.style}` : hand.name} onClick={() => { if (hand.id !== value) onChange(hand.id); }}>
                  <span className="hand-sheet-meta">
                    <span>{hand.name}</span>
                    <small>{hand.own ? <OwnLabel id={hand.id} /> : hand.style}</small>
                    {hand.id === value && <Check size={16} strokeWidth={1.6} aria-hidden="true" />}
                  </span>
                  <HandSample hand={hand} name={name} />
                </button>
                {hand.own && (
                  <button type="button" className="hand-sheet-remove" aria-label={`移除${hand.name}`} onClick={() => setRemoving(hand)}>
                    <Trash2 size={17} strokeWidth={1.4} aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <button type="button" className="hand-sheet-import" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? "處理中…" : "匯入自己的字型"}
          </button>
          {error
            ? <p className="hand-sheet-note" role="alert">{error}</p>
            : <p className="hand-sheet-note">只存在這台手機，備份有含圖片時會一起帶走。<br />支援 TTF、OTF、WOFF，20 MB 以下。</p>}
          <input
            ref={fileRef}
            type="file"
            accept=".ttf,.otf,.woff,.woff2"
            className="hidden"
            aria-label="字型檔"
            onChange={event => {
              const file = event.target.files?.[0];
              if (file) void handleFile(file);
              event.target.value = "";
            }}
          />
        </div>
      </BottomSheet>
      {removing && (
        <ConfirmDialog
          title={`移除「${removing.name}」？`}
          message={users ? `有 ${users} 個角色在用，會改回落雁體。` : "字型檔會從這台手機刪掉。"}
          icon={Trash2}
          variant="danger"
          overlayClassName="hand-confirm"
          confirmLabel="移除"
          onConfirm={() => void handleRemove(removing)}
          onCancel={() => setRemoving(null)}
        />
      )}
    </>
  );
}

function OwnLabel({ id }: { id: string }) {
  return <>{useMissingHandFont(id) ? "字型檔不在這台手機，請重新匯入" : "自己匯入"}</>;
}

/** 示範句用切好的小片，名字才去抓整套裡需要的那幾段；字型到了才現身，不先閃別的字。 */
function HandSample({ hand, name }: { hand: Handwriting; name: string }) {
  const [ready, setReady] = useState(() => isHandwritingReady(hand.id));
  useEffect(() => {
    let live = true;
    const show = () => { if (live) setReady(true); };
    const timer = window.setTimeout(show, 4000);
    Promise.all([ensureHandwriting(hand.id), loadHandwritingSamples()])
      .then(() => document.fonts.load(`22px ${hand.family}`, name))
      .then(show, show);
    return () => { live = false; window.clearTimeout(timer); };
  }, [hand.id, hand.family, name]);
  const family = handwritingFontFamily(hand.id);
  return (
    <span className="hand-sheet-sample" style={{ opacity: ready ? undefined : 0 }}>
      <strong style={{ fontFamily: family }}>{name}</strong>
      <span style={{ fontFamily: hand.own ? family : `${hand.family.slice(0, -1)} Sample", ${family}` }}>{HANDWRITING_SAMPLE}</span>
    </span>
  );
}
