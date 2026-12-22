"use client";

// 記憶設定：整理節奏三檔（保留最近幾則原文／每幾則整理一次）。
// 只是一次設好兩個數字；目前的數字對不上任何一檔就顯示「自訂」，不會改掉使用者原本的設定。
import type { CSSProperties } from "react";
import { Gauge } from "lucide-react";
import type { MemoryConfig } from "@/lib/memory-types";
import { DEFAULT_SUMMARIZED_RAW_TAIL, SUMMARY_TIERS, matchSummaryTier, type SummaryTierId } from "@/lib/memory-types";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

export function SummaryTierRow({ config, onPick }: { config: MemoryConfig; onPick: (tier: SummaryTierId) => void }) {
    const current = matchSummaryTier(config);
    const keep = config.summarizedRawTail ?? DEFAULT_SUMMARIZED_RAW_TAIL;
    const every = config.summarizationEventInterval;
    return (
        <div className="menu-item mem-tier-item">
            <div className="mem-tier-head">
                <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.api } as CSSProperties}>
                    <Gauge size={22} strokeWidth={1.75} />
                </span>
                <div className="menu-label-group">
                    <span className="menu-label">整理節奏</span>
                    <span className="menu-desc">AI 直接讀最近 {keep} 則・每 {every} 則整理{current ? "" : "（自訂）"}</span>
                </div>
            </div>
            <div className="mem-tier-chips" role="radiogroup" aria-label="整理節奏">
                {SUMMARY_TIERS.map(tier => (
                    <button
                        key={tier.id}
                        type="button"
                        role="radio"
                        aria-checked={current === tier.id}
                        className="ui-chip mem-tier-chip"
                        {...(current === tier.id ? { "data-selected": "" } : {})}
                        onClick={() => onPick(tier.id)}
                    >
                        <span>{tier.label}</span>
                        <span className="mem-tier-nums">{tier.keep}/{tier.every}</span>
                    </button>
                ))}
            </div>
        </div>
    );
}
