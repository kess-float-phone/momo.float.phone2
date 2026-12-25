"use client";

import { useState, useRef, useEffect } from "react";
import { saveModel } from "./model-db";
import { optimizeModelBlob } from "./model-optimize";
import { canStartGenerate, closeActionOf, type GenerateStatus } from "./generate-flow";
import WbConfirm from "./WbConfirm";
import { kvGet, kvSet } from "@/lib/kv-db";
import type { Character } from "@/lib/character-types";

interface Props {
  open: boolean;
  categories: string[];
  /** 角色庫（角色化身模式用） */
  characters?: Character[];
  onClose: () => void;
  onModelAdded: () => void;
}

const API_KEY_STORAGE = "wb-tripo-api-key";

export default function GenerateModal({ open, categories, characters = [], onClose, onModelAdded }: Props) {
  const [apiKey, setApiKey] = useState("");
  const [keyStatus, setKeyStatus] = useState<"" | "checking" | "ok" | "fail">("");
  const [mode, setMode] = useState<"text" | "image" | "avatar">("text");
  // 角色化身模式：選中的角色 + 圖片來源（角色頭像 / 上傳立繪）
  const [avatarCharacterId, setAvatarCharacterId] = useState("");
  const [avatarSource, setAvatarSource] = useState<"avatar" | "upload">("upload");
  // 生成後自動綁骨+走路動畫（額外消耗額度；化身可在場景中漫步）
  const [animateAvatar, setAnimateAvatar] = useState(true);
  const avatarCharacter = characters.find((c) => c.id === avatarCharacterId) ?? null;
  const [prompt, setPrompt] = useState("");
  const [faceLimit, setFaceLimit] = useState<number>(0);
  const [simplifyRatio, setSimplifyRatio] = useState<number>(15); // 存整數百分比，避免浮點問題
  const [status, setStatus] = useState<GenerateStatus>("idle");
  const startingRef = useRef(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [progress, setProgress] = useState("");
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [modelName, setModelName] = useState("");
  const [category, setCategory] = useState("匯入");
  const [customCat, setCustomCat] = useState("");
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const stored = kvGet(API_KEY_STORAGE);
    if (stored) setApiKey(stored);
  }, []);

  function saveApiKey(key: string) {
    setApiKey(key);
    setKeyStatus("");
    kvSet(API_KEY_STORAGE, key);
  }

  async function verifyApiKey() {
    if (!apiKey.trim()) return;
    setKeyStatus("checking");
    try {
      const res = await fetch("/api/tripo/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      const data = await res.json();
      setKeyStatus(data.ok ? "ok" : "fail");
      if (data.ok && data.balance != null) {
        setProgress(`餘額: ${data.balance}`);
      }
    } catch {
      setKeyStatus("fail");
    }
  }

  const STATUS_TEXT: Record<string, string> = {
    queued: "排隊中", running: "生成中", success: "完成", failed: "失敗", pending: "等待中",
  };

  /** 輪詢任務狀態（8s 間隔省函式呼叫；頁面切後臺時暫停）。成功返回結果（含 Tripo 模型直鏈），失敗拋錯。 */
  async function pollTaskStatus(taskId: string, stageLabel: string): Promise<{ modelUrl?: string }> {
    let consecutiveErrors = 0;
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 8000));
      if (typeof document !== "undefined" && document.hidden) { i--; continue; }
      const res = await fetch(`/api/tripo/status/${taskId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      const data = await res.json();
      if (data.status === "success") return data;
      if (data.status === "failed" || data.status === "cancelled" || data.status === "banned" || data.status === "expired") {
        throw new Error(data.error || `${stageLabel}失敗（${data.status}）`);
      }
      // 狀態缺失/查詢報錯：不再偽裝成「等待中」死等——連續 3 次就報真實原因
      //（剛建立的任務可能有幾秒查詢延遲，給一點寬限）
      if (!data.status) {
        consecutiveErrors++;
        if (consecutiveErrors >= 3) {
          throw new Error(`${stageLabel}狀態查詢失敗：${data.error || `HTTP ${res.status}`}`);
        }
        setProgress(`${stageLabel}·狀態查詢重試中…`);
        continue;
      }
      consecutiveErrors = 0;
      const label = STATUS_TEXT[data.status] || data.status;
      const elapsed = Math.round(((i + 1) * 8) / 60 * 10) / 10;
      setProgress(data.progress > 0 ? `${stageLabel}·${label} ${data.progress}%` : `${stageLabel}·${label}（已等待 ${elapsed} 分鐘）`);
    }
    throw new Error(`${stageLabel}超時`);
  }

  /** 瀏覽器直連 Tripo 下載模型 + 客戶端減面/縮貼圖（不經過伺服器，不耗 Netlify 額度）。 */
  async function downloadAndOptimize(modelUrl: string, hasAnimation: boolean): Promise<Blob> {
    setProgress("下載模型…");
    const glbRes = await fetch(modelUrl);
    if (!glbRes.ok) throw new Error("模型下載失敗");
    const raw = await glbRes.blob();
    return optimizeModelBlob(raw, {
      ratio: simplifyRatio / 100,
      textureSize: 512,
      hasAnimation,
      onProgress: setProgress,
    });
  }

  async function pollAndDownload(taskId: string) {
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 8000));
      if (typeof document !== "undefined" && document.hidden) { i--; continue; }
      const res = await fetch(`/api/tripo/status/${taskId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      const data = await res.json();
      const s = data.status || "等待中";
      const statusText: Record<string, string> = {
        queued: "排隊中",
        running: "生成中",
        success: "完成",
        failed: "失敗",
        pending: "等待中",
      };
      const label = statusText[s] || s;
      const pct = data.progress;
      setProgress(pct != null && pct > 0 ? `${label} ${pct}%` : label);

      if (data.status === "success" && data.modelUrl) {
        // 瀏覽器直連 Tripo 下載 + 客戶端最佳化；跨域被拒時給手動下載兜底
        try {
          const blob = await downloadAndOptimize(data.modelUrl, false);
          setResultBlob(blob);
          setStatus("done");
          return;
        } catch {
          setResultUrl(data.modelUrl);
          setStatus("failed");
          setProgress("自動下載失敗，請手動下載後通過「匯入模型」新增");
          return;
        }
      }
      if (data.status === "failed" || data.status === "cancelled") {
        setStatus("failed");
        setProgress(data.error || "生成失敗");
        return;
      }
    }
    setStatus("failed");
    setProgress("超時");
  }

  // 每次提交都會花額度：連點只算一次
  async function handleGenerate() {
    if (startingRef.current || !canStartGenerate(status)) return;
    startingRef.current = true;
    try {
      await runGenerate();
    } finally {
      startingRef.current = false;
    }
  }

  async function runGenerate() {
    if (!apiKey.trim()) { setProgress("請先填寫 API Key"); return; }
    setStatus("generating");
    setProgress("提交中...");

    try {
      if (mode === "avatar") {
        if (!avatarCharacter) { setProgress("請先選擇角色"); setStatus("idle"); return; }
        let files: File[] = imageFiles;
        if (avatarSource === "avatar") {
          if (!avatarCharacter.avatar) { setProgress("該角色沒有頭像，請改用上傳立繪"); setStatus("idle"); return; }
          const imgRes = await fetch(avatarCharacter.avatar);
          if (!imgRes.ok) throw new Error("頭像讀取失敗，請改用上傳立繪");
          const blob = await imgRes.blob();
          files = [new File([blob], "avatar.png", { type: blob.type || "image/png" })];
        }
        if (files.length === 0) { setProgress("請上傳該角色的全身立繪"); setStatus("idle"); return; }
        setModelName(`${avatarCharacter.name || "角色"}·化身`);
        const form = new FormData();
        files.forEach((f) => form.append("files", f));
        form.append("apiKey", apiKey);
        form.append("faceLimit", String(faceLimit));
        const res = await fetch("/api/tripo/generate", { method: "POST", body: form });
        const data = await res.json();
        if (!data.taskId) throw new Error(data.error || "提交失敗");
        if (animateAvatar) {
          // 動畫鏈：基礎模型（不落盤）→ 自動綁骨 → 套走路動畫（跳過減面，保護骨骼）
          await pollTaskStatus(data.taskId, "基礎模型");
          setProgress("提交自動綁骨…");
          const rigRes = await fetch("/api/tripo/animate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mode: "rig", taskId: data.taskId, apiKey }),
          });
          const rigData = await rigRes.json();
          if (!rigData.taskId) throw new Error(rigData.error || "綁骨提交失敗");
          await pollTaskStatus(rigData.taskId, "自動綁骨");
          setProgress("提交走路動畫…");
          const retRes = await fetch("/api/tripo/animate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mode: "retarget", taskId: rigData.taskId, apiKey, animation: "preset:walk" }),
          });
          const retData = await retRes.json();
          if (!retData.taskId) throw new Error(retData.error || "動畫提交失敗");
          const finalData = await pollTaskStatus(retData.taskId, "走路動畫");
          if (!finalData.modelUrl) throw new Error("動畫模型下載失敗");
          // 動畫模型跳過幾何操作（保護骨骼蒙皮），只縮貼圖
          setResultBlob(await downloadAndOptimize(finalData.modelUrl, true));
          setStatus("done");
        } else {
          setProgress("生成中...");
          await pollAndDownload(data.taskId);
        }
      } else if (mode === "text") {
        if (!prompt.trim()) { setProgress("請輸入描述"); setStatus("idle"); return; }
        setModelName(prompt.trim());
        const res = await fetch("/api/tripo/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: prompt.trim(), apiKey, faceLimit }),
        });
        const data = await res.json();
        if (!data.taskId) throw new Error(data.error || "提交失敗");
        setProgress("生成中...");
        await pollAndDownload(data.taskId);
      } else {
        if (imageFiles.length === 0) { setProgress("請選擇圖片"); setStatus("idle"); return; }
        setModelName(imageFiles[0].name.replace(/\.\w+$/, ""));
        const form = new FormData();
        imageFiles.forEach((f) => form.append("files", f));
        form.append("apiKey", apiKey);
        form.append("faceLimit", String(faceLimit));
        const res = await fetch("/api/tripo/generate", { method: "POST", body: form });
        const data = await res.json();
        if (!data.taskId) throw new Error(data.error || "提交失敗");
        setProgress("生成中...");
        await pollAndDownload(data.taskId);
      }
    } catch (e: any) {
      setStatus("failed");
      setProgress(e.message);
    }
  }

  async function handleAddToLibrary() {
    if (!resultBlob) return;
    const isAvatar = mode === "avatar" && !!avatarCharacter;
    const cat = isAvatar ? "角色" : (customCat.trim() || category);
    await saveModel({
      name: modelName || "未命名",
      category: cat,
      blob: resultBlob,
      ...(isAvatar ? { characterId: avatarCharacter.id } : {}),
    });
    onModelAdded();
    resetAndClose();
  }

  function switchMode(next: typeof mode) {
    setMode(next);
    // 上一個分頁留下的錯誤或提示不帶過去
    if (canStartGenerate(status)) { setStatus("idle"); setProgress(""); }
  }

  function requestClose() {
    const action = closeActionOf(status, !!resultBlob || !!resultUrl);
    if (action === "hide") onClose();
    else if (action === "ask") setConfirmDiscard(true);
    else resetAndClose();
  }

  function resetAndClose() {
    setConfirmDiscard(false);
    setStatus("idle");
    setProgress("");
    setResultUrl(null);
    setResultBlob(null);
    setPrompt("");
    setImageFiles([]);
    setModelName("");
    setCustomCat("");
    setAvatarCharacterId("");
    setAvatarSource("upload");
    setAnimateAvatar(true);
    onClose();
  }

  if (!open) return null;

  return (
    <>
    <div className="wb-modal-overlay" onClick={requestClose}>
      <div className="wb-modal" onClick={(e) => e.stopPropagation()}>
        <div className="wb-modal-header">
          <span>生成模型</span>
          <button className="wb-float-close" onClick={requestClose}>✕</button>
        </div>

        {/* API Key */}
        <div className="wb-modal-section">
          <label className="wb-modal-label">API Key</label>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              className="wb-modal-input"
              style={{ flex: 1 }}
              type="password"
              placeholder="輸入 Tripo API Key"
              value={apiKey}
              onChange={(e) => saveApiKey(e.target.value)}
            />
            <button
              className="wb-modal-btn"
              style={{ width: "auto", padding: "8px 12px", flexShrink: 0 }}
              onClick={verifyApiKey}
              disabled={!apiKey.trim() || keyStatus === "checking"}
            >
              {keyStatus === "checking" ? "驗證中" : "驗證"}
            </button>
          </div>
          {keyStatus === "ok" && <span className="wb-modal-hint" style={{ color: "rgba(100,220,140,0.8)" }}>已連線</span>}
          {keyStatus === "fail" && <span className="wb-modal-hint" style={{ color: "rgba(255,120,100,0.8)" }}>連線失敗，請檢查 Key</span>}
        </div>

        {/* 模式切換 */}
        <div className="wb-modal-section">
          <div className="wb-modal-tabs">
            <button className={mode === "text" ? "active" : ""} onClick={() => switchMode("text")} disabled={status === "generating"}>文字生成</button>
            <button className={mode === "image" ? "active" : ""} onClick={() => switchMode("image")} disabled={status === "generating"}>圖片生成</button>
            <button
              className={mode === "avatar" ? "active" : ""}
              disabled={status === "generating"}
              onClick={() => {
                switchMode("avatar");
                // 化身跳過後處理減面（保護骨骼蒙皮），face_limit 是唯一控面手段；
                // 不限面時 Tripo 原始輸出 20 萬+ 面，即時骨骼動畫太重——預設 4 萬
                if (faceLimit === 0) setFaceLimit(40000);
              }}
            >角色化身</button>
          </div>
        </div>

        {/* 面數控制 */}
        <div className="wb-modal-section">
          <label className="wb-modal-label">生成面數（0 = 不限制）</label>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input
              className="wb-scale-slider"
              type="range"
              min={0}
              max={50000}
              step={1000}
              value={faceLimit}
              onChange={(e) => setFaceLimit(parseInt(e.target.value))}
            />
            <span className="wb-scale-value" style={{ minWidth: 40 }}>{faceLimit || "無限"}</span>
          </div>
        </div>

        <div className="wb-modal-section">
          <label className="wb-modal-label">重拓撲保留比例（{simplifyRatio}%）</label>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input
              className="wb-scale-slider"
              type="range"
              min={5}
              max={100}
              step={5}
              value={simplifyRatio}
              onChange={(e) => setSimplifyRatio(parseInt(e.target.value))}
            />
            <span className="wb-scale-value">{simplifyRatio}%</span>
          </div>
        </div>

        {/* 輸入 */}
        <div className="wb-modal-section">
          {mode === "avatar" ? (
            <>
              <label className="wb-modal-label">選擇角色</label>
              <select
                className="wb-modal-input"
                value={avatarCharacterId}
                onChange={(e) => setAvatarCharacterId(e.target.value)}
                disabled={status === "generating"}
              >
                <option value="">請選擇…</option>
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>{c.name || "未命名角色"}</option>
                ))}
              </select>
              <div className="wb-modal-tabs" style={{ marginTop: 8 }}>
                <button
                  className={avatarSource === "upload" ? "active" : ""}
                  onClick={() => setAvatarSource("upload")}
                  disabled={status === "generating"}
                >上傳立繪（推薦）</button>
                <button
                  className={avatarSource === "avatar" ? "active" : ""}
                  onClick={() => setAvatarSource("avatar")}
                  disabled={status === "generating"}
                >用角色頭像</button>
              </div>
              {avatarSource === "upload" ? (
                <>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    multiple
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const files = Array.from(e.target.files || []);
                      if (files.length) setImageFiles((prev) => [...prev, ...files]);
                    }}
                  />
                  <button
                    className="wb-modal-btn"
                    style={{ marginTop: 8 }}
                    onClick={() => fileRef.current?.click()}
                    disabled={status === "generating"}
                  >
                    選擇立繪圖片（可多選多視角）
                  </button>
                  {imageFiles.length > 0 && (
                    <div className="wb-modal-images">
                      {imageFiles.map((f, i) => (
                        <div key={i} className="wb-modal-img-item">
                          <img src={URL.createObjectURL(f)} alt={f.name} />
                          <button onClick={() => setImageFiles((prev) => prev.filter((_, j) => j !== i))}>✕</button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                avatarCharacter?.avatar
                  ? <div className="wb-modal-images" style={{ marginTop: 8 }}><div className="wb-modal-img-item"><img src={avatarCharacter.avatar} alt="" /></div></div>
                  : <span className="wb-modal-hint" style={{ marginTop: 8 }}>該角色沒有頭像，請改用上傳立繪</span>
              )}
              <label className="wb-modal-hint" style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={animateAvatar}
                  onChange={(e) => setAnimateAvatar(e.target.checked)}
                  disabled={status === "generating"}
                />
                生成後自動綁骨+走路動畫（多消耗額度，化身可在場景中走動）
              </label>
              <span className="wb-modal-hint">
                立繪建議：全身、自然站姿/T-pose、無遮擋——大頭照會生成奇怪的半身像
              </span>
            </>
          ) : mode === "text" ? (
            <input
              className="wb-modal-input"
              placeholder="描述你想要的物體..."
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleGenerate()}
              disabled={status === "generating"}
            />
          ) : (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                style={{ display: "none" }}
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  if (files.length) setImageFiles((prev) => [...prev, ...files]);
                }}
              />
              <button
                className="wb-modal-btn"
                onClick={() => fileRef.current?.click()}
                disabled={status === "generating"}
              >
                選擇圖片（可多選）
              </button>
              {imageFiles.length > 0 && (
                <div className="wb-modal-images">
                  {imageFiles.map((f, i) => (
                    <div key={i} className="wb-modal-img-item">
                      <img src={URL.createObjectURL(f)} alt={f.name} />
                      <button onClick={() => setImageFiles((prev) => prev.filter((_, j) => j !== i))}>✕</button>
                    </div>
                  ))}
                </div>
              )}
              <span className="wb-modal-hint">
                1張=單圖生成 · 多張=多視角生成（效果更好）
              </span>
            </>
          )}
        </div>

        {/* 生成按鈕 */}
        {canStartGenerate(status) && (
          <button className="wb-modal-btn wb-modal-primary" onClick={handleGenerate}>
            {status !== "failed" ? "開始生成" : resultUrl ? "重新生成" : "再試一次"}
          </button>
        )}

        {/* 進度 */}
        {progress && <div className="wb-modal-progress">{progress}</div>}

        {/* 下載失敗提示 */}
        {canStartGenerate(status) && resultUrl && (
          <a href={resultUrl} target="_blank" rel="noreferrer" className="wb-modal-link">
            手動下載模型
          </a>
        )}

        {/* 生成完成：新增到庫 */}
        {status === "done" && resultBlob && (
          <div className="wb-modal-result">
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
                {[...categories, "自訂"].map((c) => (
                  <button
                    key={c}
                    className={`wb-modal-cat ${category === c ? "active" : ""}`}
                    onClick={() => { setCategory(c); if (c !== "自訂") setCustomCat(""); }}
                  >{c}</button>
                ))}
              </div>
              {category === "自訂" && (
                <input
                  className="wb-modal-input"
                  placeholder="輸入新分類名"
                  value={customCat}
                  onChange={(e) => setCustomCat(e.target.value)}
                  style={{ marginTop: 6 }}
                />
              )}
            </div>
            <div className="wb-modal-actions">
              <button className="wb-modal-btn wb-modal-primary" onClick={handleAddToLibrary}>新增到庫</button>
              <button className="wb-modal-btn" onClick={requestClose}>丟棄</button>
            </div>
          </div>
        )}
      </div>
    </div>
    {confirmDiscard && (
      <WbConfirm
        title="丟棄這個模型？"
        message={resultBlob ? `「${modelName || "未命名"}」還沒新增到庫，丟棄後無法復原，要再用只能重新生成、再花一次額度。` : "模型還沒下載。關掉後下載連結會消失、無法復原，要再用只能重新生成、再花一次額度。"}
        confirmLabel="丟棄"
        onConfirm={resetAndClose}
        onCancel={() => setConfirmDiscard(false)}
      />
    )}
    </>
  );
}
