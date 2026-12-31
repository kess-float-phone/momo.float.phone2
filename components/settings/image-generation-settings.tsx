"use client";

import { firstChar } from "@/lib/first-char";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { AlertCircle, Camera, ChevronDown, Image, Info, Plus, Power, RefreshCw, ScanFace, Sparkles, Trash2, Upload } from "lucide-react";
import type { ImageGenerationSettings as ImageGenerationSettingsType, NovelAiPreset, OpenAiImagePreset } from "@/lib/settings-types";
import {
    DEFAULT_IMAGE_GENERATION_SETTINGS,
    DEFAULT_NOVELAI_PRESET,
    loadImageGenerationSettings,
    saveImageGenerationSettings,
} from "@/lib/settings-storage";
import { loadCharacters } from "@/lib/character-storage";
import { orderCharacters } from "@/lib/character-view";
import type { Character } from "@/lib/character-types";
import { getChatImageFromIndexedDB, saveChatImageToIndexedDB } from "@/lib/chat-asset-storage";
import { clampFaceCrop } from "@/lib/face-crop";
import { deleteThemeAsset, describeAssetSaveError } from "@/lib/theme-storage";
import {
    fetchImageGenerationModels,
    fetchNovelAiModels,
    filterLikelyImageModels,
    generateImageFromConfiguredApi,
    redactImageSecrets,
} from "@/lib/image-generation-service";
import { Alert } from "@/components/ui/feedback";
import { Input, Select, Textarea, Toggle } from "@/components/ui/form";
import { ConfirmDialog, ContentDialog } from "@/components/ui/modal";
import { NumberField } from "@/components/settings/number-field";
import {
    NOVELAI_COMMON_MODELS,
    NOVELAI_NOISE_SCHEDULE_OPTIONS,
    NOVELAI_RESOLUTION_OPTIONS,
    NOVELAI_SAMPLER_OPTIONS,
    isValidNovelAiModel,
} from "@/lib/novelai-image-config";

const SIZE_OPTIONS = ["auto", "1024x1024", "1024x1536", "1536x1024"];
const QUALITY_OPTIONS = ["auto", "low", "medium", "high"];

// Some relay APIs (e.g. dzzi 的 gpt-image-2) ignore the `size` param and pick
// their own aspect ratio. As a fallback we append a natural-language ratio hint
// to the prompt, which these models DO respect. The marker lets us replace the
// previously-appended hint instead of stacking them when the size changes.
const RATIO_HINT_MARKER = "【畫面比例】";
const SIZE_RATIO_HINTS: Record<string, string> = {
    "1024x1024": "正方形 1:1 構圖，square 1:1 composition",
    "1024x1536": "豎向 2:3 構圖，vertical portrait composition",
    "1536x1024": "橫向 3:2 構圖，horizontal landscape composition",
};

// 舊版自動加的是簡體，字一模一樣；用碼位寫，畫面和檔案裡都不出現簡體
const LEGACY_CHARS: Record<string, string> = { 畫: "\u753b", 構: "\u6784", 圖: "\u56fe", 豎: "\u7ad6", 橫: "\u6a2a" };
const LEGACY_RATIO_HINTS = Object.values(SIZE_RATIO_HINTS).map(hint => `${RATIO_HINT_MARKER}${hint}`.replace(/[畫構圖豎橫]/g, char => LEGACY_CHARS[char]));

/** 拿掉舊版自動加在行首的那句；整句一字不差才算，同一行後面她接著寫的字留著 */
function dropLegacyRatioHint(text: string): string {
    if (!LEGACY_RATIO_HINTS.some(hint => text.includes(hint))) return text;
    return text.split("\n").flatMap(line => {
        const hint = LEGACY_RATIO_HINTS.find(item => line.trimStart().startsWith(item));
        if (!hint) return [line];
        const rest = line.trimStart().slice(hint.length).replace(/^[\s，,、。；;]+/, "");
        return rest ? [rest] : [];
    }).join("\n");
}

// Remove any auto-appended ratio hint line(s), preserving the user's own text.
function stripRatioHint(text: string): string {
    // 只認自己佔一整行的；寫在句子中間的是她自己的話
    return dropLegacyRatioHint(text).replace(new RegExp(`(^|\\s*\\n)[ \\t]*${RATIO_HINT_MARKER}[^\\n]*`, "g"), "").replace(/\s+$/, "");
}

// Return the prompt with the ratio hint for `size` appended (replacing any
// previous hint). `auto` strips the hint entirely.
function withRatioHint(extraPrompt: string, size: string): string {
    const base = stripRatioHint(extraPrompt);
    const hint = SIZE_RATIO_HINTS[size];
    if (!hint) return base;
    return base ? `${base}\n${RATIO_HINT_MARKER}${hint}` : `${RATIO_HINT_MARKER}${hint}`;
}
const IMAGE_HOSTING_PROVIDER_OPTIONS = [
    { value: "none", label: "不使用圖床" },
    { value: "imgbb", label: "ImgBB" },
] as const;
const imageGenerationIconStyle = { "--icon-color": "#0EA5E9" } as CSSProperties;

type Status = { success: boolean; message: string };

/** 先確認瀏覽器打得開這張圖；GIF、SVG 存檔時不會解碼，壞的也會存進去 */
function assertImageReadable(file: File): Promise<void> {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const image = document.createElement("img");
        image.onload = () => { URL.revokeObjectURL(url); resolve(); };
        image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("圖片讀不出來，換一張再試")); };
        image.src = url;
    });
}

export function ImageGenerationSettings() {
    const [settings, setSettings] = useState<ImageGenerationSettingsType>(DEFAULT_IMAGE_GENERATION_SETTINGS);
    const [characters, setCharacters] = useState<Character[]>([]);
    const [referencePreviews, setReferencePreviews] = useState<Record<string, string>>({});
    const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null);
    const [referenceError, setReferenceError] = useState<{ characterId: string; message: string } | null>(null);
    const [pendingRemoveReferenceId, setPendingRemoveReferenceId] = useState<string | null>(null);
    const [cropCharacterId, setCropCharacterId] = useState<string | null>(null);
    const [cropDraft, setCropDraft] = useState({ x: 0.27, y: 0.12, size: 0.46 });
    const [cropViewport, setCropViewport] = useState({ width: 0, height: 0 });
    const cropContainerRef = useRef<HTMLDivElement | null>(null);
    const cropDragRef = useRef<{ pointerId: number; startX: number; startY: number; cropX: number; cropY: number } | null>(null);
    const referencePickRef = useRef<Record<string, number>>({});
    const characterListRef = useRef<HTMLDivElement | null>(null);
    const characterScrollDragRef = useRef<{
        pointerId: number;
        startY: number;
        startScrollTop: number;
        maxScroll: number;
        maxThumbTravel: number;
    } | null>(null);
    const [characterScrollMetrics, setCharacterScrollMetrics] = useState({ scrollTop: 0, clientHeight: 0, scrollHeight: 0 });
    const [models, setModels] = useState<string[]>([]);
    const [isFetchingModels, setIsFetchingModels] = useState(false);
    const [naiModels, setNaiModels] = useState<string[]>(NOVELAI_COMMON_MODELS);
    const [isFetchingNaiModels, setIsFetchingNaiModels] = useState(false);
    const [testing, setTesting] = useState<"plain" | "reference" | null>(null);
    const [status, setStatus] = useState<Status | null>(null);
    const [naiTokenStatus, setNaiTokenStatus] = useState<Status | null>(null);
    const [testPreviewUrl, setTestPreviewUrl] = useState<string | null>(null);
    const [pendingDeletePresetId, setPendingDeletePresetId] = useState<string | null>(null);
    const [pendingDeleteOpenAiPresetId, setPendingDeleteOpenAiPresetId] = useState<string | null>(null);
    const openaiPresets = useMemo<OpenAiImagePreset[]>(() => (
        settings.openaiPresets?.length ? settings.openaiPresets : [{
            id: "preset_openai_default",
            name: "預設方案",
            requestMode: settings.requestMode,
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            model: settings.model,
            size: settings.size,
            quality: settings.quality,
            extraPrompt: settings.extraPrompt,
        }]
    ), [settings]);
    const activeOpenAiPresetId = settings.activeOpenAiPresetId && openaiPresets.some(p => p.id === settings.activeOpenAiPresetId)
        ? settings.activeOpenAiPresetId
        : openaiPresets[0].id;
    const activeOpenAiPreset = openaiPresets.find(p => p.id === activeOpenAiPresetId) || openaiPresets[0];

    useEffect(() => {
        // Sync the ratio hint to the saved size on load, so the hint is present
        // by default (not only after the user manually switches the size).
        const stored = loadImageGenerationSettings();
        // 舊版留下的那行每一組都拿掉，她自己寫的字不動
        const loaded = {
            ...stored,
            extraPrompt: dropLegacyRatioHint(stored.extraPrompt),
            openaiPresets: stored.openaiPresets?.map(preset => ({ ...preset, extraPrompt: dropLegacyRatioHint(preset.extraPrompt) })),
        };
        const cleaned = loaded.extraPrompt !== stored.extraPrompt || Boolean(loaded.openaiPresets?.some((preset, i) => preset.extraPrompt !== stored.openaiPresets![i].extraPrompt));
        const loadedPresets = loaded.openaiPresets?.length ? loaded.openaiPresets : [{
            id: "preset_openai_default",
            name: "預設方案",
            requestMode: loaded.requestMode,
            apiKey: loaded.apiKey,
            baseUrl: loaded.baseUrl,
            model: loaded.model,
            size: loaded.size,
            quality: loaded.quality,
            extraPrompt: loaded.extraPrompt,
        } satisfies OpenAiImagePreset];
        const loadedActiveId = loaded.activeOpenAiPresetId && loadedPresets.some(preset => preset.id === loaded.activeOpenAiPresetId)
            ? loaded.activeOpenAiPresetId
            : loadedPresets[0].id;
        const loadedActivePreset = loadedPresets.find(preset => preset.id === loadedActiveId) || loadedPresets[0];
        const syncedExtra = withRatioHint(loadedActivePreset.extraPrompt, loadedActivePreset.size);
        // 只有還沒存過任何設定時才補；存過的照她留下的，刪掉的那句不加回去
        if (!loaded.openaiPresets?.length && syncedExtra !== loadedActivePreset.extraPrompt) {
            const nextPresets = loadedPresets.map(preset => preset.id === loadedActiveId
                ? { ...preset, extraPrompt: syncedExtra }
                : preset);
            const next = { ...loaded, openaiPresets: nextPresets, activeOpenAiPresetId: loadedActiveId, extraPrompt: syncedExtra };
            saveImageGenerationSettings(next);
            setSettings(next);
        } else {
            if (cleaned) saveImageGenerationSettings(loaded);
            setSettings(loaded);
        }
        const loadedCharacters = orderCharacters(loadCharacters());
        setCharacters(loadedCharacters);
        setSelectedCharacterId(loadedCharacters[0]?.id || null);
    }, []);

    useEffect(() => {
        let cancelled = false;
        const refs = settings.characterReferences || {};
        Promise.all(Object.entries(refs).map(async ([characterId, ref]) => {
            const dataUrl = ref.assetId ? await getChatImageFromIndexedDB(ref.assetId) : null;
            return [characterId, dataUrl] as const;
        })).then(entries => {
            if (cancelled) return;
            const next: Record<string, string> = {};
            for (const [characterId, dataUrl] of entries) {
                if (dataUrl) next[characterId] = dataUrl;
            }
            setReferencePreviews(next);
        });
        return () => { cancelled = true; };
    }, [settings.characterReferences]);

    useEffect(() => {
        return () => {
            if (testPreviewUrl) URL.revokeObjectURL(testPreviewUrl);
        };
    }, [testPreviewUrl]);

    const syncCharacterScrollMetrics = useCallback(() => {
        const list = characterListRef.current;
        if (!list) return;
        setCharacterScrollMetrics({
            scrollTop: list.scrollTop,
            clientHeight: list.clientHeight,
            scrollHeight: list.scrollHeight,
        });
    }, []);

    useEffect(() => {
        const frame = window.requestAnimationFrame(syncCharacterScrollMetrics);
        window.addEventListener("resize", syncCharacterScrollMetrics);
        return () => {
            window.cancelAnimationFrame(frame);
            window.removeEventListener("resize", syncCharacterScrollMetrics);
        };
    }, [characters, syncCharacterScrollMetrics]);

    const persist = useCallback((next: ImageGenerationSettingsType) => {
        setSettings(next);
        saveImageGenerationSettings(next);
    }, []);

    const updateSettings = useCallback((patch: Partial<ImageGenerationSettingsType>) => {
        persist({ ...settings, ...patch });
    }, [persist, settings]);

    const updateOpenAiPreset = useCallback((patch: Partial<OpenAiImagePreset>) => {
        const nextPresets = openaiPresets.map(preset => preset.id === activeOpenAiPresetId ? { ...preset, ...patch } : preset);
        const active = nextPresets.find(preset => preset.id === activeOpenAiPresetId) || nextPresets[0];
        persist({ ...settings, openaiPresets: nextPresets, activeOpenAiPresetId, requestMode: active.requestMode, apiKey: active.apiKey, baseUrl: active.baseUrl, model: active.model, size: active.size, quality: active.quality, extraPrompt: active.extraPrompt });
    }, [activeOpenAiPresetId, openaiPresets, persist, settings]);

    const addOpenAiPreset = useCallback(() => {
        const newId = `preset_openai_${Date.now()}`;
        const newPreset = { ...activeOpenAiPreset, id: newId, name: `${activeOpenAiPreset.name || "預設方案"}（副本）` };
        persist({ ...settings, openaiPresets: [...openaiPresets, newPreset], activeOpenAiPresetId: newId, requestMode: newPreset.requestMode, apiKey: newPreset.apiKey, baseUrl: newPreset.baseUrl, model: newPreset.model, size: newPreset.size, quality: newPreset.quality, extraPrompt: newPreset.extraPrompt });
    }, [activeOpenAiPreset, openaiPresets, persist, settings]);

    const deleteOpenAiPreset = useCallback(() => {
        if (openaiPresets.length <= 1) return;
        const next = openaiPresets.filter(preset => preset.id !== activeOpenAiPresetId);
        const active = next[0];
        persist({ ...settings, openaiPresets: next, activeOpenAiPresetId: active.id, requestMode: active.requestMode, apiKey: active.apiKey, baseUrl: active.baseUrl, model: active.model, size: active.size, quality: active.quality, extraPrompt: active.extraPrompt });
    }, [activeOpenAiPresetId, openaiPresets, persist, settings]);

    const selectOpenAiPreset = useCallback((id: string) => {
        const active = openaiPresets.find(preset => preset.id === id);
        if (!active) return;
        persist({ ...settings, activeOpenAiPresetId: id, requestMode: active.requestMode, apiKey: active.apiKey, baseUrl: active.baseUrl, model: active.model, size: active.size, quality: active.quality, extraPrompt: active.extraPrompt });
    }, [openaiPresets, persist, settings]);

    // NovelAI 預設管理與狀態
    const naiSettings = useMemo(() => {
        const nai = settings.novelai;
        const presets = nai?.presets && nai.presets.length > 0 ? nai.presets : [DEFAULT_NOVELAI_PRESET];
        const activePreset = presets.find(p => p.id === nai?.activePresetId) || presets[0];
        return {
            apiKey: nai?.apiKey || "",
            requestMode: nai?.requestMode || settings.requestMode,
            activePresetId: activePreset.id,
            presets,
            activePreset,
        };
    }, [settings.novelai, settings.requestMode]);

    const updateNovelAi = useCallback((patch: Partial<import("@/lib/settings-types").NovelAiSettings>) => {
        persist({
            ...settings,
            novelai: {
                apiKey: naiSettings.apiKey,
                requestMode: naiSettings.requestMode,
                activePresetId: naiSettings.activePresetId,
                presets: naiSettings.presets,
                ...patch,
            },
        });
    }, [naiSettings, persist, settings]);

    const updateActivePreset = useCallback((patch: Partial<NovelAiPreset>) => {
        const nextPresets = naiSettings.presets.map(p => {
            if (p.id === naiSettings.activePresetId) {
                return { ...p, ...patch };
            }
            return p;
        });
        updateNovelAi({ presets: nextPresets });
    }, [naiSettings, updateNovelAi]);

    // 數字欄位離開時才存，那時畫面可能已經換了預設或關掉，所以拿最新的存檔改指定的那一個
    const commitPresetNumber = (presetId: string, patch: Partial<NovelAiPreset>) => {
        const latest = loadImageGenerationSettings();
        if (!latest.novelai) return;
        persist({
            ...latest,
            novelai: { ...latest.novelai, presets: latest.novelai.presets.map(p => p.id === presetId ? { ...p, ...patch } : p) },
        });
    };
    const commitHostingNumber = (patch: Partial<ImageGenerationSettingsType["imageHosting"]>) => {
        const latest = loadImageGenerationSettings();
        persist({ ...latest, imageHosting: { ...latest.imageHosting, ...patch } });
    };

    const addPreset = useCallback(() => {
        const newId = `preset_nai_${Date.now()}`;
        const newPreset: NovelAiPreset = {
            ...naiSettings.activePreset,
            id: newId,
            name: `${naiSettings.activePreset.name} (副本)`,
        };
        updateNovelAi({
            presets: [...naiSettings.presets, newPreset],
            activePresetId: newId,
        });
    }, [naiSettings, updateNovelAi]);

    const deletePreset = useCallback((presetId: string) => {
        if (naiSettings.presets.length <= 1) return;
        const deletedIndex = naiSettings.presets.findIndex(p => p.id === presetId);
        if (deletedIndex < 0) return;
        const nextPresets = naiSettings.presets.filter(p => p.id !== presetId);
        const nextActivePreset = nextPresets[Math.min(deletedIndex, nextPresets.length - 1)];
        updateNovelAi({
            presets: nextPresets,
            activePresetId: nextActivePreset.id,
        });
    }, [naiSettings, updateNovelAi]);

    const updateImageHosting = useCallback((patch: Partial<ImageGenerationSettingsType["imageHosting"]>) => {
        persist({
            ...settings,
            imageHosting: {
                ...settings.imageHosting,
                ...patch,
            },
        });
    }, [persist, settings]);

    const likelyModels = useMemo(() => filterLikelyImageModels(models), [models]);

    const fetchModels = async () => {
        setStatus(null);
        if (!activeOpenAiPreset.apiKey.trim() || !activeOpenAiPreset.baseUrl.trim()) {
            setStatus({ success: false, message: "請先填寫 Base URL 和 API Key。" });
            return;
        }
        setIsFetchingModels(true);
        const { apiKey, baseUrl } = activeOpenAiPreset;
        // 等的時候換了網址、金鑰或方案：這份清單不是現在這組的
        const sameEndpoint = () => { const now = loadImageGenerationSettings(); return now.apiKey === apiKey && now.baseUrl === baseUrl; };
        try {
            const fetched = await fetchImageGenerationModels(activeOpenAiPreset);
            if (!sameEndpoint()) return;
            setModels(fetched);
            setStatus({
                success: true,
                message: fetched.length > 0 ? `已抓取 ${fetched.length} 個模型。` : "介面返回為空，可手動填寫模型名。",
            });
        } catch (err) {
            if (!sameEndpoint()) return;
            setModels([]);
            setStatus({ success: false, message: redactImageSecrets(err instanceof Error ? err.message : String(err), settings) });
        } finally {
            setIsFetchingModels(false);
        }
    };

    const fetchNaiModels = async () => {
        setNaiTokenStatus(null);
        if (!naiSettings.apiKey.trim()) {
            setNaiTokenStatus({ success: false, message: "請先填寫 NovelAI API Token。" });
            return;
        }
        setIsFetchingNaiModels(true);
        const sentToken = naiSettings.apiKey;
        const sameToken = () => loadImageGenerationSettings().novelai?.apiKey === sentToken;
        try {
            const fetched = await fetchNovelAiModels(sentToken);
            if (!sameToken()) return;
            setNaiModels(fetched);
            setNaiTokenStatus({
                success: true,
                message: `NovelAI Token 有效，已載入 ${fetched.length} 個常用模型。`,
            });
        } catch (err) {
            if (!sameToken()) return;
            setNaiTokenStatus({ success: false, message: redactImageSecrets(err instanceof Error ? err.message : String(err), settings) });
        } finally {
            setIsFetchingNaiModels(false);
        }
    };

    const testGeneration = async (reference?: Character) => {
        setStatus(null);
        // 名稱不合規則時存的是出廠那個：先說，不拿別的模型去測
        const typedModel = naiSettings.activePreset.model.trim();
        if (loadImageGenerationSettings().provider === "novelai" && typedModel && !isValidNovelAiModel(typedModel)) {
            setStatus({ success: false, message: `沒有「${typedModel}」這種模型名稱，只能用英文、數字和 - . _。改好再測。` });
            return;
        }
        setTesting(reference ? "reference" : "plain");
        setTestPreviewUrl(null); // 失敗時不留上一次成功的圖
        // iPhone 按按鈕不會讓欄位失焦：先讓剛打的數字存好，再拿存檔測試，跟聊天實際用的一樣
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        const settings = loadImageGenerationSettings();
        try {
            const result = await generateImageFromConfiguredApi({
                description: settings.provider === "novelai"
                    ? "1girl, solo, upper body, white coffee cup on the wooden table, soft window light"
                    : reference
                        ? "這個人坐在窗邊喝咖啡的上半身照，柔和自然光"
                        : "一張放在桌面上的白色咖啡杯，柔和自然光，真實照片風格",
                characterId: reference?.id,
                useReferenceImage: Boolean(reference),
                settings: { ...settings, enabled: true },
            });
            if (!result) throw new Error("沒有拿到圖片，請檢查設定後再試一次。");
            if (testPreviewUrl) URL.revokeObjectURL(testPreviewUrl);
            setTestPreviewUrl(URL.createObjectURL(result.blob));
            const switched = loadImageGenerationSettings().provider !== settings.provider ? "換引擎前測的：" : "";
            if (reference && !result.usedReferenceImage) setStatus({ success: false, message: `讀不到「${reference.name}」的參考圖，這張沒有帶到；重新選一次參考圖再試。` });
            else if (reference) setStatus({ success: true, message: `${switched}測試成功，帶了「${reference.name}」的參考圖。` });
            else setStatus({ success: true, message: switched + (testReferenceCharacter ? "測試生圖成功，這次沒有帶參考圖。" : "測試生圖成功。") });
        } catch (err) {
            setStatus({ success: false, message: err instanceof Error ? err.message : String(err) });
        } finally {
            setTesting(null);
        }
    };

    const uploadReference = async (characterId: string, file: File) => {
        setReferenceError(null);
        // 同一個角色又選了一張：以最後選的為準
        const pick = (referencePickRef.current[characterId] ?? 0) + 1;
        referencePickRef.current[characterId] = pick;
        let assetId: string;
        try {
            await assertImageReadable(file);
            assetId = await saveChatImageToIndexedDB(file);
        } catch (error) {
            if (referencePickRef.current[characterId] === pick) setReferenceError({ characterId, message: describeAssetSaveError(error, "這張圖讀不了，換一張試試") });
            return;
        }
        if (referencePickRef.current[characterId] !== pick) return;
        // 讀圖要一會兒：照最新存著的改，這中間打的特徵、關掉的開關、別人的圖都不動
        const latest = loadImageGenerationSettings();
        const current = latest.characterReferences?.[characterId];
        const faceCrop = current?.faceCrop || { x: 0.27, y: 0.12, size: 0.46 };
        persist({
            ...latest,
            characterReferences: {
                ...(latest.characterReferences || {}),
                [characterId]: {
                    ...current,
                    assetId,
                    updatedAt: Date.now(),
                    enabled: true,
                    faceCrop,
                },
            },
        });
        setCropDraft(faceCrop);
        setCropCharacterId(characterId);
    };

    // 只拿掉這個角色的參考圖和選臉區域，人物特徵提示詞留著
    const removeReference = (characterId: string) => {
        const latest = loadImageGenerationSettings();
        const current = latest.characterReferences[characterId];
        if (!current?.assetId) return;
        const { assetId, faceCrop: _faceCrop, enabled: _enabled, ...rest } = current;
        const characterReferences: ImageGenerationSettingsType["characterReferences"] = { ...latest.characterReferences, [characterId]: { ...rest, updatedAt: Date.now() } };
        persist({ ...latest, characterReferences });
        // 圖檔還有別的角色在用就留著；刪失敗也沒關係，自動整理會再清
        if (Object.values(characterReferences).some(ref => ref.assetId === assetId)) return;
        void deleteThemeAsset(assetId).catch(() => undefined);
    };

    const updateCharacterReference = (
        characterId: string,
        patch: Partial<ImageGenerationSettingsType["characterReferences"][string]>,
    ) => {
        const current = settings.characterReferences?.[characterId];
        persist({
            ...settings,
            characterReferences: {
                ...(settings.characterReferences || {}),
                [characterId]: {
                    ...current,
                    ...patch,
                    updatedAt: Date.now(),
                },
            },
        });
    };

    const openFaceCrop = (characterId: string) => {
        const crop = settings.characterReferences?.[characterId]?.faceCrop || { x: 0.27, y: 0.12, size: 0.46 };
        setCropDraft(crop);
        setCropViewport({ width: 0, height: 0 });
        setCropCharacterId(characterId);
    };

    const updateCropViewport = () => {
        const container = cropContainerRef.current;
        if (!container) return;
        // 彈窗開場在縮放，getBoundingClientRect 會量到偏小的尺寸
        const { offsetWidth: width, offsetHeight: height } = container;
        setCropViewport({ width, height });
        setCropDraft(current => clampFaceCrop(current, width, height));
    };

    const handleCropPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        cropDragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            cropX: cropDraft.x,
            cropY: cropDraft.y,
        };
    };

    const handleCropPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
        const drag = cropDragRef.current;
        if (!drag || drag.pointerId !== event.pointerId || !cropViewport.width || !cropViewport.height) return;
        setCropDraft(current => clampFaceCrop({
            ...current,
            x: drag.cropX + (event.clientX - drag.startX) / cropViewport.width,
            y: drag.cropY + (event.clientY - drag.startY) / cropViewport.height,
        }, cropViewport.width, cropViewport.height));
    };

    const handleCropPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (cropDragRef.current?.pointerId === event.pointerId) cropDragRef.current = null;
    };

    const handleCharacterScrollPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
        const list = characterListRef.current;
        const track = event.currentTarget.parentElement?.getBoundingClientRect();
        const thumb = event.currentTarget.getBoundingClientRect();
        if (!list || !track) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        characterScrollDragRef.current = {
            pointerId: event.pointerId,
            startY: event.clientY,
            startScrollTop: list.scrollTop,
            maxScroll: Math.max(0, list.scrollHeight - list.clientHeight),
            maxThumbTravel: Math.max(1, track.height - thumb.height),
        };
    };

    const handleCharacterScrollPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
        const drag = characterScrollDragRef.current;
        const list = characterListRef.current;
        if (!drag || !list || drag.pointerId !== event.pointerId) return;
        const delta = event.clientY - drag.startY;
        list.scrollTop = Math.max(0, Math.min(drag.maxScroll, drag.startScrollTop + delta / drag.maxThumbTravel * drag.maxScroll));
        syncCharacterScrollMetrics();
    };

    const handleCharacterScrollPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (characterScrollDragRef.current?.pointerId === event.pointerId) characterScrollDragRef.current = null;
    };

    const selectedCharacter = characters.find(character => character.id === selectedCharacterId) || null;
    const selectedReference = selectedCharacter ? settings.characterReferences?.[selectedCharacter.id] : undefined;
    // 用下面選到的角色測參考圖；他沒有就用第一個有的。NovelAI 不讀參考圖
    const hasReference = (character: Character) => Boolean(referencePreviews[character.id]) && settings.characterReferences?.[character.id]?.enabled !== false;
    const testReferenceCharacter = settings.provider === "novelai" ? undefined
        : selectedCharacter && hasReference(selectedCharacter) ? selectedCharacter
        : characters.find(hasReference);
    /** 選到的人有圖但關掉了：不偷偷換成別人的去測 */
    const referenceTurnedOff = selectedCharacter && testReferenceCharacter !== selectedCharacter && referencePreviews[selectedCharacter.id] ? selectedCharacter : undefined;
    const characterListOverflows = characterScrollMetrics.scrollHeight > characterScrollMetrics.clientHeight + 1;
    const characterScrollThumbPercent = characterListOverflows
        ? Math.max(14, characterScrollMetrics.clientHeight / characterScrollMetrics.scrollHeight * 100)
        : 100;
    const characterScrollTopPercent = characterListOverflows
        ? (characterScrollMetrics.scrollTop / Math.max(1, characterScrollMetrics.scrollHeight - characterScrollMetrics.clientHeight))
            * (100 - characterScrollThumbPercent)
        : 0;

    return (
        <div className="flex flex-col gap-6 pb-8">
            <div className="menu-group">
                <div className="menu-item">
                    <span className="card-icon" style={imageGenerationIconStyle}>
                        <Sparkles size={22} strokeWidth={1.75} />
                    </span>
                    <span className="settings-tools-menu-copy">
                        <span className="menu-label appearance-menu-item-label">啟用自動生圖</span>
                        <span className="menu-desc settings-tools-menu-desc">角色輸出照片標籤時自動呼叫影像生成 API。</span>
                    </span>
                    <span className="menu-right settings-tools-menu-toggle">
                        <Toggle checked={settings.enabled} onChange={(enabled) => updateSettings({ enabled })} className="settings-toggle-control" />
                    </span>
                </div>
            </div>

            <div className="menu-group p-4 flex flex-col gap-4">
                <div className="flex flex-col gap-1">
                    <label className="menu-desc ml-1">生圖提供方 / 引擎</label>
                    <Select
                        value={settings.provider || "openai"}
                        onChange={(event) => updateSettings({
                            provider: event.target.value as "openai" | "novelai",
                        })}
                    >
                        <option value="openai">OpenAI 相容 (通用模型 / DALL-E / Flux / SD 中轉等)</option>
                        <option value="novelai">NovelAI 原生介面 (官方 API)</option>
                    </Select>
                </div>

                {settings.provider === "novelai" && (
                    <div className="flex flex-col gap-1">
                        <label className="menu-desc ml-1">請求方式</label>
                        <Select
                            value={naiSettings.requestMode}
                            onChange={(event) => updateNovelAi({
                                requestMode: event.target.value as ImageGenerationSettingsType["requestMode"],
                            })}
                        >
                            <option value="server">伺服器轉發（推薦，可避免跨來源錯誤）</option>
                            <option value="direct">瀏覽器直連（需介面允許 CORS）</option>
                        </Select>
                    </div>
                )}

                {settings.provider === "novelai" ? (
                    /* --- NovelAI 配置面板 --- */
                    <>
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">NovelAI API Token</label>
                            <Input
                                type="password"
                                value={naiSettings.apiKey}
                                onChange={(event) => {
                                    updateNovelAi({ apiKey: event.target.value });
                                    setNaiTokenStatus(null);
                                }}
                                placeholder="pst-..."
                            />
                            <span className="menu-desc ml-1">可在 NovelAI 官網 Account 頁面取得 Persistent API Token。</span>
                            {naiTokenStatus && (
                                <div role={naiTokenStatus.success ? "status" : "alert"} className="mt-3">
                                    <Alert variant={naiTokenStatus.success ? "success" : "danger"}>
                                        {naiTokenStatus.message}
                                    </Alert>
                                </div>
                            )}
                        </div>

                        {/* 預設管理欄 */}
                        <div className="flex flex-col gap-2 rounded-xl bg-[var(--c-input)]/40 p-3 border border-[var(--c-card-border)]">
                            <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
                                <label className="menu-label text-sm">NovelAI 參數預設</label>
                                <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                                    <button
                                        type="button"
                                        onClick={addPreset}
                                        className="ui-btn ui-btn-soft-action min-h-11 !px-3 !py-2 text-xs flex items-center gap-1"
                                        title="複製目前為新預設"
                                    >
                                        <Plus size={14} />
                                        新增預設
                                    </button>
                                    {naiSettings.presets.length > 1 && (
                                        <button
                                            type="button"
                                            onClick={() => setPendingDeletePresetId(naiSettings.activePresetId)}
                                            className="ui-btn ui-btn-danger min-h-11 !px-3 !py-2 text-xs flex items-center gap-1"
                                            title="刪除目前選中的預設"
                                        >
                                            <Trash2 size={14} />
                                            刪除預設
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <div className="flex flex-col gap-1">
                                    <span className="menu-desc ml-1">切換目前預設</span>
                                    <Select
                                        value={naiSettings.activePresetId}
                                        onChange={(event) => updateNovelAi({ activePresetId: event.target.value })}
                                    >
                                        {naiSettings.presets.map(p => (
                                            <option key={p.id} value={p.id}>{p.name}</option>
                                        ))}
                                    </Select>
                                </div>
                                <div className="flex flex-col gap-1">
                                    <span className="menu-desc ml-1">預設名稱</span>
                                    <Input
                                        type="text"
                                        value={naiSettings.activePreset.name}
                                        onChange={(event) => updateActivePreset({ name: event.target.value })}
                                        placeholder="預設名稱"
                                    />
                                </div>
                            </div>
                        </div>

                        {/* 預設詳細引數 */}
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">模型</label>
                            <div className="flex gap-2">
                                <div className="relative flex-1">
                                    <Input
                                        type="text"
                                        value={naiSettings.activePreset.model}
                                        onChange={(event) => updateActivePreset({ model: event.target.value })}
                                        placeholder="nai-diffusion-4-curated-preview"
                                        className={naiModels.length > 0 ? "w-full pr-9" : "w-full"}
                                    />
                                    {naiModels.length > 0 && (
                                        <>
                                            <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 opacity-60" />
                                            <select
                                                aria-label="選擇常見 NAI 模型"
                                                value=""
                                                onChange={(event) => {
                                                    if (event.target.value) updateActivePreset({ model: event.target.value });
                                                }}
                                                className="absolute inset-y-0 right-0 w-10 cursor-pointer opacity-0"
                                            >
                                                <option value="">快速選擇模型...</option>
                                                {naiModels.map(m => (
                                                    <option key={m} value={m}>{m}</option>
                                                ))}
                                            </select>
                                        </>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    onClick={fetchNaiModels}
                                    disabled={isFetchingNaiModels}
                                    className="ui-btn ui-btn-soft-action min-h-11 shrink-0"
                                >
                                    <RefreshCw size={16} className={isFetchingNaiModels ? "animate-spin" : ""} />
                                    {isFetchingNaiModels ? "驗證中" : "驗證 Token"}
                                </button>
                            </div>
                            <span className="menu-desc ml-1">模型清單內建在 App 裡；「驗證 Token」只檢查憑證，不會發起生圖。</span>
                        </div>

                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">解析度</label>
                            <Select
                                value={naiSettings.activePreset.resolution}
                                onChange={(event) => updateActivePreset({ resolution: event.target.value })}
                            >
                                {NOVELAI_RESOLUTION_OPTIONS.map(opt => (
                                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                                ))}
                            </Select>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">取樣器</label>
                                <Select
                                    value={naiSettings.activePreset.sampler}
                                    onChange={(event) => updateActivePreset({ sampler: event.target.value })}
                                >
                                    {NOVELAI_SAMPLER_OPTIONS.map(opt => (
                                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                                    ))}
                                </Select>
                            </div>

                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">排程器</label>
                                <Select
                                    value={naiSettings.activePreset.noiseSchedule || "karras"}
                                    onChange={(event) => updateActivePreset({ noiseSchedule: event.target.value })}
                                >
                                    {NOVELAI_NOISE_SCHEDULE_OPTIONS.map(opt => (
                                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                                    ))}
                                </Select>
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">步數（1～50）</label>
                                <NumberField
                                    key={naiSettings.activePresetId}
                                    integer
                                    min={1}
                                    max={50}
                                    value={naiSettings.activePreset.steps}
                                    onCommit={(steps) => commitPresetNumber(naiSettings.activePresetId, { steps })}
                                />
                            </div>

                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">提示詞相關度（1～30）</label>
                                <NumberField
                                    key={naiSettings.activePresetId}
                                    min={1}
                                    max={30}
                                    step={0.1}
                                    value={naiSettings.activePreset.scale}
                                    onCommit={(scale) => commitPresetNumber(naiSettings.activePresetId, { scale })}
                                />
                            </div>
                        </div>

                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">畫師串／正面品質提示詞</label>
                            <Textarea
                                value={naiSettings.activePreset.positivePrompt}
                                onChange={(event) => updateActivePreset({ positivePrompt: event.target.value })}
                                placeholder="masterpiece, best quality, very aesthetic, artist:..."
                                rows={3}
                            />
                            <span className="menu-desc ml-1">
                                會作為基礎風格與角色聊天的畫面描述組合傳送。
                            </span>
                        </div>

                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">負面提示詞</label>
                            <Textarea
                                value={naiSettings.activePreset.negativePrompt}
                                onChange={(event) => updateActivePreset({ negativePrompt: event.target.value })}
                                placeholder="lowres, bad anatomy, bad hands, blurry..."
                                rows={3}
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-2 pt-1">
                            <label className="flex min-h-11 items-center gap-2 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={naiSettings.activePreset.qualityToggle !== false}
                                    onChange={(e) => updateActivePreset({ qualityToggle: e.target.checked })}
                                    className="rounded border-[var(--c-card-border)]"
                                />
                                <span className="text-xs">啟用品質詞</span>
                            </label>
                            <label className="flex min-h-11 items-center gap-2 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={naiSettings.activePreset.smea === true}
                                    onChange={(e) => updateActivePreset({ smea: e.target.checked })}
                                    className="rounded border-[var(--c-card-border)]"
                                />
                                <span className="text-xs">啟用 SMEA</span>
                            </label>
                        </div>
                    </>
                ) : (
                    /* --- OpenAI 模式配置面板 --- */
                    <>
                        <div className="flex flex-col gap-2 rounded-xl bg-[var(--c-input)]/40 p-3 border border-[var(--c-card-border)]">
                            <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-between">
                                <label className="menu-label text-sm">OpenAI API 設定預設</label>
                                <div className="grid grid-cols-2 gap-2 sm:flex">
                                    <button type="button" onClick={addOpenAiPreset} className="ui-btn ui-btn-soft-action min-h-11 !px-3 !py-2 text-xs flex items-center gap-1"><Plus size={14} />新增預設</button>
                                    {openaiPresets.length > 1 && <button type="button" onClick={() => setPendingDeleteOpenAiPresetId(activeOpenAiPresetId)} className="ui-btn ui-btn-danger min-h-11 !px-3 !py-2 text-xs flex items-center gap-1"><Trash2 size={14} />刪除預設</button>}
                                </div>
                            </div>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                <div className="flex flex-col gap-1">
                                    <span className="menu-desc ml-1">目前預設</span>
                                    <Select value={activeOpenAiPresetId} onChange={(event) => selectOpenAiPreset(event.target.value)}>
                                        {openaiPresets.map(preset => <option key={preset.id} value={preset.id}>{preset.name.trim() || "未命名預設"}</option>)}
                                    </Select>
                                </div>
                                <div className="flex flex-col gap-1">
                                    <span className="menu-desc ml-1">預設備註</span>
                                    <Input type="text" value={activeOpenAiPreset.name} onChange={(event) => updateOpenAiPreset({ name: event.target.value })} placeholder="未命名預設" />
                                </div>
                            </div>
                        </div>

                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">請求方式</label>
                            <Select value={activeOpenAiPreset.requestMode} onChange={(event) => updateOpenAiPreset({ requestMode: event.target.value as ImageGenerationSettingsType["requestMode"] })}>
                                <option value="server">伺服器轉發（推薦，可避免跨來源錯誤）</option>
                                <option value="direct">瀏覽器直連（需介面允許 CORS）</option>
                            </Select>
                        </div>

                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">Base URL</label>
                            <Input
                                type="url"
                                value={activeOpenAiPreset.baseUrl}
                                onChange={(event) => updateOpenAiPreset({ baseUrl: event.target.value })}
                                placeholder="https://api.example.com/v1"
                            />
                        </div>

                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">API Key</label>
                            <Input
                                type="password"
                                value={activeOpenAiPreset.apiKey}
                                onChange={(event) => updateOpenAiPreset({ apiKey: event.target.value })}
                                placeholder="sk-..."
                            />
                        </div>

                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">模型名</label>
                            <div className="flex gap-2">
                                <div className="relative flex-1">
                                    <Input
                                        type="text"
                                        value={activeOpenAiPreset.model}
                                        onChange={(event) => updateOpenAiPreset({ model: event.target.value })}
                                        placeholder="gpt-image-2 / image2 / chatgpt-image-latest"
                                        className={likelyModels.length > 0 ? "w-full pr-9" : "w-full"}
                                    />
                                    {likelyModels.length > 0 && (
                                        <>
                                            <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 opacity-60" />
                                            <select
                                                aria-label="選擇抓取到的模型"
                                                value=""
                                                onChange={(event) => {
                                                    if (event.target.value) updateOpenAiPreset({ model: event.target.value });
                                                }}
                                                className="absolute inset-y-0 right-0 w-10 cursor-pointer opacity-0"
                                            >
                                                <option value="">選擇抓取到的模型...</option>
                                                {likelyModels.map(model => <option key={model} value={model}>{model}</option>)}
                                            </select>
                                        </>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    onClick={fetchModels}
                                    disabled={isFetchingModels}
                                    className="ui-btn ui-btn-soft-action shrink-0"
                                >
                                    <RefreshCw size={16} className={isFetchingModels ? "animate-spin" : ""} />
                                    {isFetchingModels ? "抓取中" : "抓取模型"}
                                </button>
                            </div>
                            {/gemini-2\.5-flash-image/i.test(activeOpenAiPreset.model) && (
                                <span className="menu-desc ml-1">Google 官方文件寫這個模型最早 2027/3/15 停用，建議先換新的生圖模型（官方建議 gemini-3.1-flash-lite-image）。設定不會自動改。</span>
                            )}
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">尺寸</label>
                                <Select value={activeOpenAiPreset.size} onChange={(event) => {
                                        const size = event.target.value;
                                        updateOpenAiPreset({ size, extraPrompt: withRatioHint(activeOpenAiPreset.extraPrompt, size) });
                                    }}>
                                    {SIZE_OPTIONS.map(option => <option key={option} value={option}>{option}</option>)}
                                </Select>
                            </div>
                            <div className="flex flex-col gap-1">
                                <label className="menu-desc ml-1">品質</label>
                                <Select value={activeOpenAiPreset.quality} onChange={(event) => updateOpenAiPreset({ quality: event.target.value })}>
                                    {QUALITY_OPTIONS.map(option => <option key={option} value={option}>{option}</option>)}
                                </Select>
                            </div>
                        </div>

                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">補充提示詞</label>
                            <Textarea
                                value={activeOpenAiPreset.extraPrompt}
                                onChange={(event) => updateOpenAiPreset({ extraPrompt: event.target.value })}
                                placeholder="會和角色輸出的圖片描述一起傳送給生圖模型。"
                                rows={4}
                            />
                            <p className="menu-desc ml-1">
                                選擇尺寸後會自動在末尾追加一句「{RATIO_HINT_MARKER}…」構圖提示，用於糾正部分不認 size 參數的介面（如 gpt-image-2）。可手動修改或刪除。
                            </p>
                        </div>
                    </>
                )}

                <div className="flex gap-3">
                    <button
                        type="button"
                        onClick={() => testGeneration()}
                        disabled={testing !== null}
                        className="ui-btn ui-btn-ghost flex-1"
                    >
                        <Image size={16} />
                        {testing === "plain" ? "測試中…" : "測試生圖"}
                    </button>
                    {testReferenceCharacter && (
                        <button
                            type="button"
                            onClick={() => referenceTurnedOff
                                ? setStatus({ success: false, message: `「${referenceTurnedOff.name}」的參考圖關著，先打開再測。` })
                                : testGeneration(testReferenceCharacter)}
                            disabled={testing !== null}
                            className="ui-btn ui-btn-ghost flex-1"
                        >
                            <ScanFace size={16} />
                            {testing === "reference" ? "測試中…" : "測試帶參考圖"}
                        </button>
                    )}
                </div>

                {status && (
                    <div role={status.success ? "status" : "alert"}>
                        <Alert variant={status.success ? "success" : "danger"}>
                            {status.message}
                        </Alert>
                    </div>
                )}
                {testPreviewUrl && (
                    <img
                        src={testPreviewUrl}
                        alt="測試生圖結果"
                        className="max-h-[220px] max-w-full self-start rounded-xl border border-[var(--c-card-border)] object-contain"
                    />
                )}
            </div>

            <div className="settings-section">
                <p className="settings-menu-section-title">圖床</p>
                <div className="menu-group">
                    <div className="menu-item">
                        <span className="card-icon" style={imageGenerationIconStyle}>
                            <Upload size={22} strokeWidth={1.75} />
                        </span>
                        <span className="settings-tools-menu-copy">
                            <span className="menu-label appearance-menu-item-label">允許小卷上傳圖床</span>
                            <span className="menu-desc settings-tools-menu-desc">開啟後，小卷的影像處理套件可以把本機素材上傳到公開圖床並拿 URL 寫 CSS。</span>
                        </span>
                        <span className="menu-right settings-tools-menu-toggle">
                            <Toggle
                                checked={settings.imageHosting.allowMascotUpload}
                                onChange={(allowMascotUpload) => updateImageHosting({ allowMascotUpload })}
                                className="settings-toggle-control"
                            />
                        </span>
                    </div>
                </div>

                <div className="menu-group p-4 flex flex-col gap-4">
                    <div className="flex flex-col gap-1">
                        <label className="menu-desc ml-1">圖床提供方</label>
                        <Select
                            value={settings.imageHosting.provider}
                            onChange={(event) => updateImageHosting({
                                provider: event.target.value as ImageGenerationSettingsType["imageHosting"]["provider"],
                            })}
                        >
                            {IMAGE_HOSTING_PROVIDER_OPTIONS.map(option => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                        </Select>
                    </div>

                    <div className="flex flex-col gap-1">
                        <label className="menu-desc ml-1">ImgBB API Key</label>
                        <Input
                            type="password"
                            value={settings.imageHosting.imgbbApiKey}
                            onChange={(event) => updateImageHosting({ imgbbApiKey: event.target.value })}
                            placeholder="從 imgbb.com/api/1 取得"
                            disabled={settings.imageHosting.provider !== "imgbb"}
                        />
                        <span className="menu-desc ml-1">Key 只儲存在目前專案設定裡；小卷工具結果不會顯示它。</span>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">預設過期秒數</label>
                            <NumberField
                                integer
                                min={0}
                                max={15552000}
                                value={settings.imageHosting.defaultExpirationSeconds}
                                onCommit={(defaultExpirationSeconds) => commitHostingNumber({ defaultExpirationSeconds })}
                                disabled={settings.imageHosting.provider !== "imgbb"}
                            />
                            <span className="menu-desc ml-1">可填 0 到 15552000（180 天），0 表示不過期。</span>
                        </div>
                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">上傳上限 KB</label>
                            <NumberField
                                integer
                                min={64}
                                max={32768}
                                value={Math.round(settings.imageHosting.maxUploadBytes / 1024)}
                                onCommit={(kb) => commitHostingNumber({ maxUploadBytes: kb * 1024 })}
                                disabled={settings.imageHosting.provider !== "imgbb"}
                            />
                            <span className="menu-desc ml-1">可填 64 到 32768。預設 900KB，適合 CSS 主題素材。</span>
                        </div>
                    </div>

                    <div className="menu-item !px-0 !py-0">
                        <span className="settings-tools-menu-copy">
                            <span className="menu-label appearance-menu-item-label">上傳前自動轉 WebP</span>
                            <span className="menu-desc settings-tools-menu-desc">減小 PNG/JPEG 體積；GIF 會保留原格式。</span>
                        </span>
                        <span className="menu-right settings-tools-menu-toggle">
                            <Toggle
                                checked={settings.imageHosting.autoConvertToWebp}
                                onChange={(autoConvertToWebp) => updateImageHosting({ autoConvertToWebp })}
                                className="settings-toggle-control"
                                disabled={settings.imageHosting.provider !== "imgbb"}
                            />
                        </span>
                    </div>
                </div>
            </div>

            <div className="settings-section">
                <p className="settings-menu-section-title">角色形象</p>
                {settings.provider === "novelai" && (
                    <Alert variant="info">
                        NovelAI 會使用角色專屬特徵提示詞，但暫不讀取參考圖；切回 OpenAI 相容引擎後參考圖仍會保留。
                    </Alert>
                )}
                <div className="relative">
                    {/* .menu-group 自帶 overflow: hidden，要加 ! 才捲得動；不擋 overscroll，滑到底整頁才接得上 */}
                    <div
                        ref={characterListRef}
                        className="menu-group max-h-[292px] !overflow-y-auto pr-3"
                        onScroll={syncCharacterScrollMetrics}
                    >
                        {characters.length === 0 ? (
                            <div className="ui-empty py-8">
                                <Camera size={22} />
                                <span className="menu-desc">還沒有角色。</span>
                            </div>
                        ) : characters.map(character => {
                            const preview = referencePreviews[character.id];
                            const ref = settings.characterReferences?.[character.id];
                            return (
                                <button
                                    key={character.id}
                                    type="button"
                                    className={`menu-item w-full text-left ${selectedCharacterId === character.id ? "bg-[var(--c-input)]" : ""}`}
                                    onClick={() => setSelectedCharacterId(character.id)}
                                >
                                    <span className="h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-[var(--c-input)]">
                                        {preview ? (
                                            <img src={preview} alt="" className="h-full w-full object-cover" />
                                        ) : character.avatar ? (
                                            <img src={character.avatar} alt="" className="h-full w-full object-cover" />
                                        ) : (
                                            <span className="flex h-full w-full items-center justify-center ts-13 text-[var(--c-icon)]">
                                                {firstChar(character.name)}
                                            </span>
                                        )}
                                    </span>
                                    <span className="min-w-0 flex flex-1 flex-col">
                                        <span className="menu-label truncate">{character.name}</span>
                                        <span className="menu-desc truncate">
                                            {preview ? (ref?.enabled === false ? "參考圖已關閉" : "參考圖已啟用") : "未上傳參考圖"}
                                            {ref?.featurePrompt?.trim() ? " · 已設人物特徵" : ""}
                                        </span>
                                    </span>
                                    <ChevronDown size={16} className={selectedCharacterId === character.id ? "-rotate-90 opacity-70" : "opacity-40"} />
                                </button>
                            );
                        })}
                    </div>
                    {characterListOverflows && (
                        <div className="pointer-events-auto absolute bottom-3 right-1 top-3 z-10 w-1.5 rounded-full bg-black/10">
                            <button
                                type="button"
                                aria-label="拖動角色列表捲軸"
                                className="absolute left-0 w-1.5 touch-none rounded-full bg-black/45 shadow-sm"
                                style={{
                                    height: `${characterScrollThumbPercent}%`,
                                    top: `${characterScrollTopPercent}%`,
                                }}
                                onPointerDown={handleCharacterScrollPointerDown}
                                onPointerMove={handleCharacterScrollPointerMove}
                                onPointerUp={handleCharacterScrollPointerUp}
                                onPointerCancel={handleCharacterScrollPointerUp}
                            />
                        </div>
                    )}
                </div>

                {selectedCharacter && (
                    <div className="menu-group p-4 flex flex-col gap-4">
                        <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                                <div className="menu-label truncate">{selectedCharacter.name} · 專屬生圖設定</div>
                                <div className="menu-desc">只影響這個角色，不會改動角色卡正文。</div>
                            </div>
                            {referencePreviews[selectedCharacter.id] && (
                                <button
                                    type="button"
                                    className={`ui-btn shrink-0 ${selectedReference?.enabled === false ? "ui-btn-primary" : "ui-btn-outline"}`}
                                    onClick={() => updateCharacterReference(selectedCharacter.id, { enabled: selectedReference?.enabled === false })}
                                >
                                    <Power size={16} />
                                    {selectedReference?.enabled === false ? "啟用參考圖" : "關閉參考圖"}
                                </button>
                            )}
                        </div>

                        <div className="flex flex-col gap-1">
                            <label className="menu-desc ml-1">專屬人物特徵提示詞</label>
                            <Textarea
                                value={selectedReference?.featurePrompt || ""}
                                onChange={(event) => updateCharacterReference(selectedCharacter.id, { featurePrompt: event.target.value })}
                                placeholder="例：黑色長捲髮、灰藍色眼睛、左眼下有一顆小痣、清冷氣質……"
                                rows={4}
                            />
                            <span className="menu-desc ml-1">生成該角色圖片時自動追加，OpenAI 與 NovelAI 均生效。</span>
                        </div>

                        {settings.provider === "novelai" && (
                            <div className="menu-item !px-0 !py-0">
                                <span className="settings-tools-menu-copy">
                                    <span className="menu-label appearance-menu-item-label">NovelAI 使用人物專屬提示詞</span>
                                    <span className="menu-desc settings-tools-menu-desc">關閉後 NAI 只使用目前畫面描述與預設，不追加上方人物特徵。</span>
                                </span>
                                <span className="menu-right settings-tools-menu-toggle">
                                    <Toggle
                                        checked={selectedReference?.novelAiFeaturePromptEnabled !== false}
                                        onChange={(novelAiFeaturePromptEnabled) => updateCharacterReference(selectedCharacter.id, { novelAiFeaturePromptEnabled })}
                                        className="settings-toggle-control"
                                    />
                                </span>
                            </div>
                        )}

                        {settings.provider !== "novelai" && (
                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    className="ui-btn ui-btn-soft-action flex-1"
                                    onClick={() => {
                                        const input = document.createElement("input");
                                        input.type = "file";
                                        input.accept = "image/*";
                                        input.onchange = async () => {
                                            const file = input.files?.[0];
                                            if (file) await uploadReference(selectedCharacter.id, file);
                                        };
                                        input.click();
                                    }}
                                >
                                    <Upload size={16} />
                                    {referencePreviews[selectedCharacter.id] ? "更換參考圖" : "選擇參考圖"}
                                </button>
                                {referencePreviews[selectedCharacter.id] && (
                                    <button type="button" className="ui-btn ui-btn-outline flex-1" onClick={() => openFaceCrop(selectedCharacter.id)}>
                                        <ScanFace size={16} />
                                        選取臉部
                                    </button>
                                )}
                            </div>
                        )}
                        {settings.provider !== "novelai" && referencePreviews[selectedCharacter.id] && (
                            <button type="button" className="ui-btn ui-btn-soft-danger" onClick={() => setPendingRemoveReferenceId(selectedCharacter.id)}>
                                <Trash2 size={16} />
                                移除參考圖
                            </button>
                        )}
                        {referenceError?.characterId === selectedCharacter.id && (
                            <div role="alert">
                                <Alert variant="danger">
                                    {referenceError.message}
                                </Alert>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {cropCharacterId && referencePreviews[cropCharacterId] && (
                <ContentDialog
                    title="選取臉部鎖定區域"
                    confirmLabel="儲存選區"
                    cancelLabel="取消"
                    onCancel={() => setCropCharacterId(null)}
                    onConfirm={() => {
                        updateCharacterReference(cropCharacterId, { faceCrop: cropDraft });
                        setCropCharacterId(null);
                    }}
                >
                    <div className="flex flex-col gap-3">
                        <p className="menu-desc">拖動方框覆蓋角色臉部；傳送參考圖時只會擷取這個區域，減少服裝和背景干擾。</p>
                        <div ref={cropContainerRef} className="relative mx-auto w-fit max-h-[52vh] max-w-full overflow-hidden rounded-xl bg-black/80">
                            <img
                                src={referencePreviews[cropCharacterId]}
                                alt="參考圖臉部選取"
                                draggable={false}
                                className="block max-h-[52vh] max-w-full select-none object-contain"
                                onLoad={updateCropViewport}
                            />
                            {cropViewport.width > 0 && cropViewport.height > 0 && (
                                <button
                                    type="button"
                                    aria-label="拖動臉部選區"
                                    className="absolute cursor-move touch-none border-2 border-white bg-white/10 shadow-[0_0_0_999px_rgba(0,0,0,0.42)]"
                                    style={{
                                        left: cropDraft.x * cropViewport.width,
                                        top: cropDraft.y * cropViewport.height,
                                        width: cropDraft.size * Math.min(cropViewport.width, cropViewport.height),
                                        height: cropDraft.size * Math.min(cropViewport.width, cropViewport.height),
                                    }}
                                    onPointerDown={handleCropPointerDown}
                                    onPointerMove={handleCropPointerMove}
                                    onPointerUp={handleCropPointerUp}
                                    onPointerCancel={handleCropPointerUp}
                                >
                                    <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/60 px-2 py-1 text-xs text-white">拖到臉部</span>
                                </button>
                            )}
                        </div>
                        <label className="flex items-center gap-3 menu-desc">
                            選區大小
                            <input
                                type="range"
                                min="18"
                                max="80"
                                value={Math.round(cropDraft.size * 100)}
                                onChange={(event) => {
                                    const size = Number(event.target.value) / 100;
                                    setCropDraft(current => clampFaceCrop({ ...current, size }, cropViewport.width, cropViewport.height));
                                }}
                                className="flex-1"
                            />
                        </label>
                    </div>
                </ContentDialog>
            )}

            {pendingRemoveReferenceId && (
                <ConfirmDialog
                    title="移除參考圖？"
                    message={`「${characters.find(c => c.id === pendingRemoveReferenceId)?.name || "這個角色"}」的參考圖和臉部選區會刪除，人物特徵提示詞會留著。`}
                    icon={Trash2}
                    variant="danger"
                    confirmLabel="移除"
                    cancelLabel="取消"
                    onConfirm={() => {
                        removeReference(pendingRemoveReferenceId);
                        setPendingRemoveReferenceId(null);
                    }}
                    onCancel={() => setPendingRemoveReferenceId(null)}
                />
            )}
            {pendingDeleteOpenAiPresetId && (
                <ConfirmDialog
                    title="確認刪除預設？"
                    message={`預設「${openaiPresets.find(p => p.id === pendingDeleteOpenAiPresetId)?.name || "未命名預設"}」刪除後無法恢復，其中的 API Key 也會一起刪除。`}
                    icon={Trash2}
                    variant="danger"
                    confirmLabel="確認刪除"
                    cancelLabel="取消"
                    onConfirm={() => {
                        deleteOpenAiPreset();
                        setPendingDeleteOpenAiPresetId(null);
                    }}
                    onCancel={() => setPendingDeleteOpenAiPresetId(null)}
                />
            )}
            {pendingDeletePresetId && (
                <ConfirmDialog
                    title="確認刪除預設？"
                    message={`預設「${naiSettings.presets.find(p => p.id === pendingDeletePresetId)?.name || "未命名預設"}」刪除後無法恢復。`}
                    icon={Trash2}
                    variant="danger"
                    confirmLabel="確認刪除"
                    cancelLabel="取消"
                    onConfirm={() => {
                        deletePreset(pendingDeletePresetId);
                        setPendingDeletePresetId(null);
                    }}
                    onCancel={() => setPendingDeletePresetId(null)}
                />
            )}

        </div>
    );
}
