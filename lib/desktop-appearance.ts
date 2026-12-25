// These keys live in ThemeProfile.cssOverrides alongside the original theme tokens.
// "glass", "flat" and "transparent" are also used by older theme packages.
export const MATERIALS = {
  transparent: "無底板",
  flat: "純色",
  clear: "透明玻璃",
  glass: "磨砂玻璃",
} as const;

export const DEFAULT_GLYPH = "fine";
export const GLYPHS = { original: "原始", fine: "細線", pastel: "霧彩", mono: "墨色", text: "純文字" };
export const SURFACES = {
  icon: { label: "圖示", token: "--c-desktop-icon-box", blur: 12 },
  dock: { label: "Dock", token: "--c-home-glass", blur: 18 },
  widget: { label: "小組件", token: "--c-home-card", blur: 16 },
  folder: { label: "資料夾", token: "--c-home-glass", blur: 18 },
} as const;

export type Surface = keyof typeof SURFACES;
type Material = keyof typeof MATERIALS;
type Variables = Record<string, string>;

export function numeric(value: string | undefined, fallback: number, max: number, min = 0) {
  const n = parseFloat(value ?? "");
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

export function colorParts(value: string) {
  const hex = value.trim().match(/^#([a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})$/i);
  if (hex) {
    const digits = hex[1].length < 5 ? [...hex[1]].map(d => d + d).join("") : hex[1];
    return { hex: "#" + digits.slice(0, 6), alpha: digits.length === 8 ? parseInt(digits.slice(6), 16) / 255 : 1 };
  }
  const rgb = value.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/]\s*([\d.]+)(%)?)?\s*\)/);
  if (rgb) {
    const digits = rgb.slice(1, 4).map(n => Math.min(255, +n).toString(16).padStart(2, "0")).join("");
    return { hex: "#" + digits, alpha: rgb[4] === undefined ? 1 : +rgb[4] / (rgb[5] ? 100 : 1) };
  }
  return { hex: "#ffffff", alpha: 1 };
}

export function surfaceSettings(vars: Variables, part: Surface) {
  const prefix = "--desktop-" + part;
  const effect = vars[prefix + "-effect"];
  // A legacy theme may supply a custom icon plate without specifying a material.
  const fallback = part === "icon" && !vars["--c-desktop-icon-box"] ? "transparent" : "glass";
  const material: Material = Object.hasOwn(MATERIALS, effect) ? effect as Material : fallback;
  const { token, blur: defaultBlur } = SURFACES[part];
  const color = prefix + "-tint";
  const alpha = prefix + "-transparency";
  const blur = prefix + "-blur";
  const glass = material === "glass" || material === "clear";
  // A local setting wins. Resetting it follows the existing interface blur again.
  const inheritedBlur = Math.round(defaultBlur * numeric(vars["--ui-blur"], 20, 36) / 20);
  const radius = glass ? numeric(vars[blur], material === "clear" ? 0 : inheritedBlur, 36) : 0;
  // Keep the alpha of imported colours unless a separate slider overrides it.
  const transparency = vars[alpha] !== undefined ? numeric(vars[alpha], 0, 100)
    : vars[token] || material === "glass" ? undefined : material === "flat" ? 0 : 82;
  const hex = vars[color] && colorParts(vars[color]).hex;
  const channels = hex ? [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(" ") : "r g b";
  const opacity = transparency === undefined ? "alpha" : (100 - transparency) + "%";
  const paint = material === "transparent" ? "transparent"
    : transparency === undefined && !hex ? `var(${token})`
    : `rgb(from var(${token}) ${channels} / ${opacity})`;
  return { material, glass, color, alpha, blur, token, radius, transparency, paint };
}

export function desktopSurfaces(vars: Variables) {
  const effects = {} as Record<Surface, Material>;
  const style: Variables = {};
  for (const part of Object.keys(SURFACES) as Surface[]) {
    const { material, paint, radius, glass } = surfaceSettings(vars, part);
    effects[part] = material;
    if (part === "dock" && vars["--desktop-dock-transparency"] !== undefined) {
      style["--dock-skin-opacity"] = String(1 - numeric(vars["--desktop-dock-transparency"], 0, 100) / 100);
    }
    style[`--${part}-paint`] = paint;
    style[`--${part}-filter`] = radius ? `blur(calc(${radius}px + var(--desktop-blur-refresh, 0px))) saturate(var(--ui-saturate))` : "none";
    style[`--${part}-rim`] = glass ? "inset 0 0 0 1px var(--c-home-border), inset 0 1px 0 rgb(255 255 255 / 22%)" : "inset 0 0 transparent";
  }
  return { effects, style };
}
