"use client";

// 記憶庫首頁：刪角色時一起刪掉的記憶，可以從這裡放回去。
import { useCallback, useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { loadCharacters } from "@/lib/character-storage";
import { listDeletedCharacterMemories, restoreDeletedCharacterMemories, type DeletedCharacterMemories as Item } from "@/lib/character-delete";

export function DeletedCharacterMemories({ onNotice }: { onNotice: (message: string) => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [target, setTarget] = useState<Item | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => setItems(listDeletedCharacterMemories(new Set(loadCharacters().map((c) => c.id)))), []);
  useEffect(() => { refresh(); }, [refresh]);

  async function restore(item: Item) {
    setTarget(null);
    setBusy(true);
    try {
      const { restored } = await restoreDeletedCharacterMemories(item);
      onNotice(`已放回${item.name}的 ${restored} 條記憶`);
    } catch {
      onNotice("沒有成功，請再試一次");
    } finally {
      setBusy(false);
      refresh();
    }
  }

  if (items.length === 0) return null;
  return (
    <div className="mem-deleted-owners">
      <p>刪角色時一起刪掉的記憶</p>
      {items.map((item) => {
        const at = new Date(item.record.at);
        return (
          <button key={item.record.id} type="button" disabled={busy} onClick={() => setTarget(item)}>
            <span>{item.name}<small>{at.getMonth() + 1}/{at.getDate()} 刪除・{item.record.entries.length} 條</small></span>
            <RotateCcw size={15} aria-hidden="true" />
            復原
          </button>
        );
      })}
      {target ? (
        <ConfirmDialog
          title={`放回${target.name}的記憶？`}
          message={`${target.record.entries.length} 條記憶會照原樣放回去。角色已經刪掉，要等他從備份還原回來才看得到這些記憶。`}
          icon={RotateCcw}
          confirmLabel="復原"
          onConfirm={() => void restore(target)}
          onCancel={() => setTarget(null)}
        />
      ) : null}
    </div>
  );
}
