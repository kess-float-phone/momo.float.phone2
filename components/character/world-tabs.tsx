"use client";

// 世界卷宗 tab 條 + 卷宗編輯 sheet + 新建卷宗 sheet
// 視覺隱喻：每個世界 = 一份牛皮紙案卷，啟用的 tab 是「翻開的那份」，
// 與畫布紙面連成一體；編輯模式下拍立得可以拖到 tab 上「歸檔」進別的世界。

import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import type { CharacterWorldGroup } from "@/lib/character-world-storage";
import { DEFAULT_CHARACTER_WORLD_ID } from "@/lib/character-world-storage";

export function WorldTabStrip({
  groups,
  currentWorldId,
  memberCounts,
  dropTargetWorldId,
  onSelect,
  onOpenEditor,
  onOpenCreate,
}: {
  groups: CharacterWorldGroup[];
  currentWorldId: string;
  memberCounts: Map<string, number>;
  /** 拖拽拍立得懸停中的 tab（高亮為可歸檔狀態） */
  dropTargetWorldId: string | null;
  onSelect: (worldId: string) => void;
  /** 再次點按當前啟用的 tab → 打開卷宗編輯 */
  onOpenEditor: () => void;
  onOpenCreate: () => void;
}) {
  return (
    <div className="wt-strip" role="tablist" aria-label="世界">
      {groups.map(group => {
        const active = group.id === currentWorldId;
        const dropping = group.id === dropTargetWorldId;
        return (
          <button
            key={group.id}
            type="button"
            role="tab"
            aria-selected={active}
            data-world-tab-id={group.id}
            className={`wt-tab ${active ? "wt-tab-active" : ""} ${dropping ? "wt-tab-drop" : ""}`}
            onClick={() => (active ? onOpenEditor() : onSelect(group.id))}
            title={active ? "點一下編輯這個世界" : `開啟「${group.name}」`}
          >
            <span className="wt-tab-name">{group.name}</span>
            <span className="wt-tab-count">{memberCounts.get(group.id) ?? 0}</span>
            {active && <Pencil size={13} aria-hidden="true" />}
          </button>
        );
      })}
      <button type="button" className="tap-44 wt-tab wt-tab-new" onClick={onOpenCreate} aria-label="新建世界">
        <Plus size={19} strokeWidth={1.5} />
      </button>
    </div>
  );
}

/** 卷宗編輯：改名 / 世界觀描述 / 刪除（角色並回預設世界） */
export function WorldCaseSheet({
  group,
  homeName,
  onRename,
  onUpdateDescription,
  onDelete,
  onClose,
}: {
  group: CharacterWorldGroup;
  /** 預設世界現在的名字：刪掉別的世界時角色回到那裡 */
  homeName: string;
  onRename: (name: string) => void;
  onUpdateDescription: (description: string) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isDefault = group.id === DEFAULT_CHARACTER_WORLD_ID;

  const save = () => {
    if (name.trim() && name.trim() !== group.name) onRename(name.trim());
    if (description.trim() !== group.description) onUpdateDescription(description.trim());
    onClose();
  };

  return (
    <div className="wt-modal" onClick={save}>
      <div className="wt-paper" onClick={e => e.stopPropagation()}>
        <div className="wt-paper-kicker">編輯世界</div>
        <label className="wt-paper-label">名稱</label>
        <input
          className="wt-paper-input"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="世界名稱"
        />
        {isDefault && <p className="wt-paper-hint">這個世界不能刪除，刪除其他世界時角色會回到這裡。</p>}
        <label className="wt-paper-label">世界觀描述（會注入該世界所有角色的上下文）</label>
        <textarea
          className="wt-paper-textarea"
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder="寫下這個世界的背景、時代、陣營邊界、共同常識或角色互動前提…"
        />
        <div className="wt-paper-actions">
          {!isDefault && (
            confirmDelete ? (
              <>
                <span className="wt-paper-confirm">確認刪除？角色和關係線會移回「{homeName}」</span>
                <button type="button" className="wt-btn wt-btn-danger" onClick={onDelete}>刪除</button>
                <button type="button" className="wt-btn" onClick={() => setConfirmDelete(false)}>取消</button>
              </>
            ) : (
              <button type="button" className="wt-btn wt-btn-danger" onClick={() => setConfirmDelete(true)}>刪除這個世界</button>
            )
          )}
          <span className="wt-paper-spacer" />
          <button type="button" className="wt-btn wt-btn-primary" onClick={save}>完成</button>
        </div>
      </div>
    </div>
  );
}

/** 新建卷宗 */
export function NewWorldSheet({
  onCreate,
  onClose,
}: {
  onCreate: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const submit = () => {
    if (!name.trim()) return;
    onCreate(name.trim());
  };
  return (
    <div className="wt-modal" onClick={name.trim() ? undefined : onClose}>
      <div className="wt-paper" onClick={e => e.stopPropagation()}>
        <div className="wt-paper-kicker">新建世界</div>
        <label className="wt-paper-label">名稱</label>
        <input
          className="wt-paper-input"
          value={name}
          autoFocus
          onChange={e => setName(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) submit(); }}
          placeholder="例如：現代都市 / 仙俠界"
        />
        <div className="wt-paper-actions">
          <button type="button" className="wt-btn" onClick={onClose}>取消</button>
          <span className="wt-paper-spacer" />
          <button type="button" className="wt-btn wt-btn-primary" disabled={!name.trim()} onClick={submit}>建立</button>
        </div>
      </div>
    </div>
  );
}
