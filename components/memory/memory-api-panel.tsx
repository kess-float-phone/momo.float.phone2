"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { ArrowDownUp, Box, Brain, ChevronDown, type LucideIcon } from "lucide-react";
import { AuxApiPickerDialog } from "@/components/settings/aux-api-picker-dialog";
import { Input } from "@/components/ui/form";
import { determineBaseUrl, simpleLLMCall } from "@/lib/api-helpers";
import { apiConfigDisplayName, EMBEDDING_UNSET_EXPLAINER } from "@/lib/embedding-setup";
import { generateEmbedding, resolveEmbeddingModel } from "@/lib/memory-embedding";
import { embeddingCooldownUntilForConfig } from "@/lib/embedding-cooldown";
import { missingInMemoryApiForm, planMemoryApiSave, type MemoryApiForm, type MemoryApiSlot } from "@/lib/memory-api-slots";
import { requestRerank } from "@/lib/memory-rerank";
import { explainProviderError } from "@/lib/provider-error-text";
import { ensureSettingsStorageHydrated, loadApiConfigs, loadBindingConfig, saveApiConfigs, saveBindingConfig } from "@/lib/settings-storage";
import type { ApiConfig, BindingConfig } from "@/lib/settings-types";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

const SLOTS: { slot: MemoryApiSlot; label: string; use: string; empty: string; example: string; icon: LucideIcon; color: string }[] = [
    { slot: "memorySummaryApiConfigId", label: "整理 API", use: "把聊天整理成長期和核心記憶", empty: "跟著全域預設", example: "gpt-4o-mini", icon: Brain, color: BINDING_ACCENTS.memory },
    { slot: "embeddingApiConfigId", label: "向量 API", use: EMBEDDING_UNSET_EXPLAINER, empty: "不使用", example: "text-embedding-3-small", icon: Box, color: BINDING_ACCENTS.embedding },
    { slot: "rerankApiConfigId", label: "重排序 API", use: "選用：想起記憶時重新排序，沒設就不用", empty: "不使用", example: "rerank-v3.5", icon: ArrowDownUp, color: BINDING_ACCENTS.embedding },
];

/** 真的打一次，確認能用。只有按「測試並套用」才會呼叫。 */
async function testSlot(slot: MemoryApiSlot, config: ApiConfig): Promise<string> {
    if (slot === "embeddingApiConfigId") {
        const vector = await generateEmbedding("你好", config, { throwOnError: true, timeoutMs: 15000 });
        if (!vector) throw new Error("模型沒給向量資料，確認這是不是向量模型");
        return `維度 ${vector.length}`;
    }
    if (slot === "rerankApiConfigId") {
        const scores = await requestRerank(config, "今天喝了什麼", ["下午喝了熱可可。", "週末去看了展覽。"], 15000);
        if (!scores) throw new Error("沒有拿到排序結果，確認網址、金鑰和模型是不是重排序用的");
        return "有排出順序";
    }
    const result = await simpleLLMCall(config, [{ role: "user", content: "你好" }], { temperature: 0.2, max_tokens: 4096 });
    if (result.error || !result.content) throw new Error(result.error || "模型回了空內容");
    return "模型有回話";
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });

/** 記憶設定的「記憶用的 API」：三個放一起，直接填、測試成功就存好並套用。跟「API 設定」「API 套用規則」同一份資料。 */
export function MemoryApiPanel({ onChanged }: { onChanged?: () => void }) {
    const [data, setData] = useState<{ configs: ApiConfig[]; binding: BindingConfig } | null>(null);
    const [open, setOpen] = useState<MemoryApiSlot | null>(null);
    const refresh = useCallback(() => setData({ configs: loadApiConfigs(), binding: loadBindingConfig() }), []);
    useEffect(() => {
        let gone = false;
        void ensureSettingsStorageHydrated().then(() => { if (!gone) refresh(); });
        window.addEventListener("settings-bindings-updated", refresh);
        return () => { gone = true; window.removeEventListener("settings-bindings-updated", refresh); };
    }, [refresh]);
    if (!data) return null;
    return (
        <>
            <p className="menu-group-desc mx-2">記憶用的 API</p>
            <div className="menu-group mem-api-group">
                {SLOTS.map(item => (
                    <SlotRow
                        key={item.slot}
                        item={item}
                        data={data}
                        open={open === item.slot}
                        onToggle={() => setOpen(prev => prev === item.slot ? null : item.slot)}
                        onSaved={() => { refresh(); onChanged?.(); }}
                    />
                ))}
            </div>
            <p className="menu-group-desc mx-2">跟「API 設定」「API 套用規則」是同一份，在哪邊改都一樣。</p>
        </>
    );
}

function SlotRow({ item, data, open, onToggle, onSaved }: {
    item: (typeof SLOTS)[number];
    data: { configs: ApiConfig[]; binding: BindingConfig };
    open: boolean;
    onToggle: () => void;
    onSaved: () => void;
}) {
    const { slot, label, icon: Icon } = item;
    const chosen = data.configs.find(config => config.id === data.binding[slot]) ?? null;
    const fallback = slot === "memorySummaryApiConfigId" && !chosen ? data.configs.find(config => config.id === data.binding.globalDefaults.apiConfigId) ?? null : null;
    const wrongModel = slot === "embeddingApiConfigId" && chosen && !resolveEmbeddingModel(chosen);
    const pausedUntil = slot === "embeddingApiConfigId" && chosen ? embeddingCooldownUntilForConfig(chosen.id) : null;
    const state = pausedUntil ? `連續失敗，暫停到 ${clock(pausedUntil)}`
        : wrongModel ? `${apiConfigDisplayName(chosen)}（不是向量模型）`
        : chosen ? `使用中：${apiConfigDisplayName(chosen)}`
        : fallback ? `跟著全域預設：${apiConfigDisplayName(fallback)}`
        : item.use;
    return (
        <div className="mem-api-slot" data-open={open || undefined}>
            <button type="button" className="menu-item" aria-expanded={open} onClick={onToggle}>
                <span className="card-icon" style={{ "--icon-color": item.color } as CSSProperties}><Icon size={22} strokeWidth={1.75} /></span>
                <span className="menu-label-group">
                    <span className="menu-label">{label}</span>
                    <span className="menu-desc">{state}</span>
                </span>
                <span className="menu-right"><ChevronDown className="mem-api-chevron" size={16} /></span>
            </button>
            {open ? <SlotForm item={item} data={data} current={chosen} onSaved={onSaved} /> : null}
        </div>
    );
}

function SlotForm({ item, data, current, onSaved }: {
    item: (typeof SLOTS)[number];
    data: { configs: ApiConfig[]; binding: BindingConfig };
    current: ApiConfig | null;
    onSaved: () => void;
}) {
    const { slot, label } = item;
    const currentUrl = current ? determineBaseUrl(current) : "";
    const [form, setForm] = useState<MemoryApiForm>({ baseUrl: currentUrl, apiKey: "", model: current?.defaultModel ?? "" });
    const [testing, setTesting] = useState(false);
    const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
    const [picking, setPicking] = useState(false);
    const set = (patch: Partial<MemoryApiForm>) => { setForm(prev => ({ ...prev, ...patch })); setNote(null); };

    const run = async () => {
        const missing = missingInMemoryApiForm(form, current, currentUrl);
        if (missing) { setNote({ ok: false, text: missing }); return; }
        const plan = () => planMemoryApiSave(slot, form, current, currentUrl, loadApiConfigs(), loadBindingConfig(), `api-${Date.now()}`);
        setTesting(true);
        setNote(null);
        try {
            const detail = await testSlot(slot, plan().config);
            // 測試時別處可能改過，存的時候照最新的清單重算一次
            const next = plan();
            saveApiConfigs(next.configs);
            saveBindingConfig(next.binding);
            setForm(prev => ({ ...prev, apiKey: "" }));
            setNote({ ok: true, text: `可以用，已存好並套用（${detail}）` });
            onSaved();
        } catch (error) {
            // 就在這裡改，不用再叫人「到 API 設定」
            const text = (explainProviderError(error) ?? (error instanceof Error ? error.message : String(error))).replace(/到「API 設定」(檢查，)?/g, "");
            setNote({ ok: false, text: `還沒套用：${text.length > 90 ? `${text.slice(0, 90)}…` : text}` });
        } finally {
            setTesting(false);
        }
    };

    return (
        <div className="mem-api-form">
            <label><span className="menu-desc">網址</span><Input inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={testing} value={form.baseUrl} placeholder="https://api.example.com/v1" onChange={event => set({ baseUrl: event.target.value })} /></label>
            <label><span className="menu-desc">金鑰</span><Input type="password" autoComplete="new-password" spellCheck={false} disabled={testing} value={form.apiKey} placeholder={current?.apiKey ? "已經存好，不換就留空" : "貼上金鑰"} onChange={event => set({ apiKey: event.target.value })} /></label>
            <label><span className="menu-desc">模型</span><Input autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={testing} value={form.model} placeholder={item.example} onChange={event => set({ model: event.target.value })} /></label>
            {note ? <p className="mem-api-note" data-tone={note.ok ? "ok" : "warn"} role="status">{note.text}</p> : null}
            <div className="mem-api-actions">
                <button type="button" className="ui-btn ui-btn-outline" disabled={testing} onClick={() => setPicking(true)}>從已存的選</button>
                <button type="button" className="ui-btn ui-btn-primary" disabled={testing} onClick={() => void run()}>{testing ? "測試中…" : "測試並套用"}</button>
            </div>
            {picking ? (
                <AuxApiPickerDialog
                    label={label}
                    emptyLabel={item.empty}
                    options={data.configs.map(config => ({ id: config.id, name: apiConfigDisplayName(config) }))}
                    selectedValue={current?.id}
                    onSelect={value => {
                        const picked = data.configs.find(config => config.id === value);
                        saveBindingConfig({ ...loadBindingConfig(), [slot]: value || undefined });
                        set({ baseUrl: picked ? determineBaseUrl(picked) : "", apiKey: "", model: picked?.defaultModel ?? "" });
                        setPicking(false);
                        onSaved();
                    }}
                    onClose={() => setPicking(false)}
                />
            ) : null}
        </div>
    );
}
