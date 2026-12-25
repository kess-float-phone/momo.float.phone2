"use client";

import { useRef, useCallback, useMemo, useEffect, Suspense, useState, type ComponentProps } from "react";
import { Canvas, useThree, useFrame } from "@react-three/fiber";
import { OrbitControls, TransformControls, useGLTF, PerspectiveCamera, ContactShadows, Environment, Html } from "@react-three/drei";
import { EffectComposer, Bloom, Vignette, HueSaturation, BrightnessContrast } from "@react-three/postprocessing";
import * as THREE from "three";
import { RectAreaLightUniformsLib } from "three/examples/jsm/lights/RectAreaLightUniformsLib.js";
import { clone as skeletonClone } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { SceneObject } from "./scene-store";

// 面光源需要初始化
try { RectAreaLightUniformsLib.init(); } catch {}
import type { SceneSettings } from "./SettingsModal";

const SNAP_THRESHOLD = 0.15;

/* ── 計算包圍盒（排除 hitbox 球體） ── */
function getModelBox(group: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3();
  group.updateMatrixWorld(true);
  group.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return;
    const mat = (child as THREE.Mesh).material as THREE.Material;
    if (mat && (mat as any).opacity < 0.1) return; // 跳過 hitbox
    const mesh = child as THREE.Mesh;
    mesh.geometry.computeBoundingBox();
    const meshBox = mesh.geometry.boundingBox!.clone();
    meshBox.applyMatrix4(mesh.matrixWorld);
    box.union(meshBox);
  });
  if (box.isEmpty()) box.setFromObject(group);
  return box;
}

/* ── 純包圍盒吸附（AABB 面對面對齊，不用射線） ── */
function snapAABB(
  dragGroup: THREE.Object3D,
  otherGroups: THREE.Object3D[]
): void {
  if (otherGroups.length === 0) return;

  const _boxA = getModelBox(dragGroup);

  let bestY = Infinity, applyY = 0;
  let bestX = Infinity, applyX = 0;
  let bestZ = Infinity, applyZ = 0;

  for (const other of otherGroups) {
    const _boxB = getModelBox(other);

    // XZ 重疊 → 可以做 Y 吸附（放上面/下面）
    const hasXZ =
      _boxA.max.x > _boxB.min.x && _boxA.min.x < _boxB.max.x &&
      _boxA.max.z > _boxB.min.z && _boxA.min.z < _boxB.max.z;
    if (hasXZ) {
      const dyTop = _boxB.max.y - _boxA.min.y; // A底 貼 B頂
      if (Math.abs(dyTop) < SNAP_THRESHOLD && Math.abs(dyTop) < bestY) { bestY = Math.abs(dyTop); applyY = dyTop; }
      const dyBot = _boxB.min.y - _boxA.max.y; // A頂 貼 B底
      if (Math.abs(dyBot) < SNAP_THRESHOLD && Math.abs(dyBot) < bestY) { bestY = Math.abs(dyBot); applyY = dyBot; }
    }

    // YZ 重疊 → 可以做 X 吸附（左右貼合）
    const hasYZ =
      _boxA.max.y > _boxB.min.y && _boxA.min.y < _boxB.max.y &&
      _boxA.max.z > _boxB.min.z && _boxA.min.z < _boxB.max.z;
    if (hasYZ) {
      const dxR = _boxB.min.x - _boxA.max.x;
      if (Math.abs(dxR) < SNAP_THRESHOLD && Math.abs(dxR) < bestX) { bestX = Math.abs(dxR); applyX = dxR; }
      const dxL = _boxB.max.x - _boxA.min.x;
      if (Math.abs(dxL) < SNAP_THRESHOLD && Math.abs(dxL) < bestX) { bestX = Math.abs(dxL); applyX = dxL; }
    }

    // YX 重疊 → 可以做 Z 吸附（前後貼合）
    const hasYX =
      _boxA.max.y > _boxB.min.y && _boxA.min.y < _boxB.max.y &&
      _boxA.max.x > _boxB.min.x && _boxA.min.x < _boxB.max.x;
    if (hasYX) {
      const dzF = _boxB.min.z - _boxA.max.z;
      if (Math.abs(dzF) < SNAP_THRESHOLD && Math.abs(dzF) < bestZ) { bestZ = Math.abs(dzF); applyZ = dzF; }
      const dzB = _boxB.max.z - _boxA.min.z;
      if (Math.abs(dzB) < SNAP_THRESHOLD && Math.abs(dzB) < bestZ) { bestZ = Math.abs(dzB); applyZ = dzB; }
    }
  }

  const pos = dragGroup.position;
  if (bestY < Infinity) pos.y += applyY;
  if (bestX < Infinity) pos.x += applyX;
  if (bestZ < Infinity) pos.z += applyZ;
}

/* ── 收集所有其他物體 ref ── */
const groupRefs = new Map<string, THREE.Group>();

/* ── 面光源元件（命令式建立） ── */
function AreaLight({ color, intensity, width, height }: { color: string; intensity: number; width: number; height: number }) {
  const ref = useRef<THREE.Group>(null!);

  useEffect(() => {
    if (!ref.current) return;
    // 清理舊燈
    ref.current.children.forEach((c) => {
      if ((c as any).isRectAreaLight) ref.current.remove(c);
    });
    const light = new THREE.RectAreaLight(color, intensity, width, height);
    ref.current.add(light);
    return () => { ref.current?.remove(light); light.dispose(); };
  }, [color, intensity, width, height]);

  return <group ref={ref} />;
}

/* ── 燈光場景物體 ── */
function LightSceneModel({
  obj,
  selected,
  onSelect,
  onPlace,
  placing,
  onTransformEnd,
}: {
  obj: SceneObject;
  selected: boolean;
  onSelect: () => void;
  onPlace: (point: [number, number, number]) => void;
  placing: boolean;
  onTransformEnd: (id: string, pos: [number, number, number], rot: [number, number, number], scale: [number, number, number]) => void;
}) {
  const groupRef = useRef<THREE.Group>(null!);
  const tcRef = useRef<any>(null);
  const [mounted, setMounted] = useState(false);
  const light = obj.light!;

  useEffect(() => {
    if (groupRef.current) groupRefs.set(obj.id, groupRef.current);
    setMounted(true);
    return () => { groupRefs.delete(obj.id); };
  }, [obj.id]);

  // 燈光顏色對應的球體顯示色
  const helperColor = light.color;

  return (
    <>
      <group
        ref={groupRef}
        position={obj.position}
        rotation={obj.rotation}
      >
        {/* 燈光本體 */}
        {light.type === "point" && (
          <pointLight color={light.color} intensity={light.intensity} distance={light.range} decay={2} />
        )}
        {light.type === "spot" && (
          <spotLight
            color={light.color}
            intensity={light.intensity}
            distance={light.range}
            angle={light.angle}
            penumbra={light.penumbra}
            decay={2}
          />
        )}
        {light.type === "area" && (
          <AreaLight color={light.color} intensity={light.intensity} width={light.width} height={light.height} />
        )}
        {light.type === "directional" && (
          <directionalLight color={light.color} intensity={light.intensity} />
        )}

        {/* 視覺化小球（選中用） */}
        <mesh
          onClick={(e) => {
            e.stopPropagation();
            if (placing) onPlace([e.point.x, e.point.y, e.point.z]);
            else onSelect();
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <sphereGeometry args={[0.15, 12, 8]} />
          <meshBasicMaterial color={helperColor} transparent opacity={selected ? 1 : 0.6} />
        </mesh>

        {/* 面光源視覺化矩形 */}
        {light.type === "area" && (
          <mesh>
            <planeGeometry args={[light.width, light.height]} />
            <meshBasicMaterial color={helperColor} transparent opacity={0.15} side={THREE.DoubleSide} />
          </mesh>
        )}
      </group>

      {selected && groupRef.current && (
        <TransformControls
          ref={tcRef}
          object={groupRef.current}
          space="local"
          onMouseUp={() => {
            if (!groupRef.current) return;
            const p = groupRef.current.position;
            const r = groupRef.current.rotation;
            onTransformEnd(obj.id, [p.x, p.y, p.z], [r.x, r.y, r.z], [1, 1, 1]);
          }}
        />
      )}
    </>
  );
}

/* ── 單個場景物體 ── */
function SceneModel({
  obj,
  selected,
  allObjects,
  placing,
  settings,
  onSelect,
  onPlace,
  onTransformEnd,
  onLoaded,
  characterLabel,
  onCharacterTap,
  motionEnabled,
}: {
  obj: SceneObject;
  selected: boolean;
  allObjects: SceneObject[];
  placing: boolean;
  settings: SceneSettings;
  onSelect: () => void;
  onPlace: (point: [number, number, number]) => void;
  onTransformEnd: (id: string, pos: [number, number, number], rot: [number, number, number], scale: [number, number, number]) => void;
  /** 角色化身：頭頂名牌文字 */
  characterLabel?: string;
  /** 點選名牌 → 彈角色簡介卡 */
  onCharacterTap?: () => void;
  /** 化身漫步（有動畫 + 設定開啟 + 同屏配額內） */
  motionEnabled?: boolean;
  onLoaded: (id: string) => void;
}) {
  const { scene, animations } = useGLTF(obj.modelUrl);
  // 含骨骼動畫的模型必須用 SkeletonUtils.clone（普通 clone 不會重對映骨骼引用）
  const clone = useMemo(
    () => (animations?.length ? (skeletonClone(scene) as THREE.Group) : scene.clone(true)),
    [scene, animations],
  );

  useEffect(() => {
    onLoaded(obj.id);
  }, [obj.id, onLoaded, scene]);

  useEffect(() => {
    clone.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = settings.shadows;
        child.receiveShadow = settings.shadows;
        const mat = (child as THREE.Mesh).material;
        if (mat && !Array.isArray(mat)) {
          (mat as THREE.Material).side = settings.doubleSide ? THREE.DoubleSide : THREE.FrontSide;
        }
      }
    });
  }, [clone, settings.shadows, settings.doubleSide]);
  const groupRef = useRef<THREE.Group>(null!);
  const tcRef = useRef<any>(null);

  // 計算包圍盒，用作透明點選熱區
  const hitBox = useMemo(() => {
    const box = new THREE.Box3().setFromObject(clone);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    // 至少 0.3 保證小物體也能點到
    size.x = Math.max(size.x, 0.3);
    size.y = Math.max(size.y, 0.3);
    size.z = Math.max(size.z, 0.3);
    return { size, center };
  }, [clone]);

  const [mounted, setMounted] = useState(false);
  const wanderActive = !!motionEnabled && !!animations?.length && !selected && !placing;

  // 註冊/登出 ref + 強制二次渲染讓 TransformControls 出現
  useEffect(() => {
    if (groupRef.current) groupRefs.set(obj.id, groupRef.current);
    setMounted(true);
    return () => { groupRefs.delete(obj.id); };
  }, [obj.id]);

  // 拖拽時即時吸附
  useEffect(() => {
    if (!selected || !tcRef.current || !settings.snap) return;
    const tc = tcRef.current;
    const handleChange = () => {
      if (!groupRef.current) return;
      const others: THREE.Object3D[] = [];
      for (const [id, ref] of groupRefs) {
        if (id !== obj.id) others.push(ref);
      }
      snapAABB(groupRef.current, others);
    };
    tc.addEventListener("objectChange", handleChange);
    return () => tc.removeEventListener("objectChange", handleChange);
  }, [selected, obj.id, settings.snap]);

  return (
    <>
      <group
        ref={groupRef}
        position={obj.position}
        rotation={obj.rotation}
        scale={obj.scale}
      >
        {/* 漫步是純視覺偏移；選中/關閉漫步時由 R3F 按 props 歸位 */}
        <primitive
          object={clone}
          onPointerDown={(e: any) => e.stopPropagation()}
          onClick={(e: any) => {
            e.stopPropagation();
            if (placing) {
              onPlace([e.point.x, e.point.y, e.point.z]);
            } else {
              onSelect();
            }
          }}
        />
        {wanderActive && (
          <AvatarWanderer
            group={groupRef}
            clone={clone}
            animations={animations}
            home={obj.position}
          />
        )}
        {characterLabel && (
          <Html
            center
            distanceFactor={8}
            position={[hitBox.center.x, hitBox.center.y + hitBox.size.y / 2 + 0.22, hitBox.center.z]}
            zIndexRange={[10, 0]}
          >
            <button
              type="button"
              className="wb-avatar-tag"
              onClick={(e) => { e.stopPropagation(); onCharacterTap?.(); }}
            >
              {characterLabel}
            </button>
          </Html>
        )}
      </group>
      {selected && groupRef.current && (
        <TransformControls
          ref={tcRef}
          object={groupRef.current}
          space="local"
          onMouseUp={() => {
            if (!groupRef.current) return;
            const p = groupRef.current.position;
            const r = groupRef.current.rotation;
            const sc = groupRef.current.scale;
            onTransformEnd(obj.id, [p.x, p.y, p.z], [r.x, r.y, r.z], [sc.x, sc.y, sc.z]);
          }}
        />
      )}
    </>
  );
}

/** 化身漫步控制器：家半徑內隨機選點 → 轉身 → 走過去 → 發呆，迴圈。
 *  只動 group 的視覺位置，不寫回場景資料；解除安裝時 R3F 按 props 歸位。 */
function AvatarWanderer({
  group,
  clone,
  animations,
  home,
}: {
  group: React.RefObject<THREE.Group>;
  clone: THREE.Object3D;
  animations: THREE.AnimationClip[];
  home: [number, number, number];
}) {
  const mixer = useMemo(() => new THREE.AnimationMixer(clone), [clone]);
  // 動作的啟動/停止必須成對放在 effect 裡：StrictMode 開發模式會掛載→解除安裝→
  // 再掛載，若 play 在 useMemo、stop 在 cleanup，重掛載後動作被停掉且無人
  // 重新 play——表現為化身滑步（平移但不播動畫）。
  const actionRef = useRef<THREE.AnimationAction | null>(null);
  const state = useRef({
    mode: "idle" as "idle" | "walk",
    timer: 1 + Math.random() * 2,
    target: new THREE.Vector3(home[0], home[1], home[2]),
    walkStartTime: 0,
    pivoting: false,
  });

  useEffect(() => {
    const source = animations.find((c) => /walk/i.test(c.name)) ?? animations[0];
    if (!source) return;
    // 剝離根骨骼位移軌道（root motion）：Tripo 走路動畫自帶 Root.position
    // 前進位移，每個迴圈結束會瞬移回迴圈起點；位移改由漫步控制器全權負責。
    // clone 後過濾，避免汙染 useGLTF 的共享快取。
    const clip = source.clone();
    clip.tracks = clip.tracks.filter(
      (t) => !(t.name.endsWith(".position") && /(root|hips|pelvis|armature)/i.test(t.name)),
    );
    const a = mixer.clipAction(clip);
    // 關鍵機制：動作權重 < 1 時，混合器會用「繫結時的原始姿勢」補足剩餘權重——
    // 即模型靜置的自然站姿（Tripo 綁骨用的立繪原姿態）。因此駐足 = fadeOut
    // 權重到 0（自動回到站姿），起步 = fadeIn（站姿平滑長出步態），不再需要
    // 暫停在某一幀的各種猜測。play 一次建立繫結（原始姿勢在此刻被快照）。
    a.play();
    a.setEffectiveWeight(0);

    // 取樣找一個雙腳貼地的幀作為起步相位（從近似站姿開始邁步，fadeIn 更順）
    let walkStartTime = 0;
    const feet: THREE.Object3D[] = [];
    clone.traverse((n) => { if (/foot/i.test(n.name) && feet.length < 2) feet.push(n); });
    if (feet.length === 2) {
      const fa = new THREE.Vector3();
      const fb = new THREE.Vector3();
      a.setEffectiveWeight(1);
      let best = Infinity;
      const steps = 48;
      for (let i = 0; i < steps; i++) {
        const t = (clip.duration * i) / steps;
        a.time = t;
        mixer.update(0);
        clone.updateMatrixWorld(true);
        feet[0].getWorldPosition(fa);
        feet[1].getWorldPosition(fb);
        const score = Math.max(fa.y, fb.y) + 0.3 * Math.hypot(fa.x - fb.x, fa.z - fb.z);
        if (score < best) { best = score; walkStartTime = t; }
      }
      // 取樣結束：權重歸零 + 應用一幀，骨骼回到原始站姿
      a.setEffectiveWeight(0);
      mixer.update(0);
    }
    state.current.walkStartTime = walkStartTime;
    actionRef.current = a;
    return () => {
      actionRef.current = null;
      a.stop();
      mixer.uncacheClip(clip);
    };
  }, [mixer, animations, clone]);

  const pickTarget = (st: typeof state.current) => {
    const angle = Math.random() * Math.PI * 2;
    const radius = 1.2 + Math.random() * 1.8;
    st.target.set(home[0] + Math.cos(angle) * radius, home[1], home[2] + Math.sin(angle) * radius);
  };

  useFrame((_, rawDelta) => {
    const g = group.current;
    if (!g) return;
    const delta = Math.min(rawDelta, 0.1); // 掉幀/切後臺回來防瞬移
    mixer.update(delta);
    const st = state.current;
    const a = actionRef.current;

    if (st.mode === "idle") {
      st.timer -= delta;
      if (st.timer <= 0) {
        pickTarget(st);
        st.mode = "walk";
        st.pivoting = true; // 先站著把方向轉過來再邁步
      }
      return;
    }

    // walk：朝目標轉身 + 前進
    const pos = g.position;
    const dx = st.target.x - pos.x;
    const dz = st.target.z - pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.15) {
      // 40% 機率不歇腳：直接選下一個目標繼續走（邊走邊轉），減少停頓次數
      if (Math.random() < 0.4) {
        pickTarget(st);
        return;
      }
      // 駐足：權重淡出 0.35s，骨骼自動混合回原始站姿
      if (a) a.fadeOut(0.35);
      st.mode = "idle";
      st.timer = 1.9 + Math.random() * 2.5;
      return;
    }
    const targetYaw = Math.atan2(dx, dz);
    let yawDiff = targetYaw - g.rotation.y;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    // 起步轉身：保持站姿快速把方向轉過來（像真人先轉身再走）
    if (st.pivoting) {
      const pivotTurn = 5 * delta;
      g.rotation.y += Math.max(-pivotTurn, Math.min(pivotTurn, yawDiff));
      if (Math.abs(yawDiff) < 0.45) {
        st.pivoting = false;
        if (a) {
          // 從雙腳貼地相位起步，權重淡入：站姿平滑長出步態。
          // 注意：fadeIn 是在基礎權重上乘 0→1 的係數，基礎權重必須先恢復為 1
          //（掛載時用 setEffectiveWeight(0) 壓到 0 了）；reset+play 重新啟用動作。
          a.setEffectiveWeight(1);
          a.reset();
          a.time = st.walkStartTime;
          a.timeScale = 1;
          a.fadeIn(0.25);
          a.play();
        }
      }
      return;
    }
    const maxTurn = 3.5 * delta;
    g.rotation.y += Math.max(-maxTurn, Math.min(maxTurn, yawDiff));
    // 邊轉邊走：前進速度按朝向對齊度縮放；腿速跟隨移動速度
    const align = Math.max(0, Math.cos(yawDiff));
    const speed = 0.6 * align;
    if (a) a.timeScale = 0.35 + 0.75 * align;
    pos.x += (dx / dist) * speed * delta;
    pos.z += (dz / dist) * speed * delta;
  });

  return null;
}

function ModelLoadingPlaceholder({ obj }: { obj: SceneObject }) {
  return (
    <group position={obj.position}>
      <mesh>
        <sphereGeometry args={[0.18, 24, 16]} />
        <meshBasicMaterial color="#f5c668" transparent opacity={0.72} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]}>
        <ringGeometry args={[0.32, 0.42, 36]} />
        <meshBasicMaterial color="#f5c668" transparent opacity={0.28} side={THREE.DoubleSide} />
      </mesh>
      <Html center distanceFactor={8} position={[0, 0.45, 0]}>
        <div className="wb-model-loading-label">正在載入 {obj.name}</div>
      </Html>
    </group>
  );
}

/**
 * 先把球佔位畫出一幀，再掛載真正的模型（開始載入/解析 GLB）。
 * 否則低配安卓上，模型載入會同步卡死主執行緒，佔位那一幀來不及畫出來，
 * 模型直接"啪"地出現——看不到載入過渡。延後 ~2 幀給瀏覽器一個繪製佔位的視窗。
 */
function DeferredSceneModel(props: ComponentProps<typeof SceneModel>) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setReady(true)); });
    return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
  }, []);
  if (!ready) return <ModelLoadingPlaceholder obj={props.obj} />;
  return (
    <Suspense fallback={<ModelLoadingPlaceholder obj={props.obj} />}>
      <SceneModel {...props} />
    </Suspense>
  );
}

/* ── 透明點選面（僅用於放置，不阻止射線穿透到物體） ── */
function Ground({ onClickGround }: { onClickGround: (point: [number, number, number]) => void }) {
  return (
    <mesh
      rotation={[-Math.PI / 2, 0, 0]}
      position={[0, -0.01, 0]}
      onClick={(e) => {
        // 不 stopPropagation — 讓物體的 onClick 優先
        onClickGround([e.point.x, 0, e.point.z]);
      }}
    >
      <planeGeometry args={[500, 500]} />
      <meshBasicMaterial transparent opacity={0} depthWrite={false} side={THREE.DoubleSide} />
    </mesh>
  );
}

function Controls() {
  return (
    <OrbitControls
      makeDefault
      enableDamping
      dampingFactor={0.1}
      minPolarAngle={Math.PI / 8}
      maxPolarAngle={Math.PI / 2.05}
      minDistance={3}
      maxDistance={80}
    />
  );
}

/* ── 主視口 ── */
export default function SceneViewport({
  objects,
  selectedId,
  placingModel,
  onCancelPlace,
  settings,
  onSelect,
  onPlace,
  onTransformEnd,
  onSceneMounted,
  characterNameById,
  onCharacterTap,
}: {
  objects: SceneObject[];
  selectedId: string | null;
  placingModel: { url: string; name: string } | null;
  onCancelPlace: () => void;
  settings: SceneSettings;
  onSelect: (id: string | null) => void;
  onPlace: (position: [number, number, number]) => void;
  onTransformEnd: (id: string, pos: [number, number, number], rot: [number, number, number], scale: [number, number, number]) => void;
  onSceneMounted?: () => void;
  /** 角色化身名牌：characterId → 名字 */
  characterNameById?: Map<string, string>;
  onCharacterTap?: (characterId: string) => void;
}) {
  const loadedObjectIdsRef = useRef(new Set<string>());
  const [loadingObjects, setLoadingObjects] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!onSceneMounted) return;
    const frame = window.requestAnimationFrame(onSceneMounted);
    return () => window.cancelAnimationFrame(frame);
  }, [onSceneMounted]);

  useEffect(() => {
    const liveIds = new Set(objects.map((obj) => obj.id));
    for (const id of Array.from(loadedObjectIdsRef.current)) {
      if (!liveIds.has(id)) loadedObjectIdsRef.current.delete(id);
    }
    setLoadingObjects((prev) => {
      let changed = false;
      const next: Record<string, string> = {};
      for (const obj of objects) {
        if (obj.light || loadedObjectIdsRef.current.has(obj.id)) continue;
        next[obj.id] = obj.name;
        if (prev[obj.id] !== obj.name) changed = true;
      }
      if (Object.keys(prev).length !== Object.keys(next).length) changed = true;
      return changed ? next : prev;
    });
  }, [objects]);

  const handleModelLoaded = useCallback((id: string) => {
    loadedObjectIdsRef.current.add(id);
    setLoadingObjects((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const handleClickGround = useCallback(
    (point: [number, number, number]) => {
      if (placingModel) {
        onPlace(point);
      } else {
        onSelect(null);
      }
    },
    [placingModel, onPlace, onSelect]
  );

  const loadingModelNames = Object.values(loadingObjects);

  return (
    <div className="wb-viewport" style={{
      cursor: placingModel ? "crosshair" : "default",
      background: settings.theme,
    }}>
      <Canvas
        // 限制畫素比：高分屏手機預設 DPR=3 → 幀緩衝 9 倍畫素，弱機視訊記憶體頂爆閃退。
        // 鉗到 1.5 後約 1/4 負載，3D 畫面僅略軟，是防閃退最關鍵的一刀（對所有裝置生效）。
        dpr={[1, 1.5]}
        gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.2, alpha: true }}
        shadows={settings.shadows}
        onPointerMissed={() => onSelect(null)}
      >
        <PerspectiveCamera makeDefault fov={40} position={[8, 6, 8]} />
        <Controls />

        {/* ── 燈光（受全域亮度/色溫影響） ── */}
        <ambientLight
          intensity={0.4 * settings.globalBrightness}
          color={new THREE.Color().lerpColors(
            new THREE.Color("#ccdaff"), new THREE.Color("#ffcc88"),
            (settings.globalWarmth + 1) / 2
          )}
        />
        <hemisphereLight args={[
          new THREE.Color().lerpColors(
            new THREE.Color("#aabbff"), new THREE.Color("#ffd5aa"),
            (settings.globalWarmth + 1) / 2
          ),
          "#665544",
          0.3 * settings.globalBrightness
        ]} />
        <directionalLight
          position={[5, 8, 5]}
          intensity={2.0 * settings.globalBrightness}
          color={new THREE.Color().lerpColors(
            new THREE.Color("#cce0ff"), new THREE.Color("#ffe0aa"),
            (settings.globalWarmth + 1) / 2
          )}
          castShadow={settings.shadows}
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-far={50}
          shadow-camera-left={-20}
          shadow-camera-right={20}
          shadow-camera-top={20}
          shadow-camera-bottom={-20}
          shadow-bias={-0.0003}
        />
        <directionalLight position={[-4, 4, 2]} intensity={0.5 * settings.globalBrightness} color="#eee8e0" />

        {/* HDRI 僅用於 PBR 反射 */}
        {settings.hdri && (
          <Suspense fallback={null}>
            <Environment files="/hdri/park.hdr" />
          </Suspense>
        )}

        {/* ── 地面 ── */}
        <Ground onClickGround={handleClickGround} />

        {/* 後處理 */}
        {settings.bloom && (
          <EffectComposer enableNormalPass={false}>
            <Bloom luminanceThreshold={0.8} intensity={0.2} mipmapBlur />
          </EffectComposer>
        )}

        {(() => {
          // 效能配額：同屏最多 3 個化身漫步，其餘保持手辦狀態
          const motionQuota = new Set(
            objects.filter((o) => o.characterId && !o.light).slice(0, 3).map((o) => o.id)
          );
          return objects.map((obj) => (
          obj.light ? (
            <LightSceneModel
              key={obj.id}
              obj={obj}
              selected={obj.id === selectedId}
              placing={!!placingModel}
              onSelect={() => onSelect(obj.id)}
              onPlace={handleClickGround}
              onTransformEnd={onTransformEnd}
            />
          ) : (
            <DeferredSceneModel
              key={obj.id}
              obj={obj}
              selected={obj.id === selectedId}
              allObjects={objects}
              placing={!!placingModel}
              settings={settings}
              onSelect={() => onSelect(obj.id)}
              onPlace={handleClickGround}
              onTransformEnd={onTransformEnd}
              onLoaded={handleModelLoaded}
              characterLabel={obj.characterId ? (characterNameById?.get(obj.characterId) ?? "未知角色") : undefined}
              onCharacterTap={obj.characterId ? () => onCharacterTap?.(obj.characterId!) : undefined}
              motionEnabled={settings.avatarMotion !== false && motionQuota.has(obj.id)}
            />
          )
        ));
        })()}
      </Canvas>

      {placingModel && (
        <div className="wb-placing-hint">
          <span>點地面放置「{placingModel.name}」</span>
          <button type="button" onClick={onCancelPlace}>取消</button>
        </div>
      )}
      {loadingModelNames.length > 0 && (
        <div className="wb-model-loading-toast" role="status" aria-live="polite">
          <span className="wb-thumb-loading" aria-hidden="true" />
          <span>
            正在載入「{loadingModelNames[0]}」
            {loadingModelNames.length > 1 ? ` 等 ${loadingModelNames.length} 個模型` : ""}
          </span>
        </div>
      )}
    </div>
  );
}
