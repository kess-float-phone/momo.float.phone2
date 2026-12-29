"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Check, Eraser, Image as ImageIcon, ImagePlus, Loader2, Trash2, User, Mountain, AlertCircle } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { useVisibleCharacters } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import {
  loadVnScenes,
  addVnScene,
  addBuiltinVnScene,
  renameVnScene,
  checkVnSceneName,
  findAddedBuiltinScene,
  deleteVnScene,
  loadVnSprites,
  addVnSprite,
  deleteVnSprite,
  updateVnSceneLayout,
  updateVnSpriteLayout,
  type VnSceneAsset,
  type VnSpriteAsset,
  type VnAssetLayout,
} from "@/lib/vn-asset-storage";
import { VN_BUILTIN_SCENES, getVnBuiltinScene, getVnBuiltinUrl, isBuiltinAssetId } from "@/lib/vn-builtin-scenes";
import { deleteThemeAsset, getThemeAssetDataUrl, saveThemeAssetFromBlob } from "@/lib/theme-storage";
import { removeConnectedEdgeBackgroundFromDataUrl } from "@/lib/image-background-removal";
import { ConfirmDialog } from "@/components/ui/modal";

type Tab = "scenes" | "sprites";

interface VnAssetPageProps {
  onNotice?: (msg: string) => void;
}

export function VnAssetPage({ onNotice }: VnAssetPageProps) {
  const [tab, setTab] = useState<Tab>("scenes");
  const [scenes, setScenes] = useState<VnSceneAsset[]>([]);
  const [sprites, setSprites] = useState<VnSpriteAsset[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [selectedCharId, setSelectedCharId] = useState<string>("");
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  /** 要取名的內建場景（預設名稱撞到別的場景時才會問） */
  const [pendingBuiltin, setPendingBuiltin] = useState<string | null>(null);
  const [renamingScene, setRenamingScene] = useState<VnSceneAsset | null>(null);
  const [pendingName, setPendingName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingLayoutAsset, setEditingLayoutAsset] = useState<{ id: string; type: "scene" | "sprite"; name: string; layout: VnAssetLayout } | null>(null);
  /** 去底／重置前的確認（兩個都會直接蓋掉原本的） */
  const [confirmLayout, setConfirmLayout] = useState<"removeBg" | "reset" | null>(null);
  const [removingBackgroundAssetId, setRemovingBackgroundAssetId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  /** 命名框現在是哪一個檔案：晚到的結果只能關掉自己那一個 */
  const namingFileRef = useRef<File | null>(null);
  /** 正在存的名稱 → 檔案 */
  const savingRef = useRef(new Map<string, File>());
  const nameInputRef = useRef<HTMLInputElement>(null);
  const builtinRef = useRef<HTMLDivElement>(null);

  const characters = loadCharacters();
  const pickable = useVisibleCharacters("vnmode", characters);

  // 隱藏的角色的素材不列（所有角色共用的、角色已刪掉的照列）
  const hiddenIds = new Set(characters.filter((c) => !pickable.some((p) => p.id === c.id)).map((c) => c.id));
  const inView = (item: { characterId: string }) => !hiddenIds.has(item.characterId)
    && (!selectedCharId || item.characterId === selectedCharId || item.characterId === "");
  const filteredScenes = scenes.filter(inView);
  const filteredSprites = sprites.filter(inView);
  // 只讀看得到的圖；讀過但沒有的記成空字串，不再重讀
  const missingThumbs = (tab === "scenes" ? filteredScenes : filteredSprites)
    .map((i) => i.assetId)
    .filter((id) => !isBuiltinAssetId(id) && thumbs[id] === undefined)
    .join("\n");

  // Load data
  const reload = useCallback(() => {
    setScenes(loadVnScenes());
    setSprites(loadVnSprites());
  }, []);

  useEffect(() => { reload(); }, [reload]);

  // Load thumbnails for visible assets
  useEffect(() => {
    if (!missingThumbs) return;
    const missing = missingThumbs.split("\n");
    let cancelled = false;
    (async () => {
      const newThumbs: Record<string, string> = {};
      for (const id of missing) {
        if (cancelled) break;
        newThumbs[id] = await getThemeAssetDataUrl(id).catch(() => null) ?? "";
      }
      if (!cancelled) setThumbs((prev) => ({ ...prev, ...newThumbs }));
    })();
    return () => { cancelled = true; };
  }, [missingThumbs]);

  // Step 1: file selected → show naming dialog
  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (tab === "sprites" && !selectedCharId) {
      onNotice?.("請先選擇角色");
      e.target.value = "";
      return;
    }
    const defaultName = Array.from(file.name.replace(/\.[^.]+$/, "")).slice(0, 30).join("");
    namingFileRef.current = file;
    setSaveError("");
    setPendingFile(file);
    setPendingName(defaultName);
    e.target.value = "";
    setTimeout(() => nameInputRef.current?.focus(), 100);
  }, [tab, selectedCharId, onNotice]);

  // Step 2: confirm name → save
  const isNaming = Boolean(pendingFile || pendingBuiltin || renamingScene);
  const nameUse = !isNaming || !pendingName.trim() ? null
    : tab === "scenes"
      ? checkVnSceneName(renamingScene ? renamingScene.characterId : selectedCharId, pendingName.trim(), renamingScene?.id)
      // 立繪是用名稱找圖的，同名的第二張永遠用不到
      : loadVnSprites(selectedCharId).some((s) => s.key === pendingName.trim()) ? "taken" : null;

  const handleCancelAdd = useCallback(() => {
    namingFileRef.current = null;
    setSaveError("");
    setPendingFile(null);
    setPendingBuiltin(null);
    setRenamingScene(null);
    setPendingName("");
  }, []);

  const handleConfirmAdd = useCallback(async () => {
    const name = pendingName.trim();
    if (!name || nameUse === "taken") return;
    const charId = selectedCharId;
    if (renamingScene) {
      if (!renameVnScene(renamingScene.id, name)) return;
      onNotice?.(`已改名為「${name}」`);
      handleCancelAdd();
      reload();
      return;
    }
    if (pendingBuiltin) {
      if (!addBuiltinVnScene(charId, pendingBuiltin, name)) return;
      onNotice?.(`已新增場景「${name}」${charId ? "" : "（所有角色）"}`);
      handleCancelAdd();
      reload();
      return;
    }
    if (!pendingFile) return;
    if (tab === "sprites" && !charId) return; // sprites require a character
    const key = JSON.stringify([tab, charId, name]);
    const saving = savingRef.current.get(key);
    if (saving) {
      if (saving !== pendingFile) setSaveError("同名的還在存，等一下再按");
      return;
    }
    savingRef.current.set(key, pendingFile);
    setSaveError("");
    try {
      if (tab === "scenes") {
        await addVnScene(charId, name, pendingFile);
        onNotice?.(`已新增場景「${name}」${charId ? "" : "（所有角色）"}`);
      } else {
        await addVnSprite(charId, name, pendingFile);
        onNotice?.(`已新增立繪「${name}」`);
      }
    } catch (error) {
      console.error("[VN] save asset failed", error);
      const message = `「${name}」沒有存起來，請再試一次`;
      onNotice?.(message);
      if (namingFileRef.current === pendingFile) setSaveError(message);
      return;
    } finally {
      savingRef.current.delete(key);
    }
    if (namingFileRef.current === pendingFile) handleCancelAdd();
    reload();
  }, [pendingFile, pendingBuiltin, renamingScene, pendingName, nameUse, selectedCharId, tab, reload, onNotice, handleCancelAdd]);

  const handleTapBuiltin = (assetId: string, name: string) => {
    const added = findAddedBuiltinScene(loadVnScenes(), assetId, selectedCharId);
    if (added) {
      const owner = added.characterId === selectedCharId ? ""
        : added.characterId === "" ? "（所有角色）"
        : hiddenIds.has(added.characterId) ? "（已隱藏的角色）"
        : `（${characters.find((c) => c.id === added.characterId)?.name ?? "其他角色"}）`;
      onNotice?.(`「${added.name}」已經加過了${owner}`);
      return;
    }
    if (checkVnSceneName(selectedCharId, name)) {
      setPendingBuiltin(assetId);
      setPendingName(name);
      setTimeout(() => nameInputRef.current?.focus(), 100);
      return;
    }
    if (!addBuiltinVnScene(selectedCharId, assetId)) return;
    onNotice?.(`已新增場景「${name}」${selectedCharId ? "" : "（所有角色）"}`);
    reload();
  };

  // Delete
  const handleDeleteScene = useCallback(async (id: string) => {
    await deleteVnScene(id);
    reload();
  }, [reload]);

  const handleDeleteSprite = useCallback(async (id: string) => {
    await deleteVnSprite(id);
    reload();
  }, [reload]);

  const handleRemoveSpriteBackground = useCallback(async (assetId: string, imageDataUrl: string) => {
    if (!assetId || !imageDataUrl || removingBackgroundAssetId) return;
    const stillThere = () => loadVnSprites().some((s) => s.assetId === assetId);
    setRemovingBackgroundAssetId(assetId);
    try {
      const result = await removeConnectedEdgeBackgroundFromDataUrl(imageDataUrl, { tolerance: 42, feather: 2 });
      // 去底期間立繪可能被刪掉：不能把圖存回去
      if (!stillThere()) return;
      await saveThemeAssetFromBlob(result.blob, "vn_sprite", assetId);
      if (!stillThere()) {
        await deleteThemeAsset(assetId);
        return;
      }
      const refreshed = await getThemeAssetDataUrl(assetId);
      if (refreshed) {
        setThumbs((prev) => ({ ...prev, [assetId]: refreshed }));
      }
      onNotice?.(result.removedPixels > 0 ? "已去除立繪邊緣底色" : "沒有偵測到可去除的邊緣底色");
    } catch (error) {
      console.error("[VN] remove sprite background failed", error);
      onNotice?.("去底失敗，請換一張圖片或稍後重試");
    } finally {
      setRemovingBackgroundAssetId(null);
    }
  }, [onNotice, removingBackgroundAssetId]);

  const visibleCount = tab === "scenes" ? filteredScenes.length : filteredSprites.length;
  const phoneScreen = typeof document !== "undefined"
    ? document.querySelector("[data-ui='phone-screen']") as HTMLElement | null
    : null;
  const phoneScreenRect = phoneScreen?.getBoundingClientRect();
  const vnViewportWidth = phoneScreenRect?.width || (typeof window !== "undefined" ? window.innerWidth : 390);
  const vnViewportHeight = phoneScreenRect?.height || (typeof window !== "undefined" ? window.innerHeight : 844);
  const vnViewportAspectRatio = `${vnViewportWidth} / ${vnViewportHeight}`;
  const vnViewportRatio = vnViewportWidth / Math.max(vnViewportHeight, 1);
  const layoutPreviewWidth = Math.max(160, Math.min(270, vnViewportWidth - 64, (vnViewportHeight - 240) * vnViewportRatio));
  const layoutPreviewStyle = {
    "--vna-layout-preview-width": `${layoutPreviewWidth}px`,
    "--vna-viewport-aspect-ratio": vnViewportAspectRatio,
  } as CSSProperties;
  const portalTarget = typeof document !== "undefined" ? phoneScreen ?? document.body : null;

  const thumbUrl = (assetId: string) => getVnBuiltinScene(assetId)?.thumb ?? thumbs[assetId];
  const deletingBuiltin = tab === "scenes" && isBuiltinAssetId(scenes.find((s) => s.id === confirmDeleteId)?.assetId ?? "");
  // 只看某個角色時也列著共用的，刪之前講清楚
  const deletingShared = Boolean(selectedCharId) && (tab === "scenes" ? scenes : sprites).find((s) => s.id === confirmDeleteId)?.characterId === "";

  return (
    <div className="vna-page vna-skin">
      <div className="vna-studio">
        <div className="vna-studio-header">
          {/* ── Tabs ── */}
          <div className="vna-tabs">
            <button type="button" className="vna-tab" data-active={tab === "scenes" ? "true" : undefined} onClick={() => setTab("scenes")}>
              <Mountain size={16} strokeWidth={1.1} /><span>場景</span>
            </button>
            <button type="button" className="vna-tab" data-active={tab === "sprites" ? "true" : undefined} onClick={() => setTab("sprites")}>
              <User size={16} strokeWidth={1.1} /><span>立繪</span>
            </button>
          </div>

          {/* ── Add bar ── */}
          <div className="vna-add-bar">
            <button
              type="button"
              className="vna-add-btn"
              onClick={() => {
                if (tab === "sprites" && !selectedCharId) {
                  onNotice?.("請先選擇角色");
                  return;
                }
                fileRef.current?.click();
              }}
            >
              <ImagePlus size={16} strokeWidth={1.2} />
              {tab === "scenes" ? "新增場景" : "新增立繪"}
            </button>
            <span className="vna-select-shell">
              <select
                className="vna-char-select"
                aria-label="角色"
                value={selectedCharId}
                onChange={(e) => setSelectedCharId(e.target.value)}
              >
                {tab === "scenes" && <option value="">所有角色</option>}
                {tab === "sprites" && <option value="">選擇角色</option>}
                {pickable.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </span>
          </div>
          {pickable.length === 0 && characters.length > 0 ? <p className="vna-assets-subtitle"><NoOneHere hidden /></p> : null}
        </div>

        <div className="vna-assets-body">
          <div className="vna-assets-heading">
            <div>
              <h3 className="vna-assets-title">{tab === "scenes" ? "場景資源" : "立繪資源"}</h3>
              <span className="vna-assets-subtitle">
                {tab === "scenes" ? "Visual novel backgrounds" : "Character sprite library"}
              </span>
            </div>
            <span className="vna-heading-side">
              {tab === "scenes" && filteredScenes.length > 0 && (
                <button type="button" className="vna-jump" onClick={() => builtinRef.current?.scrollIntoView({ block: "start" })}>內建場景</button>
              )}
              <span className="vna-count">{visibleCount}</span>
            </span>
          </div>

          {/* ── Content ── */}
          {tab === "scenes" && (
            filteredScenes.length === 0 ? (
              <div className="vna-empty">
                暫無場景
                <div className="vna-empty-hint">上傳背景圖片，AI 會在創作中使用場景名稱引用</div>
              </div>
            ) : (
              <div className="vna-grid">
                {filteredScenes.map((s) => (
                  <div
                    key={s.id}
                    className="vna-card"
                    data-kind="scene"
                    style={{ aspectRatio: vnViewportAspectRatio }}
                    onClick={() => setEditingLayoutAsset({ id: s.id, type: "scene", name: s.name, layout: s.layout ?? {} })}
                  >
                    {thumbUrl(s.assetId) ? (
                      <img className="vna-card-img" src={thumbUrl(s.assetId)} alt={s.name} />
                    ) : (
                      <div className="vna-card-placeholder"><Mountain size={24} /></div>
                    )}
                    <div className="vna-card-info">
                      <span className="vna-card-name">{s.name}</span>
                      <button type="button" className="vna-card-del" onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(s.id); }} aria-label="刪除場景">
                        <Trash2 size={15} strokeWidth={1.2} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          )}

          {tab === "scenes" && (
            <div className="vna-builtin" ref={builtinRef}>
              <div className="vna-assets-heading">
                <h3 className="vna-assets-title">內建場景</h3>
                <span className="vna-count">{VN_BUILTIN_SCENES.length}</span>
              </div>
              <div className="vna-builtin-grid">
                {VN_BUILTIN_SCENES.map((b) => {
                  const added = Boolean(findAddedBuiltinScene(scenes, b.assetId, selectedCharId));
                  return (
                    <button
                      key={b.assetId}
                      type="button"
                      className="vna-card"
                      style={{ aspectRatio: vnViewportAspectRatio }}
                      aria-label={added ? `${b.name}，已加入` : `加入${b.name}`}
                      onClick={() => handleTapBuiltin(b.assetId, b.name)}
                    >
                      <img className="vna-card-img" src={b.thumb} alt="" loading="lazy" decoding="async" />
                      {added && <span className="vna-added"><Check size={12} strokeWidth={1.4} />已加入</span>}
                      <span className="vna-card-info"><span className="vna-card-name">{b.name}</span></span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {tab === "sprites" && (
            filteredSprites.length === 0 ? (
              <div className="vna-empty">
                暫無立繪
                <div className="vna-empty-hint">上傳立繪圖片，AI 會在創作中使用名稱引用</div>
              </div>
            ) : (
              <div className="vna-grid">
                {filteredSprites.map((s) => (
                  <div
                    key={s.id}
                    className="vna-card"
                    data-kind="sprite"
                    style={{ aspectRatio: vnViewportAspectRatio }}
                    onClick={() => setEditingLayoutAsset({ id: s.id, type: "sprite", name: s.key, layout: s.layout ?? {} })}
                  >
                    {thumbs[s.assetId] ? (
                      <div className="vna-card-sprite-preview" role="img" aria-label={s.key}>
                        <div
                          className="vna-card-sprite-img"
                          style={{
                            backgroundImage: `url(${thumbs[s.assetId]})`,
                            transform: `translate(${(s.layout?.x ?? 50) - 50}%, ${(s.layout?.y ?? 100) - 100}%) scale(${(s.layout?.scale ?? 100) / 100})`,
                          }}
                        />
                      </div>
                    ) : (
                      <div className="vna-card-placeholder"><ImageIcon size={24} /></div>
                    )}
                    <div className="vna-card-info">
                      <span className="vna-card-name">{s.key}</span>
                      <button type="button" className="vna-card-del" onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(s.id); }} aria-label="刪除立繪">
                        <Trash2 size={15} strokeWidth={1.2} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )
          )}
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={handleFileChange}
      />

      {/* ── Delete Confirm ── */}
      {confirmDeleteId && (
        <ConfirmDialog
          title={deletingBuiltin ? "移除這個場景？" : "確認刪除？"}
          message={(deletingShared ? "這是所有角色共用的，每個角色都會沒有。" : "")
            + (deletingBuiltin ? "之後可以從內建場景再加回來。" : "刪除後無法恢復。是否繼續？")}
          icon={AlertCircle}
          variant="danger"
          confirmLabel={deletingBuiltin ? "移除" : "確認刪除"}
          cancelLabel="取消"
          onConfirm={() => {
            if (tab === "scenes") handleDeleteScene(confirmDeleteId);
            else handleDeleteSprite(confirmDeleteId);
            setConfirmDeleteId(null);
          }}
          onCancel={() => setConfirmDeleteId(null)}
        />
      )}

      {/* ── Naming Dialog ── */}
      {isNaming && portalTarget && createPortal(
        <div className="vna-naming-overlay vna-skin" onClick={handleCancelAdd}>
          <div className="vna-naming-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="vna-naming-title">
              {renamingScene ? "場景改名" : tab === "scenes" ? "命名場景" : "命名立繪"}
            </div>
            <div className="vna-naming-hint" role={saveError || nameUse ? "alert" : undefined}>
              {saveError ? saveError
                : nameUse === "taken" ? `已經有同名的${tab === "scenes" ? "場景" : "立繪"}`
                : nameUse === "alias" ? `舊章節的「${pendingName.trim()}」會改用這張`
                : tab === "scenes"
                ? "AI 會用這個名稱在創作中引用該場景"
                : "AI 會用這個名稱在創作中引用該立繪"}
            </div>
            <input
              ref={nameInputRef}
              className="vna-naming-input"
              value={pendingName}
              onChange={(e) => { setPendingName(e.target.value); setSaveError(""); }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) handleConfirmAdd(); }}
              placeholder={tab === "scenes" ? "如：雨夜街道、教室走廊" : "如：微笑、生氣、害羞"}
            />
            <div className="vna-naming-btns">
              <button type="button" className="vna-naming-btn" onClick={handleCancelAdd}>取消</button>
              <button
                type="button"
                className="vna-naming-btn"
                data-primary="true"
                onClick={handleConfirmAdd}
                disabled={!pendingName.trim() || nameUse === "taken"}
              >
                確認
              </button>
            </div>
          </div>
        </div>,
        portalTarget,
      )}

      {/* ── Asset Layout Editor with Preview ── */}
      {editingLayoutAsset && portalTarget && (() => {
        const la = editingLayoutAsset;
        const items = la.type === "scene" ? scenes : sprites;
        const assetId = items.find((i) => i.id === la.id)?.assetId ?? "";
        const imgUrl = assetId ? getVnBuiltinUrl(assetId) ?? thumbs[assetId] : undefined;
        const imgGone = thumbs[assetId] === "" || (isBuiltinAssetId(assetId) && !imgUrl);
        // 內建場景的大圖還在下載時先墊縮圖
        const builtinThumb = getVnBuiltinScene(assetId)?.thumb;
        const scale = la.layout.scale ?? 100;
        const x = la.layout.x ?? 50;
        const y = la.layout.y ?? (la.type === "sprite" ? 100 : 50);
        const isSprite = la.type === "sprite";
        const isRemovingBackground = Boolean(assetId && removingBackgroundAssetId === assetId);

        const updateLayout = (patch: Partial<typeof la.layout>) => {
          const next = { ...la.layout, ...patch };
          setEditingLayoutAsset((prev) => prev ? { ...prev, layout: next } : null);
          const fn = la.type === "scene" ? updateVnSceneLayout : updateVnSpriteLayout;
          fn(la.id, next);
        };

        return createPortal(
          <>
          <div className="modal-overlay vna-layout-overlay vna-skin" onClick={() => { setEditingLayoutAsset(null); reload(); }}>
            <div className="modal-dialog vna-layout-dialog" style={layoutPreviewStyle} onClick={(e) => e.stopPropagation()}>
              <div className="modal-body" style={{ padding: 0 }}>
                {/* Preview */}
                <div className="vna-layout-preview">
                  {imgUrl && isSprite && (
                    <button
                      type="button"
                      className="vna-remove-bg-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmLayout("removeBg");
                      }}
                      disabled={Boolean(removingBackgroundAssetId)}
                      aria-label="自動去底"
                      title={removingBackgroundAssetId && !isRemovingBackground ? "上一張還在去底" : "自動去底"}
                    >
                      {isRemovingBackground ? <Loader2 className="vna-remove-bg-spinner" size={17} /> : <Eraser size={18} strokeWidth={1.2} />}
                    </button>
                  )}
                  {imgUrl && isSprite && (
                    <div style={{
                      position: "absolute",
                      inset: 0,
                      backgroundImage: `url(${imgUrl})`,
                      backgroundSize: "contain",
                      backgroundRepeat: "no-repeat",
                      backgroundPosition: "center bottom",
                      transform: `translate(${x - 50}%, ${y - 100}%) scale(${scale / 100})`,
                      transformOrigin: "center bottom",
                    }} />
                  )}
                  {imgUrl && !isSprite && (
                    <div style={{
                      position: "absolute",
                      inset: 0,
                      backgroundImage: builtinThumb ? `url(${imgUrl}), url(${builtinThumb})` : `url(${imgUrl})`,
                      backgroundSize: "cover",
                      backgroundPosition: "center center",
                      transform: `translate(${x - 50}%, ${y - 50}%) scale(${scale / 100})`,
                    }} />
                  )}
                  {!imgUrl && (
                    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--c-icon)" }}>
                      {imgGone ? "讀不到這張圖，請重新開啟；還是沒有就重新上傳" : "載入中…"}
                    </div>
                  )}
                </div>

                {/* Sliders */}
                <div className="vna-layout-controls">
                  <div className="ui-slider-row">
                    <span className="ui-slider-label">比例</span>
                    <input type="range" className="ui-slider" min={isSprite ? 30 : 100} max={200} step="any" value={scale}
                      onChange={(e) => updateLayout({ scale: Number(e.target.value) })} />
                    <span className="ui-slider-value">{Math.round(scale)}%</span>
                  </div>
                  <div className="ui-slider-row">
                    <span className="ui-slider-label">水平</span>
                    <input type="range" className="ui-slider" min={0} max={100} step="any" value={x}
                      onChange={(e) => updateLayout({ x: Number(e.target.value) })} />
                    <span className="ui-slider-value">{Math.round(x)}%</span>
                  </div>
                  <div className="ui-slider-row">
                    <span className="ui-slider-label">垂直</span>
                    <input type="range" className="ui-slider" min={isSprite ? 50 : 0} max={100} step="any" value={y}
                      onChange={(e) => updateLayout({ y: Number(e.target.value) })} />
                    <span className="ui-slider-value">{Math.round(y)}%</span>
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button className="ui-btn ui-btn-ghost" onClick={() => setConfirmLayout("reset")}>重置</button>
                {!isSprite && (
                  <button className="ui-btn ui-btn-ghost" onClick={() => {
                    const scene = scenes.find((s) => s.id === la.id);
                    if (!scene) return;
                    setRenamingScene(scene);
                    setPendingName(scene.name);
                    setTimeout(() => nameInputRef.current?.focus(), 100);
                  }}>改名</button>
                )}
                <button className="ui-btn ui-btn-primary" onClick={() => { setEditingLayoutAsset(null); reload(); }}>完成</button>
              </div>
            </div>
          </div>
          {confirmLayout && (
            <ConfirmDialog
              title={confirmLayout === "removeBg" ? "自動去底？" : "重置版面？"}
              message={confirmLayout === "removeBg"
                ? "會直接蓋掉這張立繪，無法復原；要找回原圖得重新上傳。"
                : "縮放和位置會回到預設，調好的數值無法復原。圖片不受影響。"}
              icon={AlertCircle}
              variant="danger"
              confirmLabel={confirmLayout === "removeBg" ? "去底" : "重置"}
              overlayClassName="vna-skin !z-[100010]" // 蓋過底下的版面視窗（z-index 100000）
              onConfirm={() => {
                if (confirmLayout === "removeBg") {
                  if (imgUrl) void handleRemoveSpriteBackground(assetId, imgUrl);
                } else {
                  const fn = la.type === "scene" ? updateVnSceneLayout : updateVnSpriteLayout;
                  fn(la.id, {});
                  setEditingLayoutAsset((prev) => prev ? { ...prev, layout: {} } : null);
                }
                setConfirmLayout(null);
              }}
              onCancel={() => setConfirmLayout(null)}
            />
          )}
          </>,
          portalTarget,
        );
      })()}
    </div>
  );
}
