"use client";

import { firstChar } from "@/lib/first-char";
import { useState, useCallback, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import ModelPalette from "./ModelPalette";
import PropertyPanel from "./PropertyPanel";
import GenerateModal from "./GenerateModal";
import ImportModal from "./ImportModal";
import * as THREE from "three";
import { type SceneObject, createSceneObject, PRESET_MODELS } from "./scene-store";
import { getAllModels, type UserModel } from "./model-db";
import SettingsModal, { useSceneSettings, isLightTheme } from "./SettingsModal";
import SceneSaveLoadModal from "./SceneSaveLoadModal";
import { hydrateKvDb } from "@/lib/kv-db";
import { loadCharacters, reloadCharacters } from "@/lib/character-storage";
import { useVisibleCharacters } from "@/components/ui/use-character-view";
import type { Character } from "@/lib/character-types";
import { APP_PLAIN_DESCRIPTIONS } from "@/lib/desktop-config";
import { isIOSStandaloneWebApp, readSafeAreaInsets } from "@/lib/ios-standalone";

/** 場景內容的指紋：移過去又復原回來，不算有改 */
const sceneMark = (objects: SceneObject[]) => JSON.stringify(objects.map(({ modelUrl, position, rotation, scale, characterId, light }) => [modelUrl, position, rotation, scale, characterId ?? "", light ?? null]));

/** 回到 Float。主畫面 App 裡 window.close() 常常沒反應，關不掉就直接開首頁。 */
function returnToFloat(): void {
  try {
    if (window.opener && !window.opener.closed) window.opener.focus();
  } catch { /* 原本的視窗已經不在 */ }
  window.close();
  window.setTimeout(() => { if (!window.closed) window.location.replace("/"); }, 250);
}

/** 游標在打字的欄位裡：按鍵是編輯文字用的，不當場景快捷鍵（滑桿、勾選框不算） */
function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLInputElement | null;
  if (!el?.tagName) return false;
  if (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  return el.tagName === "INPUT" && !["range", "checkbox", "radio", "button", "color", "file", "submit"].includes(el.type);
}

const SceneViewport = dynamic(() => import("./SceneViewport"), { ssr: false });

export default function WorldBuilder() {
  const [objects, setObjects] = useState<SceneObject[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [placingModel, setPlacingModel] = useState<{ url: string; name: string; characterId?: string } | null>(null);
  const [showGenerate, setShowGenerate] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showSave, setShowSave] = useState(false);
  const [showLoad, setShowLoad] = useState(false);
  const { settings, update: updateSettings, reload: reloadSettings } = useSceneSettings();
  const [userModels, setUserModels] = useState<UserModel[]>([]);
  // 角色庫（獨立視窗頁面需先水合 kv 才能讀到）
  const [characters, setCharacters] = useState<Character[]>([]);
  const pickable = useVisibleCharacters("worldbuilder", characters);
  // 點選化身名牌彈出的角色簡介卡
  const [avatarCardId, setAvatarCardId] = useState<string | null>(null);
  const [showInitialBoot, setShowInitialBoot] = useState(true);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const leaveAfterSave = useRef(false);
  /** 已經放下去的那次選擇：同一次只放一個 */
  const placedChoice = useRef<object | null>(null);
  const savedMark = useRef(sceneMark([]));
  const history = useRef<SceneObject[][]>([]);
  const future = useRef<SceneObject[][]>([]);

  const selected = objects.find((o) => o.id === selectedId) ?? null;
  // 燈光沒有模型檔案，匯出一定失敗
  const selectedHasFile = !!selected && !selected.modelUrl.startsWith("light://");

  // 載入使用者模型
  const loadUserModels = useCallback(async () => {
    try {
      const models = await getAllModels();
      setUserModels(models);
    } catch (error) {
      console.warn("Failed to load world builder models", error);
      setUserModels([]);
    }
  }, []);

  useEffect(() => {
    loadUserModels();
  }, [loadUserModels]);

  useEffect(() => {
    let cancelled = false;
    hydrateKvDb()
      .catch(() => undefined)
      .then(() => {
        if (cancelled) return;
        reloadSettings?.(); // 偏好也要等 kv 讀完才拿得到
        setCharacters(loadCharacters());
      });
    return () => { cancelled = true; };
  }, [reloadSettings]);

  // 角色可能已在 Float 那邊刪掉：先重讀再開簡介卡
  const openAvatarCard = useCallback((id: string) => {
    void reloadCharacters().then(setCharacters).catch(() => {}).then(() => setAvatarCardId(id));
  }, []);

  const hideInitialBoot = useCallback(() => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => setShowInitialBoot(false));
    });
  }, []);

  const handleBack = useCallback(() => {
    if (sceneMark(objects) === savedMark.current) returnToFloat();
    else setConfirmLeave(true);
  }, [objects]);

  // env() 回 0、但畫面其實畫到狀態列底下時的保底：只在 iPhone 主畫面 App 直向、視窗跟螢幕一樣高才補
  const layoutRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isIOSStandaloneWebApp()) return;
    const measure = () => {
      const underStatusBar = window.innerHeight > window.innerWidth && window.innerHeight >= window.screen.height - 2;
      layoutRef.current?.style.setProperty("--wb-top-fallback", underStatusBar && window.screen.height >= 780 && readSafeAreaInsets().top === 0 ? "59px" : "0px");
    };
    measure();
    const timers = [300, 1200, 3000].map(delay => window.setTimeout(measure, delay));
    window.addEventListener("resize", measure);
    return () => { timers.forEach(timer => window.clearTimeout(timer)); window.removeEventListener("resize", measure); };
  }, []);

  // 所有分類（預設 + 使用者）
  const allCategories = [
    ...new Set([
      ...PRESET_MODELS.map((m) => m.category),
      ...userModels.map((m) => m.category),
    ]),
  ];

  // 每次 objects 變更前存快照
  const pushHistory = useCallback(() => {
    history.current.push(objects.map((o) => ({ ...o })));
    if (history.current.length > 50) history.current.shift();
    future.current = [];
  }, [objects]);

  const handleUndo = useCallback(() => {
    const prev = history.current.pop();
    if (prev) {
      future.current.push(objects.map((o) => ({ ...o })));
      setObjects(prev);
      setSelectedId(null);
    }
  }, [objects]);

  const handleRedo = useCallback(() => {
    const next = future.current.pop();
    if (next) {
      history.current.push(objects.map((o) => ({ ...o })));
      setObjects(next);
      setSelectedId(null);
    }
  }, [objects]);

  const handlePalettePlace = useCallback((url: string, name: string, characterId?: string) => {
    setPlacingModel({ url, name, characterId });
    setSelectedId(null);
  }, []);

  const handlePlace = useCallback(
    (position: [number, number, number]) => {
      if (!placingModel || placedChoice.current === placingModel) return;
      placedChoice.current = placingModel;
      const obj = createSceneObject(placingModel.url, placingModel.name, position, placingModel.characterId);
      pushHistory();
      setObjects((prev) => [...prev, obj]);
      setSelectedId(obj.id);
      setPlacingModel(null);
    },
    [placingModel, pushHistory]
  );

  const handleTransformEnd = useCallback(
    (id: string, pos: [number, number, number], rot: [number, number, number], scale: [number, number, number]) => {
      pushHistory();
      setObjects((prev) =>
        prev.map((o) => (o.id === id ? { ...o, position: pos, rotation: rot, scale } : o))
      );
    },
    [pushHistory]
  );

  const handleUpdate = useCallback((id: string, changes: Partial<SceneObject>) => {
    pushHistory();
    setObjects((prev) => prev.map((o) => (o.id === id ? { ...o, ...changes } : o)));
  }, [pushHistory]);

  const handleDelete = useCallback(
    (id: string) => {
      pushHistory();
      setObjects((prev) => prev.filter((o) => o.id !== id));
      if (selectedId === id) setSelectedId(null);
    },
    [selectedId, pushHistory]
  );

  const handleArray = useCallback(
    (id: string, axis: 0 | 1 | 2, count: number, spacing: number) => {
      const source = objects.find((o) => o.id === id);
      if (!source || spacing === 0) return;
      pushHistory();

      const localDir = new THREE.Vector3(
        axis === 0 ? 1 : 0,
        axis === 1 ? 1 : 0,
        axis === 2 ? 1 : 0
      );
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...source.rotation));
      localDir.applyQuaternion(q);

      const newObjs: SceneObject[] = [];
      for (let i = 1; i < count; i++) {
        const offset = localDir.clone().multiplyScalar(spacing * i);
        const pos: [number, number, number] = [
          source.position[0] + offset.x,
          source.position[1] + offset.y,
          source.position[2] + offset.z,
        ];
        const obj = createSceneObject(source.modelUrl, source.name, pos, source.characterId);
        obj.rotation = [...source.rotation];
        obj.scale = [...source.scale];
        if (source.light) obj.light = { ...source.light };
        newObjs.push(obj);
      }
      setObjects((prev) => [...prev, ...newObjs]);
    },
    [objects, pushHistory]
  );

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      if (e.key === "Escape") setPlacingModel(null);
      if (e.key === "Delete" && selectedId) handleDelete(selectedId);
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "z") { e.preventDefault(); handleRedo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key === "z") { e.preventDefault(); handleUndo(); }
      if ((e.ctrlKey || e.metaKey) && e.key === "y") { e.preventDefault(); handleRedo(); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectedId, handleDelete, handleUndo, handleRedo]);

  return (
    <div ref={layoutRef} className={`wb-layout ${isLightTheme(settings.theme) ? "wb-light" : ""} ${showInitialBoot ? "wb-layout--booting" : ""}`}>
      <div className="wb-topbar">
          <button className="wb-topbar-btn" onClick={handleBack}>
            返回
          </button>
          <button className="wb-topbar-btn" onClick={handleUndo} disabled={history.current.length === 0}>
            撤銷
          </button>
          <button className="wb-topbar-btn" onClick={handleRedo} disabled={future.current.length === 0}>
            重做
          </button>
          <button className="wb-topbar-btn" onClick={() => setShowImport(true)}>
            匯入模型
          </button>
          <button
            className="wb-topbar-btn"
            disabled={!selected || !selectedHasFile}
            onClick={async () => {
              if (!selected) return;
              try {
                let blob: Blob;
                if (selected.modelUrl.startsWith("blob:")) {
                  const res = await fetch(selected.modelUrl);
                  blob = await res.blob();
                } else {
                  const res = await fetch(selected.modelUrl);
                  blob = await res.blob();
                }
                const { downloadFile } = await import("@/lib/download-utils");
                await downloadFile(blob, `${selected.name}.glb`);
              } catch (e: any) {
                alert(e instanceof TypeError ? "匯出失敗：模型檔案讀不到，先看網路再試一次" : "匯出失敗：" + e.message);
              }
            }}
          >
            {selected && !selectedHasFile ? "燈光不能匯出" : "匯出模型"}
          </button>
          <button className="wb-topbar-btn" onClick={() => setShowGenerate(true)}>
            生成模型
          </button>
          <button className="wb-topbar-btn" onClick={() => { leaveAfterSave.current = false; setShowSave(true); }}>
            儲存場景
          </button>
          <button className="wb-topbar-btn" onClick={() => setShowLoad(true)}>
            載入場景
          </button>
          <button className="wb-topbar-btn" onClick={() => setShowSettings(true)}>
            偏好設定
          </button>
      </div>

      <SceneViewport
        objects={objects}
        selectedId={selectedId}
        placingModel={placingModel}
        onCancelPlace={() => setPlacingModel(null)}
        settings={settings}
        onSelect={setSelectedId}
        onPlace={handlePlace}
        onTransformEnd={handleTransformEnd}
        onSceneMounted={hideInitialBoot}
        characterNameById={new Map(characters.map((c) => [c.id, c.name || "未命名"]))}
        onCharacterTap={openAvatarCard}
      />

      {showInitialBoot && (
        <div className="wb-initial-boot" role="status" aria-live="polite">
          <div className="wb-initial-center">
            <div className="wb-initial-mark" aria-hidden="true">
              <span />
            </div>
            <div className="wb-initial-copy">
              <span>{APP_PLAIN_DESCRIPTIONS.worldbuilder}</span>
              <h1>正在搭建築境</h1>
              <p>場景出現後會自動進入。</p>
            </div>
            <button className="wb-initial-back" type="button" onClick={returnToFloat}>
              返回小手機
            </button>
          </div>
        </div>
      )}

      <div className="wb-bottom-bar">
        <ModelPalette userModels={userModels} onPlace={handlePalettePlace} />
      </div>

      <PropertyPanel
        selected={selected}
        onUpdate={handleUpdate}
        onDelete={handleDelete}
        onArray={handleArray}
      />

      <GenerateModal
        open={showGenerate}
        categories={allCategories}
        characters={pickable}
        onShowCharacters={pickable.length === 0 && characters.length > 0 ? () => {
          // 這頁是另開的：請原本的 Float 打開那一頁，再照平常的方式離開
          try { window.opener?.dispatchEvent(new window.opener.CustomEvent("mascot-navigate", { detail: { app: "settings", mode: "characterView" } })); } catch { /* 原本的視窗已經不在 */ }
          setShowGenerate(false);
          handleBack();
        } : undefined}
        onClose={() => setShowGenerate(false)}
        onModelAdded={loadUserModels}
      />

      <ImportModal
        open={showImport}
        categories={allCategories}
        onClose={() => setShowImport(false)}
        onModelAdded={loadUserModels}
      />

      <SettingsModal
        open={showSettings}
        settings={settings}
        onUpdate={updateSettings}
        onClose={() => setShowSettings(false)}
      />

      <SceneSaveLoadModal
        open={showSave}
        mode="save"
        currentObjects={objects}
        onLoad={() => {}}
        onSaved={(stillOpen) => {
          savedMark.current = sceneMark(objects);
          if (stillOpen !== false && leaveAfterSave.current) returnToFloat();
        }}
        onClose={() => { leaveAfterSave.current = false; setShowSave(false); }}
      />

      {confirmLeave && (
        <div className="wb-modal-overlay" onClick={() => setConfirmLeave(false)}>
          <div className="wb-modal" role="alertdialog" aria-label="場景還沒儲存" onClick={(e) => e.stopPropagation()}>
            <div className="wb-modal-header"><span>場景還沒儲存</span></div>
            <p className="wb-modal-hint" style={{ color: "rgba(255, 255, 255, 0.72)" }}>現在離開，剛才擺的東西會不見。</p>
            <div className="wb-modal-section" style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 14 }}>
              <button className="wb-modal-btn wb-modal-primary" onClick={() => { leaveAfterSave.current = true; setConfirmLeave(false); setShowSave(true); }}>儲存後離開</button>
              <button className="wb-modal-btn" onClick={returnToFloat}>不儲存，離開</button>
              <button className="wb-modal-btn" onClick={() => setConfirmLeave(false)}>留下</button>
            </div>
          </div>
        </div>
      )}

      {avatarCardId && (() => {
        const card = characters.find((c) => c.id === avatarCardId);
        return (
          <div className="wb-avatar-card-overlay" onClick={() => setAvatarCardId(null)}>
            <div className="wb-avatar-card" onClick={(e) => e.stopPropagation()}>
              <div className="wb-avatar-card-photo">
                {card?.avatar
                  ? <img src={card.avatar} alt="" />
                  : <span>{firstChar(card?.name || "?")}</span>}
              </div>
              <div className="wb-avatar-card-name">{card?.name || "未知角色"}</div>
              <p className="wb-avatar-card-brief">
                {card ? (card.briefPersona?.trim() || card.personality?.trim() || "還沒有簡介，可在角色檔案裡生成簡量人設。") : "該角色檔案已不存在。"}
              </p>
              <button className="wb-topbar-btn" onClick={() => setAvatarCardId(null)}>關閉</button>
            </div>
          </div>
        );
      })()}

      <SceneSaveLoadModal
        open={showLoad}
        mode="load"
        currentObjects={objects}
        onLoad={(objs) => {
          pushHistory();
          setObjects(objs);
          savedMark.current = sceneMark(objs);
          setSelectedId(null);
          setPlacingModel(null);
        }}
        onClose={() => setShowLoad(false)}
      />
    </div>
  );
}
