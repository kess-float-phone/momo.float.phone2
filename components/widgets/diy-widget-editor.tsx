"use client";
import { Code2, Image as ImageIcon } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import type { DIYWidgetTemplate, DIYTemplateSlot, WidgetSize, WidgetType } from "@/lib/widget-types";
import { WIDGET_SIZE_CELLS } from "@/lib/widget-types";
import { saveThemeAssetFromBlob, getThemeAssetMap } from "@/lib/theme-storage";

type DIYWidgetEditorProps = {
  template?: DIYWidgetTemplate;
  onSave: (template: DIYWidgetTemplate) => void;
  onClose: () => void;
};

const SLOT_EDGE_LABELS: Record<string, string> = { top: "距上緣", bottom: "距下緣", left: "距左緣", right: "距右緣" };
const SIZES: WidgetSize[] = ["2x2", "2x4", "4x4"];
/** 槽位的寬高至少留這麼多（百分比），拉到底也還看得到、點得到 */
const SLOT_MIN = 5;
const OPPOSITE_EDGE = { top: "bottom", bottom: "top", left: "right", right: "left" } as const;

export function DIYWidgetEditor({ template, onSave, onClose }: DIYWidgetEditorProps) {
  const [mode, setMode] = useState<"image" | "code">(template?.mode === "code" ? "code" : "image");
  const [size, setSize] = useState<WidgetSize>(template?.size || "2x2");
  const [name, setName] = useState(template?.name || "DIY元件");
  
  // Image Mode State
  const [bgAssetId, setBgAssetId] = useState<string | undefined>(template?.bgAssetId);
  const [bgPreviewUrl, setBgPreviewUrl] = useState<string | null>(null);
  const [slots, setSlots] = useState<DIYTemplateSlot[]>(template?.slots || []);
  const [activeSlotId, setActiveSlotId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // 只認最後一次選的圖；讀完之前不給儲存
  const uploadRef = useRef({ latest: 0, busy: false });
  const [uploading, setUploading] = useState(false);

  // Code Mode State
  const [htmlString, setHtmlString] = useState(
    template?.htmlString || `<style>\n  body { margin: 0; padding: 12px; font-family: sans-serif; color: white; display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, #FF6B6B, #4ECDC4); }\n  h1 { font-size: calc(24px*var(--app-text-scale,1)); }\n</style>\n<body>\n  <h1 id="time">00:00</h1>\n  <script>\n    setInterval(() => {\n      document.getElementById('time').innerText = new Date().toLocaleTimeString();\n    }, 1000);\n  </script>\n</body>`
  );

  useEffect(() => {
    uploadRef.current.latest += 1;
    uploadRef.current.busy = false;
    setUploading(false);
    if (template) {
       setMode(template.mode === "code" as any ? "code" : "image");
       setSize(template.size);
       setName(template.name);
       if (template.mode === "image") {
         setBgAssetId(template.bgAssetId);
         setSlots(template.slots || []);
       } else {
         setHtmlString(template.htmlString || "");
       }
    } else {
       setMode("image");
       setSize("2x2");
       setName("DIY元件");
       setBgAssetId(undefined);
       setSlots([]);
    }
  }, [template]);

  useEffect(() => {
    if (!bgAssetId) {
      setBgPreviewUrl(null);
      return;
    }
    let current = true;
    getThemeAssetMap([bgAssetId]).then(
      map => { if (current) setBgPreviewUrl(map[bgAssetId] ?? null); },
      () => { if (current) setBgPreviewUrl(null); },
    );
    return () => { current = false; };
  }, [bgAssetId]);

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const upload = uploadRef.current;
    const turn = ++upload.latest;
    upload.busy = true;
    setUploading(true);
    try {
      const id = await saveThemeAssetFromBlob(file, 'bg');
      if (turn === upload.latest) setBgAssetId(id);
    } catch (e) {
      console.error(e);
      if (turn === upload.latest) window.alert("上傳失敗");
    } finally {
      if (turn === upload.latest) {
        upload.busy = false;
        setUploading(false);
      }
    }
  }

  function handleSave() {
    if (mode === "image" && uploadRef.current.busy) return;
    if (!name.trim()) {
      window.alert("請先填元件名稱");
      return;
    }
    if (mode === "code" && !htmlString.trim()) {
      window.alert("請先填入程式碼");
      return;
    }
    const newTemplate: DIYWidgetTemplate = {
      id: template?.id || `diy-${Date.now()}`,
      name,
      size,
      mode: mode,
    };
    if (mode === "image") {
      newTemplate.bgAssetId = bgAssetId;
      newTemplate.slots = slots;
    } else {
      newTemplate.htmlString = htmlString;
    }
    onSave(newTemplate);
  }

  function addSlot() {
    const stamp = `slot-${Date.now()}`;
    let id = stamp;
    for (let n = 2; slots.some(s => s.id === id); n++) id = `${stamp}-${n}`;
    const newSlot: DIYTemplateSlot = {
      id,
      top: 10,
      bottom: 10,
      left: 10,
      right: 10,
    };
    setSlots([...slots, newSlot]);
    setActiveSlotId(newSlot.id);
  }

  function updateActiveSlot(key: keyof typeof OPPOSITE_EDGE, val: number) {
    if (!activeSlotId) return;
    setSlots(slots.map(s => s.id === activeSlotId
      ? { ...s, [key]: Math.max(0, Math.min(val, 100 - SLOT_MIN - s[OPPOSITE_EDGE[key]])) }
      : s));
  }

  const [rows, cols] = WIDGET_SIZE_CELLS[size];

  return (
    <div className="flex flex-col bg-[color-mix(in_srgb,var(--c-panel)_40%,transparent)] backdrop-blur-3xl rounded-[32px] border border-[color-mix(in_srgb,var(--c-panel)_60%,transparent)] shadow-[0_30px_60px_rgba(0,0,0,0.12)] overflow-hidden flex-shrink-0 animate-in fade-in slide-in-from-top-6 duration-500">
      <style>{`
        .diy-range-slider { -webkit-appearance: none; appearance: none; width: 100%; height: 44px; margin: -19px 0; background: transparent; border-radius: 4px; outline: none; cursor: pointer; touch-action: none; -webkit-tap-highlight-color: transparent; }
        .diy-range-slider::-webkit-slider-runnable-track { height: 6px; border-radius: 4px; background: color-mix(in srgb, var(--c-text-title) 20%, transparent); }
        .diy-range-slider::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 18px; height: 18px; border-radius: 50%; background: var(--c-icon-active, #4A4A4A); cursor: pointer; border: 2px solid var(--c-panel); box-shadow: 0 2px 4px rgba(0,0,0,0.2); transition: transform 0.1s; }
        .diy-range-slider::-webkit-slider-thumb:active { transform: scale(1.2); }
        .diy-range-slider::-moz-range-track { height: 6px; border-radius: 4px; background: color-mix(in srgb, var(--c-text-title) 20%, transparent); }
        .blueprint-bg {
          background-color: var(--c-page-body-bg);
          background-image: linear-gradient(color-mix(in srgb, var(--c-text-title) 6%, transparent) 1px, transparent 1px),
                            linear-gradient(90deg, color-mix(in srgb, var(--c-text-title) 6%, transparent) 1px, transparent 1px);
          background-size: 20px 20px;
        }
      `}</style>

      {/* Glass Header */}
      <div className="flex flex-col gap-4 p-5 bg-[color-mix(in_srgb,var(--c-panel)_50%,transparent)] backdrop-blur-xl border-b border-[color-mix(in_srgb,var(--c-text-title)_8%,transparent)] z-20">
        
        {/* Toggle (Centered now since close button removed) */}
        <div className="flex justify-center items-center">
          <div className="flex bg-[color-mix(in_srgb,var(--c-text-title)_6%,transparent)] p-1 rounded-full relative shadow-inner w-fit">
            <button 
              className={`min-h-[44px] py-1.5 rounded-full items-center text-[calc(13px*var(--app-text-scale,1))] transition-all relative z-10 w-[min(112px,31vw)] flex justify-center ${mode ==="image" ? 'text-[var(--c-text-title)]' : 'text-[var(--c-text)] hover:text-[var(--c-text-title)]'}`}
              onClick={() => setMode("image")}
            >
              <ImageIcon size={15} strokeWidth={1.5} className="mr-1.5" aria-hidden="true" />圖形挖圖
            </button>
            <button 
              className={`min-h-[44px] py-1.5 rounded-full items-center text-[calc(13px*var(--app-text-scale,1))] transition-all relative z-10 w-[min(112px,31vw)] flex justify-center ${mode ==="code" ? 'text-[var(--c-text-title)]' : 'text-[var(--c-text)] hover:text-[var(--c-text-title)]'}`}
              onClick={() => setMode("code")}
            >
              <Code2 size={15} strokeWidth={1.5} className="mr-1.5" aria-hidden="true" />程式碼沙盒
            </button>
            {/* Absolute positioning animated active background block */}
            <div 
               className="absolute top-1 bottom-1 w-[min(112px,31vw)] bg-[var(--c-panel)] rounded-full shadow-sm ring-1 ring-[color-mix(in_srgb,var(--c-text-title)_12%,transparent)] transition-all duration-300 z-0 left-1"
               style={{ transform: mode === "image" ? "translateX(0)" : "translateX(100%)" }}
            />
          </div>
        </div>

        {/* Global Settings */}
        <div className="flex items-center gap-4 bg-[color-mix(in_srgb,var(--c-panel)_60%,transparent)] p-2 pl-4 rounded-2xl shadow-[inset_0_1px_3px_rgba(0,0,0,0.02)]">
          <input 
            type="text" 
            className="min-h-[44px] min-w-0 flex-1 bg-transparent text-[calc(13px*var(--app-text-scale,1))] text-[var(--c-text-title)] placeholder-[var(--c-icon)] outline-none"
            value={name} 
            onChange={e => setName(e.target.value)} 
            placeholder="元件名稱" 
          />
          <div className="w-[1px] h-6 bg-[color-mix(in_srgb,var(--c-text-title)_12%,transparent)]" />
          <select style={{ borderRadius: 14 }}
            className="min-h-[44px] bg-[color-mix(in_srgb,var(--c-text-title)_6%,transparent)] border border-transparent hover:bg-[color-mix(in_srgb,var(--c-text-title)_10%,transparent)] text-[calc(13px*var(--app-text-scale,1))] text-[var(--c-text-title)] px-3 py-1.5 rounded-[14px] outline-none cursor-pointer transition-colors shadow-inner"
            value={size}
            onChange={e => setSize(e.target.value as WidgetSize)}
          >
            {Object.keys(WIDGET_SIZE_CELLS).map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <button className="ml-2 min-h-[44px] bg-[var(--c-icon-active,#4A4A4A)] text-[var(--c-on-active,#fff)] text-[calc(13px*var(--app-text-scale,1))] px-6 py-1.5 rounded-xl shadow-md cursor-pointer hover:opacity-90 hover:shadow-lg active:scale-95 transition-all disabled:opacity-40" onClick={handleSave} disabled={uploading && mode === "image"}>
            儲存
          </button>
        </div>
      </div>

      {/* Editor Body */}
      <div className="flex flex-col flex-1 pb-6 h-[55vh] overflow-y-auto" style={{ scrollbarWidth: 'none' }}>
        
        {/* The Blueprint Stage */}
        <div className="flex flex-col items-center py-8 blueprint-bg border-b border-[color-mix(in_srgb,var(--c-text-title)_8%,transparent)] shadow-inner">
          <div className="flex items-center gap-3 mb-6 opacity-70">
            <span className="w-12 h-[1px] bg-[var(--c-text-title)]"></span>
            <span className="text-[calc(var(--type-note)*var(--app-text-scale,1))] tracking-[0.3em] text-[var(--c-text-title)]">PREVIEW ARENA</span>
            <span className="w-12 h-[1px] bg-[var(--c-text-title)]"></span>
          </div>

          <div 
            className="bg-transparent rounded-[24px] relative shadow-[0_15px_35px_rgba(0,0,0,0.15)] ring-4 ring-[color-mix(in_srgb,var(--c-panel)_60%,transparent)] backdrop-blur-sm"
            style={{ 
              width: cols * 74 + (cols - 1) * 16,
              height: rows * 74 + (rows - 1) * 16,
              transition: 'all 0.4s cubic-bezier(0.4, 0, 0.2, 1)'
            }}
          >
            {mode === "code" ? (
              <iframe 
                srcDoc={htmlString} 
                sandbox="allow-scripts" 
                className="w-full h-full border-none rounded-[20px] bg-white"
                style={{ pointerEvents: 'none' }} 
              />
            ) : (
              <div className="w-full h-full relative rounded-[20px] overflow-hidden" style={{ backgroundColor: bgPreviewUrl ? 'transparent' : 'var(--c-input)' }}>
                {!bgPreviewUrl && <div className="absolute inset-0 flex items-center justify-center text-xs text-[var(--c-icon)]">尚未上傳底圖</div>}
                
                {/* Background overlay on bottom or just as base */}
                <div 
                  className="absolute inset-0 z-0 pointer-events-none"
                  style={{ backgroundImage: bgPreviewUrl ? `url("${bgPreviewUrl}")` : 'none', backgroundSize: 'cover', backgroundPosition: 'center', transition: 'all 0.3s ease' }}
                />
                
                <div className="absolute inset-0 z-10">
                  {slots.map((s, i) => (
                    <div 
                      key={s.id} 
                      className={`absolute transition-all cursor-pointer ${activeSlotId === s.id ? 'border-[3px] border-[var(--c-icon-active,#4A4A4A)] bg-black/20 shadow-[0_0_20px_rgba(0,0,0,0.35)]' : 'border-[2px] border-dashed border-gray-500/50 hover:bg-[color-mix(in_srgb,var(--c-text-title)_10%,transparent)]'}`}
                      style={{
                        top: `${s.top}%`, bottom: `${s.bottom}%`, left: `${s.left}%`, right: `${s.right}%`
                      }}
                      onClick={() => setActiveSlotId(s.id)}
                    >
                      <div className="absolute inset-0 flex items-center justify-center text-[calc(11px*var(--app-text-scale,1))] text-white drop-shadow-md bg-black/30 backdrop-blur-[2px]">槽位 {i+1}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Controls Section */}
        <div className="px-5 flex-1 mt-6">
          {mode === "image" ? (
            <div className="flex flex-col gap-4">
              {/* Image Upload Card */}
              <div className="bg-[color-mix(in_srgb,var(--c-panel)_60%,transparent)] backdrop-blur-md rounded-2xl p-5 border border-[var(--c-panel)] flex flex-col gap-4 shadow-sm">
                 <div className="flex justify-between items-center gap-4">
                   <div className="flex-1">
                     <h4 className="text-[calc(13px*var(--app-text-scale,1))] text-[var(--c-text-title)]">1. 上傳絕美底圖</h4>
                     <p className="text-[calc(11px*var(--app-text-scale,1))] text-[var(--c-text)] mt-1 leading-snug">推薦使用帶透明鏤空的 PNG 作為相框</p>
                   </div>
                   <button className="shrink-0 min-h-[44px] bg-[var(--c-panel)] text-[var(--c-icon-active,#4A4A4A)] border border-[color-mix(in_srgb,var(--c-text-title)_14%,transparent)] shadow-sm px-4 py-2 rounded-xl text-[calc(12px*var(--app-text-scale,1))] hover:bg-[color-mix(in_srgb,var(--c-text-title)_5%,transparent)] hover:shadow-md active:scale-95 transition-all" onClick={() => fileInputRef.current?.click()}>
                     選擇圖片
                   </button>
                   <input type="file" ref={fileInputRef} className="hidden" accept="image/png,image/jpeg" onChange={handleImageUpload} />
                 </div>
              </div>

              {/* Slot Settings Card */}
              <div className="bg-[color-mix(in_srgb,var(--c-panel)_60%,transparent)] backdrop-blur-md rounded-2xl p-5 border border-[var(--c-panel)] flex flex-col gap-4 shadow-sm transition-all duration-300">
                 <div className="flex justify-between items-center gap-4">
                   <div className="flex-1">
                     <h4 className="text-[calc(13px*var(--app-text-scale,1))] text-[var(--c-text-title)]">2. 預留相簿槽位</h4>
                     <p className="text-[calc(11px*var(--app-text-scale,1))] text-[var(--c-text)] mt-1 leading-snug">在底圖下方預留出的圖片顯示區域</p>
                   </div>
                   <button className="shrink-0 min-h-[44px] bg-[var(--c-icon-active,#4A4A4A)] text-[var(--c-on-active,#fff)] shadow-md px-4 pt-1.5 pb-2 rounded-xl text-[calc(12px*var(--app-text-scale,1))] flex items-center justify-center gap-1 hover:shadow-lg active:scale-95 transition-all" onClick={addSlot}>
                     <span>+</span> 新增槽位
                   </button>
                 </div>
                 
                 {activeSlotId ? (() => {
                   const activeSlot = slots.find(s => s.id === activeSlotId);
                   if (!activeSlot) return null;
                   return (
                     <div className="flex flex-col gap-4 mt-2 bg-[color-mix(in_srgb,var(--c-text-title)_6%,transparent)] p-5 rounded-2xl border border-[color-mix(in_srgb,var(--c-text-title)_8%,transparent)] shadow-inner">
                       <div className="grid grid-cols-2 gap-x-8 gap-y-5">
                         {['top', 'bottom', 'left', 'right'].map(key => (
                           <label key={key} className="flex flex-col gap-2">
                             <div className="flex justify-between items-end">
                               <span className="text-[calc(var(--type-help)*var(--app-text-scale,1))] text-[var(--c-text)]">{SLOT_EDGE_LABELS[key]}</span>
                               <span className="text-xs text-[var(--c-icon-active,#4A4A4A)]">{Math.round(Number(activeSlot[key as keyof DIYTemplateSlot]))}%</span>
                             </div>
                             <input type="range" min="0" max="100" step="any" className="diy-range-slider" value={activeSlot[key as keyof DIYTemplateSlot]} onChange={e => updateActiveSlot(key as keyof typeof OPPOSITE_EDGE, Number(e.target.value))} />
                           </label>
                         ))}
                       </div>
                       <button className="min-h-[44px] text-xs text-[var(--c-danger,#ef4444)] bg-[color-mix(in_srgb,var(--c-danger)_10%,transparent)] w-fit px-4 py-2 rounded-lg ml-auto hover:bg-[color-mix(in_srgb,var(--c-danger)_18%,transparent)] hover:shadow-sm transition-all" onClick={() => {
                         setSlots(slots.filter(s => s.id !== activeSlotId));
                         setActiveSlotId(null);
                       }}>刪除目前槽位</button>
                     </div>
                   );
                 })() : (
                   <div className="mt-2 py-6 border-2 border-dashed border-[color-mix(in_srgb,var(--c-text-title)_25%,transparent)] rounded-2xl flex items-center justify-center bg-[color-mix(in_srgb,var(--c-panel)_30%,transparent)]">
                     <p className="text-[calc(12px*var(--app-text-scale,1))] text-[var(--c-icon)] tracking-wide">點上方預覽裡的槽位來調整位置</p>
                   </div>
                 )}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3 h-full pb-4">
              <div className="flex justify-between items-center px-1">
                <div>
                  <h4 className="text-[calc(13px*var(--app-text-scale,1))] text-[var(--c-text-title)]">沙盒原始碼</h4>
                  <p className="text-[calc(11px*var(--app-text-scale,1))] text-[var(--c-text)] leading-snug mt-1">支援純淨的 HTML/CSS/JS。<br/>使用 <code className="bg-[color-mix(in_srgb,var(--c-danger)_10%,transparent)] border border-[color-mix(in_srgb,var(--c-danger)_20%,transparent)] px-1 rounded text-[var(--c-danger)] font-mono text-[calc(var(--type-note)*var(--app-text-scale,1))]">window.parent.postMessage</code> 觸發系統指令。</p>
                </div>
              </div>
              
              {/* Fake Window Frame for Code Editor */}
              <div className="flex flex-col rounded-2xl overflow-hidden shadow-[0_10px_30px_rgba(0,0,0,0.15)] border border-black/20 flex-1 min-h-[300px] bg-[#1e1e1e]">
                <div className="bg-[#2d2d2d] px-4 py-2.5 flex items-center gap-2 border-b border-black/40">
                  <div className="w-3 h-3 rounded-full bg-[#ff5f56] shadow-sm"></div>
                  <div className="w-3 h-3 rounded-full bg-[#ffbd2e] shadow-sm"></div>
                  <div className="w-3 h-3 rounded-full bg-[#27c93f] shadow-sm"></div>
                  <span className="ml-3 text-[#aaaaaa] text-[calc(11px*var(--app-text-scale,1))] font-mono select-none tracking-wide">index.html</span>
                </div>
                <textarea 
                  className="w-full flex-1 p-5 bg-[#1e1e1e] text-[#d4d4d4] font-mono text-[calc(var(--type-help)*var(--app-text-scale,1))] leading-relaxed focus:outline-none resize-none"
                  value={htmlString}
                  onChange={e => setHtmlString(e.target.value)}
                  spellCheck={false}
                />
              </div>
            </div>
          )}
        </div>
        
      </div>
    </div>
  );
}
