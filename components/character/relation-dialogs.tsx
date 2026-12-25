"use client";

// 畫布拉線的兩個紙片風彈窗：
// RelationLinkDialog —— 點照片A→照片B後輸入關係標籤
// RelationPairSheet —— 點線上標籤，逐條檢視/刪除兩人之間的關係

import { useState } from "react";
import type { CharacterWorldRelation } from "@/lib/character-world-storage";

export function RelationLinkDialog({
  fromName,
  toName,
  onConfirm,
  onCancel,
}: {
  fromName: string;
  toName: string;
  onConfirm: (label: string) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState("");
  const submit = () => {
    if (!label.trim()) return;
    onConfirm(label.trim());
  };
  return (
    <div className="wt-modal" onClick={onCancel}>
      <div className="wt-paper" onClick={e => e.stopPropagation()}>
        <div className="wt-paper-tape" aria-hidden />
        <div className="wt-paper-kicker">RED STRING</div>
        <div className="wt-relation-row">
          <strong>{fromName}</strong>
          <span className="wt-relation-dash">是</span>
          <strong>{toName}</strong>
          <span className="wt-relation-dash">的…</span>
        </div>
        <input
          className="wt-paper-input"
          value={label}
          onChange={e => setLabel(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") submit(); }}
          placeholder="如：哥哥 / 宿敵 / 上司"
        />
        <div className="wt-paper-actions">
          <button type="button" className="wt-btn" onClick={onCancel}>取消</button>
          <span className="wt-paper-spacer" />
          <button type="button" className="wt-btn wt-btn-primary" disabled={!label.trim()} onClick={submit}>牽線</button>
        </div>
      </div>
    </div>
  );
}

export function RelationPairSheet({
  relations,
  nameById,
  onDelete,
  onClose,
}: {
  /** 這對角色之間的全部關係（兩個方向都算） */
  relations: CharacterWorldRelation[];
  nameById: Map<string, string>;
  onDelete: (relationId: string) => void;
  onClose: () => void;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  return (
    <div className="wt-modal" onClick={onClose}>
      <div className="wt-paper" onClick={e => e.stopPropagation()}>
        <div className="wt-paper-tape" aria-hidden />
        <div className="wt-paper-kicker">RELATIONS</div>
        {relations.length === 0 ? (
          <p className="wt-paper-hint">這兩人之間已經沒有關係線了。</p>
        ) : (
          <ul className="wt-relation-list">
            {relations.map(relation => (
              <li key={relation.id} className="wt-relation-item">
                <span className="wt-relation-text">
                  {nameById.get(relation.fromCharacterId) ?? "?"}
                  是{nameById.get(relation.toCharacterId) ?? "?"}的
                  「{relation.label}」
                </span>
                <button
                  type="button"
                  className="wt-btn wt-btn-danger wt-btn-small"
                  onClick={() => setConfirmId(relation.id)}
                  aria-label="刪除這條關係"
                >
                  剪斷
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="wt-paper-actions">
          {relations.some(relation => relation.id === confirmId) && (
            <>
              <span className="wt-paper-confirm">「{relations.find(relation => relation.id === confirmId)?.label}」剪斷後無法復原</span>
              <button type="button" className="wt-btn wt-btn-danger" onClick={() => { onDelete(confirmId!); setConfirmId(null); }}>剪斷</button>
              <button type="button" className="wt-btn" onClick={() => setConfirmId(null)}>取消</button>
            </>
          )}
          <span className="wt-paper-spacer" />
          <button type="button" className="wt-btn wt-btn-primary" onClick={onClose}>完成</button>
        </div>
      </div>
    </div>
  );
}
