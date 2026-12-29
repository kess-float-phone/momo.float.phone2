"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/modal";
import { deleteVnScope, readVnDeleteScope, type VnDeleteScope } from "@/lib/vn-storage";
import { isVnWriting } from "@/lib/vn-reply-tracker";

interface VnDeleteDialogProps {
  characterId: string;
  characterName: string;
  /** 只刪這一章；沒有就是整篇 */
  chapterId?: string;
  onClose: () => void;
}

const WRITING = "這篇正在寫，寫完才能刪。";
const UNREADABLE = "現在讀不到存著的內容，沒有刪。等一下再試。";
const GONE = "已經不在了，可能在別的分頁刪掉了。";

/** 刪一章、刪整篇共用。視窗上的章數、則數是當場從存檔讀的，按下去再讀一次，一樣才刪 */
export function VnDeleteDialog({ characterId, characterName, chapterId, onClose }: VnDeleteDialogProps) {
  const [scope, setScope] = useState<VnDeleteScope | null>(null);
  const [stop, setStop] = useState("");
  const [changed, setChanged] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    let left = false;
    (async () => {
      try {
        const next = await readVnDeleteScope(characterId, chapterId);
        const writing = Boolean(next) && await isVnWriting(next!.sessionIds);
        if (left) return;
        if (!next) setStop(GONE);
        else if (writing) setStop(WRITING);
        else setScope(next);
      } catch { if (!left) setStop(UNREADABLE); }
    })();
    return () => { left = true; };
  }, [characterId, chapterId]);

  const confirm = async () => {
    if (!scope || busy.current) return;
    busy.current = true;
    try {
      const now = await readVnDeleteScope(characterId, chapterId);
      if (!now) setStop(GONE);
      else if (await isVnWriting(now.sessionIds)) setStop(WRITING);
      else if (now.stamp !== scope.stamp || !deleteVnScope(scope)) { setScope(now); setChanged(true); }
      else onClose();
    } catch { setStop(UNREADABLE); } finally { busy.current = false; }
  };

  if (stop) return <ConfirmDialog title={chapterId ? "這一章沒有刪" : "這篇沒有刪"} message={stop} icon={AlertCircle} dialogClassName="vn-delete-dialog" confirmLabel="知道了" cancelLabel="" onConfirm={onClose} onCancel={onClose} />;
  if (!scope) return null;
  const heading = `第 ${scope.position} 章`;
  const title = scope.title?.trim() ?? "";
  // 自動取的章名就是「第幾章」，不用寫兩次
  const chapterName = title && !/^第[零一二三四五六七八九十百]+章$/.test(title) ? `${heading}「${title}」` : heading;
  return (
    <ConfirmDialog
      title={chapterId ? "刪除這一章？" : "刪除這篇漫卷？"}
      icon={AlertCircle}
      variant="danger"
      dialogClassName="vn-delete-dialog"
      confirmLabel="刪除"
      onConfirm={() => void confirm()}
      onCancel={onClose}
    >
      <div className="modal-body" data-ui="modal-body">
        <p>{`${characterName}的漫卷，${chapterId ? chapterName : `共 ${scope.chapters} 章`}`}</p>
        <p>{chapterId
          ? `共 ${scope.messages} 則，刪掉後無法復原。`
          : `共 ${scope.messages} 則，連同語音全部刪掉，無法復原。角色、立繪和場景不受影響。`}</p>
        {scope.summarized && <p>已經整理進長期記憶的不會一起刪，要到記憶裡刪。</p>}
        {changed && <p role="alert">內容剛剛有變，上面是現在的，確定的話再按一次刪除。</p>}
      </div>
    </ConfirmDialog>
  );
}
