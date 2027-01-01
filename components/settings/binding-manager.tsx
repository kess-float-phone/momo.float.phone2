"use client";

import { firstChar } from "@/lib/first-char";
import { chatApiConfigs, nonChatNote } from "@/lib/chat-api-configs";
import { goAndComeBack } from "@/lib/mascot-events";
import { useState, useEffect, useContext, useRef, type CSSProperties } from "react";
import { consumeBindingPlaceLink, consumeCharacterDeepLink } from "@/lib/character-deeplink";
import {
    Asterisk,
    BookOpen,
    Box,
    ArrowDownUp,
    Brain,
    Check,
    ChevronRight,
    Code2,
    Image as ImageIcon,
    Languages,
    Layers,
    Mic,
    RotateCcw,
    User,
    UserPlus,
    Wrench,
    X,
    type LucideIcon,
} from "lucide-react";
import { SettingsContext } from "../phone-settings-app";
import { ICONS, type IconId } from "@/lib/desktop-config";
import { IconGlyph } from "@/components/icon-glyph";
import { ConfirmDialog } from "@/components/ui/modal";
import { CUSTOM_APPS_UPDATED_EVENT, loadInstalledCustomApps } from "@/lib/custom-app-storage";
import { toCustomAppIconId } from "@/lib/custom-app-types";
import type { InstalledCustomApp } from "@/lib/custom-app-types";

/** Map ContentAppId → IconId (only needed where they differ) */
const APP_ICON_MAP: Partial<Record<ContentAppId, IconId>> = {
    adventure: "mapmode",
    vn: "vnmode",
    black_market: "shopping",
};
const appIconId = (appId: ContentAppId): IconId => APP_ICON_MAP[appId] ?? appId as IconId;
import type {
    BindingConfig,
    BindingSlot,
    CharacterBinding,
    ContentAppId,
    ApiConfig,
    ImageGenerationSettings,
    VoiceApiConfig,
    PresetConfig,
    WorldBookConfig,
    RegexConfig,
} from "@/lib/settings-types";
import { CONTENT_APP_IDS, CONTENT_APP_LABELS } from "@/lib/settings-types";
import { BINDING_ACCENTS, CONTENT_APP_ACCENTS } from "@/lib/ui-accent-colors";
import {
    loadBindingConfig,
    saveBindingConfig,
    getCharacterBinding,
    setCharacterBinding,
    loadApiConfigs,
    loadImageGenerationSettings,
    loadVoiceConfigs,
    loadPresets,
    loadWorldBooks,
    loadRegexes,
    loadUserIdentities,
    pickGlobalApiConfigId,
    ensureSettingsStorageHydrated,
    APP_BINDING_FALLBACKS,
    resolveAppBinding,
} from "@/lib/settings-storage";
import { getImageGenerationBindingOptions, resolveGlobalImageBindingId } from "@/lib/image-generation-binding";
import { hydrateKvDb } from "@/lib/kv-db";
import { isWorldBookActive, loadWorldBookGroups } from "@/lib/worldbook-groups";
import { AuxApiPickerDialog } from "./aux-api-picker-dialog";
import type { UserIdentity } from "@/components/settings/user-identity";
import { loadCharacters } from "@/lib/character-storage";
import { orderCharacters } from "@/lib/character-view";
import type { Character } from "@/lib/character-types";

type Level = "global" | "app-list" | "character" | "app";
type AppBindingScope = "global" | "character";
type SingleBindingField = "apiConfigId" | "imageConfigId" | "voiceConfigId" | "presetId" | "userIdentityId";
type MultiBindingField = "worldBookIds" | "regexIds";
type BindingField = SingleBindingField | MultiBindingField;
/** 還沒有東西可選時，去哪一頁建立 */
const FIELD_PAGE: Record<BindingField, string> = { apiConfigId: "api", imageConfigId: "imageGeneration", voiceConfigId: "voice", presetId: "presets", userIdentityId: "identity", worldBookIds: "worldbook", regexIds: "regex" };
/** 世界書自己關著，或它那組關著：勾了也不會送出去，所以不讓勾；以前勾的可以取消 */
function offReason(book: WorldBookConfig): { off?: boolean; note?: string } {
    if (isWorldBookActive(book, loadWorldBookGroups())) return {};
    return { off: true, note: book.enabled === false ? "這本關著，先到世界書打開" : "這組關著，先到世界書打開" };
}
const goCreate = (field: BindingField) => window.dispatchEvent(new CustomEvent("settings-navigate", { detail: { page: FIELD_PAGE[field] } }));
type AuxBindingField = "memorySummaryApiConfigId" | "embeddingApiConfigId" | "rerankApiConfigId" | "mascotApiConfigId" | "reasoningTranslateApiConfigId" | "qaApiConfigId";
/** 選用的小幫手：沒選就不用，不跟著全域預設 */
// 這些沒選就不用，不跟著全域預設（向量也是：不拿對話 API 代打向量）
const OPTIONAL_AUX_FIELDS: ReadonlySet<AuxBindingField> = new Set(["rerankApiConfigId", "embeddingApiConfigId"]);
const auxEmptyLabel = (field: AuxBindingField) => OPTIONAL_AUX_FIELDS.has(field) ? "不使用" : "跟著全域預設";

const BINDING_FIELD_VISUALS: Record<BindingField, { icon: LucideIcon; color: string }> = {
    apiConfigId: { icon: Code2, color: BINDING_ACCENTS.api },
    imageConfigId: { icon: ImageIcon, color: BINDING_ACCENTS.embedding },
    voiceConfigId: { icon: Mic, color: BINDING_ACCENTS.voice },
    presetId: { icon: Layers, color: BINDING_ACCENTS.preset },
    worldBookIds: { icon: BookOpen, color: BINDING_ACCENTS.worldBook },
    regexIds: { icon: Asterisk, color: BINDING_ACCENTS.regex },
    userIdentityId: { icon: User, color: BINDING_ACCENTS.identity },
};

const AUX_FIELD_VISUALS: Record<AuxBindingField, { icon: LucideIcon; color: string }> = {
    memorySummaryApiConfigId: { icon: Brain, color: BINDING_ACCENTS.memory },
    embeddingApiConfigId: { icon: Box, color: BINDING_ACCENTS.embedding },
    rerankApiConfigId: { icon: ArrowDownUp, color: BINDING_ACCENTS.embedding },
    mascotApiConfigId: { icon: Code2, color: BINDING_ACCENTS.api },
    reasoningTranslateApiConfigId: { icon: Languages, color: BINDING_ACCENTS.voice },
    qaApiConfigId: { icon: Wrench, color: BINDING_ACCENTS.api },
};

const APP_OVERRIDE_COLORS = CONTENT_APP_ACCENTS;
const REGEX_BINDABLE_APP_IDS: ContentAppId[] = ["chat", "group_chat", "story"];

const bindingAccentStyle = (color: string): CSSProperties => ({
    "--binding-accent": color,
} as CSSProperties);

const CUSTOM_APP_BINDING_PREFIX = "custom_app:";

const isCustomAppBindingId = (appId: string | null | undefined): boolean => (
    Boolean(appId?.startsWith(CUSTOM_APP_BINDING_PREFIX))
);

const canBindRegexInApp = (appId: string | null | undefined): boolean => (
    Boolean(appId && (REGEX_BINDABLE_APP_IDS.includes(appId as ContentAppId) || isCustomAppBindingId(appId)))
);

export function BindingManager() {
    const { setSubpageTitle, setOverrideBack } = useContext(SettingsContext);

    const [config, setConfig] = useState<BindingConfig>({ globalDefaults: {}, characterBindings: [] });
    const [characters, setCharacters] = useState<Character[]>([]);
    const [apiConfigs, setApiConfigs] = useState<ApiConfig[]>([]);
    const [imageSettings, setImageSettings] = useState<ImageGenerationSettings | null>(null);
    const [voiceConfigs, setVoiceConfigs] = useState<VoiceApiConfig[]>([]);
    const [presets, setPresets] = useState<PresetConfig[]>([]);
    const [worldBooks, setWorldBooks] = useState<WorldBookConfig[]>([]);
    const [regexes, setRegexes] = useState<RegexConfig[]>([]);
    const [identities, setIdentities] = useState<UserIdentity[]>([]);
    const [customApps, setCustomApps] = useState<InstalledCustomApp[]>([]);

    const [level, setLevel] = useState<Level>("global");
    const [appBindingScope, setAppBindingScope] = useState<AppBindingScope>("global");
    const [selectedCharId, setSelectedCharId] = useState<string>("");
    const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
    const [activeGlobalSheetField, setActiveGlobalSheetField] = useState<BindingField | null>(null);
    const [activeSlotSheetField, setActiveSlotSheetField] = useState<BindingField | null>(null);
    const [activeAuxSheetField, setActiveAuxSheetField] = useState<AuxBindingField | null>(null);
    const [showCharacterPicker, setShowCharacterPicker] = useState(false);
    const [confirmResetApp, setConfirmResetApp] = useState(false);
    const [isLoaded, setIsLoaded] = useState(false);
    /** 從世界書、正則直接開到這一層的：在這層按返回就回去原本那頁，不繞到全域 */
    const entryLevel = useRef<Level | null>(null);

    const reloadData = () => {
        setApiConfigs(loadApiConfigs());
        setImageSettings(loadImageGenerationSettings());
        setVoiceConfigs(loadVoiceConfigs());
        setPresets(loadPresets());
        setWorldBooks(loadWorldBooks());
        setRegexes(loadRegexes());
        setIdentities(loadUserIdentities());
    };

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            await Promise.all([hydrateKvDb(), ensureSettingsStorageHydrated()]);
            if (cancelled) return;
            setConfig(loadBindingConfig());
            const loadedCharacters = orderCharacters(loadCharacters());
            setCharacters(loadedCharacters);
            setCustomApps(loadInstalledCustomApps());
            reloadData();
            const linked = consumeCharacterDeepLink("binding");
            if (linked && loadedCharacters.some(c => c.id === linked)) {
                setSelectedCharId(linked);
                setSelectedAppId(null);
                setLevel("character");
            }
            const place = consumeBindingPlaceLink();
            if (place) {
                const characterId = loadedCharacters.some(c => c.id === place.characterId) ? place.characterId : undefined;
                // App 移除了就停在上一層；角色不在了不能把他的 App 當成所有角色的
                const appId = place.appId && Boolean(characterId) === Boolean(place.characterId)
                    && (place.appId in CONTENT_APP_LABELS || loadInstalledCustomApps().some(app => `${CUSTOM_APP_BINDING_PREFIX}${app.id}` === place.appId)) ? place.appId : null;
                const target: Level = appId ? "app" : characterId ? "character" : "global";
                setSelectedCharId(characterId ?? "");
                setSelectedAppId(appId);
                setAppBindingScope(characterId ? "character" : "global");
                setLevel(target);
                entryLevel.current = target;
            }
            setIsLoaded(true);
        })();
        return () => { cancelled = true; };
    }, []);

    useEffect(() => {
        const handler = () => setCustomApps(loadInstalledCustomApps());
        window.addEventListener(CUSTOM_APPS_UPDATED_EVENT, handler);
        return () => window.removeEventListener(CUSTOM_APPS_UPDATED_EVENT, handler);
    }, []);

    const getCustomAppByBindingId = (appId: string | null | undefined): InstalledCustomApp | null => {
        if (!appId?.startsWith(CUSTOM_APP_BINDING_PREFIX)) return null;
        const customAppId = appId.slice(CUSTOM_APP_BINDING_PREFIX.length);
        return customApps.find(app => app.id === customAppId) ?? null;
    };

    const getAppLabel = (appId: string): string => {
        const customApp = getCustomAppByBindingId(appId);
        if (customApp) return customApp.name;
        return CONTENT_APP_LABELS[appId as ContentAppId] ?? appId;
    };

    // Auto-clean stale binding IDs when resource lists change
    useEffect(() => {
        if (!isLoaded) return;
        const validSets = {
            api: new Set(apiConfigs.map(c => c.id)),
            image: new Set(imageSettings ? getImageGenerationBindingOptions(imageSettings).map(option => option.id) : []),
            voice: new Set(voiceConfigs.map(c => c.id)),
            preset: new Set(presets.map(p => p.id)),
            identity: new Set(identities.map(i => i.id)),
            wb: new Set(worldBooks.map(w => w.id)),
            regex: new Set(regexes.map(r => r.id)),
        };
        const cleanSlot = (slot: BindingSlot): [BindingSlot, boolean] => {
            const s = { ...slot };
            let changed = false;
            if (s.apiConfigId && !validSets.api.has(s.apiConfigId)) { s.apiConfigId = undefined; changed = true; }
            if (s.imageConfigId && !validSets.image.has(s.imageConfigId)) { s.imageConfigId = undefined; changed = true; }
            if (s.voiceConfigId && !validSets.voice.has(s.voiceConfigId)) { s.voiceConfigId = undefined; changed = true; }
            if (s.presetId && !validSets.preset.has(s.presetId)) { s.presetId = undefined; changed = true; }
            if (s.userIdentityId && !validSets.identity.has(s.userIdentityId)) { s.userIdentityId = undefined; changed = true; }
            if (s.worldBookIds) {
                const f = s.worldBookIds.filter(id => validSets.wb.has(id));
                if (f.length !== s.worldBookIds.length) changed = true;
                s.worldBookIds = f.length > 0 ? f : undefined;
            }
            if (s.regexIds) {
                const f = s.regexIds.filter(id => validSets.regex.has(id));
                if (f.length !== s.regexIds.length) changed = true;
                s.regexIds = f.length > 0 ? f : undefined;
            }
            return [s, changed];
        };
        const cleanAppSlot = (slot: BindingSlot): [BindingSlot, boolean] => {
            const [s, slotChanged] = cleanSlot(slot);
            if (!s.voiceConfigId) return [s, slotChanged];
            s.voiceConfigId = undefined;
            return [s, true];
        };
        setConfig(prev => {
            let dirty = false;
            const [gd, gChanged] = cleanSlot(prev.globalDefaults);
            if (gChanged) dirty = true;
            // 全域基礎項「所見即所得」：預設/懸空清理後落位為實際兜底值。
            // 跟沒設定時實際會用的同一組：填齊的、能聊天的；都沒有就先空著
            const fallbackApiId = gd.apiConfigId ? undefined : pickGlobalApiConfigId(apiConfigs);
            if (fallbackApiId) { gd.apiConfigId = fallbackApiId; dirty = true; }
            // 生圖不落位：沒選就跟著影像頁目前選的
            if (presets.length > 0 && !gd.presetId) { gd.presetId = (presets.find(p => p.builtIn) ?? presets[0]).id; dirty = true; }
            if (identities.length > 0 && !gd.userIdentityId) { gd.userIdentityId = identities[0].id; dirty = true; }
            const newAppDefaults: Record<string, BindingSlot> = {};
            for (const [appId, slot] of Object.entries(prev.appDefaults ?? {})) {
                if (!slot) continue;
                const [cleaned, aChanged] = cleanAppSlot(slot);
                if (aChanged) dirty = true;
                newAppDefaults[appId] = cleaned;
            }
            const newBindings = prev.characterBindings.map(b => {
                const [defaults, dChanged] = cleanSlot(b.defaults);
                if (dChanged) dirty = true;
                const newOverrides: Record<string, BindingSlot> = {};
                for (const [k, v] of Object.entries(b.appOverrides)) {
                    if (!v) continue;
                    const [cleaned, oChanged] = cleanAppSlot(v);
                    if (oChanged) dirty = true;
                    newOverrides[k] = cleaned;
                }
                return { ...b, defaults, appOverrides: newOverrides };
            });
            const next: BindingConfig = { ...prev, globalDefaults: gd, appDefaults: newAppDefaults, characterBindings: newBindings };
            if (prev.memorySummaryApiConfigId && !validSets.api.has(prev.memorySummaryApiConfigId)) {
                next.memorySummaryApiConfigId = undefined;
                dirty = true;
            }
            if (prev.embeddingApiConfigId && !validSets.api.has(prev.embeddingApiConfigId)) {
                next.embeddingApiConfigId = undefined;
                dirty = true;
            }
            if (prev.rerankApiConfigId && !validSets.api.has(prev.rerankApiConfigId)) {
                next.rerankApiConfigId = undefined;
                dirty = true;
            }
            if (prev.mascotApiConfigId && !validSets.api.has(prev.mascotApiConfigId)) {
                next.mascotApiConfigId = undefined;
                dirty = true;
            }
            if (prev.qaApiConfigId && !validSets.api.has(prev.qaApiConfigId)) {
                next.qaApiConfigId = undefined;
                dirty = true;
            }
            if (prev.reasoningTranslateApiConfigId && !validSets.api.has(prev.reasoningTranslateApiConfigId)) {
                next.reasoningTranslateApiConfigId = undefined;
                dirty = true;
            }
            if (dirty) {
                saveBindingConfig(next);
                return next;
            }
            return prev;
        });
    }, [isLoaded, apiConfigs, imageSettings, voiceConfigs, presets, worldBooks, regexes, identities]);

    // 換到別層（包括按返回）：開著的選單關掉，不然會寫到新的那一層
    useEffect(() => { setActiveSlotSheetField(null); setActiveAuxSheetField(null); }, [level, selectedAppId, selectedCharId]);

    // Navigation management
    useEffect(() => {
        if (level === "global") {
            setOverrideBack(null);
            setSubpageTitle(null);
        } else if (level === "app-list") {
            setSubpageTitle("各 App 用哪組 API");
            setOverrideBack(() => () => setLevel("global"));
        } else if (level === "character") {
            const charName = characters.find(c => c.id === selectedCharId)?.name || "角色";
            setSubpageTitle(`${charName} 的專屬設定`);
            setOverrideBack(() => () => {
                setLevel("global");
                setSelectedCharId("");
            });
        } else if (level === "app") {
            const appLabel = selectedAppId ? getAppLabel(selectedAppId) : "";
            const charName = characters.find(c => c.id === selectedCharId)?.name || "角色";
            setSubpageTitle(appBindingScope === "global" ? `${appLabel} · 使用的 API` :`${appLabel} · ${charName}`);
            setOverrideBack(() => () => {
                setLevel(appBindingScope === "global" ? "app-list" : "character");
                setSelectedAppId(null);
            });
        }
        if (level === entryLevel.current) setOverrideBack(null);
    }, [level, appBindingScope, selectedCharId, selectedAppId, characters, customApps, setSubpageTitle, setOverrideBack]);

    const persist = (newConfig: BindingConfig) => {
        setConfig(newConfig);
        saveBindingConfig(newConfig);
    };

    const updateGlobalSlot = (field: keyof BindingSlot, value: string | string[] | undefined) => {
        const config = loadBindingConfig(); // 照最新存著的改，別處剛清掉的不帶回來
        const newGlobal = { ...config.globalDefaults, [field]: value || undefined };
        persist({ ...config, globalDefaults: newGlobal });
    };

    const updateCharDefaultSlot = (field: keyof BindingSlot, value: string | string[] | undefined) => {
        const config = loadBindingConfig();
        const binding = getCharacterBinding(config, selectedCharId);
        const newDefaults = { ...binding.defaults, [field]: value || undefined };
        const newBinding: CharacterBinding = { ...binding, defaults: newDefaults };
        persist(setCharacterBinding(config, newBinding));
    };

    const updateAppSlot = (field: keyof BindingSlot, value: string | string[] | undefined) => {
        if (!selectedAppId) return;
        const config = loadBindingConfig();
        if (appBindingScope === "global") {
            const appDefaults = { ...(config.appDefaults ?? {}) };
            appDefaults[selectedAppId] = {
                ...(appDefaults[selectedAppId] ?? {}),
                [field]: value || undefined,
            };
            persist({ ...config, appDefaults });
            return;
        }
        const binding = getCharacterBinding(config, selectedCharId);
        const appSlot = binding.appOverrides[selectedAppId] || {};
        const newAppSlot = { ...appSlot, [field]: value || undefined };
        const newOverrides = { ...binding.appOverrides, [selectedAppId]: newAppSlot };
        const newBinding: CharacterBinding = { ...binding, appOverrides: newOverrides };
        persist(setCharacterBinding(config, newBinding));
    };

    const resetAppBinding = () => {
        if (!selectedAppId) return;
        const config = loadBindingConfig();
        if (appBindingScope === "global") {
            const appDefaults = { ...(config.appDefaults ?? {}) };
            delete appDefaults[selectedAppId];
            persist({ ...config, appDefaults });
            return;
        }
        const binding = getCharacterBinding(config, selectedCharId);
        const newOverrides = { ...binding.appOverrides };
        delete newOverrides[selectedAppId];
        const newBinding: CharacterBinding = { ...binding, appOverrides: newOverrides };
        persist(setCharacterBinding(config, newBinding));
    };

    const getCurrentSlot = (): BindingSlot => {
        if (level === "global") return config.globalDefaults;
        const binding = getCharacterBinding(config, selectedCharId);
        if (level === "character") return binding.defaults;
        if (level === "app" && selectedAppId) {
            return appBindingScope === "global"
                ? config.appDefaults?.[selectedAppId] || {}
                : binding.appOverrides[selectedAppId] || {};
        }
        return {};
    };

    const mergeSlotInto = (target: BindingSlot, slot?: BindingSlot): BindingSlot => {
        if (!slot) return target;
        if (slot.apiConfigId) target.apiConfigId = slot.apiConfigId;
        if (slot.imageConfigId) target.imageConfigId = slot.imageConfigId;
        if (slot.voiceConfigId) target.voiceConfigId = slot.voiceConfigId;
        if (slot.presetId) target.presetId = slot.presetId;
        if (slot.userIdentityId) target.userIdentityId = slot.userIdentityId;
        if (slot.worldBookIds && slot.worldBookIds.length > 0) target.worldBookIds = [...slot.worldBookIds];
        if (slot.regexIds && slot.regexIds.length > 0) target.regexIds = [...slot.regexIds];
        return target;
    };

    /** 全域生圖實際用的那套：沒選，或選的缺欄位而影像頁那套填齊時，都是影像頁目前選的 */
    const globalImageId = imageSettings
        ? resolveGlobalImageBindingId(imageSettings, config.globalDefaults.imageConfigId)
        : config.globalDefaults.imageConfigId;

    const getInheritedSlot = (): BindingSlot => {
        const effectiveConfig = { ...config, globalDefaults: { ...config.globalDefaults, imageConfigId: globalImageId } };
        if (level === "global") return globalImageId !== config.globalDefaults.imageConfigId ? { imageConfigId: globalImageId } : {};
        // 從其他 App 拆出來的（例如黑市沿用購物）：顯示清掉這一層後實際會用的設定。
        if (level === "app" && selectedAppId && APP_BINDING_FALLBACKS[selectedAppId]) {
            const appId = selectedAppId;
            if (appBindingScope === "global") {
                const { [appId]: _ignored, ...restDefaults } = config.appDefaults ?? {};
                return resolveAppBinding({ ...effectiveConfig, appDefaults: restDefaults }, undefined, appId);
            }
            const stripped = {
                ...effectiveConfig,
                characterBindings: config.characterBindings.map(b => {
                    if (b.characterId !== selectedCharId) return b;
                    const { [appId]: _ignored, ...restOverrides } = b.appOverrides;
                    return { ...b, appOverrides: restOverrides };
                }),
            };
            return resolveAppBinding(stripped, selectedCharId ?? undefined, appId);
        }
        const inherited = mergeSlotInto({}, effectiveConfig.globalDefaults);
        if (level === "app" && selectedAppId && appBindingScope === "global") return inherited;
        const binding = getCharacterBinding(config, selectedCharId);
        if (level === "character") return inherited;
        // APP 預設先於角色預設；角色繫結優先順序更高。
        if (level === "app" && selectedAppId) {
            mergeSlotInto(inherited, config.appDefaults?.[selectedAppId]);
        }
        mergeSlotInto(inherited, binding.defaults);
        // 文字 API：App 指定的高於角色預設（與 resolveBinding 一致）。
        const appApi = level === "app" && selectedAppId ? config.appDefaults?.[selectedAppId]?.apiConfigId : undefined;
        if (appApi) inherited.apiConfigId = appApi;
        return inherited;
    };

    const getInheritLabel = (): string => {
        if (level === "character") return "跟著全域預設";
        if (level === "app") return appBindingScope === "global" ? "跟著全域預設" : "跟著上一層";
        return "";
    };

    const handleUpdate = (field: keyof BindingSlot, value: string | string[] | undefined) => {
        if (level === "global") updateGlobalSlot(field, value);
        else if (level === "character") updateCharDefaultSlot(field, value);
        else if (level === "app") updateAppSlot(field, value);
    };

    // Count how many fields are overridden in an app slot
    const countOverrides = (slot?: BindingSlot, appId?: string): number => {
        if (!slot) return 0;
        let count = 0;
        if (slot.apiConfigId) count++;
        if (slot.imageConfigId) count++;
        if (slot.presetId) count++;
        if (slot.userIdentityId) count++;
        if (slot.worldBookIds && slot.worldBookIds.length > 0) count++;
        if ((!appId || canBindRegexInApp(appId)) && slot.regexIds && slot.regexIds.length > 0) count++;
        return count;
    };

    const hasCharacterBinding = (characterId: string): boolean => {
        const binding = config.characterBindings.find(b => b.characterId === characterId);
        if (!binding) return false;
        return Boolean(
            binding.defaults.apiConfigId ||
            binding.defaults.imageConfigId ||
            binding.defaults.voiceConfigId ||
            binding.defaults.presetId ||
            binding.defaults.userIdentityId ||
            (binding.defaults.worldBookIds && binding.defaults.worldBookIds.length > 0) ||
            (binding.defaults.regexIds && binding.defaults.regexIds.length > 0) ||
            Object.entries(binding.appOverrides).some(([appId, slot]) => countOverrides(slot, appId) > 0)
        );
    };

    const openCharacterBinding = (characterId: string) => {
        setSelectedCharId(characterId);
        setSelectedAppId(null);
        setActiveSlotSheetField(null);
        setActiveAuxSheetField(null);
        setShowCharacterPicker(false);
        setLevel("character");
    };

    if (!isLoaded) return null;

    const currentSlot = getCurrentSlot();
    const inheritedSlot = getInheritedSlot();
    const inheritLabel = getInheritLabel();
    const appOverrideEntries = [
        ...CONTENT_APP_IDS
            .filter(appId => appIconId(appId) in ICONS)
            .map(appId => ({
                id: appId as string,
                label: CONTENT_APP_LABELS[appId],
                iconId: appIconId(appId),
                iconDataUrl: null as string | null,
                color: APP_OVERRIDE_COLORS[appId],
            })),
        ...customApps.map(app => ({
            id: toCustomAppIconId(app.id) as string,
            label: app.name,
            iconId: "appmarket" as IconId,
            iconDataUrl: app.iconDataUrl ?? null,
            color: "#14b8a6",
        })),
    ];

    const isMultiBindingField = (field: BindingField): field is MultiBindingField =>
        field === "worldBookIds" || field === "regexIds";

    const getBindingFieldLabel = (field: BindingField): string => {
        switch (field) {
            case "apiConfigId": return "文字 API";
            case "imageConfigId": return "生圖 API";
            case "voiceConfigId": return "語音 API";
            case "presetId": return "預設";
            case "userIdentityId": return "使用者身份";
            case "worldBookIds": return "世界書";
            case "regexIds": return "正則規則";
        }
    };

    const getBindingFieldDescription = (field: BindingField): string => {
        switch (field) {
            case "apiConfigId": return "文字生成 API 方案";
            case "imageConfigId": return "圖片生成 API 方案";
            case "voiceConfigId": return "語音合成 API 方案";
            case "presetId": return "提示詞預設";
            case "userIdentityId": return "使用者身份";
            case "worldBookIds": return "啟用的世界書";
            case "regexIds": return "啟用的正則規則";
        }
    };

    const getAuxFieldDescription = (field: AuxBindingField): string => {
        switch (field) {
            case "memorySummaryApiConfigId": return "用於聊天記憶壓縮";
            case "embeddingApiConfigId": return "讓記憶依意思被想起";
            case "rerankApiConfigId": return "選用：想起記憶時重新排序，沒選就不用";
            case "mascotApiConfigId": return "用於小卷對話與工具呼叫";
            case "reasoningTranslateApiConfigId": return "用於翻譯思考過程（思維鏈）內容";
            case "qaApiConfigId": return "用於工坊答疑、診斷與內容開發";
        }
    };

    const getAuxFieldLabel = (field: AuxBindingField): string => {
        switch (field) {
            case "memorySummaryApiConfigId": return "記憶總結 API";
            case "embeddingApiConfigId": return "向量召回 API";
            case "rerankApiConfigId": return "重排序 API";
            case "mascotApiConfigId": return "小卷助手 API";
            case "reasoningTranslateApiConfigId": return "思維鏈翻譯 API";
            case "qaApiConfigId": return "工坊 API";
        }
    };

    const getBindingFieldOptions = (field: BindingField): { id: string; name: string; note?: string; off?: boolean }[] => {
        switch (field) {
            case "apiConfigId":
                return apiConfigs.map(c => ({ id: c.id, name: c.name || c.provider, note: nonChatNote(c, config) }));
            case "imageConfigId":
                return imageSettings ? getImageGenerationBindingOptions(imageSettings) : [];
            case "voiceConfigId":
                return voiceConfigs.map(c => ({ id: c.id, name: c.name || c.provider }));
            case "presetId":
                return presets.map(p => ({ id: p.id, name: p.name }));
            case "userIdentityId":
                return identities.map(i => ({ id: i.id, name: i.name }));
            case "worldBookIds":
                return worldBooks.map(w => ({ id: w.id, name: w.name, ...offReason(w) }));
            case "regexIds":
                return regexes.map(r => ({ id: r.id, name: r.name }));
        }
    };

    /** 選單裡列哪些：聊天 API 不列向量、重排序的，已經選到的那組留著 */
    const getPickableOptions = (field: BindingField, selectedId: string | undefined) => {
        const options = getBindingFieldOptions(field);
        if (field !== "apiConfigId") return options;
        const usable = new Set(chatApiConfigs(apiConfigs, config, selectedId).map(c => c.id));
        return options.filter(option => usable.has(option.id));
    };

    const getSlotFieldValueDisplay = (slot: BindingSlot, field: BindingField): { text: string; isEmpty: boolean } => {
        const options = getBindingFieldOptions(field);
        if (isMultiBindingField(field)) {
            const selectedIds = (slot[field] || []).filter(id => options.some(item => item.id === id));
            if (selectedIds.length === 0) return { text: "", isEmpty: true };
            if (selectedIds.length === 1) {
                return { text: options.find(item => item.id === selectedIds[0])?.name || "1 項已選", isEmpty: false };
            }
            return { text: `${selectedIds.length} 項已選`, isEmpty: false };
        }
        const value = slot[field];
        const selected = options.find(item => item.id === value);
        return selected ? { text: selected.name, isEmpty: false } : { text: "", isEmpty: true };
    };

    const getInheritedFieldLabel = (field: BindingField, fallback: string): string => {
        const inherited = getSlotFieldValueDisplay(inheritedSlot, field);
        return inherited.isEmpty ? fallback : `跟著：${inherited.text}`;
    };

    const getSlotFieldDisplay = (slot: BindingSlot, field: BindingField, emptyText: string): { text: string; isEmpty: boolean; isInherited: boolean } => {
        const current = getSlotFieldValueDisplay(slot, field);
        if (level === "global" && field === "imageConfigId") {
            const followed = getSlotFieldValueDisplay(inheritedSlot, field);
            if (!followed.isEmpty) return { text: `跟著：${followed.text}`, isEmpty: false, isInherited: true };
            if (current.isEmpty) return { text: "跟著影像生成 API", isEmpty: false, isInherited: true };
        }
        if (!current.isEmpty && field === "worldBookIds" && slot.worldBookMode === "append") {
            return { text: `加掛：${current.text}`, isEmpty: false, isInherited: false };
        }
        if (!current.isEmpty) return { ...current, isInherited: false };
        const inherited = getSlotFieldValueDisplay(inheritedSlot, field);
        if (!inherited.isEmpty) return { text: `跟著：${inherited.text}`, isEmpty: false, isInherited: true };
        return { text: emptyText, isEmpty: true, isInherited: false };
    };

    const renderBindingFieldIcon = (field: BindingField, size = 23) => {
        const visual = BINDING_FIELD_VISUALS[field];
        const Icon = visual.icon;
        return (
            <span className="binding-choice-icon" style={bindingAccentStyle(visual.color)}>
                <Icon size={size} strokeWidth={1.9} />
            </span>
        );
    };

    const renderAuxFieldIcon = (field: AuxBindingField) => {
        const visual = AUX_FIELD_VISUALS[field];
        const Icon = visual.icon;
        return (
            <span className="binding-choice-icon binding-choice-icon-inline" style={bindingAccentStyle(visual.color)}>
                <Icon size={22} strokeWidth={1.8} />
            </span>
        );
    };

    /** 向量、重排序之外的小幫手都要能聊天 */
    const getAuxOptions = (field: AuxBindingField) => (OPTIONAL_AUX_FIELDS.has(field)
        ? apiConfigs.map(c => ({ id: c.id, name: c.name || c.provider, note: undefined }))
        : chatApiConfigs(apiConfigs, config, config[field]).map(c => ({ id: c.id, name: c.name || c.provider, note: nonChatNote(c, config) })));

    const updateAuxField = (field: AuxBindingField, value: string | undefined) => {
        persist({ ...loadBindingConfig(), [field]: value || undefined });
    };

    const renderAuxSelect = (
        field: AuxBindingField,
        label: string,
    ) => {
        const currentValue = config[field];
        const options = getAuxOptions(field);
        const selectedOption = options.find(o => o.id === currentValue);
        const displayValue = selectedOption ? selectedOption.name : auxEmptyLabel(field);

        return (
            <div key={field} className="binding-aux-select">
                <button
                    type="button"
                    onClick={() => {
                        reloadData();
                        setActiveAuxSheetField(field);
                    }}
                    className="binding-aux-trigger"
                    aria-haspopup="dialog"
                >
                    {renderAuxFieldIcon(field)}
                    <span className="binding-card-copy">
                        <span className="binding-choice-label">{label}</span>
                        <span className="binding-choice-desc">{selectedOption?.note ?? getAuxFieldDescription(field)}</span>
                    </span>
                    <span className="binding-choice-row">
                        <span className={selectedOption ? "binding-choice-value" : "binding-choice-value is-empty"}>{displayValue}</span>
                        <ChevronRight
                            size={15}
                            strokeWidth={1.7}
                            className="binding-choice-chevron"
                        />
                    </span>
                </button>
            </div>
        );
    };

    const renderBindingSlotCards = (
        slot: BindingSlot,
        emptyText: string,
        onOpenField: (field: BindingField) => void,
        options?: { includeRegex?: boolean; includeVoice?: boolean },
    ) => {
        const primaryFields: BindingField[] = options?.includeVoice === false
            ? ["apiConfigId", "imageConfigId"]
            : ["apiConfigId", "imageConfigId", "voiceConfigId"];
        const compactFields: BindingField[] = options?.includeRegex === false
            ? ["presetId", "worldBookIds"]
            : ["presetId", "worldBookIds", "regexIds"];
        const renderBindingCard = (field: BindingField) => {
            const display = getSlotFieldDisplay(slot, field, emptyText);
            // 誤選到不能聊天的（或跟著的那組是）：說明那行直接寫出來
            const note = field === "apiConfigId" ? nonChatNote(apiConfigs.find(c => c.id === (slot.apiConfigId || inheritedSlot.apiConfigId)), config) : undefined;
            const valueClassName = [
                "binding-choice-value",
                display.isEmpty ? "is-empty" : "",
                display.isInherited ? "is-inherited" : "",
            ].filter(Boolean).join(" ");
            return (
                <button
                    key={field}
                    type="button"
                    className={`binding-choice-card binding-choice-card-global binding-choice-card-wide`}
                    onClick={() => {
                        reloadData();
                        onOpenField(field);
                    }}
                >
                    <span className="binding-card-main">
                        {renderBindingFieldIcon(field, 23)}
                        <span className="binding-card-copy">
                            <span className="binding-choice-label">{getBindingFieldLabel(field)}</span>
                            <span className="binding-choice-desc">{note ?? getBindingFieldDescription(field)}</span>
                        </span>
                    </span>
                    <span className="binding-choice-row">
                        <span className={valueClassName}>{display.text}</span>
                        <ChevronRight size={15} strokeWidth={1.7} className="binding-choice-chevron" />
                    </span>
                </button>
            );
        };

        return (
            <div className="flex flex-col">
                {[...primaryFields, ...compactFields, "userIdentityId" as const].map(renderBindingCard)}
            </div>
        );
    };

    const renderGlobalSlotCards = () => (
        renderBindingSlotCards(config.globalDefaults, "未設定", setActiveGlobalSheetField)
    );

    const renderCharacterSlotCards = () => (
        renderBindingSlotCards(currentSlot, inheritLabel, setActiveSlotSheetField)
    );

    // 全域層不允許"未設定"的三項（文本/預設/身份）：留空只會觸發靜默兜底，
    // 直接把兜底值落進儲存並去掉未設定選項，所見即所得
    const isRequiredGlobalField = (field: BindingField): boolean =>
        field === "apiConfigId" || field === "presetId" || field === "userIdentityId";

    const renderGlobalPickerSheet = () => {
        if (!activeGlobalSheetField) return null;
        const field = activeGlobalSheetField;
        const label = getBindingFieldLabel(field);
        const options = getPickableOptions(field, config.globalDefaults.apiConfigId);
        const isMulti = isMultiBindingField(field);
        const hideUnsetOption = isRequiredGlobalField(field);
        const selectedIds = isMulti ? (config.globalDefaults[field] || []).filter(id => options.some(item => item.id === id)) : [];
        const selectedValue = !isMulti ? config.globalDefaults[field] : undefined;

        const clearSelection = () => {
            updateGlobalSlot(field, undefined);
            if (!isMulti) setActiveGlobalSheetField(null);
        };

        const toggleMulti = (id: string) => {
            if (!isMulti) return;
            const next = selectedIds.includes(id)
                ? selectedIds.filter(item => item !== id)
                : [...selectedIds, id];
            updateGlobalSlot(field, next.length > 0 ? next : undefined);
        };

        return (
            <div className="modal-overlay" data-ui="modal" onClick={() => setActiveGlobalSheetField(null)}>
                <div
                    className="binding-picker-dialog"
                    role="dialog"
                    aria-modal="true"
                    aria-label={`選擇${label}`}
                    onClick={(event) => event.stopPropagation()}
                >
                    <div className="binding-picker-header">
                        <button
                            type="button"
                            className="binding-picker-icon-btn"
                            onClick={() => setActiveGlobalSheetField(null)}
                            aria-label="關閉"
                        >
                            <X size={17} />
                        </button>
                        <h3 className="binding-picker-title">選擇{label}</h3>
                        {isMulti ? (
                            <button
                                type="button"
                                className="ui-btn ui-btn-outline ui-btn-small"
                                onClick={() => setActiveGlobalSheetField(null)}
                            >
                                完成
                            </button>
                        ) : (
                            <span className="binding-picker-header-spacer" />
                        )}
                    </div>
                    <div className="binding-picker-body">
                        <div className="binding-sheet-list">
                            {!hideUnsetOption && (
                                <button
                                    type="button"
                                    className="binding-sheet-option"
                                    data-selected={isMulti ? selectedIds.length === 0 : !selectedValue}
                                    onClick={clearSelection}
                                >
                                    <span className="binding-sheet-check">{(isMulti ? selectedIds.length === 0 : !selectedValue) && <Check size={15} />}</span>
                                    <span className="binding-sheet-option-text">{field === "imageConfigId" ? "跟著「影像生成 API」目前選的" : "未設定"}</span>
                                </button>
                            )}
                            {options.length === 0 ? (
                                <div className="binding-sheet-empty">還沒有可選{label}，請先在對應設定頁面建立。<button type="button" className="error-settings-link" onClick={() => goCreate(field)}>去建立</button></div>
                            ) : (
                                options.map(option => {
                                    const selected = isMulti ? selectedIds.includes(option.id) : selectedValue === option.id;
                                    return (
                                        <button
                                            key={option.id}
                                            type="button"
                                            className="binding-sheet-option"
                                            data-selected={selected}
                                            aria-pressed={selected}
                                            disabled={option.off && !selected}
                                            onClick={() => {
                                                if (isMulti) {
                                                    toggleMulti(option.id);
                                                } else {
                                                    updateGlobalSlot(field, option.id);
                                                    setActiveGlobalSheetField(null);
                                                }
                                            }}
                                        >
                                            <span className="binding-sheet-check">{selected && <Check size={15} />}</span>
                                            <span className="binding-sheet-option-text">{option.name}{option.note ? <small className="binding-option-note">{option.note}</small> : null}</span>
                                        </button>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>
            </div>
        );
    };

    const renderSlotPickerDialog = () => {
        if (!activeSlotSheetField) return null;
        const field = activeSlotSheetField;
        const label = getBindingFieldLabel(field);
        const options = getPickableOptions(field, currentSlot.apiConfigId);
        const isMulti = isMultiBindingField(field);
        const selectedIds = isMulti ? ((currentSlot[field as MultiBindingField] || []).filter(id => options.some(item => item.id === id))) : [];
        const selectedValue = !isMulti ? currentSlot[field as SingleBindingField] : undefined;
        const emptyLabel = level === "global" ? "未設定" : getInheritedFieldLabel(field, inheritLabel);
        // 角色 × App 這一層的世界書才有取代／加掛（沒填＝取代，舊資料照舊）
        const showWorldBookMode = field === "worldBookIds" && level === "app" && appBindingScope !== "global";
        const worldBookMode = currentSlot.worldBookMode === "append" ? "append" : "replace";

        const clearSelection = () => {
            handleUpdate(field, undefined);
            if (!isMulti) setActiveSlotSheetField(null);
        };

        const toggleMulti = (id: string) => {
            if (!isMulti) return;
            const next = selectedIds.includes(id)
                ? selectedIds.filter(item => item !== id)
                : [...selectedIds, id];
            handleUpdate(field, next.length > 0 ? next : undefined);
        };

        return (
            <div className="modal-overlay" data-ui="modal" onClick={() => setActiveSlotSheetField(null)}>
                <div
                    className="binding-picker-dialog"
                    role="dialog"
                    aria-modal="true"
                    aria-label={`選擇${label}`}
                    onClick={(event) => event.stopPropagation()}
                >
                    <div className="binding-picker-header">
                        <button
                            type="button"
                            className="binding-picker-icon-btn"
                            onClick={() => setActiveSlotSheetField(null)}
                            aria-label="關閉"
                        >
                            <X size={17} />
                        </button>
                        <h3 className="binding-picker-title">選擇{label}</h3>
                        {isMulti ? (
                            <button
                                type="button"
                                className="ui-btn ui-btn-outline ui-btn-small"
                                onClick={() => setActiveSlotSheetField(null)}
                            >
                                完成
                            </button>
                        ) : (
                            <span className="binding-picker-header-spacer" />
                        )}
                    </div>
                    <div className="binding-picker-body">
                        {showWorldBookMode && (
                            <div className="binding-mode-block">
                                <div className="binding-mode-toggle" role="group" aria-label="App 專屬世界書的用法">
                                    {([["replace", "取代"], ["append", "加掛"]] as const).map(([mode, text]) => (
                                        <button
                                            key={mode}
                                            type="button"
                                            className="binding-mode-option"
                                            aria-pressed={worldBookMode === mode}
                                            onClick={() => handleUpdate("worldBookMode", mode === "append" ? "append" : undefined)}
                                        >
                                            {text}
                                        </button>
                                    ))}
                                </div>
                                <p className="binding-mode-hint">
                                    {worldBookMode === "append" ? "角色預設的世界書照讀，再加上這裡選的。" : selectedIds.length === 0 ? "這裡還沒選書，照讀角色預設的世界書。" : "只讀這裡選的，角色預設的世界書不讀。"}
                                </p>
                            </div>
                        )}
                        <div className="binding-sheet-list">
                            {/* 全域層的 API/預設/身份不提供"未設定"（角色/應用層保留"跟隨上級"） */}
                            {!(level === "global" && isRequiredGlobalField(field)) && (
                                <button
                                    type="button"
                                    className="binding-sheet-option"
                                    data-selected={isMulti ? selectedIds.length === 0 : !selectedValue}
                                    onClick={clearSelection}
                                >
                                    <span className="binding-sheet-check">{(isMulti ? selectedIds.length === 0 : !selectedValue) && <Check size={15} />}</span>
                                    <span className="binding-sheet-option-text">{emptyLabel}</span>
                                </button>
                            )}
                            {options.length === 0 ? (
                                <div className="binding-sheet-empty">還沒有可選{label}，請先在對應設定頁面建立。<button type="button" className="error-settings-link" onClick={() => goCreate(field)}>去建立</button></div>
                            ) : (
                                options.map(option => {
                                    const selected = isMulti ? selectedIds.includes(option.id) : selectedValue === option.id;
                                    return (
                                        <button
                                            key={option.id}
                                            type="button"
                                            className="binding-sheet-option"
                                            data-selected={selected}
                                            aria-pressed={selected}
                                            disabled={option.off && !selected}
                                            onClick={() => {
                                                if (isMulti) {
                                                    toggleMulti(option.id);
                                                } else {
                                                    handleUpdate(field, option.id);
                                                    setActiveSlotSheetField(null);
                                                }
                                            }}
                                        >
                                            <span className="binding-sheet-check">{selected && <Check size={15} />}</span>
                                            <span className="binding-sheet-option-text">{option.name}{option.note ? <small className="binding-option-note">{option.note}</small> : null}</span>
                                        </button>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>
            </div>
        );
    };

    const renderAuxPickerDialog = () => {
        if (!activeAuxSheetField) return null;
        const field = activeAuxSheetField;
        return (
            <AuxApiPickerDialog
                label={getAuxFieldLabel(field)}
                emptyLabel={auxEmptyLabel(field)}
                options={getAuxOptions(field)}
                selectedValue={config[field]}
                onSelect={(value) => {
                    updateAuxField(field, value);
                    setActiveAuxSheetField(null);
                }}
                onClose={() => setActiveAuxSheetField(null)}
            />
        );
    };

    const renderCharacterPickerDialog = () => {
        if (!showCharacterPicker) return null;
        return (
            <div className="modal-overlay" data-ui="modal" onClick={() => setShowCharacterPicker(false)}>
                <div
                    className="modal-dialog"
                    role="dialog"
                    aria-modal="true"
                    aria-label="選擇角色"
                    onClick={(event) => event.stopPropagation()}
                >
                    <span className="modal-header-title">選擇角色</span>
                    {characters.length === 0 ? (
                        <span className="menu-desc">還沒有角色，請先在角色庫中建立角色。<button type="button" className="error-settings-link" onClick={() => goAndComeBack("characters", undefined, "binding")}>去建角色</button></span>
                    ) : (
                        <div className="chat-contact-list" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
                            {characters.map(char => {
                                const configured = hasCharacterBinding(char.id);
                                const name = char.name || "未命名角色";
                                return (
                                    <button
                                        key={char.id}
                                        type="button"
                                        className="chat-contact-item binding-contact-item"
                                        onClick={() => openCharacterBinding(char.id)}
                                    >
                                        <span className="chat-contact-avatar">
                                            {char.avatar ? (
                                                <img src={char.avatar} alt="" />
                                            ) : (
                                                <span className="chat-contact-avatar-fallback">
                                                    {firstChar(name)}
                                                </span>
                                            )}
                                        </span>
                                        <span className="chat-contact-name">{name}</span>
                                        {configured && <span className="binding-contact-badge" aria-label="已設定" />}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        );
    };

    return (
        <div className="flex flex-col gap-[14px]">
            {/* Level 1: Global defaults + character action */}
            {level === "global" && (
                <>
                    <section className="settings-section">
                        <div className="settings-section-head">
                            <p className="settings-menu-section-title">全域預設</p>
                            <button
                                type="button"
                                onClick={() => setShowCharacterPicker(true)}
                                className="settings-pill is-primary shrink-0"
                            >
                                <UserPlus size={14} strokeWidth={1.8} />
                                為角色單獨設定
                            </button>
                        </div>
                        <p className="binding-priority-note">所有角色與 App 預設用這組，沒另外設定就走這裡。</p>
                        {renderGlobalSlotCards()}
                    </section>

                    <section className="settings-section">
                        <div className="flex flex-col gap-0.5"><p className="settings-menu-section-title">哪個 App 用哪組 API</p><p className="binding-priority-note">讓個別 App 不用全域預設，改用自己指定的組合。</p></div>
                        <div className="binding-aux-select">
                            <button
                                type="button"
                                className="binding-aux-trigger"
                                onClick={() => {
                                    setAppBindingScope("global");
                                    setSelectedCharId("");
                                    setSelectedAppId(null);
                                    setActiveSlotSheetField(null);
                                    setLevel("app-list");
                                }}
                            >
                                <span className="binding-choice-icon binding-choice-icon-inline" style={bindingAccentStyle(BINDING_ACCENTS.api)}>
                                    <Layers size={22} strokeWidth={1.8} />
                                </span>
                                <span className="binding-card-copy">
                                    <span className="binding-choice-label">各 App 的 API</span>
                                    <span className="binding-choice-desc">分別指定文字與生圖 API</span>
                                </span>
                                <span className="binding-choice-row">
                                    <span className="binding-choice-value">
                                        {(() => {
                                            const count = appOverrideEntries.filter(app => countOverrides(config.appDefaults?.[app.id], app.id) > 0).length;
                                            return count > 0 ? `${count} 個` : "未設定";
                                        })()}
                                    </span>
                                    <ChevronRight size={15} strokeWidth={1.7} className="binding-choice-chevron" />
                                </span>
                            </button>
                        </div>
                    </section>

                    <section className="settings-section">
                        <div className="flex flex-col gap-0.5"><p className="settings-menu-section-title">幕後小幫手 API</p><p className="binding-priority-note">背景工作（整理記憶、翻譯等）用的 API，不選就用全域預設；向量和重排序不選就不用。</p></div>
                        <div className="flex flex-col">
                            {renderAuxSelect("memorySummaryApiConfigId", "記憶總結 API")}
                            {renderAuxSelect("embeddingApiConfigId", "向量召回 API")}
                            {renderAuxSelect("rerankApiConfigId", "重排序 API")}
                            {renderAuxSelect("mascotApiConfigId", "小卷助手 API")}
                            {renderAuxSelect("qaApiConfigId", "工坊 API")}
                            {renderAuxSelect("reasoningTranslateApiConfigId", "思維鏈翻譯 API")}
                        </div>
                    </section>
                </>
            )}
            {renderGlobalPickerSheet()}
            {renderSlotPickerDialog()}
            {renderAuxPickerDialog()}
            {renderCharacterPickerDialog()}

            {/* Level 2: Global APP list */}
            {level === "app-list" && (
                <section className="settings-section">
                    <p className="binding-priority-note">文字 API：角色在此 App ＞ App ＞ 角色預設 ＞ 全域。其他項目：角色 ＞ App ＞ 全域。</p>
                    <div className="binding-app-grid">
                        {appOverrideEntries.map(app => {
                            const overrideCount = countOverrides(config.appDefaults?.[app.id], app.id);
                            return (
                                <button
                                    key={app.id}
                                    type="button"
                                    onClick={() => {
                                        setAppBindingScope("global");
                                        setSelectedCharId("");
                                        setSelectedAppId(app.id);
                                        setActiveSlotSheetField(null);
                                        setLevel("app");
                                    }}
                                    className="g-card binding-app-card"
                                    style={bindingAccentStyle(app.color)}
                                    aria-label={`${app.label}全域 App 設定`}
                                >
                                    <span className="binding-app-icon">
                                        {app.iconDataUrl ? (
                                            <img src={app.iconDataUrl} alt="" className="binding-app-icon-image" />
                                        ) : (
                                            <IconGlyph id={app.iconId} className="binding-app-icon-glyph" />
                                        )}
                                    </span>
                                    <span className="binding-app-label">{app.label}</span>
                                    {overrideCount > 0 && <span className="binding-app-badge">{overrideCount}</span>}
                                </button>
                            );
                        })}
                    </div>
                </section>
            )}

            {/* Level 2: Character binding details */}
            {level === "character" && (
                <>
                    <section className="settings-section">
                        <div className="flex flex-col gap-0.5"><p className="settings-menu-section-title">這個角色的預設</p><p className="binding-priority-note">只對這個角色生效，優先於全域預設。</p></div>
                        {renderCharacterSlotCards()}
                    </section>

                    <section className="settings-section">
                        <div className="flex flex-col gap-0.5"><p className="settings-menu-section-title">各 App 用哪組 API</p><p className="binding-priority-note">這個角色在個別 App 裡另用的組合。</p></div>
                        <div className="binding-app-grid">
                            {appOverrideEntries.map(app => {
                                const appSlot = getCharacterBinding(config, selectedCharId).appOverrides[app.id];
                                const overrideCount = countOverrides(appSlot, app.id);
                                return (
                                    <button
                                        key={app.id}
                                        type="button"
                                        onClick={() => {
                                            setAppBindingScope("character");
                                            setSelectedAppId(app.id);
                                            setActiveSlotSheetField(null);
                                            setLevel("app");
                                        }}
                                        className="g-card binding-app-card"
                                        style={bindingAccentStyle(app.color)}
                                        aria-label={`${app.label} App 設定`}
                                    >
                                        <span className="binding-app-icon">
                                            {app.iconDataUrl ? (
                                                <img src={app.iconDataUrl} alt="" className="binding-app-icon-image" />
                                            ) : (
                                                <IconGlyph id={app.iconId} className="binding-app-icon-glyph" />
                                            )}
                                        </span>
                                        <span className="binding-app-label">
                                            {app.label}
                                        </span>
                                        {overrideCount > 0 && (
                                            <span className="binding-app-badge">
                                                {overrideCount}
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </section>
                </>
            )}

            {/* Level 3: App binding */}
            {level === "app" && (
                <>
                    <section className="settings-section">
                        <div className="flex flex-col gap-1">
                            <p className="settings-menu-section-title">這個 App 使用的設定</p>
                            <p className="binding-priority-note">文字 API：角色在此 App ＞ App ＞ 角色預設 ＞ 全域。其他項目：角色 ＞ App ＞ 全域。沒設的跟上一層。</p>
                        </div>
                        {renderBindingSlotCards(currentSlot, inheritLabel, setActiveSlotSheetField, {
                            includeRegex: canBindRegexInApp(selectedAppId),
                            includeVoice: false,
                        })}
                    </section>

                    {confirmResetApp && (
                        <ConfirmDialog
                            title="清除專屬設定？"
                            message={appBindingScope === "global"
                                ? "這個 App 單獨選的 API、預設、世界書等設定會全部清掉，改跟全域設定，無法復原。"
                                : "這個角色在此 App 單獨選的 API、預設、世界書等設定會全部清掉，改跟上一層設定，無法復原。"}
                            icon={RotateCcw}
                            variant="danger"
                            confirmLabel="清除"
                            onConfirm={() => {
                                resetAppBinding();
                                setConfirmResetApp(false);
                            }}
                            onCancel={() => setConfirmResetApp(false)}
                        />
                    )}
                    <button
                        onClick={() => setConfirmResetApp(true)}
                        className="ui-btn ui-btn-soft-danger"
                    >
                        <RotateCcw size={16} /> {appBindingScope === "global" ? "清除這個 App 的專屬設定" : "清除這個角色在此 App 的專屬設定"}
                    </button>
                </>
            )}
        </div>
    );
}
