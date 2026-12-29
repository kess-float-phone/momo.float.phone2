"use client";

import type { CSSProperties } from "react";
import { useRef, useCallback, useState, useEffect } from "react";
import * as THREE from "three";
import { Trash2 } from "lucide-react";
import type { SceneObject, LightData } from "./scene-store";
import { getModelSize } from "./scene-store";

interface Props {
  selected: SceneObject | null;
  onUpdate: (id: string, changes: Partial<SceneObject>) => void;
  onDelete: (id: string) => void;
  onArray: (id: string, axis: 0 | 1 | 2, count: number, spacing: number) => void;
}

export default function PropertyPanel({ selected, onUpdate, onDelete, onArray }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [arrayAxis, setArrayAxis] = useState<0 | 1 | 2>(0);
  const [arrayCount, setArrayCount] = useState(3);
  const [arraySpacing, setArraySpacing] = useState(1.0);
  const [spacingInput, setSpacingInput] = useState("1.00");
  const spacingEditedRef = useRef(false);
  // 尺寸晚到時要用當下選的軸
  const axisRef = useRef(arrayAxis);
  axisRef.current = arrayAxis;
  const [scaleLocked, setScaleLocked] = useState(true);
  const [showArray, setShowArray] = useState(false);
  const [modelSize, setModelSize] = useState<[number, number, number] | null>(null);
  const dragging = useRef(false);
  const startPos = useRef({ x: 0, y: 0, ox: 0, oy: 0 });

  // 載入模型尺寸（考慮旋轉後的世界空間包圍盒）
  useEffect(() => {
    if (!selected) { setModelSize(null); return; }
    let cancelled = false;
    getModelSize(selected.modelUrl).then((rawSize) => {
      if (cancelled) return;
      const s = selected.scale;
      const local: [number, number, number] = [
        rawSize[0] * s[0],
        rawSize[1] * s[1],
        rawSize[2] * s[2],
      ];
      setModelSize(local);
      if (!spacingEditedRef.current) {
        setArraySpacing(local[axisRef.current]);
        setSpacingInput(local[axisRef.current].toFixed(2));
      }
    });
    return () => { cancelled = true; };
  }, [selected?.id, selected?.modelUrl, selected?.scale?.join(","), selected?.rotation]);

  // 切軸時更新預設間距（僅使用者沒手動改過時）
  useEffect(() => {
    spacingEditedRef.current = false;
    if (modelSize) {
      setArraySpacing(modelSize[arrayAxis]);
      setSpacingInput(modelSize[arrayAxis].toFixed(2));
    }
  }, [arrayAxis]);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    dragging.current = true;
    startPos.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }, [offset]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragging.current) return;
    setOffset({
      x: startPos.current.ox + (e.clientX - startPos.current.x),
      y: startPos.current.oy + (e.clientY - startPos.current.y),
    });
  }, []);

  const onPointerUp = useCallback(() => {
    dragging.current = false;
  }, []);

  if (!selected) return null;

  const { id, name, rotation, scale } = selected;
  const axisLabels = ["X", "Y", "Z"] as const;

  return (
    <div
      ref={panelRef}
      className="wb-float-panel"
      style={{ transform: `translate(${offset.x}px, ${offset.y}px)` }}
    >
      <div
        className="wb-float-header"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onLostPointerCapture={onPointerUp}
        style={{ cursor: "grab", touchAction: "none" }}
      >
        <span>{name}</span>
        <button className="wb-float-close wb-float-delete" onClick={() => onDelete(id)} title="刪除" aria-label="刪除模型">
          <Trash2 size={14} strokeWidth={2} />
        </button>
      </div>

      {/* 尺寸資訊 */}
      {modelSize && (
        <div className="wb-float-section wb-size-row">
          {([
            [0, "var(--wb-axis-x)"],
            [1, "var(--wb-axis-y)"],
            [2, "var(--wb-axis-z)"],
          ] as const).map(([i, color]) => (
            <span key={i} className="wb-size-tag" style={{ color }}>
              {axisLabels[i]} {modelSize[i].toFixed(2)}
            </span>
          ))}
        </div>
      )}

      <div className="wb-float-section">
        <span className="wb-float-label">旋轉</span>
        <div className="wb-rotate-grid">
          {([
            [new THREE.Vector3(1, 0, 0), "X", "var(--wb-axis-x)"],
            [new THREE.Vector3(0, 1, 0), "Y", "var(--wb-axis-y)"],
            [new THREE.Vector3(0, 0, 1), "Z", "var(--wb-axis-z)"],
          ] as const).map(([axisVec, label, color]) => {
            const localRotate = (angle: number) => {
              const cur = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation));
              const delta = new THREE.Quaternion().setFromAxisAngle(axisVec as THREE.Vector3, angle);
              cur.multiply(delta);
              const euler = new THREE.Euler().setFromQuaternion(cur);
              onUpdate(id, { rotation: [euler.x, euler.y, euler.z] });
            };
            return (
              <div key={label} className="wb-rotate-row">
                <span className="wb-rotate-label" style={{ color }}>{label}</span>
                <button
                  className="wb-rotate-btn"
                  onClick={() => localRotate(-Math.PI / 4)}
                >↺</button>
                <button
                  className="wb-rotate-btn"
                  onClick={() => localRotate(Math.PI / 4)}
                >↻</button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="wb-float-section">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
          <span className="wb-float-label" style={{ margin: 0 }}>縮放</span>
          <button
            className="wb-scale-lock"
            onClick={() => setScaleLocked(!scaleLocked)}
            title={scaleLocked ? "展開單軸縮放" : "收起"}
          >
            {scaleLocked ? "▾" : "▴"}
          </button>
        </div>
        {scaleLocked ? (
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              className="wb-scale-slider"
              type="range"
              min={0.05}
              max={5}
              step="any"
              value={scale[0]}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                onUpdate(id, { scale: [v, v, v] });
              }}
            />
            <span className="wb-scale-value">{scale[0].toFixed(scale[0] < 0.1 ? 2 : 1)}</span>
          </div>
        ) : (
          <>
            {([
              [0, "X", "var(--wb-axis-x)"],
              [1, "Y", "var(--wb-axis-y)"],
              [2, "Z", "var(--wb-axis-z)"],
            ] as const).map(([axis, label, color]) => (
              <div key={axis} style={{ display: "flex", alignItems: "center", gap: 4, marginBottom: 3 }}>
                <span style={{ color, fontSize: "calc(11px*var(--app-text-scale,1))", width: 14, textAlign: "center" }}>{label}</span>
                <input
                  className="wb-scale-slider"
                  type="range"
                  min={0.05}
                  max={5}
                  step="any"
                  value={scale[axis]}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    const s: [number, number, number] = [...scale];
                    s[axis] = v;
                    onUpdate(id, { scale: s });
                  }}
                />
                <span className="wb-scale-value">{scale[axis].toFixed(2)}</span>
              </div>
            ))}
          </>
        )}
      </div>

      {/* 燈光引數 */}
      {selected.light && (
        <div className="wb-float-section">
          <span className="wb-float-label">燈光</span>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
            <span className="wb-light-label">顏色</span>
            <input
              type="color"
              value={selected.light.color}
              onChange={(e) => onUpdate(id, { light: { ...selected.light!, color: e.target.value } })}
              style={{ width: 28, height: 20, border: "none", background: "none", cursor: "pointer" }}
            />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
            <span className="wb-light-label">強度</span>
            <input className="wb-scale-slider" type="range" min={0} max={50} step="any"
              value={selected.light.intensity}
              onChange={(e) => onUpdate(id, { light: { ...selected.light!, intensity: parseFloat(e.target.value) } })}
            />
            <span className="wb-scale-value">{selected.light.intensity}</span>
          </div>
          {(selected.light.type === "point" || selected.light.type === "spot") && (
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
              <span className="wb-light-label">範圍</span>
              <input className="wb-scale-slider" type="range" min={1} max={50} step={1}
                value={selected.light.range}
                onChange={(e) => onUpdate(id, { light: { ...selected.light!, range: parseInt(e.target.value) } })}
              />
              <span className="wb-scale-value">{selected.light.range}</span>
            </div>
          )}
          {selected.light.type === "spot" && (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                <span className="wb-light-label">錐角</span>
                <input className="wb-scale-slider" type="range" min={5} max={90} step={5}
                  value={Math.round(selected.light.angle / Math.PI * 180)}
                  onChange={(e) => onUpdate(id, { light: { ...selected.light!, angle: parseInt(e.target.value) / 180 * Math.PI } })}
                />
                <span className="wb-scale-value">{Math.round(selected.light.angle / Math.PI * 180)}°</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                <span className="wb-light-label">柔和</span>
                <input className="wb-scale-slider" type="range" min={0} max={100} step={5}
                  value={Math.round(selected.light.penumbra * 100)}
                  onChange={(e) => onUpdate(id, { light: { ...selected.light!, penumbra: parseInt(e.target.value) / 100 } })}
                />
                <span className="wb-scale-value">{Math.round(selected.light.penumbra * 100)}%</span>
              </div>
            </>
          )}
          {selected.light.type === "area" && (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                <span className="wb-light-label">寬</span>
                <input className="wb-scale-slider" type="range" min={0.5} max={10} step="any"
                  value={selected.light.width}
                  onChange={(e) => onUpdate(id, { light: { ...selected.light!, width: parseFloat(e.target.value) } })}
                />
                <span className="wb-scale-value">{selected.light.width}</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                <span className="wb-light-label">高</span>
                <input className="wb-scale-slider" type="range" min={0.5} max={10} step="any"
                  value={selected.light.height}
                  onChange={(e) => onUpdate(id, { light: { ...selected.light!, height: parseFloat(e.target.value) } })}
                />
                <span className="wb-scale-value">{selected.light.height}</span>
              </div>
            </>
          )}
        </div>
      )}

      <div className="wb-float-section">
        <button
          className="wb-array-toggle"
          onClick={() => setShowArray(!showArray)}
        >
          陣列 {showArray ? "▴" : "▾"}
        </button>
        {showArray && (
          <div className="wb-array-panel">
            <div className="wb-array-row">
              <span className="wb-float-label">軸向</span>
              <div className="wb-array-axis">
                {([
                  [0, "X", "var(--wb-axis-x)"],
                  [1, "Y", "var(--wb-axis-y)"],
                  [2, "Z", "var(--wb-axis-z)"],
                ] as const).map(([a, label, color]) => (
                  <button
                    key={a}
                    className={`wb-axis-btn ${arrayAxis === a ? "active" : ""}`}
                    style={arrayAxis === a ? { borderColor: color, color } : {}}
                    onClick={() => setArrayAxis(a)}
                  >{label}</button>
                ))}
              </div>
            </div>
            <div className="wb-array-row">
              <span className="wb-float-label">數量</span>
              <input
                type="range"
                className="wb-scale-slider"
                min={2}
                max={20}
                step={1}
                value={arrayCount}
                onChange={(e) => setArrayCount(parseInt(e.target.value))}
              />
              <span className="wb-scale-value">{arrayCount}</span>
            </div>
            <div className="wb-array-row">
              <span className="wb-float-label">間距</span>
              <input
                type="number"
                className="wb-spacing-input num-field"
                style={{ "--num-digits": 5 } as CSSProperties}
                value={spacingInput}
                onChange={(e) => {
                  spacingEditedRef.current = true;
                  setSpacingInput(e.target.value);
                  const v = parseFloat(e.target.value);
                  if (!isNaN(v)) setArraySpacing(v);
                }}
              />
            </div>
            <button
              className="wb-array-apply"
              onClick={(e) => {
                // 間距空白、0、不是一個完整數字，或大到算不出座標：面板留著，回到那一格
                const typed = Number(spacingInput);
                if (!typed || !Number.isFinite(typed * (arrayCount - 1))) {
                  e.currentTarget?.parentElement?.querySelector<HTMLInputElement>(".wb-spacing-input")?.focus();
                  return;
                }
                onArray(id, arrayAxis, arrayCount, arraySpacing);
                setShowArray(false);
              }}
            >
              生成陣列
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
