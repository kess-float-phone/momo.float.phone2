"use client";

import { useEffect, useState } from "react";

import { COLOR_SCHEME_EVENT, isManagedByPack, readColorScheme, saveColorScheme, type ColorSchemeMode } from "@/lib/color-scheme";

const OPTIONS: [ColorSchemeMode, string][] = [["auto", "跟隨手機"], ["light", "淺色"], ["dark", "深色"]];

export function ColorSchemePicker({ onNotice }: { onNotice: (text: string) => void }) {
  const [mode, setMode] = useState<ColorSchemeMode | null>(null);
  const [byPack, setByPack] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    const read = () => {
      setMode(readColorScheme());
      setByPack(isManagedByPack(root.getAttribute("data-float-dark")));
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ["data-float-dark"] });
    window.addEventListener(COLOR_SCHEME_EVENT, read);
    return () => {
      observer.disconnect();
      window.removeEventListener(COLOR_SCHEME_EVENT, read);
    };
  }, []);

  return (
    <section className="theme-controls" aria-label="深淺色">
      <h3>深淺色</h3>
      <div className="ac-options">
        {OPTIONS.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={!byPack && (mode ?? "light") === key} disabled={byPack}
            onClick={() => { if (!saveColorScheme(key)) onNotice("這台裝置現在存不了設定，深淺色沒有改"); }}>{label}</button>
        ))}
      </div>
      <p>{byPack ? "目前由匯入的美化包控制深淺色。停用美化包後就能在這裡選。" : mode === "auto" ? "照手機的深淺色切換。沒跟著變的話，直接選淺色或深色。" : "選好馬上生效。"}</p>
    </section>
  );
}
