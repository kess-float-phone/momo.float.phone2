"use client";

import { useEffect, useState } from "react";

// 字數輸入：編輯期間允許清空、全選重輸，不做強制糾正；失焦或回車才落庫。
// 存成 0 或超過 10000 時原樣保留使用者數字，由生成引擎在提示詞裡收斂到 50–10000。
type Props = {
  label: string;
} & ({ value: number; onCommit: (value: number) => void; optional?: false; placeholder?: undefined }
  /** optional：可以留空（＝照原本的預設）；placeholder 放原本的數字 */
  | { value: number | undefined; onCommit: (value: number | undefined) => void; optional: true; placeholder?: string });

export function CharLimitInput(props: Props) {
  const { label, value } = props;
  const shown = value === undefined ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setDraft(shown);
  }, [shown, focused]);
  const commitDraft = () => {
    const trimmed = draft.trim();
    if (trimmed === "" && props.optional) {
      if (value !== undefined) props.onCommit(undefined);
      return;
    }
    const parsed = trimmed === "" ? NaN : Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(shown);
      return;
    }
    props.onCommit(Math.trunc(parsed));
    setDraft(String(Math.trunc(parsed)));
  };
  const outOfRange = value !== undefined && (value < 50 || value > 10000);
  const hint = outOfRange ? `已儲存 ${value}，生成時按 50–10000 生效` : props.optional ? "" : "範圍 50–10000";
  return (
    <label>
      <span>{label}</span>
      <input
        type="number"
        min={50}
        max={10000}
        inputMode="numeric"
        placeholder={props.placeholder}
        value={draft}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); commitDraft(); }}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      />
      {hint ? <small className="story-char-limit-hint" data-out={outOfRange ? "true" : undefined}>{hint}</small> : null}
    </label>
  );
}
