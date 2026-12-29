"use client";

import { useState, useRef, useEffect, useMemo } from "react";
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
  /** 有角色，但都在築境隱藏了：回 Float 的「設定 › 角色顯示」 */
  onShowCharacters?: () => void;
  onClose: () => void;
  onModelAdded: () => void;
}

const API_KEY_STORAGE = "wb-tripo-api-key";

type GenerateMode = "text" | "image" | "avatar";
/** 送出當下就定下來的任務資料：之後換頁籤、換角色都不會改到成品 */
type Job = { id: number; mode: GenerateMode; name: string; characterId?: string };
/** 已經花了額度、自動下載沒成功的成品 */
type Retrieval = { url: string; job: Job };

const MODE_LABEL: Record<GenerateMode, string> = { text: "文字生成", image: "圖片生成", avatar: "角色化身" };

export default function GenerateModal({ open, categories, characters = [], onShowCharacters, onClose, onModelAdded }: Props) {
  const [apiKey, setApiKey] = useState("");
  const [keyStatus, setKeyStatus] = useState<"" | "checking" | "ok" | "fail">("");
  const [mode, setMode] = useState<GenerateMode>("text");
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
  const [retrievals, setRetrievals] = useState<Retrieval[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const jobIdRef = useRef(0);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [resultBlob, setResultBlob] = useState<Blob | null>(null);
  const [modelName, setModelName] = useState("");
  const [category, setCategory] = useState("匯入");
  const [customCat, setCustomCat] = useState("");
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const portraitOwnerRef = useRef("");
  const keyRef = useRef("");
  const keyEditedRef = useRef(false);
  const previews = useMemo(() => imageFiles.map((f) => URL.createObjectURL(f)), [imageFiles]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  // 打開時才讀：剛進頁面時儲存的資料可能還沒讀完
  useEffect(() => {
    if (!open || keyEditedRef.current) return;
    const stored = kvGet(API_KEY_STORAGE);
    if (stored) { keyRef.current = stored; setApiKey(stored); }
  }, [open]);

  function saveApiKey(key: string) {
    keyEditedRef.current = true;
    keyRef.current = key;
    setApiKey(key);
    setKeyStatus("");
    // 舊金鑰查到的餘額不能留給新金鑰
    setProgress((p) => (p.startsWith("餘額") ? "" : p));
    kvSet(API_KEY_STORAGE, key);
  }

  async function verifyApiKey() {
    if (!apiKey.trim()) return;
    setKeyStatus("checking");
    const sentKey = apiKey;
    keyRef.current = sentKey;
    try {
      const res = await fetch("/api/tripo/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      const data = await res.json();
      if (keyRef.current !== sentKey) return; // 驗證途中改過 Key，這個結果不算數
      setKeyStatus(data.ok ? "ok" : "fail");
      if (data.ok && data.balance != null) {
        setProgress(`餘額: ${data.balance}`);
      }
    } catch {
      if (keyRef.current === sentKey) setKeyStatus("fail");
    }
  }

  const STATUS_TEXT: Record<string, string> = {
    queued: "排隊中", running: "生成中", success: "完成", failed: "失敗", pending: "等待中",
  };

  const END_TEXT: Record<string, string> = {
    failed: "失敗", cancelled: "任務已取消", banned: "任務被 Tripo 禁止，請換個內容", expired: "任務已過期",
  };

  /** 輪詢任務狀態（8s 間隔省函式呼叫；頁面切後臺時暫停）。成功返回結果（含 Tripo 模型直鏈），失敗拋錯。 */
  async function pollTaskStatus(taskId: string, stageLabel: string): Promise<{ modelUrl?: string }> {
    let consecutiveErrors = 0;
    const head = stageLabel ? `${stageLabel}·` : "";
    const stage = stageLabel || "生成";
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
        throw new Error(`${stage}${END_TEXT[data.status]}`);
      }
      // 狀態缺失/查詢報錯：不再偽裝成「等待中」死等——連續 3 次就報真實原因
      //（剛建立的任務可能有幾秒查詢延遲，給一點寬限）
      if (!data.status) {
        consecutiveErrors++;
        // 服務端暫時故障多等一下（約 2 分鐘）：這件已經扣過額度，太早放棄就拿不回來
        if (consecutiveErrors >= (res.status >= 500 ? 15 : 3)) {
          throw new Error(`${stage}狀態查詢失敗：${data.error || `HTTP ${res.status}`}`);
        }
        setProgress(`${head}狀態查詢重試中…`);
        continue;
      }
      consecutiveErrors = 0;
      const label = STATUS_TEXT[data.status] || data.status;
      const elapsed = Math.round(((i + 1) * 8) / 60 * 10) / 10;
      setProgress(data.progress > 0 ? `${head}${label} ${data.progress}%` : `${head}${label}（已等待 ${elapsed} 分鐘）`);
    }
    throw new Error(`${stage}超時`);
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

  function keepLink(url: string, from: Job) {
    setRetrievals((prev) => [...prev, { url, job: from }]);
  }

  /** 瀏覽器直連 Tripo 下載 + 客戶端最佳化；下載失敗（例如跨域被拒）時留手動下載連結 */
  async function takeResult(modelUrl: string, hasAnimation: boolean, from: Job) {
    try {
      setResultBlob(await downloadAndOptimize(modelUrl, hasAnimation));
      setStatus("done");
      setProgress("生成完成");
    } catch {
      keepLink(modelUrl, from);
      setStatus("failed");
      setProgress("自動下載失敗，請手動下載後用「匯入模型」新增");
    }
  }

  async function pollAndDownload(taskId: string, from: Job) {
    const data = await pollTaskStatus(taskId, "");
    if (!data.modelUrl) throw new Error("生成完成，但沒有拿到下載位址。請到 Tripo 後台下載後用「匯入模型」新增");
    await takeResult(data.modelUrl, false, from);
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
    const startJob = (name: string, characterId?: string): Job => {
      const next: Job = { id: ++jobIdRef.current, mode, name, characterId };
      setJob(next);
      setModelName(name);
      return next;
    };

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
        const current = startJob(`${avatarCharacter.name || "角色"}·化身`, avatarCharacter.id);
        const form = new FormData();
        files.forEach((f) => form.append("files", f));
        form.append("apiKey", apiKey);
        form.append("faceLimit", String(faceLimit));
        const res = await fetch("/api/tripo/generate", { method: "POST", body: form });
        const data = await res.json();
        if (!data.taskId) throw new Error(data.error || "提交失敗");
        if (animateAvatar) {
          // 動畫鏈：基礎模型（不落盤）→ 自動綁骨 → 套走路動畫（跳過減面，保護骨骼）
          const base = await pollTaskStatus(data.taskId, "基礎模型");
          let walkUrl: string;
          try {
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
            walkUrl = finalData.modelUrl;
          } catch (e: any) {
            // 基礎模型已經做好也扣過額度了，後面步驟失敗仍要拿得回來
            if (!base.modelUrl) throw e;
            keepLink(base.modelUrl, { ...current, name: `${current.name}（沒有動畫）` });
            throw new Error(`${e.message}。沒有動畫的基礎模型可以手動下載`);
          }
          // 動畫模型跳過幾何操作（保護骨骼蒙皮），只縮貼圖
          await takeResult(walkUrl, true, current);
        } else {
          setProgress("生成中...");
          await pollAndDownload(data.taskId, current);
        }
      } else if (mode === "text") {
        if (!prompt.trim()) { setProgress("請輸入描述"); setStatus("idle"); return; }
        const current = startJob(prompt.trim());
        const res = await fetch("/api/tripo/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: prompt.trim(), apiKey, faceLimit }),
        });
        const data = await res.json();
        if (!data.taskId) throw new Error(data.error || "提交失敗");
        setProgress("生成中...");
        await pollAndDownload(data.taskId, current);
      } else {
        if (imageFiles.length === 0) { setProgress("請選擇圖片"); setStatus("idle"); return; }
        const current = startJob(imageFiles[0].name.replace(/\.\w+$/, ""));
        const form = new FormData();
        imageFiles.forEach((f) => form.append("files", f));
        form.append("apiKey", apiKey);
        form.append("faceLimit", String(faceLimit));
        const res = await fetch("/api/tripo/generate", { method: "POST", body: form });
        const data = await res.json();
        if (!data.taskId) throw new Error(data.error || "提交失敗");
        setProgress("生成中...");
        await pollAndDownload(data.taskId, current);
      }
    } catch (e: any) {
      setStatus("failed");
      setProgress(e.message);
    }
  }

  // 化身成品固定放在「角色」分類並綁定送出時選的角色
  const boundCharacterId = job?.characterId;

  async function handleAddToLibrary() {
    if (!resultBlob || savingRef.current) return;
    const custom = customCat.trim();
    if (!boundCharacterId && category === "自訂" && (!custom || custom === "全部")) {
      setProgress(custom ? "「全部」是保留字，請換一個分類名" : "請輸入新分類名");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      await saveModel({
        name: modelName.trim() || "未命名",
        category: boundCharacterId ? "角色" : (custom || category),
        blob: resultBlob,
        ...(boundCharacterId ? { characterId: boundCharacterId } : {}),
      });
    } catch {
      setProgress("新增到庫失敗，成品還在，可能是儲存空間不足，請再試一次");
      return;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
    onModelAdded();
    // 先前還沒下載的成品連結留著
    clearResult();
    onClose();
  }

  function switchMode(next: typeof mode) {
    setMode(next);
    // 上一個分頁留下的錯誤或提示不帶過去
    if (canStartGenerate(status)) { setStatus("idle"); setProgress(""); }
  }

  function requestClose() {
    const action = closeActionOf(status, !!resultBlob || retrievals.length > 0);
    if (action === "hide") onClose();
    else if (action === "ask") setConfirmDiscard(true);
    else resetAndClose();
  }

  function resetAndClose() {
    setRetrievals([]);
    clearResult();
    onClose();
  }

  function clearResult() {
    setConfirmDiscard(false);
    setStatus("idle");
    setProgress("");
    setJob(null);
    setResultBlob(null);
    portraitOwnerRef.current = "";
    setPrompt("");
    setImageFiles([]);
    setModelName("");
    setCustomCat("");
    setAvatarCharacterId("");
    setAvatarSource("upload");
    setAnimateAvatar(true);
  }

  if (!open) return null;

  const isCurrent = (r: Retrieval) => r.job.id === job?.id && r.job.mode === mode;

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
                onChange={(e) => {
                  const next = e.target.value;
                  setAvatarCharacterId(next);
                  if (!next) return;
                  // 換了角色就不沿用前一位的立繪
                  if (portraitOwnerRef.current && portraitOwnerRef.current !== next) setImageFiles([]);
                  portraitOwnerRef.current = next;
                }}
                disabled={status === "generating"}
              >
                <option value="">請選擇…</option>
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>{c.name || "未命名角色"}</option>
                ))}
              </select>
              {onShowCharacters && <div>這裡的角色都隱藏了，回 Float 到「設定 › 角色顯示」打開 <button type="button" className="wb-modal-btn" onClick={onShowCharacters}>回去設定</button></div>}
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
                      e.target.value = ""; // 清掉之後同一個檔案還能再選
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
                          <img src={previews[i]} alt={f.name} />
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
              // 輸入法組字中的 Enter 是在選字，不能當成送出
              onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent?.isComposing && e.keyCode !== 229 && handleGenerate()}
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
                  e.target.value = ""; // 清掉之後同一個檔案還能再選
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
                      <img src={previews[i]} alt={f.name} />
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
            {status !== "failed" ? "開始生成" : retrievals.some(isCurrent) ? "重新生成" : "再試一次"}
          </button>
        )}

        {/* 進度 */}
        {progress && <div className="wb-modal-progress">{progress}</div>}

        {/* 下載失敗提示 */}
        {status !== "generating" && retrievals.map((r) => (
          <a key={r.url} href={r.url} target="_blank" rel="noreferrer" className={isCurrent(r) ? "wb-modal-link" : "wb-modal-link wb-modal-link-earlier"}>
            {isCurrent(r) ? "手動下載模型" : `手動下載先前的「${r.job.name}」（${MODE_LABEL[r.job.mode]}）`}
          </a>
        ))}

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
                {(boundCharacterId ? ["角色"] : [...categories, "自訂"]).map((c) => (
                  <button
                    key={c}
                    className={`wb-modal-cat ${boundCharacterId || category === c ? "active" : ""}`}
                    onClick={() => { setCategory(c); if (c !== "自訂") setCustomCat(""); }}
                  >{c}</button>
                ))}
              </div>
              {!boundCharacterId && category === "自訂" && (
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
              <button className="wb-modal-btn wb-modal-primary" onClick={handleAddToLibrary} disabled={saving}>新增到庫</button>
              <button className="wb-modal-btn" onClick={requestClose} disabled={saving}>丟棄</button>
            </div>
          </div>
        )}
      </div>
    </div>
    {confirmDiscard && (
      <WbConfirm
        title="丟棄這個模型？"
        message={resultBlob ? `「${modelName || "未命名"}」還沒新增到庫，丟棄後無法復原，要再用只能重新生成、再花一次額度。${retrievals.length ? "還沒下載的模型連結也會一起消失。" : ""}` : "模型還沒下載。關掉後下載連結會消失、無法復原，要再用只能重新生成、再花一次額度。"}
        confirmLabel="丟棄"
        onConfirm={resetAndClose}
        onCancel={() => setConfirmDiscard(false)}
      />
    )}
    </>
  );
}
