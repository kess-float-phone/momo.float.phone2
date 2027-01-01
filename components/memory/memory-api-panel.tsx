"use client";

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { ArrowDownUp, Box, Brain, ChevronDown, type LucideIcon } from "lucide-react";
import { VectorBackfill } from "@/components/memory/vector-backfill";
import { AuxApiPickerDialog } from "@/components/settings/aux-api-picker-dialog";
import { Input } from "@/components/ui/form";
import { determineBaseUrl, simpleLLMCall } from "@/lib/api-helpers";
import { explainApiFailure } from "@/lib/api-failure";
import { chatApiConfigs, nonChatApiKind, nonChatNote, withNonChatNote } from "@/lib/chat-api-configs";
import { apiConfigDisplayName } from "@/lib/embedding-setup";
import { generateEmbedding, resolveEmbeddingModel } from "@/lib/memory-embedding";
import { embeddingCooldownUntilForConfig } from "@/lib/embedding-cooldown";
import { memoryApiKeyFor, missingInMemoryApiForm, planMemoryApiSave, type MemoryApiForm, type MemoryApiSlot } from "@/lib/memory-api-slots";
import { requestRerank } from "@/lib/memory-rerank";
import { withoutSecrets } from "@/lib/plain-error";
import { explainProviderError } from "@/lib/provider-error-text";
import { ensureSettingsStorageHydrated, loadApiConfigs, loadBindingConfig, saveApiConfigs, saveBindingConfig } from "@/lib/settings-storage";
import type { ApiConfig, BindingConfig } from "@/lib/settings-types";
import { VECTOR_PROVIDERS, checkMemoryApiForm, vectorProviderOf, type ApiUrlProblem, type VectorProvider } from "@/lib/vector-providers";
import { BINDING_ACCENTS } from "@/lib/ui-accent-colors";

/** 每一種是做什麼的，各一句；API 設定和記憶設定寫一樣的 */
const SUMMARY_USE = "幫他記下聊過的事，用便宜的模型就好";
const VECTOR_USE = "幫他想起舊事，不能聊天";

const SLOTS: { slot: MemoryApiSlot; label: string; use: string; empty: string; example: string; icon: LucideIcon; color: string }[] = [
    { slot: "memorySummaryApiConfigId", label: "整理 API", use: SUMMARY_USE, empty: "跟著全域預設", example: "gpt-4o-mini", icon: Brain, color: BINDING_ACCENTS.memory },
    { slot: "embeddingApiConfigId", label: "向量 API", use: VECTOR_USE, empty: "不使用", example: "text-embedding-3-small", icon: Box, color: BINDING_ACCENTS.embedding },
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
    if (result.error || !result.content) throw new Error(result.rawError || result.error || "模型回了空內容");
    return "模型有回話";
}

type SlotData = { configs: ApiConfig[]; binding: BindingConfig };

const clock = (ms: number) => new Date(ms).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });

/** 這一格現在用哪一組，一句話。整理沒選就跟著全域預設；向量、重排序沒選就是沒用，回 null。 */
function slotState(slot: MemoryApiSlot, data: SlotData): string | null {
    const chosen = data.configs.find(config => config.id === data.binding[slot]);
    if (!chosen) {
        const fallback = slot === "memorySummaryApiConfigId" ? data.configs.find(config => config.id === data.binding.globalDefaults.apiConfigId) : undefined;
        return fallback ? `跟著全域預設：${withNonChatNote(apiConfigDisplayName(fallback), fallback, data.binding)}` : null;
    }
    const name = apiConfigDisplayName(chosen);
    if (slot === "memorySummaryApiConfigId") return `使用中：${withNonChatNote(name, chosen, data.binding)}`;
    if (slot !== "embeddingApiConfigId") return `使用中：${name}`;
    const pausedUntil = embeddingCooldownUntilForConfig(chosen.id);
    return pausedUntil ? `連續失敗，暫停到 ${clock(pausedUntil)}` : resolveEmbeddingModel(chosen) ? `使用中：${name}` : `${name}（不是向量模型）`;
}

const ZONES = {
    memorySummaryApiConfigId: { title: "整理記憶", desc: SUMMARY_USE, none: "還沒有可用的聊天 API", add: "另外選一組" },
    embeddingApiConfigId: { title: "向量記憶", desc: VECTOR_USE, none: "還沒設定", add: "設定向量" },
} as const;

/** API 設定頁的「整理記憶」「向量記憶」：跟記憶設定同一張表單、同一份資料。focus 換新的數字＝打開表單並捲到這裡。 */
export function MemoryApiZone({ slot, data, onSaved, focus = 0, children }: {
    slot: keyof typeof ZONES;
    data: SlotData;
    onSaved: () => void;
    focus?: number;
    children?: React.ReactNode;
}) {
    const zone = ZONES[slot], item = SLOTS.find(entry => entry.slot === slot)!;
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLElement | null>(null);
    useEffect(() => {
        if (!focus) return;
        setOpen(true);
        const timer = setTimeout(() => box.current?.scrollIntoView?.({ block: "start" }), 80);
        return () => clearTimeout(timer);
    }, [focus]);
    const chosen = data.configs.find(config => config.id === data.binding[slot]) ?? null;
    const state = slotState(slot, data) ?? zone.none;
    // 向量那組在下面自己有一列，正常用著就不重複寫
    const listed = slot === "embeddingApiConfigId" && chosen && nonChatApiKind(chosen, data.binding) && state.startsWith("使用中");
    return (
        <section ref={box} className="ui-config-card api-zone" style={{ padding: "12px" }}>
            <div className="api-zone-head">
                <span className="api-zone-title" role="heading" aria-level={3}>{zone.title}</span>
                <button type="button" className="ui-link-btn ts-13" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? "收起" : chosen ? "更改" : zone.add}</button>
            </div>
            <span className="menu-desc">{zone.desc}</span>
            {listed ? null : <span className="api-zone-state">{state}</span>}
            {children}
            {open ? <SlotForm item={item} data={data} current={chosen} onSaved={onSaved} /> : null}
            {slot === "embeddingApiConfigId" ? <VectorBackfill /> : null}
        </section>
    );
}

/** 記憶設定的「記憶用的 API」：三個放一起，直接填、測試成功就存好並套用。跟「API 設定」「API 套用規則」同一份資料。 */
export function MemoryApiPanel({ onChanged }: { onChanged?: () => void }) {
    const [data, setData] = useState<SlotData | null>(null);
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
    data: SlotData;
    open: boolean;
    onToggle: () => void;
    onSaved: () => void;
}) {
    const { slot, label, icon: Icon } = item;
    const chosen = data.configs.find(config => config.id === data.binding[slot]) ?? null;
    const state = slotState(slot, data);
    return (
        <div className="mem-api-slot" data-open={open || undefined}>
            <button type="button" className="menu-item" aria-expanded={open} onClick={onToggle}>
                <span className="card-icon" style={{ "--icon-color": item.color } as CSSProperties}><Icon size={22} strokeWidth={1.75} /></span>
                <span className="menu-label-group">
                    <span className="menu-label">{label}</span>
                    {slot === "rerankApiConfigId" ? <span className="menu-desc">{state ?? item.use}</span> : (
                        <>
                            <span className="menu-desc">{item.use}</span>
                            {state ? <span className="menu-desc">{state}</span> : null}
                        </>
                    )}
                </span>
                <span className="menu-right"><ChevronDown className="mem-api-chevron" size={16} /></span>
            </button>
            {open ? <SlotForm item={item} data={data} current={chosen} onSaved={onSaved} /> : null}
            {slot === "embeddingApiConfigId" ? <VectorBackfill /> : null}
        </div>
    );
}

function SlotForm({ item, data, current, onSaved }: {
    item: (typeof SLOTS)[number];
    data: SlotData;
    current: ApiConfig | null;
    onSaved: () => void;
}) {
    const { slot, label } = item;
    const vector = slot === "embeddingApiConfigId";
    // 重排序的表單先照舊，只有整理和向量有檢查和分開說的錯誤
    const guided = slot !== "rerankApiConfigId";
    const keyId = useId();
    const currentUrl = current ? determineBaseUrl(current) : "";
    const currentForm: MemoryApiForm = { baseUrl: currentUrl, apiKey: "", model: current?.defaultModel ?? "" };
    const presetForm = (preset: VectorProvider | null): MemoryApiForm => ({ baseUrl: preset?.baseUrl ?? "", apiKey: "", model: preset?.model ?? "" });
    // 向量：沒設過就先選好第一家
    const [provider, setProvider] = useState<VectorProvider | null>(() => !vector ? null : current ? vectorProviderOf(currentUrl) : VECTOR_PROVIDERS[0]);
    const [form, setForm] = useState<MemoryApiForm>(() => current ? currentForm : presetForm(provider));
    // 選了一家之後網址和模型收成一行，要改再點開
    const [editing, setEditing] = useState(false);
    const [testing, setTesting] = useState(false);
    const [note, setNote] = useState<{ ok: boolean; text: string; detail?: string; fix?: ApiUrlProblem["fix"] } | null>(null);
    const [picking, setPicking] = useState(false);
    const set = (patch: Partial<MemoryApiForm>) => { setForm(prev => ({ ...prev, ...patch })); setNote(null); };
    const showFields = !vector || !provider || editing;
    const example = (text: string) => guided ? `例如 ${text}` : text;

    const chooseProvider = (next: VectorProvider | null) => {
        setProvider(next);
        setEditing(false);
        // 換一家就清掉剛貼的金鑰；選回現在用的那家，還原原本的
        const same = Boolean(current) && (vectorProviderOf(currentUrl)?.id ?? null) === (next?.id ?? null);
        set(same ? currentForm : presetForm(next));
    };

    const run = async () => {
        const problem = guided ? checkMemoryApiForm(slot, form, current, currentUrl) : null;
        const missing = guided ? null : missingInMemoryApiForm(slot, form, current, currentUrl);
        if (problem || missing) { setNote({ ok: false, text: problem?.text ?? missing!, fix: problem?.fix }); return; }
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
            const key = memoryApiKeyFor(form, current, currentUrl);
            if (guided) {
                const failure = explainApiFailure(error, key);
                if (failure.kind === "url" || failure.kind === "model") setEditing(true);
                setNote({ ok: false, text: `還沒套用：${failure.text}`, detail: failure.detail });
                return;
            }
            // 就在這裡改，不用再叫人「到 API 設定」
            const text = withoutSecrets(explainProviderError(error) ?? (error instanceof Error ? error.message : String(error)), key).replace(/到「API 設定」(檢查，)?/g, "");
            setNote({ ok: false, text: `還沒套用：${text.length > 90 ? `${text.slice(0, 90)}…` : text}` });
        } finally {
            setTesting(false);
        }
    };

    const options = slot === "memorySummaryApiConfigId" ? chatApiConfigs(data.configs, data.binding, current?.id) : data.configs;
    const modelField = <label><span className="menu-desc">模型</span><Input autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={testing} value={form.model} placeholder={example(item.example)} onChange={event => set({ model: event.target.value })} /></label>;
    return (
        <div className="mem-api-form">
            {slot === "memorySummaryApiConfigId" ? <span className="menu-desc mem-api-tip"><span>不用跟聊天同一個，</span><span>便宜、快的就好，例如 Flash</span></span> : null}
            {vector ? (
                <div className="mem-api-providers" role="group" aria-label="先選一家">
                    {[...VECTOR_PROVIDERS, null].map(item => (
                        <button
                            key={item?.id ?? "other"}
                            type="button"
                            className={`settings-pill${item?.id === provider?.id ? " is-primary" : ""}`}
                            aria-pressed={item?.id === provider?.id}
                            disabled={testing}
                            onClick={() => chooseProvider(item)}
                        >
                            {item?.name ?? "其他"}
                        </button>
                    ))}
                </div>
            ) : null}
            {showFields ? (
                <>
                    <label><span className="menu-desc">網址</span><Input inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={testing} value={form.baseUrl} placeholder={example("https://api.example.com/v1")} onChange={event => set({ baseUrl: event.target.value })} /></label>
                    {vector ? modelField : null}
                </>
            ) : (
                <div className="mem-api-filled">
                    <span className="menu-desc"><span>{`已填好：${form.baseUrl.replace(/^https?:\/\//i, "")}，`}</span><span>{form.model}</span></span>
                    <button type="button" className="ui-link-btn ts-13" disabled={testing} onClick={() => setEditing(true)}>修改</button>
                </div>
            )}
            <div className="mem-api-key">
                <label className="menu-desc" htmlFor={keyId}>金鑰</label>
                {provider ? <a className="ui-link-btn ts-13" href={provider.keyUrl} target="_blank" rel="noopener noreferrer">去拿金鑰</a> : null}
                <Input id={keyId} type="password" autoComplete="new-password" spellCheck={false} disabled={testing} value={form.apiKey} placeholder={current?.apiKey && (!vector || vectorProviderOf(currentUrl)?.id === provider?.id) ? "已經存好，不換就留空" : "貼上金鑰"} onChange={event => set({ apiKey: event.target.value.trim() })} />
            </div>
            {vector ? null : modelField}
            {note ? (
                <div className="mem-api-note" data-tone={note.ok ? "ok" : "warn"} role="status">
                    {note.text}
                    {note.detail ? <details><summary>看詳細</summary>{note.detail}</details> : null}
                </div>
            ) : null}
            {note?.fix ? <button type="button" className="settings-pill" onClick={() => {
                const fixed = { ...form, ...note.fix };
                set(note.fix!);
                if (vector) { setProvider(vectorProviderOf(fixed.baseUrl)); setEditing(false); }
            }}>改成正確的</button> : null}
            <div className="mem-api-actions">
                <button type="button" className="settings-pill" disabled={testing} onClick={() => setPicking(true)}>從已存的選</button>
                <button type="button" className="settings-pill is-primary" disabled={testing} onClick={() => void run()}>{testing ? "測試中…" : "測試並套用"}</button>
            </div>
            {picking ? (
                <AuxApiPickerDialog
                    label={label}
                    emptyLabel={item.empty}
                    options={options.map(config => ({ id: config.id, name: apiConfigDisplayName(config), note: slot === "memorySummaryApiConfigId" ? nonChatNote(config, data.binding) : undefined }))}
                    selectedValue={current?.id}
                    onSelect={value => {
                        const picked = data.configs.find(config => config.id === value);
                        saveBindingConfig({ ...loadBindingConfig(), [slot]: value || undefined });
                        const preset = !vector ? null : picked ? vectorProviderOf(determineBaseUrl(picked)) : VECTOR_PROVIDERS[0];
                        setProvider(preset);
                        setEditing(false);
                        set(picked ? { baseUrl: determineBaseUrl(picked), apiKey: "", model: picked.defaultModel ?? "" } : presetForm(preset));
                        setPicking(false);
                        onSaved();
                    }}
                    onClose={() => setPicking(false)}
                />
            ) : null}
        </div>
    );
}
