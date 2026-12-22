"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Box, ChevronRight, X } from "lucide-react";
import { AuxApiPickerDialog } from "@/components/settings/aux-api-picker-dialog";
import { ensureSettingsStorageHydrated, loadApiConfigs, loadBindingConfig, saveBindingConfig } from "@/lib/settings-storage";
import { EMBEDDING_UNSET_EXPLAINER, apiConfigDisplayName, describeEmbeddingSetup, embeddingSetupUsable, resolveEmbeddingSetup, type EmbeddingSetup } from "@/lib/embedding-setup";
import { embeddingCooldownUntilForConfig } from "@/lib/embedding-cooldown";
import { generateEmbedding } from "@/lib/memory-embedding";
import { kvGet, kvSet } from "@/lib/kv-db";
import type { ApiConfig } from "@/lib/settings-types";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

const BINDINGS_EVENT = "settings-bindings-updated";
/** 記憶庫首頁「設向量 API」提示收起了（只記在這台裝置，不進備份）。 */
export const EMBEDDING_HINT_DISMISSED_KV_KEY = "float_embedding_hint_dismissed_v1";

/** 目前向量 API 的解析結果；選擇視窗改了或其他頁改了繫結都會更新。 */
export function useEmbeddingSetup(): { setup: EmbeddingSetup | null; apiConfigs: ApiConfig[]; refresh: () => void } {
    const [state, setState] = useState<{ setup: EmbeddingSetup | null; apiConfigs: ApiConfig[] }>({ setup: null, apiConfigs: [] });
    const refresh = useCallback(() => {
        const apiConfigs = loadApiConfigs();
        setState({ setup: resolveEmbeddingSetup(loadBindingConfig(), apiConfigs), apiConfigs });
    }, []);
    useEffect(() => {
        let cancelled = false;
        void ensureSettingsStorageHydrated().then(() => { if (!cancelled) refresh(); });
        window.addEventListener(BINDINGS_EVENT, refresh);
        return () => {
            cancelled = true;
            window.removeEventListener(BINDINGS_EVENT, refresh);
        };
    }, [refresh]);
    return { ...state, refresh };
}

/** 向量 API 選擇視窗：跟 API 套用規則頁同一個元件，選了直接存進繫結設定。 */
export function EmbeddingApiPicker({ setup, apiConfigs, onClose, onChanged }: {
    setup: EmbeddingSetup;
    apiConfigs: ApiConfig[];
    onClose: () => void;
    onChanged: () => void;
}) {
    return (
        <AuxApiPickerDialog
            label="向量 API"
            emptyLabel="不使用"
            options={apiConfigs.map(c => ({ id: c.id, name: apiConfigDisplayName(c) }))}
            selectedValue={setup.kind === "chosen" ? setup.config.id : undefined}
            onSelect={(value) => {
                saveBindingConfig({ ...loadBindingConfig(), embeddingApiConfigId: value || undefined });
                onClose();
                onChanged();
            }}
            onClose={onClose}
        />
    );
}

const formatClock = (ms: number) => {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export function EmbeddingApiRow({ setup, apiConfigs, onChanged }: {
    setup: EmbeddingSetup | null;
    apiConfigs: ApiConfig[];
    onChanged: () => void;
}) {
    const [pickerOpen, setPickerOpen] = useState(false);
    const [testing, setTesting] = useState(false);
    const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

    if (!setup) return null;
    const usable = embeddingSetupUsable(setup);
    const configId = setup.kind === "chosen" ? setup.config.id : null;
    const pausedUntil = configId ? embeddingCooldownUntilForConfig(configId) : null;
    const note = testResult?.text ?? (pausedUntil ? `連續失敗，暫停到 ${formatClock(pausedUntil)}` : null);

    const runTest = async () => {
        if (setup.kind !== "chosen") return;
        setTesting(true);
        setTestResult(null);
        try {
            const vector = await generateEmbedding("你好", setup.config, { throwOnError: true, timeoutMs: 15000 });
            setTestResult(vector ? { ok: true, text: `可以用，維度 ${vector.length}` } : { ok: false, text: "失敗：沒有回傳向量" });
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            setTestResult({ ok: false, text: `失敗：${message.length > 80 ? `${message.slice(0, 80)}…` : message}` });
        } finally {
            setTesting(false);
        }
    };

    return (
        <div className="menu-item mem-embedding-row" data-embedding-row="">
            <button
                type="button"
                className="mem-embedding-main"
                aria-haspopup="dialog"
                onClick={() => setPickerOpen(true)}
            >
                <span className="card-icon" style={{ "--icon-color": BINDING_ACCENTS.embedding } as CSSProperties}>
                    <Box size={22} strokeWidth={1.75} />
                </span>
                <span className="menu-label-group">
                    <span className="menu-label">向量 API</span>
                    <span className="menu-desc">{setup.kind === "none" ? EMBEDDING_UNSET_EXPLAINER : describeEmbeddingSetup(setup)}</span>
                </span>
                {setup.kind === "none" ? null : <ChevronRight size={16} className="mem-embedding-chevron" />}
            </button>
            {setup.kind === "none" ? (
                <button
                    type="button"
                    className="ui-btn mem-embed-cta mem-embedding-test"
                    aria-haspopup="dialog"
                    onClick={() => setPickerOpen(true)}
                >
                    去設定
                </button>
            ) : usable ? (
                <button
                    type="button"
                    className="ui-btn ui-btn-outline mem-embedding-test"
                    disabled={testing}
                    onClick={() => void runTest()}
                >
                    {testing ? "測試中…" : "測試"}
                </button>
            ) : null}
            {note ? (
                <span className="mem-embedding-note" data-tone={testResult?.ok ? "ok" : "warn"} role="status">{note}</span>
            ) : null}
            {pickerOpen ? (
                <EmbeddingApiPicker
                    setup={setup}
                    apiConfigs={apiConfigs}
                    onClose={() => setPickerOpen(false)}
                    onChanged={() => { setTestResult(null); onChanged(); }}
                />
            ) : null}
        </div>
    );
}

/**
 * 記憶庫首頁的小提示：向量召回開著、卻沒有可用的向量 API 時才出現；收起後這台裝置不再顯示。
 */
export function EmbeddingSetupHint({ setup, apiConfigs, vectorRecallEnabled, onChanged }: {
    setup: EmbeddingSetup | null;
    apiConfigs: ApiConfig[];
    vectorRecallEnabled: boolean;
    onChanged: () => void;
}) {
    const [dismissed, setDismissed] = useState(() => kvGet(EMBEDDING_HINT_DISMISSED_KV_KEY) === "1");
    const [pickerOpen, setPickerOpen] = useState(false);
    if (!setup || dismissed || !vectorRecallEnabled || embeddingSetupUsable(setup)) return null;
    return (
        <div className="mem-embed-hint" role="note">
            <span className="mem-embed-hint-text">{EMBEDDING_UNSET_EXPLAINER}</span>
            <div className="mem-embed-hint-actions">
                <button type="button" className="ui-btn mem-embed-cta mem-embed-hint-btn" aria-haspopup="dialog" onClick={() => setPickerOpen(true)}>
                    去設定
                </button>
                <button
                    type="button"
                    className="mem-embed-hint-close"
                    aria-label="不再提示"
                    onClick={() => {
                        kvSet(EMBEDDING_HINT_DISMISSED_KV_KEY, "1");
                        setDismissed(true);
                    }}
                >
                    <X size={16} />
                </button>
            </div>
            {pickerOpen ? (
                <EmbeddingApiPicker setup={setup} apiConfigs={apiConfigs} onClose={() => setPickerOpen(false)} onChanged={onChanged} />
            ) : null}
        </div>
    );
}
