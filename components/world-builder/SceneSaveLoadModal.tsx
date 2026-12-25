"use client";

import { useState, useEffect } from "react";
import { saveScene, loadScene, getAllScenes, deleteScene, type SavedScene } from "./scene-db";
import type { SceneObject } from "./scene-store";
import WbConfirm from "./WbConfirm";

interface Props {
  open: boolean;
  mode: "save" | "load";
  currentObjects: SceneObject[];
  onLoad: (objects: SceneObject[]) => void;
  /** 真的寫進去了才呼叫 */
  onSaved?: () => void;
  onClose: () => void;
}

export default function SceneSaveLoadModal({ open, mode, currentObjects, onLoad, onSaved, onClose }: Props) {
  const [scenes, setScenes] = useState<SavedScene[]>([]);
  const [saveName, setSaveName] = useState("");
  const [pending, setPending] = useState<{ kind: "delete" | "overwrite"; scene: SavedScene } | null>(null);

  useEffect(() => {
    if (open) {
      getAllScenes()
        .then((s) => setScenes(s.sort((a, b) => b.updatedAt - a.updatedAt)))
        .catch((error) => {
          console.warn("Failed to load world builder scenes", error);
          setScenes([]);
        });
    }
  }, [open]);

  async function handleSave() {
    if (!saveName.trim()) return;
    await saveScene(saveName.trim(), currentObjects);
    onClose();
    onSaved?.();
  }

  async function handleOverwrite(scene: SavedScene) {
    await saveScene(scene.name, currentObjects, scene.id);
    onClose();
    onSaved?.();
  }

  async function handleLoad(scene: SavedScene) {
    const result = await loadScene(scene.id);
    if (result) {
      onLoad(result.objects);
    }
    onClose();
  }

  async function handleDelete(id: string) {
    await deleteScene(id);
    setScenes((prev) => prev.filter((s) => s.id !== id));
  }

  if (!open) return null;

  return (
    <>
    <div className="wb-modal-overlay" onClick={onClose}>
      <div className="wb-modal" onClick={(e) => e.stopPropagation()}>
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
                disabled={!saveName.trim()}
              >
                儲存
              </button>
            </div>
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
                      {s.objects.length}個物體 · {new Date(s.updatedAt).toLocaleDateString()}
                    </span>
                  </div>
                  <div className="wb-scene-actions">
                    {mode === "save" ? (
                      <button className="wb-scene-btn" onClick={() => setPending({ kind: "overwrite", scene: s })}>覆蓋</button>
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

        {scenes.length === 0 && mode === "load" && (
          <div className="wb-modal-hint" style={{ textAlign: "center", padding: 20 }}>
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
