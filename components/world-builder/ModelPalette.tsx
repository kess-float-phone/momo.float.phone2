"use client";

import { useState, useEffect } from "react";
import { PRESET_MODELS } from "./scene-store";
import { getThumbnail } from "./thumbnail-generator";
import type { UserModel } from "./model-db";

interface ModelItem {
  url: string;
  name: string;
  category: string;
  characterId?: string;
}

// 預設 .glb 用預生成的靜態縮圖（scripts/gen-model-thumbnails.mjs，命名規則需與指令碼一致）。
// 開啟素材庫只下這些幾 KB 的小圖，完整模型僅在「放置」時才載入——避免"開庫即下全部模型"。
const isPresetGlb = (url: string) => url.startsWith("/models/");
const presetThumbUrl = (url: string) =>
  "/models/_thumbs/" +
  url.replace(/^\/models\//, "").replace(/\.glb$/i, "").replace(/\//g, "__") +
  ".webp";

interface Props {
  userModels: UserModel[];
  onPlace: (modelUrl: string, name: string, characterId?: string) => void;
}

export default function ModelPalette({ userModels, onPlace }: Props) {
  // null = 全部；不用字串代表，免得和同名的自訂分類混在一起
  const [category, setCategory] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Map<string, string>>(new Map());

  // 僅為燈光/基礎塊這類無 .glb 的預設動態生成縮圖（程式生成的小球小方塊，不走網路）；
  // .glb 預設走靜態 webp，不在此載入模型。
  useEffect(() => {
    PRESET_MODELS.filter((m) => !isPresetGlb(m.url)).forEach(async (m) => {
      try {
        const url = await getThumbnail(m.url);
        setThumbs((prev) => new Map(prev).set(m.url, url));
      } catch {}
    });
  }, []);

  // 生成使用者模型縮圖
  useEffect(() => {
    userModels.forEach(async (m) => {
      const key = m.blobUrl || m.id;
      if (thumbs.has(key)) return;
      try {
        const url = await getThumbnail(key);
        setThumbs((prev) => new Map(prev).set(key, url));
      } catch {}
    });
  }, [userModels]);

  // 合併預設 + 使用者模型
  const allModels: ModelItem[] = [
    ...PRESET_MODELS.map((m) => ({ url: m.url, name: m.name, category: m.category })),
    ...userModels.map((m) => ({ url: m.blobUrl || m.id, name: m.name, category: m.category, characterId: m.characterId })),
  ];

  // 收集所有分類
  const allCategories = [...new Set(allModels.map((m) => m.category))];

  const filtered = category === null
    ? allModels
    : allModels.filter((m) => m.category === category);

  return (
    <div className="wb-palette">
      <div className="wb-categories">
        {[null, ...allCategories].map((c) => (
          <button
            key={c === null ? "all" : `c:${c}`}
            className={category === c ? "active" : ""}
            onClick={() => setCategory(c)}
          >
            {c ?? "全部"}
          </button>
        ))}
      </div>
      <div className="wb-model-list">
        {filtered.map((m, i) => (
          <button
            key={m.url + i}
            className="wb-model-item"
            onClick={() => onPlace(m.url, m.name, m.characterId)}
          >
            <div className="wb-model-thumb">
              {isPresetGlb(m.url) ? (
                <img src={presetThumbUrl(m.url)} alt={m.name} loading="lazy" />
              ) : thumbs.has(m.url) ? (
                <img src={thumbs.get(m.url)} alt={m.name} />
              ) : (
                <span className="wb-thumb-loading" />
              )}
            </div>
            <span className="wb-model-name">{m.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
