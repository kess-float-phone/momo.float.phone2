// 介面深淺色：跟隨手機／淺色／深色。沒選過就什麼都不做，畫面維持原樣。
// 標記掛在 <html data-float-theme="dark" data-float-dark="app">，樣式只認這兩個屬性。
// 匯入的美化包也用同一組屬性，值不是 app；它在管的時候這裡完全不動，不互搶。

export type ColorSchemeMode = "auto" | "light" | "dark";

/** 開頁前就要讀到，不能等 IndexedDB，所以放 localStorage；這台裝置的偏好，不進備份 */
export const COLOR_SCHEME_KEY = "float_color_scheme_v1";
export const COLOR_SCHEME_EVENT = "float-color-scheme-changed";
const OWNER = "app";
const DARK_CLASS = "float-scheme-dark";

export function parseColorScheme(raw: string | null): ColorSchemeMode | null {
  return raw === "auto" || raw === "light" || raw === "dark" ? raw : null;
}

export function resolvesToDark(mode: ColorSchemeMode | null, systemDark: boolean): boolean {
  return mode === "dark" || (mode === "auto" && systemDark);
}

/** 美化包正在管深淺色：屬性在，但不是這裡設的 */
export function isManagedByPack(owner: string | null): boolean {
  return owner !== null && owner !== OWNER;
}

export function readColorScheme(): ColorSchemeMode | null {
  try {
    return parseColorScheme(window.localStorage.getItem(COLOR_SCHEME_KEY));
  } catch {
    return null;
  }
}

export function applyColorScheme(root: HTMLElement = document.documentElement): void {
  if (isManagedByPack(root.getAttribute("data-float-dark"))) {
    root.classList.remove(DARK_CLASS);
    return;
  }
  const dark = resolvesToDark(readColorScheme(), window.matchMedia("(prefers-color-scheme: dark)").matches);
  if (dark === root.classList.contains(DARK_CLASS) && dark === root.hasAttribute("data-float-dark")) return;
  if (dark) {
    root.setAttribute("data-float-theme", "dark");
    root.setAttribute("data-float-dark", OWNER);
  } else {
    root.removeAttribute("data-float-theme");
    root.removeAttribute("data-float-dark");
  }
  // class 一變，狀態列取色就會重算
  root.classList.toggle(DARK_CLASS, dark);
}

export function saveColorScheme(mode: ColorSchemeMode): boolean {
  try {
    window.localStorage.setItem("float_color_scheme_v1", mode);
  } catch {
    return false;
  }
  applyColorScheme();
  window.dispatchEvent(new Event(COLOR_SCHEME_EVENT));
  return true;
}

/** 放在 <head> 最前面：第一次畫之前就掛好標記，不會先閃白再變深。邏輯要跟 applyColorScheme 一致 */
export const COLOR_SCHEME_BOOT_SCRIPT = `try{var m=localStorage.getItem("${COLOR_SCHEME_KEY}"),r=document.documentElement;if(m==="dark"||m==="auto"&&matchMedia("(prefers-color-scheme: dark)").matches){r.setAttribute("data-float-theme","dark");r.setAttribute("data-float-dark","${OWNER}");r.classList.add("${DARK_CLASS}")}}catch(e){}`;
