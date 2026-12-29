"use client";

import { useState, useRef } from "react";
import { saveModel } from "./model-db";

interface Props {
  open: boolean;
  categories: string[];
  onClose: () => void;
  onModelAdded: () => void;
}

export default function ImportModal({ open, categories, onClose, onModelAdded }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [modelName, setModelName] = useState("");
  const [category, setCategory] = useState("匯入");
  const [customCat, setCustomCat] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const sessionRef = useRef(0);

  async function handleImport() {
    if (!file || busyRef.current) return;
    const custom = customCat.trim();
    if (!file.size) { setError("這個檔案是空的，請重新選擇"); return; }
    if (category === "自定義" && !custom) { setError("請輸入新分類名"); return; }
    if (custom === "全部") { setError("「全部」是保留字，請換一個分類名"); return; }
    busyRef.current = true;
    setBusy(true);
    setError("");
    const session = sessionRef.current;
    try {
      const blob = new Blob([await file.arrayBuffer()], { type: "model/gltf-binary" });
      const name = modelName.trim() || file.name.replace(/\.\w+$/, "").trim() || "未命名";
      await saveModel({ name, category: custom || category, blob });
    } catch {
      setError("匯入失敗，可能是儲存空間不足或檔案讀不到，請再試一次");
      return;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
    onModelAdded();
    // 途中已經關掉視窗的話，不清掉後來重新填的內容
    if (session === sessionRef.current) reset();
  }

  function reset() {
    sessionRef.current++;
    setError("");
    setFile(null);
    setModelName("");
    setCategory("匯入");
    setCustomCat("");
    onClose();
  }

  if (!open) return null;

  return (
    <div className="wb-modal-overlay" onClick={reset}>
      <div className="wb-modal" onClick={(e) => e.stopPropagation()}>
        <div className="wb-modal-header">
          <span>匯入模型</span>
          <button className="wb-float-close" onClick={reset}>✕</button>
        </div>

        <div className="wb-modal-section">
          <input
            ref={fileRef}
            type="file"
            accept=".glb,.gltf"
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                setFile(f);
                setError("");
                setModelName(f.name.replace(/\.\w+$/, ""));
              }
            }}
          />
          <button className="wb-modal-btn" onClick={() => fileRef.current?.click()}>
            {file ? file.name : "選擇 GLB / GLTF 檔案"}
          </button>
        </div>

        {file && (
          <>
            <div className="wb-modal-section">
              <label className="wb-modal-label">模型名稱</label>
              <input
                className="wb-modal-input"
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
              />
            </div>

            <div className="wb-modal-section">
              <label className="wb-modal-label">分類</label>
              <div className="wb-modal-cat-list">
                {[...categories, "自定義"].map((c) => (
                  <button
                    key={c}
                    className={`wb-modal-cat ${category === c ? "active" : ""}`}
                    onClick={() => { setCategory(c); if (c !== "自定義") setCustomCat(""); }}
                  >{c}</button>
                ))}
              </div>
              {category === "自定義" && (
                <input
                  className="wb-modal-input"
                  placeholder="輸入新分類名"
                  value={customCat}
                  onChange={(e) => setCustomCat(e.target.value)}
                  style={{ marginTop: 6 }}
                />
              )}
            </div>

            {error && <div className="wb-modal-progress">{error}</div>}

            <div className="wb-modal-actions">
              <button className="wb-modal-btn wb-modal-primary" onClick={handleImport} disabled={busy}>新增到庫</button>
              <button className="wb-modal-btn" onClick={reset}>取消</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
