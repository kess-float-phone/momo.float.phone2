/**
 * 築境 — 場景存檔 IndexedDB 儲存
 * 儲存時自動嵌入使用者匯入模型的 blob 資料
 */

import { resolveModelUrl } from "./legacy-model-urls";
import type { SceneObject } from "./scene-store";
import { getModelBlob } from "./model-db";

const DB_NAME = "world-builder-scenes";
const STORE_NAME = "scenes";

export interface SavedScene {
  id: string;
  name: string;
  objects: SceneObject[];
  /** 使用者模型 blob 資料，key = 原始 modelUrl */
  blobs: Record<string, Blob>;
  createdAt: number;
  updatedAt: number;
  /** 這份內容是哪一次儲存寫的（按下儲存的先後）；舊存檔沒有 */
  rev?: number;
}

let lastRev = 0;

/** 給使用者看的儲存失敗原因；畫面用 name 認 */
function saveError(message: string): Error {
  const error = new Error(message);
  error.name = "SceneSaveError";
  return error;
}

function ensureStore(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(STORE_NAME)) {
    db.createObjectStore(STORE_NAME, { keyPath: "id" });
  }
}

function openDBVersion(version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = version ? indexedDB.open(DB_NAME, version) : indexedDB.open(DB_NAME);
    req.onupgradeneeded = () => {
      ensureStore(req.result);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(req.error);
  });
}

async function openDB(): Promise<IDBDatabase> {
  const db = await openDBVersion();
  if (db.objectStoreNames.contains(STORE_NAME)) return db;

  const repairVersion = db.version + 1;
  db.close();
  return openDBVersion(repairVersion);
}

export async function saveScene(name: string, objects: SceneObject[], existingId?: string): Promise<string> {
  const rev = (lastRev = Math.max(Date.now(), lastRev + 1));
  const db = await openDB();
  const id = existingId || `scene_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  // 覆蓋前先記下目前的版本，寫入時比對
  const base = existingId ? await getScene(id) : null;
  if (existingId && !base) throw saveError("儲存失敗：這個存檔已經被刪掉了");

  // 收集使用者模型的 blob 資料（同一個網址只讀一次）；有任何一個讀不到就整次不寫
  const blobs: Record<string, Blob> = {};
  for (const obj of objects) {
    if (!obj.modelUrl.startsWith("blob:") || blobs[obj.modelUrl]) continue;
    try {
      const res = await fetch(obj.modelUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      blobs[obj.modelUrl] = await res.blob();
    } catch {
      throw saveError(`儲存失敗：「${obj.name}」的模型檔讀不到，原本的存檔沒有變動。刪掉這個物件就能存`);
    }
  }

  const now = Date.now();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    let conflict: Error | null = null;
    const req = store.get(id);
    req.onsuccess = () => {
      const current = req.result as SavedScene | undefined;
      // 讀附件的期間被刪掉，或比我晚按的儲存已經寫進去：舊的晚到不准蓋
      if (base && (!current || (current.rev !== base.rev && !(Number(current.rev) < rev)))) {
        conflict = saveError(current ? "儲存失敗：這個存檔剛剛已經更新過，請再試一次" : "儲存失敗：這個存檔已經被刪掉了");
        return;
      }
      const record: SavedScene = { id, name, objects, blobs, createdAt: current?.createdAt || now, updatedAt: now, rev };
      store.put(record);
    };
    tx.oncomplete = () => (conflict ? reject(conflict) : resolve(id));
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("寫入中止"));
  });
}

/** 載入場景，恢復 blob URL */
export async function loadScene(id: string): Promise<{ objects: SceneObject[]; name: string } | null> {
  const scene = await getScene(id);
  if (!scene) return null;

  // 重建 blob URL 對映
  const urlMap = new Map<string, string>();
  for (const [oldUrl, blob] of Object.entries(scene.blobs || {})) {
    urlMap.set(oldUrl, URL.createObjectURL(blob));
  }

  // 替換物件中的舊 blob URL
  const objects = scene.objects.map((obj) => {
    if (urlMap.has(obj.modelUrl)) {
      return { ...obj, modelUrl: urlMap.get(obj.modelUrl)! };
    }
    return { ...obj, modelUrl: resolveModelUrl(obj.modelUrl) };
  });

  return { objects, name: scene.name };
}

export async function getScene(id: string): Promise<SavedScene | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllScenes(): Promise<SavedScene[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result as SavedScene[]);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteScene(id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("寫入中止"));
  });
}
