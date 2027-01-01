"use client";

import { useState, useEffect, useRef } from "react";
import { saveScene, loadScene, getAllScenes, deleteScene, type SavedScene } from "./scene-db";
import type { SceneObject } from "./scene-store";
import WbConfirm from "./WbConfirm";

interface Props {
  open: boolean;
  mode: "save" | "load";
  currentObjects: SceneObject[];
  onLoad: (objects: SceneObject[]) => void;
  /** 真的寫進去了才呼叫；stillOpen=false 表示使用者寫入中途已經關掉視窗 */
  onSaved?: (stillOpen: boolean) => void;
  onClose: () => void;
}

export default function SceneSaveLoadModal({ open, mode, currentObjects, onLoad, onSaved, onClose }: Props) {
  const [scenes, setScenes] = useState<SavedScene[]>([]);
  const [saveName, setSaveName] = useState("");
  const [pending, setPending] = useState<{ kind: "delete" | "overwrite"; scene: SavedScene } | null>(null);

  const [error, setError] = useState("");
  const [listFailed, setListFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // 每次開、關視窗換一個編號，上一輪晚到的結果一律不套用
  const session = useRef(0);
  const loadSeq = useRef(0);

  function refresh() {
    const mine = session.current;
    setListFailed(false);
    getAllScenes()
      .then((s) => {
        if (session.current === mine) setScenes(s.sort((a, b) => b.updatedAt - a.updatedAt));
      })
      .catch((err) => {
        console.warn("Failed to load world builder scenes", err);
        if (session.current !== mine) return;
        setScenes([]);
        setListFailed(true);
      });
  }

  useEffect(() => {
    if (!open) return;
    session.current += 1;
    setError("");
    refresh();
    return () => { session.current += 1; };
  }, [open]);

  async function save(name: string, existingId?: string) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError("");
    const mine = session.current;
    try {
      await saveScene(name, currentObjects, existingId);
      const stillOpen = session.current === mine;
      onSaved?.(stillOpen);
      if (stillOpen) onClose();
    } catch (err) {
      console.warn("Failed to save world builder scene", err);
      const message = (err as Error)?.name === "SceneSaveError" ? (err as Error).message : "儲存失敗，請確認裝置空間後重試";
      // 視窗已經關掉就另外跳提示，免得以為存好了
      if (session.current === mine) setError(message);
      else alert(message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function handleSave() {
    if (!saveName.trim()) return;
    await save(saveName.trim());
  }

  async function handleOverwrite(scene: SavedScene) {
    await save(scene.name, scene.id);
  }

  async function handleLoad(scene: SavedScene) {
    const mine = session.current;
    const seq = ++loadSeq.current;
    const stale = () => session.current !== mine || loadSeq.current !== seq;
    setError("");
    try {
      const result = await loadScene(scene.id);
      if (stale()) return;
      if (!result) {
        setScenes((prev) => prev.filter((s) => s.id !== scene.id));
        setError("載入失敗：這個存檔已經被刪掉了");
        return;
      }
      onLoad(result.objects);
      onClose();
    } catch (err) {
      console.warn("Failed to load world builder scene", err);
      if (!stale()) setError("載入失敗，請重試");
    }
  }

  async function handleDelete(id: string) {
    setError("");
    try {
      await deleteScene(id);
      setScenes((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      console.warn("Failed to delete world builder scene", err);
      setError("刪除失敗，請重試");
    }
  }

  if (!open) return null;

  return (
    <>
    <div className="wb-modal-overlay" onClick={onClose}>
      <div className="wb-modal wb-scene-modal" onClick={(e) => e.stopPropagation()}>
        <div className="wb-modal-header">
          <span>{mode === "save" ? "儲存場景" : "載入場景"}</span>
          <button className="wb-float-close" onClick={onClose}>✕</button>
        </div>

        {mode === "save" && (
          <div className="wb-modal-section">
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="wb-modal-input"
                style={{ flex: 1 }}
                placeholder="輸入場景名稱"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSave()}
              />
              <button
                className="wb-modal-btn wb-modal-primary"
                style={{ width: "auto", padding: "8px 16px" }}
                onClick={handleSave}
                disabled={saving || !saveName.trim()}
              >
                儲存
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="wb-modal-hint wb-confirm-text" role="alert">{error}</div>
        )}

        {listFailed && (
          <div className="wb-modal-hint" style={{ textAlign: "center", padding: 20 }} role="alert">
            <div>讀不到存檔清單</div>
            <button className="wb-scene-btn" onClick={refresh}>重試</button>
          </div>
        )}

        {scenes.length > 0 && (
          <div className="wb-modal-section">
            <label className="wb-modal-label">
              {mode === "save" ? "覆蓋已有存檔" : "選擇存檔"}
            </label>
            <div className="wb-scene-list">
              {scenes.map((s) => (
                <div key={s.id} className="wb-scene-item">
                  <div className="wb-scene-info">
                    <span className="wb-scene-name">{s.name}</span>
                    <span className="wb-scene-meta">
                      {s.objects.length}個物體 · {new Date(s.updatedAt).toLocaleDateString("zh-TW")}
                    </span>
                  </div>
                  <div className="wb-scene-actions">
                    {mode === "save" ? (
                      <button className="wb-scene-btn" disabled={saving} onClick={() => setPending({ kind: "overwrite", scene: s })}>覆蓋</button>
                    ) : (
                      <button className="wb-scene-btn wb-scene-btn-primary" onClick={() => handleLoad(s)}>載入</button>
                    )}
                    <button className="wb-scene-btn wb-scene-btn-danger" onClick={() => setPending({ kind: "delete", scene: s })}>刪除</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {scenes.length === 0 && !listFailed && mode === "load" && (
          <div className="wb-modal-hint" style={{ textAlign: "center", padding: "20px 20px 2px" }}>
            暫無存檔
          </div>
        )}
      </div>
    </div>
    {pending && (
      <WbConfirm
        title={pending.kind === "delete" ? "刪除這個場景？" : "覆蓋這個場景？"}
        message={pending.kind === "delete"
          ? `「${pending.scene.name}」（${pending.scene.objects.length} 個物體）會被刪除，無法復原。`
          : `「${pending.scene.name}」原本的 ${pending.scene.objects.length} 個物體會換成現在的 ${currentObjects.length} 個，無法復原。`}
        confirmLabel={pending.kind === "delete" ? "刪除" : "覆蓋"}
        onConfirm={() => {
          const { kind, scene } = pending;
          setPending(null);
          void (kind === "delete" ? handleDelete(scene.id) : handleOverwrite(scene));
        }}
        onCancel={() => setPending(null)}
      />
    )}
    </>
  );
}
