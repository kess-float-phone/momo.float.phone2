"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Box, ChevronRight } from "lucide-react";
import { AuxApiPickerDialog } from "@/components/settings/aux-api-picker-dialog";
import { ensureSettingsStorageHydrated, loadApiConfigs, loadBindingConfig, saveBindingConfig } from "@/lib/settings-storage";
import { apiConfigDisplayName, describeEmbeddingSetup, embeddingSetupUsable, resolveEmbeddingSetup, type EmbeddingSetup } from "@/lib/embedding-setup";
import { embeddingCooldownUntilForConfig } from "@/lib/embedding-cooldown";
import { generateEmbedding } from "@/lib/memory-embedding";
import type { ApiConfig } from "@/lib/settings-types";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

const BINDINGS_EVENT = "settings-bindings-updated";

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
    const configId = setup.kind === "none" ? null : setup.config.id;
    const pausedUntil = configId ? embeddingCooldownUntilForConfig(configId) : null;
    const note = testResult?.text ?? (pausedUntil ? `連續失敗，暫停到 ${formatClock(pausedUntil)}` : null);

    const runTest = async () => {
        if (setup.kind === "none") return;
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
        <div className="menu-item mem-embedding-row">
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
                    <span className="menu-desc">{describeEmbeddingSetup(setup)}</span>
                </span>
                <ChevronRight size={16} className="mem-embedding-chevron" />
            </button>
            {usable ? (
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
                <AuxApiPickerDialog
                    label="向量 API"
                    emptyLabel="跟著全域預設"
                    options={apiConfigs.map(c => ({ id: c.id, name: apiConfigDisplayName(c) }))}
                    selectedValue={setup.kind === "chosen" ? setup.config.id : undefined}
                    onSelect={(value) => {
                        saveBindingConfig({ ...loadBindingConfig(), embeddingApiConfigId: value || undefined });
                        setPickerOpen(false);
                        setTestResult(null);
                        onChanged();
                    }}
                    onClose={() => setPickerOpen(false)}
                />
            ) : null}
        </div>
    );
}
