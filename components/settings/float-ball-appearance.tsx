"use client";

import { useEffect, useRef, useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import {
    DEFAULT_FLOAT_BALL_STYLE,
    FLOAT_BALL_OPACITY_LABELS,
    FLOAT_BALL_STYLE_UPDATED_EVENT,
    cropImageToBallDataUrl,
    loadFloatBallStyle,
    saveFloatBallStyle,
    type FloatBallOpacityLevel,
    type FloatBallStyle,
} from "@/lib/float-ball-style";

const OPACITY_LEVELS: FloatBallOpacityLevel[] = ["low", "normal", "high"];

/** 設定「Tools」群組裡的一列：懸浮球外觀（背景色、小圖、閒置透明度）。 */
export function FloatBallAppearance({ onNotice }: { onNotice: (message: string) => void }) {
    const [style, setStyle] = useState<FloatBallStyle>(DEFAULT_FLOAT_BALL_STYLE);
    const fileRef = useRef<HTMLInputElement | null>(null);
    const pickRef = useRef(0);

    useEffect(() => {
        const sync = () => setStyle(loadFloatBallStyle());
        sync();
        window.addEventListener(FLOAT_BALL_STYLE_UPDATED_EVENT, sync);
        return () => window.removeEventListener(FLOAT_BALL_STYLE_UPDATED_EVENT, sync);
    }, []);

    const update = (patch: Partial<FloatBallStyle>) => {
        // 照最新存著的改：讀圖要一會兒，這中間改過的顏色、透明度不蓋回去
        const next = { ...loadFloatBallStyle(), ...patch };
        setStyle(next);
        saveFloatBallStyle(next);
    };

    const handleFile = async (file: File | undefined) => {
        if (!file) return;
        const pick = ++pickRef.current;
        try {
            const image = await cropImageToBallDataUrl(file);
            // 又選了一張、或按了移除：先前那張不套上去
            if (pick === pickRef.current) update({ image });
        } catch {
            if (pick === pickRef.current) onNotice("這張圖讀不了，換一張試試");
        }
    };

    return (
        <div className="menu-item settings-row settings-row-top">
            <span className="settings-row-icon" aria-hidden="true">
                <SlidersHorizontal size={19} strokeWidth={1.75} />
            </span>
            <span className="settings-tools-menu-copy">
                <span className="menu-label">懸浮球外觀</span>
                <span className="menu-desc settings-tools-menu-desc">像換手機殼：選顏色或放一張小圖</span>
                <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 10 }}>
                    <button
                        type="button"
                        className={`ui-btn ui-btn-small ${style.color === null ? "ui-btn-primary" : "ui-btn-outline"}`}
                        aria-pressed={style.color === null}
                        onClick={() => update({ color: null })}
                    >
                        跟主題
                    </button>
                    <label data-selected={style.color !== null ? "" : undefined} className={`ui-btn ui-btn-small ${style.color !== null ? "ui-btn-primary" : "ui-btn-outline"}`} style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                        自選顏色
                        <input
                            type="color"
                            aria-label="懸浮球背景色"
                            value={style.color ?? "#6688b5"}
                            onChange={event => update({ color: event.target.value })}
                            style={{ width: 22, height: 22, padding: 0, border: "none", background: "none" }}
                        />
                    </label>
                </span>
                <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 8 }}>
                    <button type="button" className="ui-btn ui-btn-small ui-btn-outline" onClick={() => fileRef.current?.click()}>
                        {style.image ? "換一張圖" : "放一張小圖"}
                    </button>
                    {style.image ? (
                        <button type="button" className="ui-btn ui-btn-small ui-btn-outline" onClick={() => { pickRef.current += 1; update({ image: null }); }}>
                            移除圖片
                        </button>
                    ) : null}
                    <input
                        ref={fileRef}
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={event => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            void handleFile(file);
                        }}
                    />
                </span>
                <span className="menu-desc settings-tools-menu-desc" style={{ marginTop: 8 }}>沒在用時的存在感</span>
                <span style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
                    {OPACITY_LEVELS.map(level => (
                        <button
                            key={level}
                            type="button"
                            aria-pressed={style.opacity === level}
                            className={`ui-btn ui-btn-small ${style.opacity === level ? "ui-btn-primary" : "ui-btn-outline"}`}
                            onClick={() => update({ opacity: level })}
                        >
                            {FLOAT_BALL_OPACITY_LABELS[level]}
                        </button>
                    ))}
                </span>
            </span>
        </div>
    );
}
