"use client";

import { HeaderAction } from "@/components/ui/header-action";
import { currentPresetName } from "@/lib/preset-brand-lines";
import { HouseProsePage, HouseProseRow } from "./house-prose-row";
import { useState, useEffect, useRef, useContext, useCallback, useMemo } from "react";
import { Plus, Upload, Download, Trash2, RotateCcw, ChevronLeft, ChevronDown, GripVertical, MessageSquare, AlertCircle, Maximize2, Copy, Replace, CheckSquare, Check, Filter, MoreHorizontal, ListOrdered } from "lucide-react";
import {
    loadPresets,
    savePresets,
    createPreset,
    parsePresetFromJson,
    resetBuiltinPreset,
    UNSUPPORTED_IMPORT_FORMAT,
} from "@/lib/settings-storage";
import { applyRecallPlacement, createBuiltinPreset, recallPlacementText } from "@/lib/builtin-preset";
import { currentPresetText } from "@/lib/preset-current";
import type { GenerationParameterKey, PresetConfig, Prompt, PromptOrderEntry } from "@/lib/settings-types";
import {
    GENERATION_PARAMETER_KEYS,
    resolveEnabledGenerationParameters,
} from "@/lib/generation-parameters";
import {
    areTagsEqual,
    CONTENT_SCOPE_TAG_GROUPS,
    getPromptTags as getScopedPromptTags,
    getTagsLabel,
    resolveContentTagLabel,
    type TagGroupProfile,
} from "@/lib/content-tag-utils";
import { buildCustomAppTagGroups, findTagGroupForTags, flattenTagGroups } from "@/lib/custom-app-tag-profiles";
import { CUSTOM_APPS_UPDATED_EVENT, loadInstalledCustomApps } from "@/lib/custom-app-storage";
import type { InstalledCustomApp } from "@/lib/custom-app-types";
import { SettingsContext } from "../phone-settings-app";
import { LineListTextarea } from "./line-list-textarea";
import { useListScroll } from "./use-list-scroll";
import { describeDeleteImpact } from "@/lib/settings-delete-notice";
import { parseStripTexts } from "@/lib/line-list";
import { BottomSheet, ConfirmDialog, TextExpandModal } from "@/components/ui/modal";
import { SortSheet, applySortOrder } from "@/components/ui/sort-sheet";
import { SwipeActionRow, useSwipeActions } from "@/components/ui/swipe-actions";
import { notifyMascotPageContext } from "@/lib/mascot-events";
import { useTouchSort } from "@/lib/use-touch-sort";
import { resolveGroupDrop } from "@/lib/preset-drag";

// ── Tag helpers for backward compat (tags[] > featureTag + followUpOnly) ──
function getPromptTags(p: Prompt): string[] {
    return getScopedPromptTags(p);
}

/** 條目是否命中選中的 App 大類集合（多選；空集合視為未篩選，全部命中）。 */
function matchesSelectedAppTags(p: Prompt, tags: Set<string>, tagGroups: TagGroupProfile[] = CONTENT_SCOPE_TAG_GROUPS): boolean {
    if (!tags || tags.size === 0) return true;
    const pt = getPromptTags(p);
    if (tags.has("__universal__") && pt.length === 0) return true;
    for (const t of tags) {
        if (t === "__universal__") continue;
        if (pt.includes(t)) return true;
    }
    // 一個 App 可以有好幾個主標籤，選單只記第一個：照條目歸在哪個 App 再對一次
    const group = pt.length > 0 ? findTagGroupForTags(tagGroups, pt) : undefined;
    return Boolean(group && tags.has(group.tags[0]));
}

function getPromptTagGroup(p: Prompt, tagGroups = CONTENT_SCOPE_TAG_GROUPS) {
    const tags = getPromptTags(p);
    return findTagGroupForTags(tagGroups, tags) ?? tagGroups[0];
}

function getPromptTagMinor(p: Prompt, group = getPromptTagGroup(p)) {
    const tags = getPromptTags(p);
    return group.minors.find(minor => areTagsEqual(minor.tags, tags)) ?? group.minors[0];
}

function getPromptTagsLabel(p: Prompt, tagProfiles = flattenTagGroups(CONTENT_SCOPE_TAG_GROUPS)): string {
    return getTagsLabel(getPromptTags(p), tagProfiles);
}

function getPromptTagsInlineLabel(p: Prompt): string {
    const tags = getPromptTags(p);
    return tags.length > 0 ? tags.map(resolveContentTagLabel).join(" · ") : "通用";
}

function setPromptTags(tags: string[]): Partial<Prompt> {
    return {
        tags: tags.length > 0 ? tags : undefined,
        featureTag: undefined,
        followUpOnly: undefined,
    };
}

// ── Marker 名稱自動識別（手動編輯與桌寵填表共用） ──
// marker 條目靠 identifier 注入內容，條目名稱命中下表時自動補齊 identifier + marker。
const READ_FAILED = "檔案讀不出來，再選一次。";
const MARKER_NAMES: Record<string, string> = {
    "◇ 使用者人設": "personaDescription", "◇ 世界書（角色前）": "worldInfoBefore",
    "◇ 角色描述": "charDescription", "◇ 角色性格": "charPersonality",
    "◇ 角色關係": "characterRelations",
    "◇ 世界書（角色後）": "worldInfoAfter",
    "◇ 日程": "calendarSchedule",
    "◇ 核心記憶": "memoryCore", "◇ 長期記憶": "memoryLongTerm",
    "◇ [短期記憶]": "shortTermMemory",
};

// 寬鬆匹配：忽略 ◇ 字首、空白和方括號，"使用者人設" / "◇ 使用者人設" 都能命中
function normalizeMarkerName(name: string): string {
    return name.replace(/[◇\s\[\]]/g, "");
}

const MARKER_NAMES_NORMALIZED: Record<string, string> = Object.fromEntries(
    Object.entries(MARKER_NAMES).map(([name, id]) => [normalizeMarkerName(name), id])
);

function matchMarkerByName(name: string): string | null {
    return MARKER_NAMES_NORMALIZED[normalizeMarkerName(name)] ?? null;
}

// 構建「有序 + 孤兒」的條目列表，並按 identifier 去重。
// 若 prompt_order 含重複 entry 或 prompts 含重複 identifier，會導致同一條目渲染多次、
// reorder 索引錯位、touch 拖拽拖到錯誤的條目；這裡統一保首個出現，保證渲染與重排檢視唯一。
function buildDisplayedPrompts(preset: PresetConfig): Prompt[] {
    const seen = new Set<string>();
    const out: Prompt[] = [];
    const push = (p?: Prompt) => {
        if (p && !seen.has(p.identifier)) {
            seen.add(p.identifier);
            out.push(p);
        }
    };
    if (preset.prompt_order && preset.prompt_order.length > 0) {
        for (const e of preset.prompt_order) {
            push(preset.prompts.find(x => x.identifier === e.identifier));
        }
    }
    for (const p of preset.prompts || []) push(p);
    return out;
}

type AppFilterMode = "highlight" | "only-show" | "collapse" | "group-collapse";

const GENERATION_PARAMETER_OPTIONS: Array<{ key: GenerationParameterKey; label: string; title: string }> = [
    { key: "temperature", label: "溫度", title: "溫度（Temperature）" },
    { key: "top_p", label: "Top P", title: "Top P" },
    { key: "top_k", label: "Top K", title: "Top K" },
    { key: "min_p", label: "Min P", title: "Min P" },
    { key: "top_a", label: "Top A", title: "Top A" },
    { key: "repetition_penalty", label: "重複懲罰", title: "重複懲罰（Repetition Penalty）" },
    { key: "frequency_penalty", label: "頻率懲罰", title: "頻率懲罰（Frequency Penalty）" },
    { key: "presence_penalty", label: "存在懲罰", title: "存在懲罰（Presence Penalty）" },
    { key: "max_tokens", label: "回覆上限", title: "回覆長度上限（Max Tokens）" },
];

type PromptRenderItem =
    | { type: "item"; prompt: Prompt }
    | { type: "collapsed"; prompts: Prompt[]; groupKey: string; label: string }
    | { type: "collapse-header"; groupKey: string; label: string; count: number };

function buildPromptRenderItems(
    preset: PresetConfig,
    tagGroups: TagGroupProfile[],
    filterMode: AppFilterMode,
    filterTags: Set<string>,
    expandedGroups: Set<string>,
): PromptRenderItem[] {
    const allPrompts = buildDisplayedPrompts(preset);
    const matchesFilter = (prompt: Prompt) => matchesSelectedAppTags(prompt, filterTags, tagGroups);
    const hasFilter = filterTags.size > 0;

    if (filterMode === "only-show" && hasFilter) {
        return allPrompts.filter(matchesFilter).map(prompt => ({ type: "item", prompt }));
    }

    const getGroupKey = (prompt: Prompt): string => {
        const promptTags = getPromptTags(prompt);
        if (promptTags.length === 0) return "__universal__";
        const group = findTagGroupForTags(tagGroups, promptTags);
        return group?.tags[0] || promptTags[0];
    };
    const getGroupLabel = (tag: string): string => {
        if (tag === "__universal__") return "通用";
        return tagGroups.find(group => group.tags[0] === tag)?.label || tag;
    };

    if (filterMode !== "collapse" && filterMode !== "group-collapse") {
        return allPrompts.map(prompt => ({ type: "item", prompt }));
    }

    const makeCollapsedOrExpanded = (prompts: Prompt[], key: string, label: string): PromptRenderItem[] => {
        if (expandedGroups.has(key)) {
            return [
                { type: "collapse-header", groupKey: key, label, count: prompts.length },
                ...prompts.map(prompt => ({ type: "item" as const, prompt })),
            ];
        }
        return [{ type: "collapsed", prompts, groupKey: key, label }];
    };
    const participates = (prompt: Prompt): boolean => !hasFilter || matchesFilter(prompt);

    if (filterMode === "group-collapse") {
        const byGroup = new Map<string, Prompt[]>();
        for (const prompt of allPrompts) {
            if (!participates(prompt)) continue;
            const groupKey = getGroupKey(prompt);
            const group = byGroup.get(groupKey) || [];
            group.push(prompt);
            byGroup.set(groupKey, group);
        }

        const result: PromptRenderItem[] = [];
        const seenGroups = new Set<string>();
        for (const prompt of allPrompts) {
            if (!participates(prompt)) {
                result.push({ type: "item", prompt });
                continue;
            }
            const groupKey = getGroupKey(prompt);
            if (seenGroups.has(groupKey)) continue;
            seenGroups.add(groupKey);
            const group = byGroup.get(groupKey) || [];
            if (group.length >= 2) {
                result.push(...makeCollapsedOrExpanded(group, `g-${groupKey}`, getGroupLabel(groupKey)));
            } else {
                result.push({ type: "item", prompt });
            }
        }
        return result;
    }

    const result: PromptRenderItem[] = [];
    let index = 0;
    let segmentIndex = 0;
    while (index < allPrompts.length) {
        const prompt = allPrompts[index];
        const groupKey = getGroupKey(prompt);
        if (!participates(prompt)) {
            result.push({ type: "item", prompt });
            index += 1;
            continue;
        }

        const group: Prompt[] = [];
        let nextIndex = index;
        while (
            nextIndex < allPrompts.length
            && participates(allPrompts[nextIndex])
            && getGroupKey(allPrompts[nextIndex]) === groupKey
        ) {
            group.push(allPrompts[nextIndex]);
            nextIndex += 1;
        }
        if (group.length >= 2) {
            result.push(...makeCollapsedOrExpanded(
                group,
                `g-${groupKey}-seg${segmentIndex++}`,
                getGroupLabel(groupKey),
            ));
        } else {
            result.push({ type: "item", prompt });
        }
        index = nextIndex;
    }
    return result;
}

const MASCOT_PRESET_STORAGE_TOOL_NAMES = new Set([
    "建立劇情預設",
    "克隆內建預設",
    "複製預設",
    "新增預設條目",
    "更新預設條目",
    "更新預設資訊",
]);

/** 出廠就有的條目：刪掉要說清楚後果和怎麼找回來 */
const isFactoryEntry = (identifier: string): boolean => createBuiltinPreset().prompts.some(prompt => prompt.identifier === identifier);

const AutoResizeTextarea = ({ value, onChange, placeholder, style, rows = 1, className }: { value: string, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void, placeholder?: string, style?: React.CSSProperties, rows?: number, className?: string }) => {
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        if (textareaRef.current) {
            textareaRef.current.style.height = 'auto';
            textareaRef.current.style.height = `${textareaRef.current.scrollHeight}px`;
        }
    }, [value]);

    return (
        <textarea
            ref={textareaRef}
            value={value}
            onChange={onChange}
            placeholder={placeholder}
            rows={rows}
            className={`resize-none overflow-hidden ${className || ""}`}
            style={style}
        />
    );
};

export function PresetManager({ isActive = true }: { isActive?: boolean } = {}) {
    const [presets, setPresets] = useState<PresetConfig[]>([]);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [viewMode, setViewMode] = useState<"list" | "detail" | "prose">("list");
    const [editingPromptId, setEditingPromptId] = useState<string | null>(null);
    /** 這次進來她改過內文的條目 */
    const [typedPrompts, setTypedPrompts] = useState<ReadonlySet<string>>(new Set());
    const [confirmExportId, setConfirmExportId] = useState<string | null>(null);
    const [confirmResetId, setConfirmResetId] = useState<string | null>(null);
    const [confirmRearrangeId, setConfirmRearrangeId] = useState<string | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [confirmDeleteEntry, setConfirmDeleteEntry] = useState<string | null>(null);
    const [isLoaded, setIsLoaded] = useState(false);
    const [paramsOpen, setParamsOpen] = useState(false);
    const [parameterPickerOpen, setParameterPickerOpen] = useState(false);
    const [expandTarget, setExpandTarget] = useState<{ identifier: string; field: string } | null>(null);
    const [importError, setImportError] = useState<string | null>(null);
    const [customApps, setCustomApps] = useState<InstalledCustomApp[]>([]);
    // ── 多選模式（右滑選中 / 批次操作 / 多選拖拽） ──
    const [selectMode, setSelectMode] = useState(false);
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [selectionPresetId, setSelectionPresetId] = useState<string | null>(null);
    const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);

    // ── 按 App 篩選（高亮/僅顯示/僅摺疊/同類摺疊） ──
    const [appFilterOpen, setAppFilterOpen] = useState(false);
    const [appFilterMode, setAppFilterMode] = useState<AppFilterMode>("highlight");
    const [appFilterTags, setAppFilterTags] = useState<Set<string>>(new Set()); // 選中的大類 tag 集合（可多選）
    const [expandedCollapseGroups, setExpandedCollapseGroups] = useState<Set<string>>(new Set()); // 已展開的摺疊組 key

    const toggleFilterTag = useCallback((tag: string) => {
        setAppFilterTags(prev => {
            const next = new Set(prev);
            if (next.has(tag)) next.delete(tag);
            else next.add(tag);
            return next;
        });
    }, []);

    const fileInputRef = useRef<HTMLInputElement>(null);

    const { setSubpageTitle, setOverrideBack, setSubpageRightAction } = useContext(SettingsContext);

    // Initial load
    useEffect(() => {
        const loaded = loadPresets();
        if (loaded.length > 0) {
            setPresets(loaded);
        }
        setCustomApps(loadInstalledCustomApps());
        setIsLoaded(true);
    }, []);

    useEffect(() => {
        const refreshCustomApps = () => setCustomApps(loadInstalledCustomApps());
        const refreshPresets = () => {
            const latest = loadPresets();
            setPresets(latest);
            // 正在看的那份在別處被刪了：回清單，不停在空白頁
            if (editingIdRef.current && !latest.some(preset => preset.id === editingIdRef.current)) setViewMode(mode => mode === "detail" ? "list" : mode);
        };
        window.addEventListener(CUSTOM_APPS_UPDATED_EVENT, refreshCustomApps);
        window.addEventListener("settings-presets-updated", refreshPresets);
        return () => {
            window.removeEventListener(CUSTOM_APPS_UPDATED_EVENT, refreshCustomApps);
            window.removeEventListener("settings-presets-updated", refreshPresets);
        };
    }, []);

    const tagGroups = useMemo(() => [
        ...CONTENT_SCOPE_TAG_GROUPS,
        ...buildCustomAppTagGroups(customApps, {
            prompts: presets.flatMap(preset => preset.prompts ?? []),
        }),
    ], [customApps, presets]);

    const tagProfiles = useMemo(() => flattenTagGroups(tagGroups), [tagGroups]);
    const activePreset = useMemo(
        () => presets.find(preset => preset.id === editingId) ?? null,
        [editingId, presets],
    );
    const promptRenderItems = useMemo(
        () => activePreset
            ? buildPromptRenderItems(activePreset, tagGroups, appFilterMode, appFilterTags, expandedCollapseGroups)
            : [],
        [activePreset, appFilterMode, appFilterTags, expandedCollapseGroups, tagGroups],
    );
    const visiblePromptIds = useMemo(
        () => new Set(
            promptRenderItems
                .filter((item): item is Extract<PromptRenderItem, { type: "item" }> => item.type === "item")
                .map(item => item.prompt.identifier),
        ),
        [promptRenderItems],
    );
    const actionableSelectedIds = useMemo(() => {
        if (!editingId || selectionPresetId !== editingId) return new Set<string>();
        return new Set([...selectedIds].filter(identifier => visiblePromptIds.has(identifier)));
    }, [editingId, selectedIds, selectionPresetId, visiblePromptIds]);

    useEffect(() => {
        setSelectMode(false);
        setSelectedIds(new Set());
        setSelectionPresetId(null);
        setConfirmDeleteSelected(false);
        setParameterPickerOpen(false);
    }, [editingId, viewMode]);

    useEffect(() => {
        setSelectedIds(previous => {
            const next = new Set([...previous].filter(identifier => visiblePromptIds.has(identifier)));
            if (next.size === previous.size && [...next].every(identifier => previous.has(identifier))) return previous;
            return next;
        });
    }, [visiblePromptIds]);

    const containerRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (viewMode === "detail" && editingId) {
            setOverrideBack(() => () => setViewMode("list"));
            const target = presets.find(p => p.id === editingId);
            setSubpageTitle(target?.name || "預設詳情");
        } else if (viewMode === "prose") {
            setOverrideBack(() => () => setViewMode("list"));
            setSubpageTitle("內建文風");
        } else {
            setOverrideBack(null);
            setSubpageTitle(null);
        }
    }, [viewMode, editingId, presets, setOverrideBack, setSubpageTitle]);

    // Reset scroll only when changing view/preset, not on every field edit.
    useListScroll(containerRef, viewMode === "list", editingId, isLoaded);

    // Send mascot context when viewing preset detail (only when this tab is active)
    useEffect(() => {
        if (!isActive) return;
        if (viewMode === "detail" && editingId) {
            const preset = presets.find(p => p.id === editingId);
            if (!preset) return;
            const fields: Record<string, string> = {
                presetId: editingId,
                presetName: preset.name,
                presetDescription: preset.description || "",
                promptCount: String(preset.prompts.length),
            };
            // Include current prompt_order
            if (preset.prompt_order && preset.prompt_order.length > 0) {
                fields.current_prompt_order = preset.prompt_order.map(e => `${e.identifier}(${e.enabled ? "on" : "off"})`).join(" → ");
            }
            // Include full prompt data
            for (let i = 0; i < preset.prompts.length; i++) {
                const p = preset.prompts[i];
                const prefix = `prompt_${i}`;
                fields[`${prefix}_identifier`] = p.identifier;
                fields[`${prefix}_name`] = p.name;
                fields[`${prefix}_role`] = p.role;
                fields[`${prefix}_marker`] = p.marker ? "true" : "false";
                if (!p.marker && p.content) {
                    fields[`${prefix}_content`] = p.content;
                }
                if (p.system_prompt) fields[`${prefix}_system_prompt`] = "true";
            }
            notifyMascotPageContext({
                page: "presets",
                mode: "editing",
                label: `預設 · ${preset.name}`,
                fields,
            });
        } else if (viewMode === "list") {
            notifyMascotPageContext({
                page: "presets",
                mode: "viewing",
                label: "預設列表",
                fields: {},
            });
        }
    }, [viewMode, editingId, presets, isActive]);

    // Reset mascot context on unmount
    useEffect(() => {
        return () => {
            notifyMascotPageContext({ page: "desktop", mode: "idle", label: "桌面", fields: {} });
        };
    }, []);

    // Listen for mascot fill events — assembles preset from prompt_N_xxx actions
    const editingIdRef = useRef(editingId);
    editingIdRef.current = editingId;

    useEffect(() => {
        const onFill = (e: Event) => {
            const { field, value } = (e as CustomEvent).detail;
            const presetId = editingIdRef.current;

            if (MASCOT_PRESET_STORAGE_TOOL_NAMES.has(field)) {
                const loaded = loadPresets();
                setPresets(loaded);
                if (presetId && !loaded.some(p => p.id === presetId)) {
                    setEditingId(null);
                    setViewMode("list");
                }
                return;
            }

            if (!presetId) return;

            setPresets(prev => {
                const idx = prev.findIndex(p => p.id === presetId);
                if (idx < 0) return prev;
                const preset = { ...prev[idx] };
                let handled = false;

                if (field === "preset_name") {
                    preset.name = value;
                    handled = true;
                } else if (field === "preset_description") {
                    preset.description = value;
                    handled = true;
                } else if (field === "prompt_order") {
                    try {
                        const parsed = JSON.parse(value);
                        let newOrder: PromptOrderEntry[];
                        if (Array.isArray(parsed) && parsed.length > 0) {
                            newOrder = (parsed[0].order ? parsed[0].order : parsed) as PromptOrderEntry[];
                        } else {
                            newOrder = [];
                        }
                        if (newOrder.length > 0) {
                            preset.prompt_order = newOrder;
                            // Re-sort prompts array to match new order
                            const orderMap = new Map(newOrder.map((e, i) => [e.identifier, i]));
                            preset.prompts = [...preset.prompts].sort((a, b) => {
                                const ia = orderMap.get(a.identifier) ?? 999;
                                const ib = orderMap.get(b.identifier) ?? 999;
                                return ia - ib;
                            });
                        }
                        handled = true;
                    } catch {
                        // Ignore invalid preset order payloads.
                    }
                } else if (field.startsWith("prompt_")) {
                    const match = field.match(/^prompt_(\d+)_(\w+)$/);
                    if (match) {
                        const promptIdx = parseInt(match[1], 10);
                        const subfield = match[2];
                        // Ensure prompts array is large enough
                        const prompts = [...preset.prompts];
                        while (prompts.length <= promptIdx) {
                            prompts.push({
                                identifier: `prompt_${prompts.length}`,
                                name: "",
                                role: "system",
                                content: "",
                                injection_position: 0,
                                injection_depth: 4,
                                enabled: true,
                                marker: false,
                                system_prompt: false,
                                forbid_overrides: false,
                            });
                        }
                        const prompt = { ...prompts[promptIdx] };
                        const previousIdentifier = prompt.identifier;
                        if (subfield === "identifier") {
                            prompt.identifier = value;
                            handled = true;
                        }
                        else if (subfield === "name") {
                            prompt.name = value;
                            handled = true;
                        }
                        else if (subfield === "role") {
                            prompt.role = value as "system" | "user" | "assistant";
                            handled = true;
                        }
                        else if (subfield === "content") {
                            prompt.content = value;
                            handled = true;
                        }
                        else if (subfield === "marker") {
                            prompt.marker = value === "true";
                            if (prompt.marker) {
                                prompt.content = "";
                                prompt.injection_depth = 0;
                            }
                            handled = true;
                        }
                        else if (subfield === "system_prompt") {
                            prompt.system_prompt = value === "true";
                            handled = true;
                        }
                        if (!handled) return prev;
                        // Auto-detect marker by matching fixed names
                        const autoMarkerId = subfield === "name" && !prompt.content?.trim() ? matchMarkerByName(value) : null;
                        if (autoMarkerId && !prompts.some((p, pi) => pi !== promptIdx && p.identifier === autoMarkerId)) {
                            prompt.marker = true;
                            prompt.identifier = autoMarkerId;
                            prompt.content = "";
                            prompt.injection_depth = 0;
                        }
                        // Auto-generate identifier from name if not set or still placeholder
                        if (!prompt.marker && prompt.name && (!prompt.identifier || prompt.identifier.startsWith("_placeholder"))) {
                            prompt.identifier = prompt.name.replace(/[^\w\u4e00-\u9fff]/g, "").slice(0, 30) || `prompt_${promptIdx}`;
                        }
                        prompts[promptIdx] = prompt;
                        preset.prompts = prompts;
                        // Auto-set system_prompt on the first non-marker system prompt
                        // 已經有一條標著的就不動，不然只改字也會把標記搬走
                        const firstSystemIdx = prompts.findIndex(p => !p.marker && p.role === "system" && p.content);
                        if (!prompts.some(p => p.system_prompt && !p.marker)) for (let pi = 0; pi < prompts.length; pi++) {
                            prompts[pi] = { ...prompts[pi], system_prompt: pi === firstSystemIdx };
                        }
                        // 順序表保留現有順序與開關：被改名的條目對映到新 identifier，新條目追加到
                        // 末尾，已不存在或仍是佔位符的剔除。不能按陣列順序重建，否則使用者拖好的順序
                        // 會被打回建立順序，開關狀態也會全部變成開啟。
                        const validIds = new Set(prompts.filter(p => p.identifier && !p.identifier.startsWith("_placeholder")).map(p => p.identifier));
                        const seenIds = new Set<string>();
                        const nextOrder: PromptOrderEntry[] = [];
                        for (const entry of preset.prompt_order ?? []) {
                            const id = entry.identifier === previousIdentifier ? prompt.identifier : entry.identifier;
                            if (!validIds.has(id) || seenIds.has(id)) continue;
                            seenIds.add(id);
                            nextOrder.push({ identifier: id, enabled: entry.enabled !== false });
                        }
                        for (const p of prompts) {
                            if (!validIds.has(p.identifier) || seenIds.has(p.identifier)) continue;
                            seenIds.add(p.identifier);
                            nextOrder.push({ identifier: p.identifier, enabled: true });
                        }
                        preset.prompt_order = nextOrder;
                    }
                }

                if (!handled) return prev;
                preset.updatedAt = Date.now();
                const next = [...prev];
                next[idx] = preset;
                savePresets(next);
                return next;
            });
        };
        window.addEventListener("mascot-fill-field", onFill);
        return () => window.removeEventListener("mascot-fill-field", onFill);
    }, []);

    const [sorting, setSorting] = useState(false);
    const persist = useCallback((newPresets: PresetConfig[]) => {
        setPresets(newPresets);
        savePresets(newPresets);
    }, []);

    const addPreset = useCallback(() => {
        const newPreset = createPreset("新預設");
        persist([newPreset, ...loadPresets()]);
        setEditingId(newPreset.id);
        setViewMode("detail");
    }, [persist, presets]);

    const duplicatePreset = useCallback((preset: PresetConfig) => {
        const now = Date.now();
        const source = JSON.parse(JSON.stringify(preset)) as PresetConfig;
        const copy: PresetConfig = {
            ...source,
            id: `preset_${now}_${Math.random().toString(36).slice(2, 9)}`,
            name: `${source.name || "預設"} 副本`,
            createdAt: now,
            updatedAt: now,
            builtIn: undefined,
            builtInVersion: undefined,
        };
        persist([copy, ...presets]);
        setEditingId(copy.id);
        setViewMode("detail");
    }, [persist, presets]);

    useEffect(() => {
        if (viewMode !== "list") {
            setSubpageRightAction("presets", null);
            return;
        }
        setSubpageRightAction("presets",
            <HeaderAction label="新增或匯入" items={[
                { label: "新增預設", icon: Plus, onSelect: addPreset },
                { label: "匯入預設", icon: Upload, onSelect: () => fileInputRef.current?.click() },
                ...(presets.length > 1 ? [{ label: "調整順序", icon: ListOrdered, onSelect: () => setSorting(true) }] : []),
            ]} />
        );
        return () => setSubpageRightAction("presets", null);
    }, [addPreset, presets.length, setSubpageRightAction, viewMode]);

    const updatePreset = (id: string, updates: Partial<PresetConfig>) => {
        // 照最新存著的改：讀檔案、別頁編輯的時候這一份可能已經變了
        persist(loadPresets().map(p => p.id === id ? { ...p, ...updates, updatedAt: Date.now() } : p));
    };

    const toggleGenerationParameter = (preset: PresetConfig, key: GenerationParameterKey) => {
        const enabled = resolveEnabledGenerationParameters(preset);
        const willEnable = !enabled.has(key);
        if (willEnable) enabled.add(key);
        else enabled.delete(key);

        const updates: Partial<PresetConfig> = {
            enabled_generation_parameters: GENERATION_PARAMETER_KEYS.filter(item => enabled.has(item)),
        };
        // 0 在 Max Tokens 中表示“不傳送”。使用者主動開啟時給一個可用值，
        // 避免膠囊顯示已選、請求裡卻仍然沒有該欄位。
        if (key === "max_tokens" && willEnable && preset.openai_max_tokens <= 0) {
            updates.openai_max_tokens = 4096;
        }
        updatePreset(preset.id, updates);
    };

    const updatePrompt = (
        preset: PresetConfig,
        promptId: string,
        updater: (prompt: Prompt) => Prompt,
        updates: Partial<PresetConfig> = {},
    ) => {
        const newPrompts = preset.prompts.map(prompt =>
            prompt.identifier === promptId ? updater(prompt) : prompt,
        );
        updatePreset(preset.id, { ...updates, prompts: newPrompts });
    };

    // 內文顯示成送出時的樣子：存著舊出廠原文的那幾行換成現在的寫法，只換顯示，存檔要等她改了才寫、只寫那一條。
    // 她一動手就照她打的顯示，不然刪掉一行又會自己長回來。
    const typedKey = (preset: PresetConfig, prompt: Prompt) => `${preset.id}:${prompt.identifier}`;
    const shownContent = (preset: PresetConfig, prompt: Prompt) =>
        typedPrompts.has(typedKey(preset, prompt)) ? prompt.content : currentPresetText(prompt.identifier, prompt.content);
    const saveContent = (preset: PresetConfig, prompt: Prompt, content: string) => {
        if (content === shownContent(preset, prompt)) return;
        setTypedPrompts(previous => new Set(previous).add(typedKey(preset, prompt)));
        updatePrompt(preset, prompt.identifier, current => ({ ...current, content }));
    };

    // ── Prompt reorder (shared by HTML5 drag & touch sort) ──
    // 多選模式下拖動選中的條目 → 整組批次移動；否則單條目移動。
    const handlePromptReorder = useCallback((fromRenderIndex: number, toRenderIndex: number) => {
        if (!editingId) return;
        const preset = presets.find(p => p.id === editingId);
        if (!preset) return;
        const fromRenderItem = promptRenderItems[fromRenderIndex];
        const toRenderItem = promptRenderItems[toRenderIndex];
        if (fromRenderItem?.type !== "item" || !toRenderItem) return;

        // DOM 索引來自當前篩選/摺疊檢視；先按 identifier 映射回完整順序，避免拖錯條目。
        const displayed = buildDisplayedPrompts(preset);
        const fromIndex = displayed.findIndex(prompt => prompt.identifier === fromRenderItem.prompt.identifier);
        if (fromIndex < 0) return;
        const dragged = displayed[fromIndex];
        const isBulk = selectMode
            && actionableSelectedIds.size > 1
            && actionableSelectedIds.has(dragged.identifier);
        // 放在折疊行或組標題上：換算成完整順序裡的位置，不然這次拖曳會整個不見
        const toIndex = toRenderItem.type === "item"
            ? displayed.findIndex(prompt => prompt.identifier === toRenderItem.prompt.identifier)
            : resolveGroupDrop(
                promptRenderItems,
                fromRenderIndex,
                toRenderIndex,
                displayed,
                fromIndex,
                prompt => (isBulk ? actionableSelectedIds.has(prompt.identifier) : prompt.identifier === dragged.identifier),
            );
        if (toIndex < 0) return;

        let newDisplayed: Prompt[];
        if (isBulk) {
            // 整組選中條目一起移動（選中集內部相對順序保持不變）
            const selected = displayed.filter(p => actionableSelectedIds.has(p.identifier));
            if (selected.length === displayed.length) return; // 全選時移動無意義
            const rest = displayed.filter(p => !actionableSelectedIds.has(p.identifier));
            // 錨點：向下拖時插到「原位置 > to 的第一個未選中條目」之前；向上拖同理用 >= to
            const anchor = rest.find(p => {
                const idx = displayed.indexOf(p);
                return toIndex > fromIndex ? idx > toIndex : idx >= toIndex;
            });
            const insertPos = anchor ? rest.indexOf(anchor) : rest.length;
            newDisplayed = [...rest.slice(0, insertPos), ...selected, ...rest.slice(insertPos)];
        } else {
            // 單條目移動（未選中條目 / 單選）
            const [item] = displayed.splice(fromIndex, 1);
            displayed.splice(toIndex, 0, item);
            newDisplayed = displayed;
        }
        const newOrder = newDisplayed.map(p => ({
            identifier: p.identifier,
            enabled: preset.prompt_order
                ? (preset.prompt_order.find(o => o.identifier === p.identifier)?.enabled ?? p.enabled)
                : p.enabled,
        }));
        // 排序只更新 prompt_order；prompts 是原始資料來源，不能用去重後的顯示投影覆蓋。
        updatePreset(preset.id, { prompt_order: newOrder });
    }, [actionableSelectedIds, editingId, presets, promptRenderItems, selectMode]);

    const getPromptDragIndices = useCallback((pressedIndex: number) => {
        const pressedItem = promptRenderItems[pressedIndex];
        if (
            !selectMode
            || pressedItem?.type !== "item"
            || !actionableSelectedIds.has(pressedItem.prompt.identifier)
        ) {
            return [pressedIndex];
        }
        return promptRenderItems.flatMap((item, index) => (
            item.type === "item" && actionableSelectedIds.has(item.prompt.identifier) ? [index] : []
        ));
    }, [actionableSelectedIds, promptRenderItems, selectMode]);

    const { containerRef: promptListRef, onTouchStart: onPromptTouchStart, onTouchMove: onPromptTouchMove, onTouchEnd: onPromptTouchEnd } = useTouchSort(
        handlePromptReorder,
        400,
        getPromptDragIndices,
    );

    // ── 條目左滑操作（微信式：左滑露出「新增/刪除」） ──
    const swipe = useSwipeActions();

    // ── 多選模式：右滑選中 / 批次操作 / 多選拖拽 ──
    const enterSelectMode = useCallback(() => {
        if (!editingId) return;
        setSelectMode(true);
        setSelectionPresetId(editingId);
        setSelectedIds(new Set());
        setEditingPromptId(null); // 收起展開的編輯，避免手勢衝突
        swipe.close();
    }, [editingId, swipe]);

    const exitSelectMode = useCallback(() => {
        setSelectMode(false);
        setSelectedIds(new Set());
        setSelectionPresetId(null);
        swipe.close();
    }, [swipe]);

    const toggleSelect = useCallback((identifier: string) => {
        setSelectedIds(prev => {
            const next = new Set(prev);
            if (next.has(identifier)) next.delete(identifier);
            else next.add(identifier);
            return next;
        });
    }, []);

    // 右滑條目 → 選中並進入多選模式；已處於多選模式時追加選中
    const handleSwipeRightSelect = useCallback((identifier: string) => {
        if (!editingId) return;
        setSelectMode(true);
        setEditingPromptId(null);
        setSelectedIds(prev => {
            const next = selectionPresetId === editingId ? new Set(prev) : new Set<string>();
            next.add(identifier);
            return next;
        });
        setSelectionPresetId(editingId);
        swipe.close();
    }, [editingId, selectionPresetId, swipe]);

    const selectAllPrompts = useCallback(() => {
        if (!editingId) return;
        setSelectionPresetId(editingId);
        setSelectedIds(new Set(visiblePromptIds));
    }, [editingId, visiblePromptIds]);

    const bulkSetEnabled = useCallback((enabled: boolean) => {
        const preset = presets.find(p => p.id === editingId);
        if (!preset || actionableSelectedIds.size === 0) return;
        const newPrompts = preset.prompts.map(p =>
            actionableSelectedIds.has(p.identifier) ? { ...p, enabled } : p,
        );
        const newOrder = preset.prompt_order?.map(o =>
            actionableSelectedIds.has(o.identifier) ? { ...o, enabled } : o,
        );
        updatePreset(preset.id, { prompts: newPrompts, ...(newOrder ? { prompt_order: newOrder } : {}) });
    }, [actionableSelectedIds, presets, editingId]);

    const bulkExportSelected = useCallback(async () => {
        const preset = presets.find(p => p.id === editingId);
        if (!preset || actionableSelectedIds.size === 0) return;
        // 順序、開關都照畫面上看到的
        const selected = buildDisplayedPrompts(preset).filter(p => actionableSelectedIds.has(p.identifier))
            .map(p => ({ ...p, enabled: preset.prompt_order?.find(o => o.identifier === p.identifier)?.enabled ?? p.enabled }));
        const { downloadFile } = await import("@/lib/download-utils");
        const blob = new Blob([JSON.stringify(selected, null, 2)], { type: "application/json" });
        await downloadFile(blob, `${preset.name || "preset"}-entries.json`);
    }, [actionableSelectedIds, presets, editingId]);

    const deleteSelectedPrompts = useCallback(() => {
        const preset = presets.find(p => p.id === editingId);
        if (!preset || actionableSelectedIds.size === 0) return;
        const newPrompts = preset.prompts.filter(p => !actionableSelectedIds.has(p.identifier));
        const newOrder = (preset.prompt_order || []).filter(o => !actionableSelectedIds.has(o.identifier));
        updatePreset(preset.id, { prompts: newPrompts, prompt_order: newOrder });
        if (editingPromptId && actionableSelectedIds.has(editingPromptId)) setEditingPromptId(null);
        setSelectedIds(new Set());
        setSelectionPresetId(null);
        setConfirmDeleteSelected(false);
        setSelectMode(false);
    }, [actionableSelectedIds, presets, editingId, editingPromptId]);

    const insertPromptAfter = (preset: PresetConfig, afterIdentifier: string) => {
        const newPrompt = {
            identifier: `prompt-${Date.now()}`,
            name: "新提示詞",
            role: "system" as const,
            content: "",
            injection_depth: 0,
            enabled: true,
        };
        // 與渲染一致的顯示順序（去重後的 prompt_order + 孤兒條目）
        const displayed = buildDisplayedPrompts(preset);
        const idx = displayed.findIndex(p => p.identifier === afterIdentifier);
        if (idx >= 0) displayed.splice(idx + 1, 0, newPrompt);
        else displayed.push(newPrompt);
        const newOrder = displayed.map(p => ({
            identifier: p.identifier,
            enabled: p.identifier === newPrompt.identifier
                ? true
                : (preset.prompt_order
                    ? (preset.prompt_order.find(o => o.identifier === p.identifier)?.enabled ?? p.enabled)
                    : p.enabled),
        }));
        updatePreset(preset.id, { prompts: [...preset.prompts, newPrompt], prompt_order: newOrder });
        swipe.close();
        setEditingPromptId(newPrompt.identifier);
        window.setTimeout(() => {
            promptListRef.current
                ?.querySelector(`[data-swipe-id="${newPrompt.identifier}"]`)
                ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
    };

    // ── 條目級匯入/匯出（左滑「替換/匯出」+ 底部「新增條目」選單） ──
    const [addEntryMenuOpen, setAddEntryMenuOpen] = useState(false);
    const entryFileInputRef = useRef<HTMLInputElement>(null);
    const entryImportModeRef = useRef<{ mode: "append" } | { mode: "replace"; identifier: string } | null>(null);

    const sanitizePromptImport = (raw: unknown, fallbackIdentifier: string): Prompt | null => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
        const obj = raw as Record<string, unknown>;
        if (typeof obj.name !== "string" && typeof obj.content !== "string" && typeof obj.identifier !== "string") return null;
        if (Array.isArray(obj.prompts)) return null; // 整份預設：當成一條會變成空內容
        const role = obj.role === "user" || obj.role === "assistant" || obj.role === "system" ? obj.role : "system";
        const prompt: Prompt = {
            identifier: typeof obj.identifier === "string" && obj.identifier ? obj.identifier : fallbackIdentifier,
            name: typeof obj.name === "string" ? obj.name : "",
            role,
            content: typeof obj.content === "string" ? obj.content : "",
            injection_depth: typeof obj.injection_depth === "number" ? obj.injection_depth : 0,
            injection_position: typeof obj.injection_position === "number" ? obj.injection_position : 0,
            enabled: obj.enabled !== false,
            marker: !!obj.marker,
            system_prompt: !!obj.system_prompt,
            forbid_overrides: !!obj.forbid_overrides,
        };
        if (Array.isArray(obj.tags)) prompt.tags = obj.tags.filter((t): t is string => typeof t === "string");
        if (typeof obj.featureTag === "string") prompt.featureTag = obj.featureTag;
        if (typeof obj.followUpOnly === "boolean") prompt.followUpOnly = obj.followUpOnly;
        return prompt;
    };

    const createPromptAtEnd = (preset: PresetConfig) => {
        const newPrompt = {
            identifier: `prompt-${Date.now()}`,
            name: "新提示詞",
            role: "system" as const,
            content: "",
            injection_depth: 0,
            enabled: true,
        };
        // 順序表以當前顯示順序為基礎追加，不能按 prompts 陣列重建：拖動排序只改
        // prompt_order、不動陣列，按陣列重建會把使用者拖好的順序打回建立順序。
        const displayed = buildDisplayedPrompts(preset);
        const newOrder = [...displayed, newPrompt].map(p => ({
            identifier: p.identifier,
            enabled: p.identifier === newPrompt.identifier
                ? true
                : (preset.prompt_order
                    ? (preset.prompt_order.find(o => o.identifier === p.identifier)?.enabled ?? p.enabled)
                    : p.enabled),
        }));
        updatePreset(preset.id, { prompts: [...(preset.prompts || []), newPrompt], prompt_order: newOrder });
    };

    const appendImportedPrompts = (preset: PresetConfig, raws: unknown[]) => {
        const base = Date.now();
        const sanitized = raws
            .map((raw, i) => sanitizePromptImport(raw, `prompt-${base + i}`))
            .filter((p): p is Prompt => !!p);
        if (sanitized.length === 0) {
            setImportError("JSON 裡沒有可識別的條目內容。");
            return;
        }
        const used = new Set((preset.prompts || []).map(p => p.identifier));
        const appended = sanitized.map(p => {
            let id = p.identifier;
            let n = 1;
            while (used.has(id)) id = `${p.identifier}_${n++}`;
            used.add(id);
            return { ...p, identifier: id };
        });
        const newPrompts = [...(preset.prompts || []), ...appended];
        // 同 createPromptAtEnd：以顯示順序為基礎追加，保住使用者拖好的順序
        const appendedIds = new Set(appended.map(p => p.identifier));
        const newOrder = [...buildDisplayedPrompts(preset), ...appended].map(p => ({
            identifier: p.identifier,
            enabled: appendedIds.has(p.identifier)
                ? p.enabled
                : (preset.prompt_order
                    ? (preset.prompt_order.find(o => o.identifier === p.identifier)?.enabled ?? p.enabled)
                    : p.enabled),
        }));
        updatePreset(preset.id, { prompts: newPrompts, prompt_order: newOrder });
        if (appended.length === 1) setEditingPromptId(appended[0].identifier);
        window.setTimeout(() => {
            promptListRef.current
                ?.querySelector(`[data-swipe-id="${CSS.escape(appended[0].identifier)}"]`)
                ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
    };

    const replaceImportedPrompt = (preset: PresetConfig, targetIdentifier: string, raw: unknown) => {
        const sanitized = sanitizePromptImport(raw, targetIdentifier);
        if (!sanitized) {
            setImportError("JSON 裡沒有可識別的條目內容。");
            return;
        }
        // 匯入的 identifier 與其它條目衝突時保留原 identifier，避免頂掉別的條目
        const finalId = sanitized.identifier !== targetIdentifier && preset.prompts.some(p => p.identifier === sanitized.identifier)
            ? targetIdentifier
            : sanitized.identifier;
        const finalPrompt = { ...sanitized, identifier: finalId };
        const newPrompts = preset.prompts.map(p => p.identifier === targetIdentifier ? finalPrompt : p);
        const newOrder = preset.prompt_order?.map(o => o.identifier === targetIdentifier ? { ...o, identifier: finalId } : o);
        updatePreset(preset.id, { prompts: newPrompts, ...(newOrder ? { prompt_order: newOrder } : {}) });
        if (editingPromptId === targetIdentifier) setEditingPromptId(finalId);
    };

    const exportPrompt = async (prompt: Prompt) => {
        const { downloadFile } = await import("@/lib/download-utils");
        const blob = new Blob([JSON.stringify(prompt, null, 2)], { type: "application/json" });
        await downloadFile(blob, `${prompt.name || prompt.identifier || "prompt"}.json`);
    };

    const handleEntryImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        const mode = entryImportModeRef.current;
        entryImportModeRef.current = null;
        if (entryFileInputRef.current) entryFileInputRef.current.value = "";
        if (!file || !mode) return;
        const targetId = editingId;
        const reader = new FileReader();
        reader.onerror = () => setImportError(READ_FAILED);
        reader.onload = (event) => {
            const preset = loadPresets().find(p => p.id === targetId);
            if (!preset) { setImportError("這份預設已經刪掉了，沒有匯入。"); return; }
            try {
                const parsed = JSON.parse(event.target?.result as string);
                const items = Array.isArray(parsed) ? parsed : [parsed];
                if (items.some(item => Array.isArray(item?.prompts))) setImportError("這是整份預設，不是一條。請回清單用「匯入預設」。");
                else if (mode.mode === "replace" && items.length > 1) setImportError(`這個檔案有 ${items.length} 條，替換只能用一條。`);
                else if (mode.mode === "replace" && !preset.prompts.some(p => p.identifier === mode.identifier)) setImportError("要替換的那條已經不在了，沒有匯入。");
                else if (mode.mode === "replace") replaceImportedPrompt(preset, mode.identifier, items[0]);
                else appendImportedPrompts(preset, items);
            } catch {
                setImportError("無法解析條目檔案，格式不正確。");
            }
        };
        reader.readAsText(file);
    };

    const removePreset = (id: string) => {
        const remaining = loadPresets().filter(p => p.id !== id);
        persist(remaining);
        setViewMode("list");
    };

    const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onerror = () => setImportError(READ_FAILED);
        reader.onload = (event) => {
            try {
                const text = event.target?.result as string;
                const fallbackName = file.name.replace(/\.json$/i, '');
                const parsed = parsePresetFromJson(text, fallbackName);
                if (parsed) {
                    persist([parsed, ...loadPresets()]);
                } else {
                    setImportError("無法解析預設檔案，格式不正確。");
                }
            } catch (e) {
                if (e instanceof Error && e.message === UNSUPPORTED_IMPORT_FORMAT) {
                    setImportError("不支援該預設格式");
                } else {
                    setImportError("無法解析預設檔案，格式不正確。");
                }
            }
        };
        reader.readAsText(file);
        // Reset file input
        if (fileInputRef.current) {
            fileInputRef.current.value = "";
        }
    };

    const handleExport = async (preset: PresetConfig) => {
        const exportData = { ...preset };
        const { downloadFile } = await import("@/lib/download-utils");
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
        await downloadFile(blob, `${preset.name || "preset"}.json`);
    };

    if (!isLoaded) return null; // loading state

    return (
        <div ref={containerRef} className="flex flex-col gap-[24px] h-full">
            <input type="file" accept=".json" className="hidden" ref={fileInputRef} onChange={handleImport} />
            <input type="file" accept=".json" className="hidden" ref={entryFileInputRef} onChange={handleEntryImportFile} />
            {viewMode === "prose" ? <HouseProsePage /> : viewMode === "list" ? (
                <>
                    <HouseProseRow onOpen={() => setViewMode("prose")} />

                    {presets.length === 0 ? (
                        <div className="ui-empty mt-5">
                            <div className="ui-icon-circle">
                                <MessageSquare size={24} />
                            </div>
                            <span className="menu-label">沒有預設</span>
                            <span className="menu-desc max-w-[240px]">
                                預設用於定義 AI 的回覆風格、行為設定和核心參數。
                            </span>
                            <div className="flex gap-3">
                                <button onClick={addPreset} className="ui-btn ui-btn-primary">
                                    <Plus size={16} /> 新增預設
                                </button>
                            </div>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-3">
                            {presets.map(preset => (
                                <div
                                    key={preset.id}
                                    className="ui-config-card min-w-0 cursor-pointer"
                                    style={{ minHeight: "84px", padding: "16px", justifyContent: "space-between" }}
                                    role="button"
                                    tabIndex={0}
                                    aria-label={`編輯 ${preset.name || "預設"}`}
                                    onClick={() => { setEditingId(preset.id); setViewMode("detail"); }}
                                    onKeyDown={(event) => {
                                        if (event.target !== event.currentTarget) return;
                                        if (event.key === "Enter" || event.key === " ") {
                                            event.preventDefault();
                                            setEditingId(preset.id);
                                            setViewMode("detail");
                                        }
                                    }}
                                >
                                    <div className="min-w-0 flex flex-col gap-1.5">
                                        <div className="min-w-0 flex items-center gap-[6px]">
                                            <span className="truncate text-[length:calc(var(--type-body)*var(--app-text-scale,1))] leading-tight text-[var(--c-text-title)]">{preset.name}</span>
                                            {preset.builtIn && (
                                                <span className="ui-badge shrink-0" data-variant="success">內建</span>
                                            )}
                                        </div>
                                        <span className="menu-desc truncate">{preset.description || `包含 ${preset.prompts?.length || 0} 個設定條目`}</span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="menu-desc ts-12">條目 {preset.prompts?.length || 0}</span>
                                        <ChevronLeft size={16} style={{ transform: "rotate(180deg)", opacity: 0.4 }} />
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </>
            ) : (
                <>
                    {presets.map(preset => {
                        if (preset.id !== editingId) return null;
                        const enabledGenerationParameters = resolveEnabledGenerationParameters(preset);
                        return (
                            <div key={preset.id} className="flex flex-col gap-4 pb-[24px]">
                                <div className="settings-pill-row">
                                    <button
                                        type="button"
                                        onClick={() => duplicatePreset(preset)}
                                        className="settings-pill"
                                    >
                                        <Copy size={15} strokeWidth={1.8} />
                                        <span>複製預設</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setConfirmExportId(preset.id)}
                                        className="settings-pill is-primary"
                                    >
                                        <Download size={15} strokeWidth={1.8} />
                                        <span>匯出預設</span>
                                    </button>
                                    {preset.builtIn ? (
                                        <button
                                            type="button"
                                            onClick={() => setConfirmResetId(preset.id)}
                                            className="settings-pill"
                                            title="重置為預設"
                                        >
                                            <RotateCcw size={15} strokeWidth={1.8} />
                                            <span>重置預設</span>
                                        </button>
                                    ) : (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => setConfirmDeleteId(preset.id)}
                                                className="settings-pill is-danger"
                                            >
                                                <Trash2 size={15} strokeWidth={1.8} />
                                                <span>刪除預設</span>
                                            </button>
                                        </>
                                    )}
                                </div>
                                <section className="settings-section">
                                <h2 className="settings-menu-section-title">預設資訊</h2>
                                <div className="ui-entry-card" style={{ cursor: "default" }}>
                                        <div className="flex flex-col gap-2">
                                            <div className="flex justify-between items-center">
                                                <label className="menu-label ts-13 ml-1">預設名稱</label>
                                            </div>
                                            <input
                                                type="text"
                                                value={preset.name}
                                                onChange={(e) => updatePreset(preset.id, { name: e.target.value })}
                                                placeholder="預設名稱…"
                                                className="ui-input"
                                            />
                                        </div>

                                        <div className="flex flex-col gap-2">
                                            <label className="menu-label ts-13 ml-1">簡介描述</label>
                                            <textarea
                                                value={preset.description || ""}
                                                onChange={(e) => updatePreset(preset.id, { description: e.target.value })}
                                                placeholder="這個預設的說明…"
                                                rows={2}
                                                className="ui-textarea resize-none"
                                            />
                                        </div>

                                        {/* Collapsible: 生成引數 */}
                                        <div className="ui-collapsible">
                                            <div
                                                onClick={() => setParamsOpen(!paramsOpen)}
                                                className="ui-collapsible-header flex justify-between items-center select-none"
                                                data-open={paramsOpen}
                                            >
                                                <span className="menu-label">生成參數</span>
                                                <div className="generation-parameter-header-actions">
                                                    <button
                                                        type="button"
                                                        className="generation-parameter-picker-btn"
                                                        aria-label="選擇傳送的生成參數"
                                                        title="選擇傳送的生成參數"
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            setParameterPickerOpen(true);
                                                        }}
                                                    >
                                                        <MoreHorizontal size={18} />
                                                    </button>
                                                    <ChevronDown size={16} className="text-[var(--c-text)]" style={{ transition: "transform 0.2s", transform: paramsOpen ? "rotate(180deg)" : "rotate(0deg)" }} />
                                                </div>
                                            </div>
                                            {paramsOpen && (
                                                <div className="p-[14px]">
                                                    <div className="grid grid-cols-2 gap-3">
                                                        <div className="generation-parameter-control flex flex-col gap-1" data-disabled={enabledGenerationParameters.has("temperature") ? undefined : ""}>
                                                            <div className="flex justify-between">
                                                                <label className="ui-slider-label">溫度</label>
                                                                <span className="ui-slider-value">{preset.temperature.toFixed(2)}</span>
                                                            </div>
                                                            <input className="ui-slider" style={{ touchAction: "pan-y" }} type="range" min="0" max="2" step="any" value={preset.temperature} disabled={!enabledGenerationParameters.has("temperature")} onChange={(e) => updatePreset(preset.id, { temperature: Math.round(parseFloat(e.target.value) * 100) / 100 })} />
                                                            <div className="ui-slider-hints">
                                                                <span className="ui-slider-hint">穩定保守</span>
                                                                <span className="ui-slider-hint">發散創造</span>
                                                            </div>
                                                        </div>

                                                        <div className="generation-parameter-control flex flex-col gap-1" data-disabled={enabledGenerationParameters.has("top_p") ? undefined : ""}>
                                                            <div className="flex justify-between">
                                                                <label className="ui-slider-label">Top P</label>
                                                                <span className="ui-slider-value">{preset.top_p.toFixed(2)}</span>
                                                            </div>
                                                            <input className="ui-slider" style={{ touchAction: "pan-y" }} type="range" min="0" max="1" step="any" value={preset.top_p} disabled={!enabledGenerationParameters.has("top_p")} onChange={(e) => updatePreset(preset.id, { top_p: Math.round(parseFloat(e.target.value) * 100) / 100 })} />
                                                            <div className="ui-slider-hints">
                                                                <span className="ui-slider-hint">用詞精準</span>
                                                                <span className="ui-slider-hint">詞彙豐富</span>
                                                            </div>
                                                        </div>

                                                        <div className="generation-parameter-control flex flex-col gap-1" data-disabled={enabledGenerationParameters.has("top_k") ? undefined : ""}>
                                                            <div className="flex justify-between">
                                                                <label className="ui-slider-label">Top K</label>
                                                                <span className="ui-slider-value">{preset.top_k}</span>
                                                            </div>
                                                            <input className="ui-slider" style={{ touchAction: "pan-y" }} type="range" min="0" max="100" step="1" value={preset.top_k} disabled={!enabledGenerationParameters.has("top_k")} onChange={(e) => updatePreset(preset.id, { top_k: parseInt(e.target.value) })} />
                                                            <div className="ui-slider-hints">
                                                                <span className="ui-slider-hint">用詞精準</span>
                                                                <span className="ui-slider-hint">詞彙豐富</span>
                                                            </div>
                                                        </div>

                                                        <div className="generation-parameter-control flex flex-col gap-1" data-disabled={enabledGenerationParameters.has("min_p") ? undefined : ""}>
                                                            <div className="flex justify-between">
                                                                <label className="ui-slider-label">Min P</label>
                                                                <span className="ui-slider-value">{(preset.min_p || 0).toFixed(2)}</span>
                                                            </div>
                                                            <input className="ui-slider" style={{ touchAction: "pan-y" }} type="range" min="0" max="1" step="any" value={preset.min_p || 0} disabled={!enabledGenerationParameters.has("min_p")} onChange={(e) => updatePreset(preset.id, { min_p: Math.round(parseFloat(e.target.value) * 100) / 100 })} />
                                                            <div className="ui-slider-hints">
                                                                <span className="ui-slider-hint">發散跳躍</span>
                                                                <span className="ui-slider-hint">邏輯連貫</span>
                                                            </div>
                                                        </div>

                                                        <div className="generation-parameter-control flex flex-col gap-1" data-disabled={enabledGenerationParameters.has("top_a") ? undefined : ""}>
                                                            <div className="flex justify-between">
                                                                <label className="ui-slider-label">Top A</label>
                                                                <span className="ui-slider-value">{(preset.top_a || 0).toFixed(2)}</span>
                                                            </div>
                                                            <input className="ui-slider" style={{ touchAction: "pan-y" }} type="range" min="0" max="1" step="any" value={preset.top_a || 0} disabled={!enabledGenerationParameters.has("top_a")} onChange={(e) => updatePreset(preset.id, { top_a: Math.round(parseFloat(e.target.value) * 100) / 100 })} />
                                                            <div className="ui-slider-hints">
                                                                <span className="ui-slider-hint">自由發散</span>
                                                                <span className="ui-slider-hint">限制胡言亂語</span>
                                                            </div>
                                                        </div>

                                                        <div className="generation-parameter-control flex flex-col gap-1" data-disabled={enabledGenerationParameters.has("repetition_penalty") ? undefined : ""}>
                                                            <div className="flex justify-between">
                                                                <label className="ui-slider-label">重複懲罰</label>
                                                                <span className="ui-slider-value">{preset.repetition_penalty.toFixed(2)}</span>
                                                            </div>
                                                            <input className="ui-slider" style={{ touchAction: "pan-y" }} type="range" min="1" max="2" step="any" value={preset.repetition_penalty} disabled={!enabledGenerationParameters.has("repetition_penalty")} onChange={(e) => updatePreset(preset.id, { repetition_penalty: Math.round(parseFloat(e.target.value) * 100) / 100 })} />
                                                            <div className="ui-slider-hints">
                                                                <span className="ui-slider-hint">允許重複</span>
                                                                <span className="ui-slider-hint">極力懲罰重複</span>
                                                            </div>
                                                        </div>

                                                        <div className="generation-parameter-control flex flex-col gap-1" data-disabled={enabledGenerationParameters.has("frequency_penalty") ? undefined : ""}>
                                                            <div className="flex justify-between">
                                                                <label className="ui-slider-label">頻率懲罰</label>
                                                                <span className="ui-slider-value">{preset.frequency_penalty.toFixed(2)}</span>
                                                            </div>
                                                            <input className="ui-slider" style={{ touchAction: "pan-y" }} type="range" min="0" max="2" step="any" value={preset.frequency_penalty} disabled={!enabledGenerationParameters.has("frequency_penalty")} onChange={(e) => updatePreset(preset.id, { frequency_penalty: Math.round(parseFloat(e.target.value) * 100) / 100 })} />
                                                            <div className="ui-slider-hints">
                                                                <span className="ui-slider-hint">自然口癖</span>
                                                                <span className="ui-slider-hint">避免重複囉嗦</span>
                                                            </div>
                                                        </div>

                                                        <div className="generation-parameter-control flex flex-col gap-1" data-disabled={enabledGenerationParameters.has("presence_penalty") ? undefined : ""}>
                                                            <div className="flex justify-between">
                                                                <label className="ui-slider-label">話題重複懲罰</label>
                                                                <span className="ui-slider-value">{preset.presence_penalty.toFixed(2)}</span>
                                                            </div>
                                                            <input className="ui-slider" style={{ touchAction: "pan-y" }} type="range" min="0" max="2" step="any" value={preset.presence_penalty} disabled={!enabledGenerationParameters.has("presence_penalty")} onChange={(e) => updatePreset(preset.id, { presence_penalty: Math.round(parseFloat(e.target.value) * 100) / 100 })} />
                                                            <div className="ui-slider-hints">
                                                                <span className="ui-slider-hint">聚焦目前話題</span>
                                                                <span className="ui-slider-hint">積極拓展新話題</span>
                                                            </div>
                                                        </div>

                                                        <div className="generation-parameter-control flex flex-col gap-1 col-span-full" data-disabled={enabledGenerationParameters.has("max_tokens") ? undefined : ""}>
                                                            <div className="flex justify-between">
                                                                <label className="ui-slider-label">回覆長度上限</label>
                                                                <span className="ui-slider-value">{preset.openai_max_tokens || "自動"}</span>
                                                            </div>
                                                            <input className="ui-slider" style={{ touchAction: "pan-y" }} type="range" min="0" max="8192" step="128" value={preset.openai_max_tokens} disabled={!enabledGenerationParameters.has("max_tokens")} onChange={(e) => updatePreset(preset.id, { openai_max_tokens: parseInt(e.target.value) })} />
                                                            <div className="ui-slider-hints">
                                                                <span className="ui-slider-hint">自動 (推薦)</span>
                                                                <span className="ui-slider-hint">限制回覆長度</span>
                                                            </div>
                                                        </div>

                                                        <div className="flex flex-col gap-2 col-span-full">
                                                            <label className="ui-slider-label">劇情/線下模式摘要欄位</label>
                                                            <input
                                                                type="text"
                                                                value={preset.story_summary_tag ?? "summary"}
                                                                onChange={(e) => updatePreset(preset.id, { story_summary_tag: e.target.value })}
                                                                placeholder="summary"
                                                                className="ui-input"
                                                            />
                                                            <div className="ui-slider-hint">
                                                                用於從劇情模式和聊天線下模式的原始 XML 輸出中提取事件摘要欄位名。預設讀取 {"<summary>"}。
                                                            </div>
                                                        </div>
                                                        <div className="flex flex-col gap-2 col-span-full">
                                                            <label className="ui-slider-label">劇情/線下模式思維鏈欄位</label>
                                                            <input
                                                                type="text"
                                                                value={preset.thinking_tag ?? "thinking"}
                                                                onChange={(e) => updatePreset(preset.id, { thinking_tag: e.target.value })}
                                                                placeholder="thinking"
                                                                className="ui-input"
                                                            />
                                                            <div className="ui-slider-hint">
                                                                從線下模式原始 XML 中提取思考過程（思維鏈）的欄位名。僅當下方「線下思維鏈解析」開啟時生效；關閉時走模型原生思維鏈。
                                                            </div>
                                                        </div>
                                                        <div className="flex flex-col gap-2 col-span-full">
                                                            <label className="ui-slider-label">線上模式思維鏈欄位</label>
                                                            <input
                                                                type="text"
                                                                value={preset.online_thinking_tag ?? "thinking"}
                                                                onChange={(e) => updatePreset(preset.id, { online_thinking_tag: e.target.value })}
                                                                placeholder="thinking"
                                                                className="ui-input"
                                                            />
                                                            <div className="ui-slider-hint">
                                                                從線上模式 AI 輸出中提取思考過程（思維鏈）的標籤欄位名。僅當下方「線上思維鏈解析」開啟時生效；關閉時走模型原生思維鏈。
                                                            </div>
                                                        </div>
                                                        <div className="flex items-center justify-between gap-3 col-span-full">
                                                            <div className="flex flex-col gap-1">
                                                                <label className="ui-slider-label">線上思維鏈解析</label>
                                                                <span className="ui-slider-hint">開啟後按上方標籤欄位解析線上思維鏈；關閉走模型原生思維鏈（官方預設）</span>
                                                            </div>
                                                            <label className="ui-mini-toggle" onClick={(e) => e.stopPropagation()}>
                                                                <input
                                                                    type="checkbox"
                                                                    checked={preset.online_thinking_enabled === true}
                                                                    onChange={(e) => updatePreset(preset.id, { online_thinking_enabled: e.target.checked })}
                                                                />
                                                            </label>
                                                        </div>
                                                        <div className="flex items-center justify-between gap-3 col-span-full">
                                                            <div className="flex flex-col gap-1">
                                                                <label className="ui-slider-label">線下思維鏈解析</label>
                                                                <span className="ui-slider-hint">開啟後按「劇情/線下模式思維鏈欄位」解析線下思維鏈；關閉走模型原生思維鏈（官方預設）</span>
                                                            </div>
                                                            <label className="ui-mini-toggle" onClick={(e) => e.stopPropagation()}>
                                                                <input
                                                                    type="checkbox"
                                                                    checked={preset.offline_thinking_enabled === true}
                                                                    onChange={(e) => updatePreset(preset.id, { offline_thinking_enabled: e.target.checked })}
                                                                />
                                                            </label>
                                                        </div>
                                                        <div className="flex flex-col gap-2 col-span-full">
                                                            <label className="ui-slider-label">剔除文字（一行一個）</label>
                                                            <LineListTextarea
                                                                key={preset.id}
                                                                rows={3}
                                                                value={preset.strip_texts || []}
                                                                parse={parseStripTexts}
                                                                onChange={(strip_texts) => updatePreset(preset.id, { strip_texts })}
                                                                placeholder={"<思考結束>\n</思考結束>"}
                                                                className="ui-input"
                                                            />
                                                            <div className="ui-slider-hint">
                                                                模型回覆中出現這些文字時直接刪除，不進入訊息、不進入發給模型的記錄（如思維鏈殘留標籤）。字面量刪除，不走正則。
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                </div>
                                </section>

                                {/* 套用新排列：只搬行程與想起的記憶到聊天紀錄後 */}
                                {(() => {
                                    const arranged = applyRecallPlacement(preset.prompt_order ?? []);
                                    if (!arranged) return null;
                                    const done = arranged === preset.prompt_order;
                                    return (
                                        <div className="ui-entry-card preset-rearrange-card" style={{ cursor: "default" }}>
                                            <p className="menu-desc ts-12">只把{recallPlacementText(preset.prompt_order ?? [])}移到「短期記憶」（聊天紀錄）後面，跟新版內建預設一樣；其他條目都不動。</p>
                                            <button
                                                type="button"
                                                className="ui-btn ui-btn-outline w-full"
                                                style={{ minHeight: 44 }}
                                                disabled={done}
                                                onClick={() => setConfirmRearrangeId(preset.id)}
                                            >
                                                {done ? <><Check size={15} strokeWidth={1.8} /><span>已是新排列</span></> : <span>套用新排列</span>}
                                            </button>
                                        </div>
                                    );
                                })()}

                                {/* Prompts Section */}
                                <section className="settings-section">
                                    <div className="settings-section-head">
                                        <div className="flex items-center gap-2">
                                            <h2 className="settings-menu-section-title">提示詞條目（{preset.prompts?.length || 0}）</h2>
                                            <button
                                                type="button"
                                                onClick={() => setAppFilterOpen(true)}
                                                className={`settings-pill ${appFilterTags.size > 0 || appFilterMode !== "highlight" ? "is-primary" : ""}`}
                                            >
                                                <Filter size={14} strokeWidth={1.8} />
                                                <span>按 App{appFilterTags.size > 0 ? ` · ${appFilterTags.size} 個` : ""}</span>
                                            </button>
                                        </div>
                                        {!selectMode && (
                                            <button
                                                type="button"
                                                onClick={enterSelectMode}
                                                className="settings-pill"
                                            >
                                                <CheckSquare size={14} strokeWidth={1.8} />
                                                <span>多選</span>
                                            </button>
                                        )}
                                    </div>

                                    {selectMode && (
                                        <div className="multi-select-float-bar">
                                            <div className="msfb-main">
                                                <span className="msfb-count">已選 {actionableSelectedIds.size} 項</span>
                                                <button type="button" className="msfb-btn" onClick={selectAllPrompts}>
                                                    <CheckSquare size={15} strokeWidth={1.8} />
                                                    <span>全選可見</span>
                                                </button>
                                                <button type="button" className="msfb-btn" onClick={() => bulkSetEnabled(true)} disabled={actionableSelectedIds.size === 0}>
                                                    <Check size={15} strokeWidth={2} />
                                                    <span>啟用</span>
                                                </button>
                                                <button type="button" className="msfb-btn" onClick={() => bulkSetEnabled(false)} disabled={actionableSelectedIds.size === 0}>
                                                    <RotateCcw size={15} strokeWidth={1.8} />
                                                    <span>停用</span>
                                                </button>
                                                <button type="button" className="msfb-btn" onClick={() => bulkExportSelected()} disabled={actionableSelectedIds.size === 0}>
                                                    <Download size={15} strokeWidth={1.8} />
                                                    <span>匯出</span>
                                                </button>
                                                <button type="button" className="msfb-btn msfb-danger" onClick={() => setConfirmDeleteSelected(true)} disabled={actionableSelectedIds.size === 0}>
                                                    <Trash2 size={15} strokeWidth={1.8} />
                                                    <span>刪除</span>
                                                </button>
                                            </div>
                                            <div className="msfb-actions">
                                                <button type="button" className="msfb-btn msfb-done" onClick={exitSelectMode}>
                                                    <Check size={15} strokeWidth={2} />
                                                    <span>完成</span>
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    <div ref={promptListRef} className="flex flex-col gap-2"
                                        onTouchMove={onPromptTouchMove}
                                        onTouchEnd={onPromptTouchEnd}
                                        onTouchCancel={onPromptTouchEnd}
                                    >
                                        {promptRenderItems.flatMap((renderItem, _flatIndex) => {
                                            const toggleExpand = (gKey: string) => {
                                                setExpandedCollapseGroups(prev => {
                                                    const next = new Set(prev);
                                                    if (next.has(gKey)) next.delete(gKey);
                                                    else next.add(gKey);
                                                    return next;
                                                });
                                            };

                                            if (renderItem.type === "collapse-header") {
                                                return [
                                                    <div key={`collapse-header-${renderItem.groupKey}`} className="ui-entry-card ui-entry-collapsed-group" data-app-match="1" onClick={() => toggleExpand(renderItem.groupKey)}>
                                                        <div className="flex items-center justify-between cursor-pointer">
                                                            <div className="flex items-center gap-2">
                                                                <ChevronDown size={16} />
                                                                <span className="text-xs text-[var(--c-text-title)]">{renderItem.label}</span>
                                                                <span className="menu-desc ts-11">· {renderItem.count} 個條目</span>
                                                            </div>
                                                            <span className="menu-desc ts-11">點選收起</span>
                                                        </div>
                                                    </div>,
                                                ];
                                            }

                                            if (renderItem.type === "collapsed") {
                                                return [
                                                    <div key={`collapsed-${renderItem.groupKey}`} className="ui-entry-card ui-entry-collapsed-group" data-app-match="1" onClick={() => toggleExpand(renderItem.groupKey)}>
                                                        <div className="flex items-center justify-between cursor-pointer">
                                                            <div className="flex items-center gap-2">
                                                                <ChevronDown size={16} style={{ transform: "rotate(-90deg)" }} />
                                                                <span className="text-xs text-[var(--c-text-title)]">{renderItem.label}</span>
                                                                <span className="menu-desc ts-11">· {renderItem.prompts.length} 個條目已摺疊</span>
                                                            </div>
                                                            <span className="menu-desc ts-11">點選展開</span>
                                                        </div>
                                                    </div>,
                                                ];
                                            }
                                            const prompt = renderItem.prompt;
                                            const isEditing = editingPromptId === prompt.identifier;
                                            const isPromptSelected = selectionPresetId === editingId && selectedIds.has(prompt.identifier);
                                            // Effective enabled: prompt_order overrides prompt.enabled
                                            const effectiveEnabled = preset.prompt_order
                                                ? (preset.prompt_order.find(e => e.identifier === prompt.identifier)?.enabled ?? prompt.enabled)
                                                : prompt.enabled;
                                            const promptTags = getPromptTags(prompt);
                                            const matchedTagGroup = findTagGroupForTags(tagGroups, promptTags);
                                            const isCustomPromptTags = promptTags.length > 0 && !matchedTagGroup;
                                            const selectedTagGroup = matchedTagGroup ?? tagGroups[0];
                                            const selectedTagMinor = matchedTagGroup ? getPromptTagMinor(prompt, selectedTagGroup) : selectedTagGroup.minors[0];

                                            return (
                                                <SwipeActionRow
                                                    key={prompt.identifier}
                                                    controller={swipe}
                                                    id={prompt.identifier}
                                                    disabled={isEditing}
                                                    leftSwipeDisabled={selectMode}
                                                    rightSwipeEnabled
                                                    onSwipeRight={() => handleSwipeRightSelect(prompt.identifier)}
                                                    onTouchStart={isEditing ? undefined : (e) => onPromptTouchStart(_flatIndex, e)}
                                                    actions={selectMode ? null : (
                                                        <>
                                                            <button
                                                                type="button"
                                                                className="ui-swipe-action"
                                                                data-variant="insert"
                                                                onClick={() => insertPromptAfter(preset, prompt.identifier)}
                                                            >
                                                                <Plus size={18} strokeWidth={2} />
                                                                <span>新增</span>
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="ui-swipe-action"
                                                                data-variant="replace"
                                                                onClick={() => {
                                                                    entryImportModeRef.current = { mode: "replace", identifier: prompt.identifier };
                                                                    entryFileInputRef.current?.click();
                                                                    swipe.close();
                                                                }}
                                                            >
                                                                <Replace size={18} strokeWidth={2} />
                                                                <span>替換</span>
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="ui-swipe-action"
                                                                data-variant="export"
                                                                onClick={() => {
                                                                    exportPrompt(prompt);
                                                                    swipe.close();
                                                                }}
                                                            >
                                                                <Download size={18} strokeWidth={2} />
                                                                <span>匯出</span>
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="ui-swipe-action"
                                                                data-variant="delete"
                                                                onClick={() => {
                                                                    setConfirmDeleteEntry(prompt.identifier);
                                                                    swipe.close();
                                                                }}
                                                            >
                                                                <Trash2 size={18} strokeWidth={2} />
                                                                <span>刪除</span>
                                                            </button>
                                                        </>)
                                                    }
                                                >
                                                    <div
                                                    className="ui-entry-card"
                                                    data-active={isEditing}
                                                    data-selected={selectMode && isPromptSelected ? "true" : undefined}
                                                    data-disabled={!effectiveEnabled}
                                                    data-app-match={(() => {
                                                        if (appFilterTags.size === 0) return undefined;
                                                        if (appFilterMode === "only-show") return undefined;
                                                        return matchesSelectedAppTags(prompt, appFilterTags, tagGroups) ? "1" : "0";
                                                    })()}
                                                    style={{
                                                        gap: isEditing ? "12px" : "0px",
                                                        userSelect: isEditing ? undefined : "none",
                                                        WebkitUserSelect: isEditing ? undefined : "none",
                                                    }}
                                                >
                                                    {/* Summary Row */}
                                                    <div
                                                        onClick={() => {
                                                            if (swipe.consumeClickSuppression()) return;
                                                            if (swipe.openId || swipe.swipingId) {
                                                                swipe.close();
                                                                return;
                                                            }
                                                            if (selectMode) {
                                                                toggleSelect(prompt.identifier);
                                                                return;
                                                            }
                                                            setEditingPromptId(isEditing ? null : prompt.identifier);
                                                        }}
                                                        className="flex justify-between items-start gap-2 cursor-pointer"
                                                    >
                                                        <div className="flex gap-3 flex-1 min-w-0 items-start" style={{ cursor: isEditing ? "default" : "grab" }}>
                                                            {selectMode ? (
                                                                <div
                                                                    className="mt-[2px] flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2"
                                                                    style={{
                                                                        borderColor: isPromptSelected ? "var(--c-icon-active)" : "color-mix(in srgb, var(--c-text-title) 40%, transparent)",
                                                                        background: isPromptSelected ? "var(--c-icon-active)" : "transparent",
                                                                        color: "var(--c-on-active, #fff)",
                                                                    }}
                                                                >
                                                                    {isPromptSelected && <Check size={13} strokeWidth={3} />}
                                                                </div>
                                                            ) : (
                                                                <div className="ui-entry-icon mt-[2px]">
                                                                    <MessageSquare size={20} />
                                                                </div>
                                                            )}
                                                            <div className="flex flex-col gap-1 flex-1">
                                                                <div className="flex items-center gap-[6px]">
                                                                    {/* Drag Handle shown subtly */}
                                                                    <GripVertical size={14} className="text-[var(--c-text)]" style={{ opacity: isEditing ? 0 : 0.5 }} />
                                                                    <span className="menu-label ts-15 break-all">
                                                                        {currentPresetName(prompt.name) || "未命名提示詞"}
                                                                    </span>
                                                                </div>
                                                                {!isEditing && (
                                                                    <div className="ts-12 flex items-center gap-[6px] flex-wrap mt-[2px]">
                                                                        {prompt.marker && (
                                                                            <span className="ui-status-tag" data-variant="warning">
                                                                                標記
                                                                            </span>
                                                                        )}
                                                                        {!prompt.marker && (
                                                                            <>
                                                                                {/* Feature tag badge */}
                                                                                <span className="ui-status-tag" data-variant={getPromptTags(prompt).length > 0 ? "success" : undefined}>
                                                                                    {getPromptTagsLabel(prompt, tagProfiles)}
                                                                                </span>
                                                                            </>
                                                                        )}
                                                                        {/* System/User badge — shown for all entries */}
                                                                        <span className="ui-status-tag">
                                                                            {prompt.role === "system" ? "系統" : prompt.role === "assistant" ? "助手" : "使用者"}
                                                                        </span>
                                                                        {!prompt.marker && (
                                                                            /* Depth badge — only for non-marker entries */
                                                                            <span className="ui-status-tag" data-variant="action">
                                                                                深度: {prompt.injection_depth}
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                        <div className="flex items-center gap-3 shrink-0 mt-[2px]">
                                                            {/* Custom iOS-style Switch */}
                                                            <label
                                                                className="ui-mini-toggle"
                                                                onClick={(e) => e.stopPropagation()}
                                                            >
                                                                <input
                                                                    type="checkbox"
                                                                    checked={effectiveEnabled}
                                                                    onChange={(e) => {
                                                                        const checked = e.target.checked;
                                                                        let newOrder = preset.prompt_order;
                                                                        if (newOrder) {
                                                                            newOrder = newOrder.map(entry =>
                                                                                entry.identifier === prompt.identifier
                                                                                    ? { ...entry, enabled: checked }
                                                                                    : entry
                                                                            );
                                                                        }
                                                                        updatePrompt(
                                                                            preset,
                                                                            prompt.identifier,
                                                                            current => ({ ...current, enabled: checked }),
                                                                            { prompt_order: newOrder },
                                                                        );
                                                                    }}
                                                                    className="ui-mini-toggle-track"
                                                                />
                                                                <span className="ui-mini-toggle-thumb" />
                                                            </label>
                                                        </div>
                                                    </div>

                                                    {/* Detail Expanded Content */}
                                                    {isEditing && (
                                                        <div className="ui-entry-separator flex flex-col gap-3">
                                                            <div className="flex justify-between items-start gap-2">
                                                                <AutoResizeTextarea
                                                                    value={currentPresetName(prompt.name)}
                                                                    onChange={(e) => {
                                                                        const nextName = e.target.value;
                                                                        // 名稱命中 marker 固定名時自動補齊 identifier + marker（與桌寵填表同邏輯）
                                                                        const markerId = matchMarkerByName(nextName);
                                                                        // 已經寫了正文的不換：打字途中剛好同名，整段正文會被清掉
                                                                        if (
                                                                            markerId
                                                                            && !prompt.content.trim()
                                                                            && markerId !== prompt.identifier
                                                                            && !preset.prompts.some(p => p.identifier === markerId)
                                                                        ) {
                                                                            const newOrder = preset.prompt_order?.map(entry =>
                                                                                entry.identifier === prompt.identifier
                                                                                    ? { ...entry, identifier: markerId }
                                                                                    : entry
                                                                            );
                                                                            updatePrompt(
                                                                                preset,
                                                                                prompt.identifier,
                                                                                current => ({
                                                                                    ...current,
                                                                                    name: nextName,
                                                                                    identifier: markerId,
                                                                                    marker: true,
                                                                                    content: "",
                                                                                    injection_depth: 0,
                                                                                }),
                                                                                newOrder ? { prompt_order: newOrder } : {},
                                                                            );
                                                                            setEditingPromptId(markerId);
                                                                            return;
                                                                        }
                                                                        updatePrompt(
                                                                            preset,
                                                                            prompt.identifier,
                                                                            current => ({ ...current, name: nextName }),
                                                                        );
                                                                    }}
                                                                    placeholder="提示詞名稱 (例：主力 Prompt)"
                                                                    rows={1}
                                                                    className="border-none bg-transparent ts-16 outline-none flex-1 min-w-0 font-[inherit] py-1 px-0 text-[var(--c-text)]"
                                                                />
                                                            </div>
                                                            {!prompt.marker && (
                                                            <div className="relative">
                                                                <textarea
                                                                    value={shownContent(preset, prompt)}
                                                                    onChange={(e) => saveContent(preset, prompt, e.target.value)}
                                                                    placeholder="在此輸入提示詞內容…"
                                                                    rows={6}
                                                                    className="ui-textarea resize-y"
                                                                />
                                                                <button onClick={() => setExpandTarget({ identifier: prompt.identifier, field: "content" })} className="absolute top-2 right-2 bg-none border-none cursor-pointer p-0" style={{ color: "var(--c-icon)" }}><Maximize2 size={14} /></button>
                                                            </div>
                                                            )}
                                                            <div className="flex flex-col gap-3 p-[10px] rounded-lg bg-[var(--c-input)]">
                                                                {prompt.marker && (
                                                                    <div className="menu-desc ts-11">
                                                                        標記條目的位置由排序與「短期記憶」分界決定，角色固定為系統——以下「注入方式／插入深度／角色」對標記條目不生效
                                                                    </div>
                                                                )}
                                                                <div className="grid grid-cols-2 gap-3">
                                                                    <div className={`flex flex-col gap-1 min-w-0${prompt.marker ? " opacity-40 pointer-events-none" : ""}`}>
                                                                        <label className="menu-desc ts-11">注入方式</label>
                                                                        <select disabled={!!prompt.marker} value={(prompt.injection_position ?? 0) === 0 ? "0" : "1"} onChange={e => {
                                                                            updatePrompt(
                                                                                preset,
                                                                                prompt.identifier,
                                                                                current => ({ ...current, injection_position: parseInt(e.target.value) }),
                                                                            );
                                                                        }} className="ui-select ts-13 px-2 py-[6px] rounded-[6px]">
                                                                            <option value="0">跟隨排序</option>
                                                                            <option value="1">插入聊天</option>
                                                                        </select>
                                                                    </div>
                                                                    <div className={`flex flex-col gap-1 min-w-0${prompt.marker ? " opacity-40 pointer-events-none" : ""}`}>
                                                                        <label className="menu-desc ts-11">插入深度</label>
                                                                        <input type="number" disabled={!!prompt.marker} value={prompt.injection_depth ?? 0} onChange={e => {
                                                                            updatePrompt(
                                                                                preset,
                                                                                prompt.identifier,
                                                                                current => ({ ...current, injection_depth: parseInt(e.target.value) || 0 }),
                                                                            );
                                                                        }} className="ui-input ts-13 px-2 py-[6px] num-field num-beside rounded-[6px]" />
                                                                    </div>
                                                                </div>
                                                                <div className="grid grid-cols-[1fr_2fr] gap-3">
                                                                    <div className={`flex flex-col gap-[2px] min-w-0${prompt.marker ? " opacity-40 pointer-events-none" : ""}`}>
                                                                        <label className="menu-desc ts-11 ml-[2px]">角色</label>
                                                                        <select
                                                                            disabled={!!prompt.marker}
                                                                            value={prompt.role}
                                                                            onChange={(e) => {
                                                                                updatePrompt(
                                                                                    preset,
                                                                                    prompt.identifier,
                                                                                    current => ({ ...current, role: e.target.value }),
                                                                                );
                                                                            }}
                                                                            className="ui-select ts-13 px-2 py-[6px] rounded-[6px]"
                                                                        >
                                                                            <option value="system">系統</option>
                                                                            <option value="user">使用者</option>
                                                                            <option value="assistant">助手</option>
                                                                        </select>
                                                                    </div>
                                                                    <div className="flex flex-col gap-[2px] min-w-0">
                                                                        <label className="menu-desc ts-11 ml-[2px]">適用範圍</label>
                                                                        <div className="grid grid-cols-2 gap-2">
                                                                            <select
                                                                                value={isCustomPromptTags ? "__custom__" : selectedTagGroup.id}
                                                                                onChange={(e) => {
                                                                                    const group = tagGroups.find(item => item.id === e.target.value);
                                                                                    const firstMinor = group?.minors[0];
                                                                                    if (!firstMinor) return;
                                                                                    updatePrompt(
                                                                                        preset,
                                                                                        prompt.identifier,
                                                                                        current => ({ ...current, ...setPromptTags(firstMinor.tags) }),
                                                                                    );
                                                                                }}
                                                                                className="ui-select ts-13 px-2 py-[6px] rounded-[6px]" style={{ paddingInline: "8px 4px" }}
                                                                            >
                                                                                {isCustomPromptTags ? (
                                                                                    <option value="__custom__">自訂</option>
                                                                                ) : null}
                                                                                {tagGroups.map((group) => (
                                                                                    <option key={group.id} value={group.id}>{group.label}</option>
                                                                                ))}
                                                                            </select>
                                                                            <select
                                                                                value={isCustomPromptTags ? "__custom__" : selectedTagMinor.id}
                                                                                onChange={(e) => {
                                                                                    const minor = selectedTagGroup.minors.find(item => item.id === e.target.value);
                                                                                    if (!minor) return;
                                                                                    updatePrompt(
                                                                                        preset,
                                                                                        prompt.identifier,
                                                                                        current => ({ ...current, ...setPromptTags(minor.tags) }),
                                                                                    );
                                                                                }}
                                                                                className="ui-select ts-13 px-2 py-[6px] rounded-[6px]" style={{ paddingInline: "8px 4px" }}
                                                                            >
                                                                                {isCustomPromptTags ? (
                                                                                    <option value="__custom__">自訂</option>
                                                                                ) : null}
                                                                                {selectedTagGroup.minors.map((minor) => (
                                                                                    <option key={minor.id} value={minor.id}>{minor.label}</option>
                                                                                ))}
                                                                            </select>
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            </div>
                                                            <div className="flex gap-[10px] pt-1 flex-wrap items-center">
                                                                <label className="ui-checkbox-label whitespace-nowrap">
                                                                    <input type="checkbox" checked={Boolean(prompt.marker)} onChange={e => {
                                                                        updatePrompt(
                                                                            preset,
                                                                            prompt.identifier,
                                                                            current => ({ ...current, marker: e.target.checked }),
                                                                        );
                                                                    }} />
                                                                    標記
                                                                </label>
                                                                <span className="menu-desc ts-11 whitespace-nowrap">
                                                                    實際標籤：{getPromptTagsInlineLabel(prompt)}
                                                                </span>
                                                            </div>
                                                            <button type="button" className="settings-pill is-danger self-start" onClick={() => setConfirmDeleteEntry(prompt.identifier)}>
                                                                <Trash2 size={15} strokeWidth={1.8} />
                                                                <span>刪除條目</span>
                                                            </button>
                                                        </div>
                                                    )}
                                                    </div>
                                                </SwipeActionRow>
                                            );
                                        })}
                                        {(!preset.prompts || preset.prompts.length === 0) && (
                                            <div className="menu-desc text-center ts-13 p-3">
                                                空預設不會產生背景設定，請新增提示詞條目。
                                            </div>
                                        )}
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => setAddEntryMenuOpen(true)}
                                        className="settings-pill is-primary w-full"
                                    >
                                        <Plus size={15} strokeWidth={1.8} />
                                        新增條目
                                    </button>
                                </section>
                            </div>
                        )
                    })}
                </>
            )}

            {confirmExportId && (() => {
                const targetPreset = presets.find(preset => preset.id === confirmExportId);
                if (!targetPreset) return null;
                return (
                    <ConfirmDialog
                        title="確認匯出預設？"
                        message={`將匯出「${targetPreset.name || "目前預設"}」為 JSON 檔案。是否繼續？`}
                        icon={Download}
                        variant="action"
                        confirmLabel="確認匯出"
                        onConfirm={() => {
                            handleExport(targetPreset);
                            setConfirmExportId(null);
                        }}
                        onCancel={() => setConfirmExportId(null)}
                    />
                );
            })()}

            {confirmRearrangeId && (() => {
                const targetPreset = presets.find(preset => preset.id === confirmRearrangeId);
                const arranged = targetPreset ? applyRecallPlacement(targetPreset.prompt_order ?? []) : null;
                if (!targetPreset || !arranged) return null;
                return (
                    <ConfirmDialog
                        title="套用新排列？"
                        message={`只把${recallPlacementText(targetPreset.prompt_order ?? [])}移到「短期記憶」後面，其他條目的位置、開關和內容都不變。`}
                        confirmLabel="套用"
                        onConfirm={() => {
                            updatePreset(targetPreset.id, { prompt_order: arranged });
                            setConfirmRearrangeId(null);
                        }}
                        onCancel={() => setConfirmRearrangeId(null)}
                    />
                );
            })()}

            {confirmResetId && (() => {
                const targetPreset = presets.find(preset => preset.id === confirmResetId);
                if (!targetPreset) return null;
                return (
                    <ConfirmDialog
                        title="確認重置預設？"
                        message={`這會把「${targetPreset.name || "內建預設"}」恢復為出廠內容，目前修改會被覆蓋。是否繼續？`}
                        icon={RotateCcw}
                        variant="danger"
                        confirmLabel="確認重置"
                        onConfirm={() => {
                            resetBuiltinPreset();
                            setPresets(loadPresets());
                            setTypedPrompts(new Set());
                            setConfirmResetId(null);
                        }}
                        onCancel={() => setConfirmResetId(null)}
                    />
                );
            })()}

            {sorting && <SortSheet title="調整預設順序" items={presets.map(item => ({ id: item.id, name: item.name || "未命名" }))} onSort={ids => persist(applySortOrder(loadPresets(), ids))} onClose={() => setSorting(false)} />}

            {confirmDeleteId && (
                <ConfirmDialog
                    title="確認刪除？"
                    message={`${describeDeleteImpact("preset", confirmDeleteId)}刪除預設後無法恢復。是否繼續？`}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="確認刪除"
                    onConfirm={() => {
                        removePreset(confirmDeleteId);
                        setConfirmDeleteId(null);
                    }}
                    onCancel={() => setConfirmDeleteId(null)}
                />
            )}
            {/* Confirm delete entry dialog */}
            {confirmDeleteEntry !== null && editingId && (
                <ConfirmDialog
                    title="確認刪除？"
                    message={presets.find(x => x.id === editingId)?.builtIn && isFactoryEntry(confirmDeleteEntry)
                        ? "這是內建的條目，刪掉後就不會再送這一段給他。要找回來可以按「重置預設」，但整份預設都會回到出廠內容。"
                        : "刪除條目後無法恢復。是否繼續？"}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="確認刪除"
                    onConfirm={() => {
                        const p = presets.find(x => x.id === editingId);
                        if (p) {
                            const removedId = confirmDeleteEntry;
                            const newPrompts = p.prompts.filter(prompt => prompt.identifier !== removedId);
                            const newOrder = (p.prompt_order || []).filter(o => o.identifier !== removedId);
                            updatePreset(p.id, { prompts: newPrompts, prompt_order: newOrder });
                            if (editingPromptId === removedId) setEditingPromptId(null);
                        }
                        setConfirmDeleteEntry(null);
                    }}
                    onCancel={() => setConfirmDeleteEntry(null)}
                />
            )}
            {/* Confirm bulk delete selected entries */}
            {confirmDeleteSelected && editingId && (
                <ConfirmDialog
                    title="確認批次刪除？"
                    message={`將刪除目前可見並已選中的 ${actionableSelectedIds.size} 個條目，刪除後無法恢復。是否繼續？`}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="確認刪除"
                    onConfirm={() => deleteSelectedPrompts()}
                    onCancel={() => setConfirmDeleteSelected(false)}
                />
            )}

            {importError && (
                <ConfirmDialog
                    title="匯入失敗"
                    message={importError}
                    icon={AlertCircle}
                    variant="action"
                    confirmLabel="知道了"
                    cancelLabel=""
                    onConfirm={() => setImportError(null)}
                    onCancel={() => setImportError(null)}
                />
            )}

            {addEntryMenuOpen && editingId && (() => {
                const preset = presets.find(p => p.id === editingId);
                if (!preset) return null;
                return (
                    <BottomSheet title="新增條目" onClose={() => setAddEntryMenuOpen(false)}>
                        <div className="flex flex-col gap-2">
                            <button
                                type="button"
                                className="ui-btn ui-btn-primary w-full"
                                onClick={() => {
                                    setAddEntryMenuOpen(false);
                                    createPromptAtEnd(preset);
                                }}
                            >
                                <Plus size={16} /> 直接建立
                            </button>
                            <button
                                type="button"
                                className="ui-btn ui-btn-outline w-full"
                                onClick={() => {
                                    setAddEntryMenuOpen(false);
                                    entryImportModeRef.current = { mode: "append" };
                                    entryFileInputRef.current?.click();
                                }}
                            >
                                <Upload size={16} /> 從 JSON 檔案匯入
                            </button>
                        </div>
                    </BottomSheet>
                );
            })()}

            {parameterPickerOpen && activePreset && (
                <BottomSheet title="選擇傳送的參數" onClose={() => setParameterPickerOpen(false)}>
                    <div className="generation-parameter-picker">
                        <p className="menu-desc generation-parameter-picker-desc">
                            亮起的參數會一起送出；沒選的會從請求中拿掉，設定裡也會變淡。介面不適用的參數會自動忽略。
                        </p>
                        <div className="generation-parameter-chips" role="group" aria-label="選擇傳送的生成參數">
                            {GENERATION_PARAMETER_OPTIONS.map(option => {
                                const selected = resolveEnabledGenerationParameters(activePreset).has(option.key);
                                return (
                                    <button
                                        key={option.key}
                                        type="button"
                                        className="generation-parameter-chip"
                                        data-selected={selected ? "" : undefined}
                                        aria-pressed={selected}
                                        title={option.title}
                                        onClick={() => toggleGenerationParameter(activePreset, option.key)}
                                    >
                                        {option.label}
                                    </button>
                                );
                            })}
                        </div>
                        <p className="ui-slider-hint generation-parameter-picker-note">
                            原生 Anthropic 介面要求 Max Tokens 必須存在；關閉後仍會使用安全預設值，其餘介面會正常省略。
                        </p>
                    </div>
                </BottomSheet>
            )}

            {expandTarget && editingId && (() => {
                const preset = presets.find(p => p.id === editingId);
                const promptIdx = preset?.prompts.findIndex(p => p.identifier === expandTarget.identifier) ?? -1;
                const prompt = promptIdx >= 0 ? preset?.prompts[promptIdx] : undefined;
                if (!preset || !prompt || promptIdx < 0) return null;
                return (
                    <TextExpandModal
                        title={currentPresetName(prompt.name) || "編輯提示詞"}
                        value={shownContent(preset, prompt)}
                        onChange={(v) => saveContent(preset, prompt, v)}
                        placeholder="在此輸入提示詞內容…"
                        onClose={() => setExpandTarget(null)}
                    />
                );
            })()}

            {/* ── 按 App 篩選彈窗 ── */}
            {appFilterOpen && editingId && (() => {
                return (
                    <BottomSheet title="按 App 篩選條目" onClose={() => setAppFilterOpen(false)}>
                        <div className="flex flex-col gap-4">
                            {/* 選擇 App 大類（可多選，不細分 minor / 起效範圍） */}
                            <div>
                                <div className="menu-label ts-12 mb-2">選擇 App{appFilterTags.size > 0 ? `（已選 ${appFilterTags.size} 個）` : "（可多選）"}</div>
                                <div className="flex flex-wrap gap-2">
                                    {tagGroups.map(g => {
                                        const tag = g.tags.length > 0 ? g.tags[0] : "__universal__";
                                        const selected = appFilterTags.has(tag);
                                        return (
                                            <button
                                                key={g.id}
                                                type="button"
                                                onClick={() => toggleFilterTag(tag)}
                                                className={`inline-flex items-center justify-center gap-1 rounded-full border px-3 py-1.5 text-xs transition-all active:scale-95 ${selected ?"border-[var(--c-icon-active)] bg-(--c-icon-active) text-[var(--c-on-active,#fff)]" : "border-[color-mix(in_srgb,var(--c-text-title)_16%,transparent)] bg-[var(--c-panel)] text-[var(--c-text-title)] hover:bg-[var(--c-input)]"}`}
                                                data-hg-chip={selected ? "on" : "off"}
                                                aria-pressed={selected}
                                            >
                                                {g.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* 選擇模式（再次點選摺疊模式可退出） */}
                            <div>
                                <div className="menu-label ts-12 mb-2">操作模式</div>
                                <div className="flex flex-col gap-2">
                                    {([
                                        { id: "highlight", label: "標亮顯示", desc: "符合的條目變亮，其他變暗" },
                                        { id: "only-show", label: "僅顯示", desc: "只顯示符合的條目，隱藏其他" },
                                        { id: "collapse", label: "僅摺疊", desc: "相鄰同類條目摺疊為摘要，可點選展開/收起；再次點選退出摺疊" },
                                        { id: "group-collapse", label: "同類摺疊", desc: "所有同類條目摺疊成一組（不管分散在哪）；再次點選退出摺疊" },
                                    ] as const).map(opt => {
                                        const isActive = appFilterMode === opt.id;
                                        return (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                onClick={() => {
                                                    if (isActive && (opt.id === "collapse" || opt.id === "group-collapse")) {
                                                        // 再次點選摺疊模式 → 退出摺疊（回到高亮，保留 App 選中用於高亮/僅顯示）
                                                        setAppFilterMode("highlight");
                                                        setExpandedCollapseGroups(new Set());
                                                    } else {
                                                        setAppFilterMode(opt.id);
                                                    }
                                                }}
                                                className={`flex items-center justify-between rounded-xl border px-4 py-3 text-left transition-all active:scale-[0.98] ${isActive ? "border-[var(--c-icon-active)] bg-[color-mix(in_srgb,var(--c-icon-active)_8%,transparent)]" : "border-[color-mix(in_srgb,var(--c-text-title)_16%,transparent)] bg-[var(--c-panel)] hover:bg-[var(--c-input)]"}`}
                                                data-hg-chip={isActive ? "on" : "off"}
                                                aria-pressed={isActive}
                                            >
                                                <div className="flex flex-col gap-0.5">
                                                    <span className="text-xs text-[var(--c-text-title)]">{opt.label}</span>
                                                    <span className="menu-desc ts-11">{opt.desc}</span>
                                                </div>
                                                <div className={`h-4 w-4 rounded-full border-2 ${isActive ? "border-[var(--c-icon-active)] bg-(--c-icon-active)" : "border-[color-mix(in_srgb,var(--c-text-title)_40%,transparent)]"}`} />
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* 清除按鈕 */}
                            {(appFilterTags.size > 0 || appFilterMode !== "highlight") && (
                                <button
                                    type="button"
                                    onClick={() => { setAppFilterTags(new Set()); setAppFilterMode("highlight"); setExpandedCollapseGroups(new Set()); }}
                                    className="ui-btn w-full"
                                >
                                    清除篩選
                                </button>
                            )}
                        </div>
                    </BottomSheet>
                );
            })()}
        </div>
    );
}
