"use client";

import { useLayoutEffect, useState, type ReactNode } from "react";
import { ArrowDownUp, ChevronLeft, ChevronRight, Maximize2, RotateCcw, SlidersHorizontal } from "lucide-react";
import { DEFAULT_GLYPH, GLYPHS, MATERIALS, SURFACES, colorParts, numeric, surfaceSettings, type Surface } from "@/lib/desktop-appearance";
import { DEFAULT_THEME_PROFILE, type ThemeProfile } from "@/lib/theme-types";
import { IconGlyph } from "@/components/icon-glyph";
import "./desktop-customizer.css";

const TABS = { studio: "圖示", surfaces: "桌面", icons: "換圖", wallpaper: "桌布", text: "文字" };
export type AppearanceTab = keyof typeof TABS;
export type PreviewProps = {
  pageIndex: number;
  pageCount: number;
  onPageChange: (page: number) => void;
};
type EditorProps = PreviewProps & {
  tab: AppearanceTab;
  onTab: (tab: AppearanceTab) => void;
  draft: ThemeProfile;
  onApply: (next: ThemeProfile, source?: "slider") => void;
  onBack: () => void;
  onSave: () => void;
  children: ReactNode;
};

export function ResetControl({ label, onReset }: { label: string; onReset: () => void }) {
  return <button type="button" aria-label={`重設${label}`} className="ac-reset" onClick={onReset}><RotateCcw size={14} /></button>;
}

export function SettingRange({ label, value, unit = "%", min = 0, max = 100, step = 1, onChange, onReset }: {
  label: string; value: number; unit?: string; min?: number; max?: number; step?: number;
  onChange: (n: number) => void; onReset: () => void;
}) {
  return (
    <div className="ac-range">
      <label><span>{label}</span>
        <input type="range" className="ui-slider" min={min} max={max} step={step} aria-label={label}
          value={value} onChange={e => onChange(e.currentTarget.valueAsNumber)} />
        <output>{Number(value.toFixed(2))}{unit}</output>
      </label>
      <ResetControl label={label} onReset={onReset} />
    </div>
  );
}

function Choices({ label, items, value, onChange, onReset, glyphs }: {
  label: string; items: Record<string, string>; value: string; onChange: (v: string) => void;
  onReset?: () => void; glyphs?: boolean;
}) {
  return (
    <div role="group" aria-label={label}>
      <div className="ac-caption">{label}{onReset && <ResetControl label={label} onReset={onReset} />}</div>
      <div className="ac-options">
        {Object.entries(items).map(([key, name]) => (
          <button type="button" key={key} aria-pressed={key === value} onClick={() => onChange(key)}>
            {glyphs && <IconGlyph id="reading" variant={key} />}{name}
          </button>
        ))}
      </div>
    </div>
  );
}

function Color({ label, value, onChange, onReset }: {
  label: string; value: string; onChange: (color: string) => void; onReset: () => void;
}) {
  return (
    <div className="ac-color">
      <label>{label}<span style={{ background: value }}>
        <input aria-label={label} type="color" value={value} onChange={e => onChange(e.target.value)} />
      </span></label>
      <ResetControl label={label} onReset={onReset} />
    </div>
  );
}

function SurfaceControls({ draft, part, onApply }: Pick<EditorProps, "draft" | "onApply"> & { part: Surface }) {
  const vars = draft.cssOverrides;
  const settings = surfaceSettings(vars, part);
  const icon = part === "icon";
  const style = vars["--ui-icon-style"] || DEFAULT_GLYPH;
  const lineIcon = ["mono", "fine", "pastel"].includes(style);
  const [tokens, setTokens] = useState<Record<string, string>>({});
  // Re-read inherited token values when a colour is reset or the palette changes.
  const palette = Object.keys(vars).filter(key => key.startsWith("--c-")).join("|");
  useLayoutEffect(() => {
    const root = document.documentElement;
    function readPalette() {
      const computed = getComputedStyle(root);
      const names = [...Object.values(SURFACES).map(surface => surface.token), "--c-desktop-icon", "--c-home-label",
        "--c-home-text", "--c-home-sub", "--c-home-pink", "--c-home-border"];
      setTokens(Object.fromEntries(names.map(key => [key, computed.getPropertyValue(key).trim()])));
    }
    readPalette();
    const observer = new MutationObserver(readPalette);
    observer.observe(root, { attributes: true, attributeFilter: ["data-float-dark", "data-float-theme"] });
    return () => observer.disconnect();
  }, [palette]);

  function update(key: string, value?: string, source?: "slider") {
    const cssOverrides = { ...vars };
    if (value === undefined) delete cssOverrides[key];
    else cssOverrides[key] = value;
    onApply({ ...draft, cssOverrides }, source);
  }
  function range(label: string, key: string, initial: number, max = 100, unit = "%", step = 1, min = 0, factor = 1) {
    return <SettingRange label={label} value={numeric(vars[key], initial / factor, max / factor, min / factor) * factor}
      min={min} max={max} unit={unit} step={step}
      onChange={n => update(key, String(n / factor) + (unit === "px" ? "px" : ""), "slider")} onReset={() => update(key)} />;
  }
  function color(label: string, key: string) {
    const { hex, alpha } = colorParts(vars[key] ?? tokens[key] ?? "");
    const rgba = (v: string, a: number) => v + Math.round(a * 255).toString(16).padStart(2, "0");
    return <div className="ac-swatch">
      <Color label={label} value={hex} onChange={v => update(key, rgba(v, alpha))} onReset={() => update(key)} />
      <input type="range" className="ui-slider" min="0" max="100" aria-label={label + "不透明度"}
        value={Math.round(alpha * 100)} onChange={e => update(key, rgba(hex, +e.target.value / 100), "slider")} />
    </div>;
  }
  const original = colorParts(vars[settings.token] ?? tokens[settings.token] ?? "");
  const opacity = settings.transparency ?? Math.round(100 * (1 - original.alpha));
  const effectKey = `--desktop-${part}-effect`;
  const shadow = numeric(vars["--desktop-global-shadow"], draft.enableGlobalShadows ? .5 : 0, 1) * 100;
  return <>
    {icon && <Choices label="圖案風格" items={GLYPHS} glyphs value={style}
      onChange={v => update("--ui-icon-style", v)} onReset={() => update("--ui-icon-style")} />}
    <Choices label="底板材質" items={MATERIALS} value={settings.material}
      onChange={v => update(effectKey, v)} onReset={() => update(effectKey)} />
    {settings.material !== "transparent" && <div className="ac-card">
      <SettingRange label="底板透明度" value={opacity} onChange={v => update(settings.alpha, String(v), "slider")}
        onReset={() => update(settings.alpha)} />
      <div className="ac-paint">
        <Color label="底板色彩" value={vars[settings.color] || original.hex}
          onChange={v => update(settings.color, v)} onReset={() => update(settings.color)} />
        <small>0% 不透光 · 100% 全透</small>
      </div>
      {settings.glass && range("底板模糊", settings.blur, settings.radius, 36, "px")}
      {icon && <>
        {range("底板圓角", "--home-icon-radius", 15, 30, "px")}
        {range("底板描邊", "--desktop-icon-outline", draft.enableGlobalBorder ? numeric(vars["--desktop-outline-width"], 1.5, 4) : 0, 4, "px", .5)}
        {range("底板陰影", "--desktop-icon-shadow", shadow, 100, "%", 1, 0, 100)}
      </>}
    </div>}
    {icon && <>
      <div className="ac-card">
        {range("圖案大小", "--desktop-glyph-size", 32, 54, "px", 1, 16)}
        {range("圖案粗細", "--desktop-icon-stroke", style === "mono" ? 2.4 : lineIcon ? 1.35 : 0, 4, "", .05, lineIcon ? .5 : 0)}
        {range("圖片大小", "--desktop-image-scale", 100, 100, "%", 1, 40, 100)}
        <div className="ac-pair">{color("圖案主色", "--c-desktop-icon")}{color("標題字色", "--c-home-label")}</div>
      </div>
      <p>沿用自訂圖片，其他圖示套用所選樣式。可在「換圖」上傳圖片或貼上圖示網址。</p>
    </>}
    {part === "widget" && <div className="ac-card ac-pair">
      {color("面板輔助色", "--c-home-border")}{color("文字主色", "--c-home-text")}
      {color("文字輔色", "--c-home-sub")}{color("強調色", "--c-home-pink")}
    </div>}
    <div className="ac-caption">共用描邊與陰影</div>
    <div className="ac-card">
      <label className="ac-switch">桌面描邊<input type="checkbox" checked={draft.enableGlobalBorder}
        onChange={e => onApply({ ...draft, enableGlobalBorder: e.target.checked })} /></label>
      <Color label="描邊色彩" value={colorParts(draft.globalBorderColor).hex}
        onChange={v => onApply({ ...draft, globalBorderColor: v })}
        onReset={() => onApply({ ...draft, globalBorderColor: DEFAULT_THEME_PROFILE.globalBorderColor })} />
      {range("外輪廓寬度", "--desktop-outline-width", 1.5, 4, "px", .5, .5)}
      {range("描邊不透明度", "--desktop-outline-opacity", 100, 100, "%", 1, 0, 100)}
      {range("陰影強度", "--desktop-global-shadow", 50, 100, "%", 1, 0, 100)}
    </div>
  </>;
}

export function DesktopCustomizer({ tab, onTab, draft, onApply, onBack, onSave, children, pageIndex, pageCount, onPageChange }: EditorProps) {
  const [part, setPart] = useState<Surface>("dock");
  const [bottom, setBottom] = useState(false);
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="appearance-editor" data-bottom={bottom || undefined} data-expanded={expanded || undefined}>
      <div className="ac-sheet">
        <header>
          <button type="button" aria-label="返回外觀" onClick={onBack}><ChevronLeft size={22} /></button>
          <strong>桌面裝扮</strong>
          <button type="button" aria-label="上一頁桌面" onClick={() => onPageChange((pageIndex + pageCount - 1) % pageCount)}><ChevronLeft size={16}/></button>
          <span className="ac-pages">{pageIndex + 1} / {pageCount}</span>
          <button type="button" aria-label="下一頁桌面" onClick={() => onPageChange((pageIndex + 1) % pageCount)}><ChevronRight size={16}/></button>
          <button type="button" aria-label="上下移動面板" onClick={() => setBottom(!bottom)}><ArrowDownUp size={18} /></button>
          <button type="button" aria-label="預覽完整桌面" onClick={() => setExpanded(true)}><Maximize2 size={17} /></button>
          <button type="button" className="ac-save" onClick={onSave}>儲存</button>
        </header>
        <nav aria-label="外觀設定">
          {(Object.keys(TABS) as AppearanceTab[]).map(key =>
            <button type="button" key={key} aria-pressed={tab === key} onClick={() => {
              onTab(key);
              setBottom(key === "surfaces" && part === "widget");
            }}>{TABS[key]}</button>
          )}
        </nav>
        {tab === "studio" || tab === "surfaces" ? (
          <div key={tab} className="theme-section-page ac-body" data-bottom-reserve>
            {tab === "surfaces" && <Choices label="獨立調整" items={{ dock: "Dock", widget: "小組件", folder: "資料夾" }}
              value={part} onChange={v => { setPart(v as Surface); setBottom(v === "widget"); }} />}
            <SurfaceControls draft={draft} part={tab === "studio" ? "icon" : part} onApply={onApply} />
          </div>
        ) : children}
      </div>
      {expanded && <button type="button" className="ac-return" onClick={() => setExpanded(false)}><SlidersHorizontal size={16} />繼續調整</button>}
    </div>
  );
}
