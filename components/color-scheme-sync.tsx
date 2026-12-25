"use client";

import { useEffect } from "react";

import { applyColorScheme } from "@/lib/color-scheme";

/** 手機切換深淺色、回到前景、別的分頁改了設定、美化包開關時，重新對一次。 */
export function ColorSchemeSync() {
  useEffect(() => {
    const apply = () => applyColorScheme();
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const observer = new MutationObserver(apply);
    apply();
    media.addEventListener("change", apply);
    window.addEventListener("pageshow", apply);
    window.addEventListener("storage", apply);
    document.addEventListener("visibilitychange", apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-float-dark"] });
    return () => {
      media.removeEventListener("change", apply);
      window.removeEventListener("pageshow", apply);
      window.removeEventListener("storage", apply);
      document.removeEventListener("visibilitychange", apply);
      observer.disconnect();
    };
  }, []);
  return null;
}
