"use client";

import { useEffect, useState } from "react";
import { RoomSheetPortal } from "@/components/chat/room-sheet";
import { X } from "lucide-react";
import { Textarea, Select } from "@/components/ui/form";
import { deleteMemoryEntry, loadMemoryConfig, loadMemoryEntries, patchMemoryEntry } from "@/lib/memory-storage";
import { userEditMeta } from "@/lib/memory-patch";
import { memoryCategoryLabel, type MemoryEntry } from "@/lib/memory-types";
import { isEditableUsageItem, type MemoryUsageItem, type MemoryUsageRecord } from "@/lib/memory-usage-log";
import { resolveAuxiliaryApiConfig } from "@/lib/settings-storage";
import { generateEmbedding, resolveEmbeddingModel } from "@/lib/memory-embedding";

const CONTENT_LIMIT = 3000;

const TYPE_LABELS: Record<MemoryEntry["type"], string> = {
  core: "核心記憶",
  long_term: "長期記憶",
  cognition: "常駐認知",
} as Record<MemoryEntry["type"], string>;

/** 與記憶庫一致：重要度 0–1 對應 1–5 級 */
function importanceToLevel(importance: number | undefined): number {
  const value = typeof importance === "number" && Number.isFinite(importance) ? importance : 0.5;
  return Math.min(5, Math.max(1, Math.round(value * 4) + 1));
}

function levelToImportance(level: number): number {
  return (Math.min(5, Math.max(1, level)) - 1) / 4;
}

async function buildEmbedding(type: MemoryEntry["type"], content: string): Promise<number[] | undefined> {
  if (type !== "long_term" || !loadMemoryConfig().vectorRecallEnabled) return undefined;
  const embeddingApiConfig = resolveAuxiliaryApiConfig("embeddingApiConfigId");
  if (!embeddingApiConfig || !resolveEmbeddingModel(embeddingApiConfig)) return undefined;
  try {
    return (await generateEmbedding(content, embeddingApiConfig)) ?? undefined;
  } catch {
    return undefined;
  }
}

function formatTime(at: number): string {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())} 檢索`;
}

export function MemoryUsageSheet({ record, onClose }: { record: MemoryUsageRecord; onClose: () => void }) {
  const [entries, setEntries] = useState<Record<string, MemoryEntry>>({});
  const [loaded, setLoaded] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    let cancelled = false;
    loadMemoryEntries(record.characterId)
      .then(list => {
        if (cancelled) return;
        const map: Record<string, MemoryEntry> = {};
        for (const entry of list) map[entry.id] = entry;
        setEntries(map);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [record.characterId]);

  const setError = (id: string, message: string) =>
    setErrors(prev => {
      const next = { ...prev };
      if (message) next[id] = message; else delete next[id];
      return next;
    });

  const persist = async (id: string, build: (source: MemoryEntry) => Promise<MemoryEntry>) => {
    const source = entries[id];
    if (!source || busyId) return false;
    setBusyId(id);
    setError(id, "");
    try {
      const built = await build(source);
      // 只套這次改的欄位在最新那份上；看著畫面的時候背景可能搬過房間、收進事件盒
      const entry = await patchMemoryEntry(id, current => ({
        ...current,
        content: built.content !== source.content ? built.content : current.content,
        embedding: built.content !== source.content ? built.embedding : current.embedding,
        importance: built.importance !== source.importance ? built.importance : current.importance,
        updatedAt: built.updatedAt,
        metadata: { ...(current.metadata ?? {}), ...userEditMeta(current, built.content !== source.content, built.updatedAt ?? new Date().toISOString()) },
      }));
      if (!entry) throw new Error("這條已經不在了");
      setEntries(prev => ({ ...prev, [id]: entry }));
      return true;
    } catch (error) {
      setError(id, `儲存失敗：${error instanceof Error ? error.message : "請稍後再試"}`);
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const saveContent = async (id: string) => {
    const content = draft.trim();
    if (!content) { setError(id, "記憶內容不能為空"); return; }
    if (content.length > CONTENT_LIMIT) { setError(id, `記憶內容過長，請控制在 ${CONTENT_LIMIT} 字以內`); return; }
    const ok = await persist(id, async source => {
      const changed = source.content.trim() !== content;
      const embedding = source.type === "long_term"
        ? (changed ? await buildEmbedding(source.type, content) : source.embedding)
        : undefined;
      return {
        ...source,
        content,
        embedding,
        updatedAt: new Date().toISOString(),
      };
    });
    if (ok) setEditingId(null);
  };

  const saveImportance = (id: string, level: number) =>
    persist(id, async source => ({
      ...source,
      importance: levelToImportance(level),
      updatedAt: new Date().toISOString(),
    }));

  const remove = async (id: string) => {
    if (busyId) return;
    if (confirmId !== id) { setConfirmId(id); return; }
    setBusyId(id);
    setError(id, "");
    try {
      await deleteMemoryEntry(id);
      setEntries(prev => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setConfirmId(null);
      if (editingId === id) setEditingId(null);
    } catch (error) {
      setError(id, `刪除失敗：${error instanceof Error ? error.message : "請稍後再試"}`);
    } finally {
      setBusyId(null);
    }
  };

  const renderItem = (item: MemoryUsageItem) => {
    const entry = entries[item.id];
    const gone = loaded && !entry;
    const editable = isEditableUsageItem(item);
    const busy = busyId === item.id;
    const editing = editingId === item.id;
    const category = entry ? memoryCategoryLabel(entry.category) : "";
    const error = errors[item.id];

    return (
      <div key={item.id} className="g-card" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 8, opacity: gone ? 0.6 : 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span className="mem-origin-badge">{TYPE_LABELS[item.type] ?? "記憶"}</span>
          {category && <span className="mem-origin-badge">{category}</span>}
          {gone && <span className="mem-origin-badge">已刪除</span>}
        </div>

        {editing && entry ? (
          <>
            <Textarea value={draft} rows={4} disabled={busy} onChange={e => setDraft(e.target.value)} />
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button className="ui-btn ui-btn-outline" style={{ padding: "8px 14px" }} disabled={busy} onClick={() => { setEditingId(null); setError(item.id, ""); }}>取消</button>
              <button className="ui-btn ui-btn-primary" style={{ padding: "8px 14px" }} disabled={busy} onClick={() => saveContent(item.id)}>{busy ? "儲存中…" : "儲存"}</button>
            </div>
          </>
        ) : (
          <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", color: gone ? "var(--c-text)" : undefined }}>
            {entry ? entry.content : item.preview}
          </div>
        )}

        {entry && editable && !editing && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {item.type === "long_term" && (
              <Select
                value={importanceToLevel(entry.importance)}
                disabled={busy}
                aria-label="重要度"
                style={{ width: "auto" }}
                onChange={e => saveImportance(item.id, Number(e.target.value))}
              >
                {[1, 2, 3, 4, 5].map(level => <option key={level} value={level}>重要度 {level}</option>)}
              </Select>
            )}
            <button className="ui-btn ui-btn-outline" style={{ padding: "8px 14px" }} disabled={busy} onClick={() => { setEditingId(item.id); setDraft(entry.content); setConfirmId(null); setError(item.id, ""); }}>修改</button>
            <button className="ui-btn ui-btn-soft-danger" style={{ padding: "8px 14px" }} disabled={busy} onClick={() => remove(item.id)}>
              {confirmId === item.id ? "再按一次刪除" : "刪除"}
            </button>
          </div>
        )}

        {item.type === "cognition" && !gone && (
          <div style={{ color: "var(--c-text)", fontSize: "0.85em" }}>常駐認知請到記憶庫的「常駐認知」修改</div>
        )}

        {error && <div role="alert" style={{ color: "var(--c-danger)", fontSize: "0.85em" }}>{error}</div>}
      </div>
    );
  };

  if (!mounted) return null;

  return (
    <RoomSheetPortal>
    <div className="modal-overlay modal-overlay-bottom" data-ui="modal" onClick={onClose}>
      <div className="modal-sheet" data-ui="modal-sheet" onClick={e => e.stopPropagation()}>
        <div className="modal-header" data-ui="modal-header">
          <button className="modal-header-btn modal-header-btn-muted" aria-label="關閉" onClick={onClose}><X size={18} /></button>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", minWidth: 0 }}>
            <h3 className="modal-title">這次回覆用到的記憶</h3>
            <span style={{ color: "var(--c-text)", fontSize: "0.8em" }}>{formatTime(record.at)}</span>
          </div>
          <span style={{ width: 28 }} />
        </div>
        <div className="modal-body" data-ui="modal-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {record.items.length === 0
            ? <div style={{ textAlign: "center", color: "var(--c-text)", padding: 24 }}>這次回覆沒有用到記憶</div>
            : record.items.map(renderItem)}
        </div>
      </div>
    </div>
    </RoomSheetPortal>
  );
}
