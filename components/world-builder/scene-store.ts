/**
 * 築境 — 場景狀態管理
 * 純 React state，不引入額外狀態庫
 */
import * as THREE from "three";
import { GLTFLoader } from "three-stdlib";

export interface SceneObject {
  id: string;
  modelUrl: string;
  name: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  light?: LightData;
  /** 角色化身：繫結的角色 id（頭頂名牌 + 點選簡介卡） */
  characterId?: string;
}

export type LightType = "point" | "spot" | "area" | "directional";

export interface LightData {
  type: LightType;
  color: string;
  intensity: number;
  range: number;       // 點光源/射燈 照射範圍
  angle: number;       // 射燈 錐角 (弧度)
  penumbra: number;    // 射燈 邊緣柔和度 0-1
  width: number;       // 面光源 寬
  height: number;      // 面光源 高
}

export function createDefaultLight(type: LightType): LightData {
  return {
    type,
    color: type === "point" ? "#ffcc66" : "#ffffff",
    intensity: type === "area" ? 5 : type === "directional" ? 1.5 : 10,
    range: 15,
    angle: Math.PI / 6,
    penumbra: 0.5,
    width: 2,
    height: 2,
  };
}

export interface PresetModel {
  name: string;
  url: string;
  category: "結構" | "傢俱" | "裝飾" | "道具" | "地形" | "燈光";
}

export const PRESET_MODELS: PresetModel[] = [
  // 地形（待補充精緻模型）
  // 結構
  { name: "紅磚牆", url: "/models/tavern/lowpoly/紅磚牆面板glb.glb", category: "結構" },
  { name: "木地板", url: "/models/tavern/lowpoly/木地板面板第二版.glb", category: "結構" },
  { name: "木牆板", url: "/models/tavern/lowpoly/單塊木牆板.glb", category: "結構" },
  { name: "木質橫梁", url: "/models/tavern/lowpoly/木質橫梁.glb", category: "結構" },
  { name: "木質護牆板", url: "/models/tavern/lowpoly/木質護牆板.glb", category: "結構" },
  { name: "磚柱", url: "/models/tavern/lowpoly/磚柱.glb", category: "結構" },
  { name: "拱形磚門框", url: "/models/tavern/lowpoly/拱形磚門框.glb", category: "結構" },
  { name: "木門板", url: "/models/tavern/lowpoly/古典木質門板.glb", category: "結構" },
  // 傢俱
  { name: "圓桌", url: "/models/tavern/lowpoly/圓形桌子.glb", category: "傢俱" },
  { name: "吧檯櫃檯", url: "/models/tavern/lowpoly/木製吧檯櫃檯.glb", category: "傢俱" },
  { name: "酒館椅子", url: "/models/tavern/lowpoly/木製酒館椅子.glb", category: "傢俱" },
  { name: "吧檯椅", url: "/models/tavern/lowpoly/吧檯椅.glb", category: "傢俱" },
  { name: "方椅子", url: "/models/tavern/lowpoly/帶椅背方椅子.glb", category: "傢俱" },
  { name: "豎式鋼琴", url: "/models/tavern/lowpoly/豎式鋼琴.glb", category: "傢俱" },
  { name: "壁爐", url: "/models/tavern/lowpoly/壁爐.glb", category: "傢俱" },
  { name: "酒瓶陳列架", url: "/models/tavern/lowpoly/酒瓶陳列架.glb", category: "傢俱" },
  // 裝飾
  { name: "吊燈", url: "/models/tavern/lowpoly/工業風吊燈.glb", category: "裝飾" },
  { name: "蠟燭燈", url: "/models/tavern/lowpoly/立式蠟燭燈.glb", category: "裝飾" },
  { name: "招牌木板", url: "/models/tavern/lowpoly/酒館招牌木板.glb", category: "裝飾" },
  { name: "裝飾邊框", url: "/models/tavern/lowpoly/裝飾木質邊框.glb", category: "裝飾" },
  { name: "裝飾面板", url: "/models/tavern/lowpoly/木質復古裝飾面板.glb", category: "裝飾" },
  { name: "酒桶", url: "/models/tavern/lowpoly/重疊的酒桶.glb", category: "裝飾" },
  // 道具
  { name: "左輪手槍", url: "/models/tavern/lowpoly/左輪手槍.glb", category: "道具" },
  { name: "威士忌酒瓶", url: "/models/tavern/lowpoly/威士忌酒瓶.glb", category: "道具" },
  { name: "撲克牌", url: "/models/tavern/lowpoly/撲克牌.glb", category: "道具" },
  // 現代結構件
  { name: "護牆板", url: "/models/modern/木質護牆板.glb", category: "結構" },
  // 燈光
  { name: "暖黃燈泡", url: "light://point-warm", category: "燈光" },
  { name: "冷白燈泡", url: "light://point-cool", category: "燈光" },
  { name: "聚光燈", url: "light://spot", category: "燈光" },
  { name: "方向光", url: "light://directional", category: "燈光" },
];

// 模型包圍盒快取
const boxCache = new Map<string, THREE.Vector3>();

export async function getModelSize(url: string): Promise<[number, number, number]> {
  if (url.startsWith("primitive://") || url.startsWith("light://")) {
    return [1, 1, 1];
  }
  if (boxCache.has(url)) {
    const s = boxCache.get(url)!;
    return [s.x, s.y, s.z];
  }
  const loader = new GLTFLoader();
  const gltf: any = await new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
  const box = new THREE.Box3().setFromObject(gltf.scene);
  const size = box.getSize(new THREE.Vector3());
  boxCache.set(url, size);
  // 清理
  gltf.scene.traverse((child: any) => {
    child.geometry?.dispose();
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    mats.forEach((m: any) => m?.dispose?.());
  });
  return [size.x, size.y, size.z];
}

let _idCounter = 0;
export function createSceneObject(modelUrl: string, name: string, position?: [number, number, number], characterId?: string): SceneObject {
  const obj: SceneObject = {
    id: `obj_${++_idCounter}_${Date.now()}`,
    modelUrl,
    name,
    position: position ?? [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    ...(characterId ? { characterId } : {}),
  };

  // 燈光物件自動附帶燈光資料
  if (modelUrl.startsWith("light://")) {
    const map: Record<string, LightType> = {
      "light://point-warm": "point",
      "light://point-cool": "point",
      "light://spot": "spot",
      "light://area": "area",
      "light://directional": "directional",
    };
    const type = map[modelUrl] || "point";
    const light = createDefaultLight(type);
    if (modelUrl === "light://point-cool") light.color = "#ffffff";
    obj.light = light;
  }

  return obj;
}
