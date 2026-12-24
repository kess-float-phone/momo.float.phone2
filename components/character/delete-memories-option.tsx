"use client";

// 刪角色時的選項：要不要連他的記憶一起刪。預設不勾＝留著，跟以前一樣。
import { useEffect, useState } from "react";
import { getMemoryCount } from "@/lib/memory-storage";

export function DeleteMemoriesOption({ characterId, checked, disabled, onChange }: {
  characterId: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    getMemoryCount(characterId).then(
      (value) => { if (!cancelled) setCount(value); },
      () => { /* 讀不到就不給選，記憶照舊留著 */ },
    );
    return () => { cancelled = true; };
  }, [characterId]);
  if (!count) return null;
  return (
    <label className="char-delete-memories">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>
        一起刪除他的 {count} 條記憶
        <small>{checked ? "刪之前會備份，之後可以在記憶庫復原" : "不勾就留著；其他角色的記憶都不會動"}</small>
      </span>
    </label>
  );
}
