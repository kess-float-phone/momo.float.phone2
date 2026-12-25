// components/chat/state-values-panel.tsx

import type { StateValue } from "@/lib/chat-storage";

// 同一片天空的深淺，未知項目仍依名稱穩定配色。
const KNOWN_COLORS: Record<string, string> = {
    "好感度": "color-mix(in srgb,var(--c-icon-active) 30%,var(--ui-sky))",
    "佔有慾": "color-mix(in srgb,var(--c-icon-active) 85%,var(--ui-sky))",
    "焦慮值": "color-mix(in srgb,var(--c-icon-active) 10%,var(--ui-sky))",
    "信任":   "color-mix(in srgb,var(--c-icon-active) 60%,var(--ui-sky))",
    "憤怒":   "color-mix(in srgb,var(--c-icon-active) 70%,var(--ui-sky))",
    "嫉妒":   "color-mix(in srgb,var(--c-icon-active) 20%,var(--ui-sky))",
    "依賴":   "color-mix(in srgb,var(--c-icon-active) 100%,var(--ui-sky))",
    "安全感": "color-mix(in srgb,var(--c-icon-active) 40%,var(--ui-sky))",
};

function hashColor(name: string): string {
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
        hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    const depth = Math.abs(hash % 80) + 10;
    return `color-mix(in srgb,var(--c-icon-active) ${depth}%,var(--ui-sky))`;
}

function getColor(name: string): string {
    return KNOWN_COLORS[name] || hashColor(name);
}

type Props = {
    stateValues: StateValue[];
};

export function StateValuesPanel({ stateValues }: Props) {
    if (!stateValues || stateValues.length === 0) return null;

    return (
        <div className="state-panel">
            {stateValues.map((sv) => {
                const color = getColor(sv.name);
                const isHigh = sv.value > 80;
                return (
                    <div key={sv.name} className="flex items-center gap-1.5">
                        <span className="w-12 text-right ts-10 text-[var(--c-text)] font-medium shrink-0 leading-none">
                            {sv.name}
                        </span>
                        <div className="state-bar-track">
                            <div
                                className="state-bar-fill"
                                style={{
                                    width: `${sv.value}%`,
                                    background: `linear-gradient(90deg, color-mix(in srgb, ${color} 40%, transparent), color-mix(in srgb, ${color} 80%, transparent))`,
                                }}
                                {...(isHigh ? { "data-high": "" } : {})}
                            />
                        </div>
                        <span className="w-[22px] text-right ts-10 font-mono text-[var(--c-text)] font-semibold shrink-0 leading-none">
                            {Math.round(sv.value)}
                        </span>
                    </div>
                );
            })}
        </div>
    );
}
