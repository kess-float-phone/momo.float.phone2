// 桌面和 App 的字型由誰決定：上傳字型 → 她選過的字體模式 → 主題或美化包指定的字型 → 內建混排。
import { DEFAULT_FONT_FAMILY, type ThemeProfile } from "./theme-types";

export const TYPE_MODE_KEY = "--float-type-mode";

type FontSource = Pick<ThemeProfile, "fontFamily" | "globalCustomCSS">;

/** 主題或美化包指定的字型（不含上傳字型） */
export function specifiedFontFamily(theme: FontSource, cssOverrides: Record<string, string>): string {
  const inCss = (theme.globalCustomCSS || "").match(/--app-font-family\s*:\s*([^;}]+)/);
  return inCss?.[1].trim() || cssOverrides["--app-font-family"] || theme.fontFamily || DEFAULT_FONT_FAMILY;
}

export type FontDecision = "upload" | "mode" | "specified" | "default";

export function fontDecision(uploaded: boolean, theme: FontSource, cssOverrides: Record<string, string>): FontDecision {
  if (uploaded) return "upload";
  if (cssOverrides[TYPE_MODE_KEY]) return "mode";
  return specifiedFontFamily(theme, cssOverrides) === DEFAULT_FONT_FAMILY ? "default" : "specified";
}
