"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight, Trash2 } from "lucide-react";
import { HandwritingSheet, useMissingHandFont } from "@/components/character/handwriting-sheet";
import { CharacterSignature } from "@/components/ui/character-signature";
import { ConfirmDialog } from "@/components/ui/modal";
import type { Character } from "@/lib/character-types";
import { resolveHandwriting } from "@/lib/handwriting";
import { isSignatureMask, prepareSignatureImage, readSignatureImage } from "@/lib/signature-image";

type SignatureValue = Pick<Character, "signatureImage" | "handwriting">;

const pickValue = (char: SignatureValue): SignatureValue => ({ signatureImage: char.signatureImage, handwriting: char.handwriting });

/** 編輯中的草稿：跟頁面其他欄位一樣，按「儲存」才寫入，取消就回到原樣。 */
export function useSignatureDraft(char: Character, isEditing: boolean) {
  const [value, setValue] = useState(() => pickValue(char));
  useEffect(() => {
    if (!isEditing) setValue(pickValue(char));
  }, [isEditing, char]);
  return {
    value,
    onChange: setValue,
    dirty: value.signatureImage !== char.signatureImage || value.handwriting !== char.handwriting,
  };
}

/** 角色編輯頁的「筆跡與簽名」。外框樣式由頁面用 className 給。 */
export function SignatureField({ name, value, onChange, className = "" }: {
  name: string;
  value: SignatureValue;
  onChange: (next: SignatureValue) => void;
  className?: string;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const latest = useRef(value);
  latest.current = value;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [picking, setPicking] = useState(false);
  const image = readSignatureImage(value.signatureImage);
  const current = resolveHandwriting(value.handwriting);
  const missingFont = useMissingHandFont(current.id);

  async function handleFile(file: File) {
    setBusy(true);
    setError("");
    try {
      const signatureImage = await prepareSignatureImage(file);
      onChange({ ...latest.current, signatureImage });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "這張圖存不起來，請換一張");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <section className={`signature-field ${className}`}>
      <div className="signature-field-row">
        <span className="signature-field-label">筆跡</span>
        <button type="button" className="signature-field-hand" aria-haspopup="dialog" aria-label={`筆跡：${current.name}，點一下更換`} onClick={() => setPicking(true)}>
          <span>{current.name}</span>
          <ChevronRight size={16} strokeWidth={1.4} aria-hidden="true" />
        </button>
      </div>
      <div className="signature-field-row">
        <span className="signature-field-label">簽名</span>
        <div className="signature-field-actions">
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? "處理中…" : image ? "更換" : "上傳簽名圖"}
          </button>
          {image && <button type="button" disabled={busy} onClick={() => setConfirmRemove(true)}>移除</button>}
        </div>
      </div>
      <div className="signature-field-preview">
        <CharacterSignature character={{ ...value, name: name.trim() || "名字" }} height={64} />
      </div>
      {error
        ? <p className="signature-field-note" role="alert">{error}</p>
        : missingFont
          ? <p className="signature-field-note">「{current.name}」的字型檔不在這台手機，先用落雁體寫。</p>
          : image && !isSignatureMask(image) && <p className="signature-field-note">這張圖沒有透明背景，底色會一起顯示。</p>}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label="簽名圖"
        onChange={event => {
          const file = event.target.files?.[0];
          if (file) void handleFile(file);
          event.target.value = "";
        }}
      />
    </section>
    {/* 放在外框外面：外框若有模糊背景，會把蓋滿畫面的確認框困在裡面 */}
    {picking && (
      <HandwritingSheet
        name={name.trim() || "名字"}
        value={current.id}
        onChange={handwriting => onChange({ ...latest.current, handwriting })}
        onClose={() => setPicking(false)}
      />
    )}
    {confirmRemove && (
      <ConfirmDialog
        title="移除簽名圖？"
        message="署名會改用手寫字寫名字。按「儲存」後才會生效。"
        icon={Trash2}
        variant="danger"
        overlayClassName="hand-confirm"
        confirmLabel="移除"
        onConfirm={() => { setConfirmRemove(false); onChange({ ...value, signatureImage: undefined }); }}
        onCancel={() => setConfirmRemove(false)}
      />
    )}
    </>
  );
}
