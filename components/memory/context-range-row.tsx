"use client";

// 記憶設定：上下文範圍。自動調整＝跟著記憶整理走（已整理的原文不重讀，靠記憶找回）；
// 自訂範圍＝最近幾則（10–5000）。兩種模式都還受上面的短期預算管。
import type { CSSProperties } from "react";
import { MessagesSquare } from "lucide-react";
import type { MemoryConfig } from "@/lib/memory-types";
import {
    MAX_CONTEXT_MESSAGE_LIMIT,
    MIN_CONTEXT_MESSAGE_LIMIT,
    clampContextMessageLimit,
    resolveContextRangeMode,
} from "@/lib/context-range";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

export function ContextRangeRow({ config, onChange }: { config: MemoryConfig; onChange: (next: MemoryConfig) => void }) {
    const mode = resolveContextRangeMode(config);
    const limit = clampContextMessageLimit(config.contextMessageLimit);
    const icon = (
        <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.memory } as CSSProperties}>
            <MessagesSquare size={22} strokeWidth={1.75} />
        </span>
    );

    if (mode === "adaptive") {
        return (
            <div className="menu-item mem-range-item" data-testid="context-range-adaptive">
                <div className="mem-tier-head">
                    {icon}
                    <div className="menu-label-group">
                        <span className="menu-label">上下文範圍：自動調整</span>
                        <span className="menu-desc">模型不會重讀已整理的原文，較早的內容仍可透過記憶找回。</span>
                    </div>
                </div>
                <button
                    type="button"
                    className="ui-btn ui-btn-outline mem-range-btn"
                    onClick={() => onChange({ ...config, skipSummarizedRaw: false, contextMessageLimit: limit })}
                >
                    自訂範圍
                </button>
            </div>
        );
    }

    return (
        <div className="menu-item mem-range-item" data-testid="context-range-manual">
            <div className="mem-tier-head">
                {icon}
                <div className="menu-label-group">
                    <span className="menu-label">上下文最多讀取幾則</span>
                    <span className="menu-desc">含已整理過的原文</span>
                </div>
                <span className="ui-slider-value memory-slider-current">{limit}</span>
            </div>
            <input
                type="range"
                min={MIN_CONTEXT_MESSAGE_LIMIT}
                max={MAX_CONTEXT_MESSAGE_LIMIT}
                step={10}
                value={limit}
                onChange={e => onChange({ ...config, contextMessageLimit: clampContextMessageLimit(Number(e.target.value)) })}
                className="ui-slider mem-range-slider"
                aria-label="上下文最多讀取幾則"
            />
            <div className="mem-range-ends">
                <span>{MIN_CONTEXT_MESSAGE_LIMIT}（省用量）</span>
                <span>{MAX_CONTEXT_MESSAGE_LIMIT}（最多）</span>
            </div>
            <button
                type="button"
                className="ui-btn ui-btn-outline mem-range-btn"
                onClick={() => onChange({ ...config, skipSummarizedRaw: true })}
            >
                恢復自動調整
            </button>
        </div>
    );
}
