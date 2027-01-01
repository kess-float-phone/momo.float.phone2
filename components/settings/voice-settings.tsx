"use client";

import { HeaderAction } from "@/components/ui/header-action";
import { serverErrorText } from "@/lib/server-error-text";
import { useState, useEffect, useRef, useCallback, useContext, useSyncExternalStore } from "react";
import { Plus, Play, Pause, AlertCircle, RefreshCw, FileEdit, Trash2, X, Check, Upload, List, ListOrdered } from "lucide-react";
import { SettingsContext } from "../phone-settings-app";
import type { VoiceApiConfig } from "@/lib/settings-types";
import { loadVoiceConfigs, saveVoiceConfigs } from "@/lib/settings-storage";
import { commitDraft, patchById } from "@/lib/settings-drafts";
import { describeDeleteImpact } from "@/lib/settings-delete-notice";
import { synthesizeSpeech } from "@/lib/tts-service";
import { fetchVoiceModels, voiceModelOptions } from "@/lib/voice-models";
import { ConfirmDialog } from "@/components/ui/modal";
import { SortSheet, applySortOrder } from "@/components/ui/sort-sheet";
import { Toggle, Input } from "@/components/ui/form";
import { Alert } from "@/components/ui/feedback";
import { FileField } from "@/components/ui/file-field";
import { clearUnseenClone, isVoiceCloning, noteUnseenClone, runVoiceClone, subscribeVoiceCloning, unseenClone } from "@/lib/voice-clone-lock";

const SUPPORTED_VOICE_PROVIDERS = new Set(["Minimax", "OpenAI"]);
const MINIMAX_BASE_URL_OPTIONS = [
    { id: "cn", label: "國內版", baseUrl: "https://api.minimaxi.com/v1" },
    { id: "global", label: "海外版", baseUrl: "https://api.minimax.io/v1" },
];
const DEFAULT_MINIMAX_BASE_URL = MINIMAX_BASE_URL_OPTIONS[0].baseUrl;
const GLOBAL_MINIMAX_BASE_URL = MINIMAX_BASE_URL_OPTIONS[1].baseUrl;
const MINIMAX_SPEED_MIN = 0.5;
const MINIMAX_SPEED_MAX = 2.0;
const MINIMAX_SPEED_STEP = 0.05;
const DEFAULT_SPEECH_SPEED = 1.0;
// Minimax voice_setting.pitch：半音，官方範圍 ±12，0 為原聲
const MINIMAX_PITCH_MIN = -12;
const MINIMAX_PITCH_MAX = 12;
const MINIMAX_PITCH_STEP = 1;
const DEFAULT_SPEECH_PITCH = 0;
const VOICE_PROVIDER_OPTIONS = [
    { value: "OpenAI", label: "OpenAI TTS" },
    { value: "MinimaxCN", label: "Minimax 語音國內版" },
    { value: "MinimaxGlobal", label: "Minimax 語音海外版" },
];

const DEFAULT_VOICE_CONFIGS: VoiceApiConfig[] = [
    {
        id: "default-minimax-tts",
        name: "Minimax 語音",
        provider: "Minimax",
        apiKey: "",
        baseUrl: DEFAULT_MINIMAX_BASE_URL,
        model: "speech-2.8-turbo",
        defaultVoice: "male-qn-qingse",
        speechSpeed: DEFAULT_SPEECH_SPEED,
        speechPitch: DEFAULT_SPEECH_PITCH,
        enableSTT: true,
        enableTTS: true,
    }
];

const MINIMAX_LANGUAGE_OPTIONS = [
    { value: "", label: "不指定（保持預設）" },
    { value: "auto", label: "自動識別" },
    { value: "Chinese", label: "普通話" },
    { value: "Chinese,Yue", label: "粵語" },
    { value: "English", label: "英語" },
    { value: "Arabic", label: "阿拉伯語" },
    { value: "Russian", label: "俄語" },
    { value: "Spanish", label: "西班牙語" },
    { value: "French", label: "法語" },
    { value: "Portuguese", label: "葡萄牙語" },
    { value: "German", label: "德語" },
    { value: "Turkish", label: "土耳其語" },
    { value: "Dutch", label: "荷蘭語" },
    { value: "Ukrainian", label: "烏克蘭語" },
    { value: "Vietnamese", label: "越南語" },
    { value: "Indonesian", label: "印尼語" },
    { value: "Japanese", label: "日語" },
    { value: "Italian", label: "義大利語" },
    { value: "Korean", label: "韓語" },
    { value: "Thai", label: "泰語" },
    { value: "Polish", label: "波蘭語" },
    { value: "Romanian", label: "羅馬尼亞語" },
    { value: "Greek", label: "希臘語" },
    { value: "Czech", label: "捷克語" },
    { value: "Finnish", label: "芬蘭語" },
    { value: "Hindi", label: "印地語" },
    { value: "Bulgarian", label: "保加利亞語" },
    { value: "Danish", label: "丹麥語" },
    { value: "Hebrew", label: "希伯來語" },
    { value: "Malay", label: "馬來語" },
    { value: "Persian", label: "波斯語" },
    { value: "Slovak", label: "斯洛伐克語" },
    { value: "Swedish", label: "瑞典語" },
    { value: "Croatian", label: "克羅埃西亞語" },
    { value: "Filipino", label: "菲律賓語" },
    { value: "Hungarian", label: "匈牙利語" },
    { value: "Norwegian", label: "挪威語" },
    { value: "Slovenian", label: "斯洛維尼亞語" },
    { value: "Catalan", label: "加泰羅尼亞語" },
    { value: "Nynorsk", label: "新挪威語" },
    { value: "Tamil", label: "泰米爾語" },
    { value: "Afrikaans", label: "南非荷蘭語" },
];

const MINIMAX_PREVIEW_TEXT: Record<string, string> = {
    Chinese: "你好，很高興認識你。這是一段普通話試聽。",
    "Chinese,Yue": "大家好，我而家用緊粵語同你講話，好開心認識你。",
    English: "Hello, it is nice to meet you. This is an English voice preview.",
    Arabic: "مرحبا، سعيد بلقائك. هذا اختبار صوتي باللغة العربية.",
    Russian: "Здравствуйте, приятно познакомиться. Это пример русской речи.",
    Spanish: "Hola, mucho gusto. Esta es una prueba de voz en español.",
    French: "Bonjour, enchanté de vous rencontrer. Ceci est un aperçu de la voix française.",
    Portuguese: "Olá, prazer em conhecer você. Esta é uma prévia de voz em português.",
    German: "Hallo, schön Sie kennenzulernen. Dies ist eine deutsche Sprachprobe.",
    Turkish: "Merhaba, tanıştığımıza memnun oldum. Bu bir Türkçe ses denemesidir.",
    Dutch: "Hallo, leuk u te ontmoeten. Dit is een Nederlandse stemtest.",
    Ukrainian: "Вітаю, приємно познайомитися. Це приклад українського мовлення.",
    Vietnamese: "Xin chào, rất vui được gặp bạn. Đây là bản nghe thử tiếng Việt.",
    Indonesian: "Halo, senang bertemu dengan Anda. Ini adalah contoh suara bahasa Indonesia.",
    Japanese: "こんにちは、はじめまして。これは日本語の音聲サンプルです。",
    Italian: "Ciao, piacere di conoscerti. Questa è una prova vocale in italiano.",
    Korean: "안녕하세요, 만나서 반갑습니다. 한국어 음성 미리 듣기입니다.",
    Thai: "สวัสดี ยินดีที่ได้รู้จัก นี่คือตัวอย่างเสียงภาษาไทย",
    Polish: "Dzień dobry, miło mi cię poznać. To jest polska próbka głosu.",
    Romanian: "Bună, îmi pare bine să vă cunosc. Aceasta este o mostră de voce în limba română.",
    Greek: "Γεια σας, χαίρομαι που σας γνωρίζω. Αυτό είναι ένα δείγμα ελληνικής φωνής.",
    Czech: "Dobrý den, těší mě. Toto je ukázka českého hlasu.",
    Finnish: "Hei, hauska tavata. Tämä on suomenkielinen ääninäyte.",
    Hindi: "नमस्ते, आपसे मिलकर खुशी हुई। यह हिंदी आवाज़ का नमूना है।",
    Bulgarian: "Здравейте, приятно ми е да се запознаем. Това е пример за български глас.",
    Danish: "Hej, rart at møde dig. Dette er en dansk stemmeprøve.",
    Hebrew: "שלום, נעים להכיר. זוהי דוגמת קול בעברית.",
    Malay: "Helo, gembira bertemu dengan anda. Ini ialah contoh suara bahasa Melayu.",
    Persian: "سلام، از آشنایی با شما خوشحالم. این یک نمونه صدای فارسی است.",
    Slovak: "Dobrý deň, teší ma. Toto je ukážka slovenského hlasu.",
    Swedish: "Hej, trevligt att träffas. Det här är ett svenskt röstprov.",
    Croatian: "Pozdrav, drago mi je. Ovo je primjer hrvatskog glasa.",
    Filipino: "Kumusta, ikinagagalak kitang makilala. Ito ay halimbawa ng boses sa Filipino.",
    Hungarian: "Üdvözlöm, örülök, hogy találkoztunk. Ez egy magyar hangminta.",
    Norwegian: "Hei, hyggelig å møte deg. Dette er en norsk stemmeprøve.",
    Slovenian: "Pozdravljeni, veseli me. To je primer slovenskega glasu.",
    Catalan: "Hola, encantat de conèixer-te. Aquesta és una mostra de veu en català.",
    Nynorsk: "Hei, hyggeleg å møte deg. Dette er ei nynorsk stemmeprøve.",
    Tamil: "வணக்கம், உங்களைச் சந்தித்ததில் மகிழ்ச்சி. இது ஒரு தமிழ் குரல் மாதிரி.",
    Afrikaans: "Hallo, aangename kennis. Dit is 'n Afrikaanse stemvoorbeeld.",
};

const DEFAULT_MINIMAX_VOICES = [
    { id: "male-qn-qingse", name: "青澀青年音 (male-qn-qingse)" },
    { id: "female-shaonv", name: "少女音 (female-shaonv)" },
    { id: "female-yujie", name: "御姐音 (female-yujie)" },
    { id: "male-qn-badao", name: "霸道青年音 (male-qn-badao)" },
    { id: "Wise_Woman", name: "知性女音 (Wise_Woman)" },
    { id: "Friendly_Person", name: "親切和藹 (Friendly_Person)" },
    { id: "Calm_Woman", name: "冷靜女音 (Calm_Woman)" },
    { id: "Cantonese_GentleLady", name: "粵語溫柔女聲 (Cantonese_GentleLady)" },
    { id: "Cantonese_PlayfulMan", name: "粵語活潑男聲 (Cantonese_PlayfulMan)" },
    { id: "Cantonese_CuteGirl", name: "粵語可愛女孩 (Cantonese_CuteGirl)" },
    { id: "Cantonese_KindWoman", name: "粵語善良女聲 (Cantonese_KindWoman)" },
];

const DEFAULT_OPENAI_VOICES = [
    { id: "alloy", name: "Alloy" },
    { id: "echo", name: "Echo" },
    { id: "fable", name: "Fable" },
    { id: "onyx", name: "Onyx" },
    { id: "nova", name: "Nova" },
    { id: "shimmer", name: "Shimmer" },
];

type VoiceOption = { id: string; name: string; createdAt?: number };

function uniqueOptions(options: VoiceOption[]): VoiceOption[] {
    const seen = new Set<string>();
    return options.filter(option => {
        if (!option.id || seen.has(option.id)) return false;
        seen.add(option.id);
        return true;
    });
}

function defaultVoiceOptions(provider: string): VoiceOption[] {
    return provider === "OpenAI" ? DEFAULT_OPENAI_VOICES : DEFAULT_MINIMAX_VOICES;
}

function voiceOptionsForConfig(config: VoiceApiConfig, fetchedVoices: Record<string, VoiceOption[]>): VoiceOption[] {
    return uniqueOptions([
        ...(fetchedVoices[config.id] || []),
        ...(config.customVoices || []),
        ...defaultVoiceOptions(config.provider),
    ]);
}

function normalizeVoiceConfigs(configs: VoiceApiConfig[]): VoiceApiConfig[] {
    return configs
        .filter(config => SUPPORTED_VOICE_PROVIDERS.has(config.provider))
        .map(config => {
            if (config.provider !== "Minimax") return config;
            const baseUrl = MINIMAX_BASE_URL_OPTIONS.some(option => option.baseUrl === config.baseUrl)
                ? config.baseUrl
                : DEFAULT_MINIMAX_BASE_URL;
            const speechSpeed = typeof config.speechSpeed === "number" && Number.isFinite(config.speechSpeed)
                ? Math.min(MINIMAX_SPEED_MAX, Math.max(MINIMAX_SPEED_MIN, config.speechSpeed))
                : DEFAULT_SPEECH_SPEED;
            const speechPitch = typeof config.speechPitch === "number" && Number.isFinite(config.speechPitch)
                ? Math.min(MINIMAX_PITCH_MAX, Math.max(MINIMAX_PITCH_MIN, Math.round(config.speechPitch)))
                : DEFAULT_SPEECH_PITCH;
            return { ...config, baseUrl, speechSpeed, speechPitch };
        });
}

function makeCloneVoiceId(config: VoiceApiConfig): string {
    const seed = (config.name || config.defaultVoice || "voice")
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 24) || "voice";
    return `${seed}_${Date.now().toString(36)}`.slice(0, 64);
}

function providerSelectValue(config: VoiceApiConfig): string {
    if (config.provider === "OpenAI") return "OpenAI";
    return config.baseUrl === GLOBAL_MINIMAX_BASE_URL ? "MinimaxGlobal" : "MinimaxCN";
}

export function VoiceSettings() {
    const { setSubpageRightAction } = useContext(SettingsContext);
    const [configs, setConfigs] = useState<VoiceApiConfig[]>([]);
    // 編輯視窗改的是草稿，打勾才存；按 X 直接丟掉，原本的 Key 不會動到
    const [draft, setDraft] = useState<VoiceApiConfig | null>(null);
    const draftRef = useRef(draft);
    draftRef.current = draft;
    /** 新增時漏填的提醒；看過再按一次打勾就照存 */
    const [draftHint, setDraftHint] = useState("");
    const [isNewConfig, setIsNewConfig] = useState(false);
    /** 打開時這個方案真的存在：之後不見了就是在別處被刪 */
    const openedStoredRef = useRef(false);
    /** 編輯中換服務商：各家填的金鑰分開記，換回來還在。只在這個視窗裡，不存 */
    const otherKeysRef = useRef<Record<string, string>>({});
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
    const [cloneTargetId, setCloneTargetId] = useState<string | null>(null);
    const [cloneVoiceId, setCloneVoiceId] = useState("");
    const [cloneFile, setCloneFile] = useState<File | null>(null);
    const [cloneError, setCloneError] = useState("");
    const isCloning = useSyncExternalStore(subscribeVoiceCloning, isVoiceCloning, () => false);
    /** 還開著這一頁：不在的話，複製好的先記著，回來再提醒 */
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
    const [manualModelIds, setManualModelIds] = useState<Record<string, boolean>>({});
    const [manualVoiceIds, setManualVoiceIds] = useState<Record<string, boolean>>({});
    const [isLoaded, setIsLoaded] = useState(false);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const audioUrlRef = useRef("");
    /** 每按一次試聽或暫停就換號；等到聲音時號碼不同就不播 */
    const previewTurn = useRef(0);

    // Fetching states for Voices
    const [isFetching, setIsFetching] = useState<Record<string, boolean>>({});
    const [fetchedVoices, setFetchedVoices] = useState<Record<string, VoiceOption[]>>({});
    const [fetchError, setFetchError] = useState<Record<string, string>>({});
    const [modelsBusy, setModelsBusy] = useState(false);
    /** 更新模型清單的結果；換一個方案編輯就清掉 */
    const [modelNote, setModelNote] = useState<{ variant: "success" | "warning" | "danger"; text: string } | null>(null);

    // Load from localStorage on mount
    useEffect(() => {
        const stored = loadVoiceConfigs();
        const loaded = normalizeVoiceConfigs(stored);
        if (loaded.length > 0) {
            setConfigs(loaded);
        } else {
            setConfigs(DEFAULT_VOICE_CONFIGS);
            saveVoiceConfigs([...DEFAULT_VOICE_CONFIGS, ...stored]);
        }
        setIsLoaded(true);
    }, []);

    const [sorting, setSorting] = useState(false);
    const persist = useCallback((newConfigs: VoiceApiConfig[]) => {
        setConfigs(newConfigs);
        // 這一頁不認得的舊類型不顯示，但不能順手刪掉
        saveVoiceConfigs([...newConfigs, ...loadVoiceConfigs().filter(config => !SUPPORTED_VOICE_PROVIDERS.has(config.provider))]);
    }, []);

    const addConfig = useCallback(() => {
        const newConfig: VoiceApiConfig = {
            id: `voice-${Date.now()}`,
            name: "新語音方案",
            provider: "Minimax",
            apiKey: "",
            baseUrl: DEFAULT_MINIMAX_BASE_URL,
            region: "",
            model: "speech-2.8-turbo",
            defaultVoice: "male-qn-qingse",
            speechSpeed: DEFAULT_SPEECH_SPEED,
            enableSTT: true,
            enableTTS: true,
        };
        setIsNewConfig(true);
        openedStoredRef.current = false;
        otherKeysRef.current = {};
        setDraftHint("");
        setModelNote(null);
        setDraft(newConfig);
    }, []);

    const openEditor = (config: VoiceApiConfig) => {
        setIsNewConfig(false);
        openedStoredRef.current = loadVoiceConfigs().some(item => item.id === config.id);
        otherKeysRef.current = {};
        setDraftHint("");
        setModelNote(null);
        // 自己填的 ID 不在清單裡時直接開輸入框，看得到也改得了
        const models = voiceModelOptions(config).map(model => model.id);
        const voices = voiceOptionsForConfig(config, fetchedVoices).map(voice => voice.id);
        setManualModelIds(prev => ({ ...prev, [config.id]: Boolean(config.model) && !models.includes(config.model!) }));
        setManualVoiceIds(prev => ({ ...prev, [config.id]: Boolean(config.defaultVoice) && !voices.includes(config.defaultVoice) }));
        setDraft(config);
    };

    const closeEditor = () => {
        setIsNewConfig(false);
        setDraft(null);
        setDraftHint("");
    };

    const saveDraft = () => {
        if (!draft) return;
        if (isNewConfig && !draftHint && !draft.apiKey.trim()) {
            setDraftHint("先填 API Key，到服務商網站複製過來。要先存起來就再按一次右上角打勾");
            return;
        }
        const latest = normalizeVoiceConfigs(loadVoiceConfigs());
        // 編輯到一半，這個方案在別處被刪掉了：先說一聲，不直接帶著金鑰放回去
        if (openedStoredRef.current && !draftHint && !latest.some(item => item.id === draft.id)) {
            setDraftHint("這個方案已經在別的地方刪掉了。要重新存回來就再按一次右上角打勾");
            return;
        }
        persist(commitDraft(latest, draft));
        closeEditor();
    };

    useEffect(() => {
        setSubpageRightAction("voice",
            <HeaderAction label="新增語音方案" items={[{ label: "新增語音方案", icon: Plus, onSelect: addConfig }, ...(configs.length > 1 ? [{ label: "調整順序", icon: ListOrdered, onSelect: () => setSorting(true) }] : [])]} />
        );
        return () => setSubpageRightAction("voice", null);
    }, [addConfig, configs.length, setSubpageRightAction]);

    const updateConfig = (id: string, updates: Partial<VoiceApiConfig>) => {
        setDraftHint("");
        setDraft(prev => prev?.id === id ? { ...prev, ...updates } : prev);
    };

    /**
     * 同步或複製音色等完才寫：只動音色欄，等待中改的名稱和 Key 不會被蓋回。
     * 視窗還開著就放進草稿；已經打勾存了就補到存好的那一筆。
     */
    /** 送出時的那個帳戶：服務商、網址、金鑰都一樣才算同一個 */
    const sameAccount = (a: VoiceApiConfig | null | undefined, b: VoiceApiConfig) => Boolean(a) && a!.provider === b.provider && (a!.baseUrl || "") === (b.baseUrl || "") && a!.apiKey.trim() === b.apiKey.trim();
    const applyVoices = (sent: VoiceApiConfig, voices: VoiceOption[], defaultVoice?: string): boolean => {
        const id = sent.id;
        const merge = (config: VoiceApiConfig): Partial<VoiceApiConfig> => ({
            customVoices: uniqueOptions([...voices, ...(config.customVoices || [])]),
            ...(defaultVoice ? { defaultVoice } : {}),
        });
        if (draftRef.current?.id === id) {
            if (!sameAccount(draftRef.current, sent)) return false;
            setDraft(prev => prev?.id === id ? { ...prev, ...merge(prev) } : prev);
            return true;
        }
        const latest = normalizeVoiceConfigs(loadVoiceConfigs());
        const stored = latest.find(config => config.id === id);
        // 取消掉的試填金鑰問回來的，不算進原本那個方案
        if (!stored || !sameAccount(stored, sent)) return false;
        persist(patchById(latest, id, merge(stored)));
        return true;
    };

    const updateProvider = (id: string, providerOption: string) => {
        const current = draft;
        const nextProvider = providerOption === "OpenAI" ? "OpenAI" : "Minimax";
        let apiKey = current?.apiKey ?? "";
        if (current && current.provider !== nextProvider) {
            otherKeysRef.current[current.provider] = current.apiKey;
            apiKey = otherKeysRef.current[nextProvider] ?? "";
        }
        if (providerOption === "OpenAI") {
            updateConfig(id, {
                provider: "OpenAI",
                apiKey,
                baseUrl: "https://api.openai.com/v1",
                model: "tts-1",
                defaultVoice: "alloy",
                customModels: undefined,
            });
            setManualModelIds(prev => ({ ...prev, [id]: true }));
            setManualVoiceIds(prev => ({ ...prev, [id]: false }));
            return;
        }
        const wasMinimax = current?.provider === "Minimax";
        updateConfig(id, {
            provider: "Minimax",
            apiKey,
            baseUrl: providerOption === "MinimaxGlobal" ? GLOBAL_MINIMAX_BASE_URL : DEFAULT_MINIMAX_BASE_URL,
            model: wasMinimax ? (current?.model || "speech-2.8-turbo") : "speech-2.8-turbo",
            defaultVoice: wasMinimax ? (current?.defaultVoice || "male-qn-qingse") : "male-qn-qingse",
            speechSpeed: wasMinimax ? (current?.speechSpeed ?? DEFAULT_SPEECH_SPEED) : DEFAULT_SPEECH_SPEED,
            ...(wasMinimax ? {} : { customModels: undefined }),
        });
        if (!wasMinimax) {
            setManualModelIds(prev => ({ ...prev, [id]: false }));
            setManualVoiceIds(prev => ({ ...prev, [id]: false }));
        }
    };

    const removeConfig = (id: string) => {
        persist(normalizeVoiceConfigs(loadVoiceConfigs()).filter(c => c.id !== id));

        // Cleanup states
        const newFetchedVoices = { ...fetchedVoices };
        delete newFetchedVoices[id];
        setFetchedVoices(newFetchedVoices);

        const newFetchError = { ...fetchError };
        delete newFetchError[id];
        setFetchError(newFetchError);

        setManualModelIds(prev => {
            const next = { ...prev };
            delete next[id];
            return next;
        });
        setManualVoiceIds(prev => {
            const next = { ...prev };
            delete next[id];
            return next;
        });
    };

    const openCloneModal = (config: VoiceApiConfig) => {
        setCloneTargetId(config.id);
        setCloneVoiceId(makeCloneVoiceId(config));
        setCloneFile(null);
        setCloneError("");
    };

    const closeCloneModal = () => {
        if (isCloning) return;
        setCloneTargetId(null);
        setCloneVoiceId("");
        setCloneFile(null);
        setCloneError("");
    };

    const submitClone = async () => {
        const config = draft;
        if (!config || config.id !== cloneTargetId) return;
        setCloneError("");
        const voiceId = cloneVoiceId.trim();
        if (!config.apiKey.trim()) {
            setCloneError("請先填寫 Minimax API Key");
            return;
        }
        if (!voiceId || !/^[A-Za-z0-9_-]{4,64}$/.test(voiceId)) {
            setCloneError("Voice ID 只能包含英文、數字、下劃線和連字元，長度 4-64");
            return;
        }
        if (!cloneFile) {
            setCloneError("請上傳一段音訊檔案");
            return;
        }

        if (cloneFile.size === 0) {
            setCloneError("這個音訊檔是空的，換一個再試");
            return;
        }
        if (cloneFile.size > 20 * 1024 * 1024) {
            setCloneError("音訊檔案超過 20MB,請壓縮後再試(30 秒左右的乾淨人聲即可)");
            return;
        }

        await runVoiceClone(async () => { try {
            // 瀏覽器直連 MiniMax(和 TTS 同路),不走服務端中轉:
            // 避開 Netlify 函式 ~6MB 請求體和 10s 超時限制,本地 dev 也不依賴出網代理。
            const base = (config.baseUrl || DEFAULT_MINIMAX_BASE_URL).replace(/\/$/, "");
            const auth = { Authorization: `Bearer ${config.apiKey.trim()}` };
            const readBaseRespError = (payload: Record<string, unknown> | null): string | null => {
                const baseResp = (payload?.base_resp ?? {}) as Record<string, unknown>;
                const code = baseResp.status_code ?? payload?.status_code;
                const message = String(baseResp.status_msg || payload?.status_msg || "");
                if (typeof code === "number" && code !== 0) return message || `status_code=${code}`;
                if (typeof code === "string" && code && code !== "0") return message || `status_code=${code}`;
                return null;
            };
            const parseJson = (text: string): Record<string, unknown> | null => {
                try { return JSON.parse(text) as Record<string, unknown>; } catch { return null; }
            };

            // 1) 上傳克隆樣本
            const uploadForm = new FormData();
            uploadForm.set("purpose", "voice_clone");
            uploadForm.set("file", cloneFile, cloneFile.name || "voice-sample.mp3");
            const uploadResponse = await fetch(`${base}/files/upload`, { method: "POST", headers: auth, body: uploadForm });
            const uploadText = await uploadResponse.text();
            const uploadData = parseJson(uploadText);
            const uploadError = readBaseRespError(uploadData);
            if (!uploadResponse.ok || uploadError) {
                throw new Error(uploadError || `樣本上傳失敗 (HTTP ${uploadResponse.status}) ${uploadText.slice(0, 200)}`);
            }
            const fileRecord = (uploadData?.file ?? {}) as Record<string, unknown>;
            const fileId = fileRecord.file_id ?? uploadData?.file_id ?? uploadData?.id;
            if (fileId === undefined || fileId === null || fileId === "") {
                throw new Error(`上傳結果裡沒有 file_id: ${uploadText.slice(0, 200)}`);
            }

            // 2) 發起克隆
            const cloneResponse = await fetch(`${base}/voice_clone`, {
                method: "POST",
                headers: { ...auth, "Content-Type": "application/json" },
                body: JSON.stringify({ file_id: fileId, voice_id: voiceId }),
            });
            const cloneText = await cloneResponse.text();
            const cloneData = parseJson(cloneText);
            const cloneRespError = readBaseRespError(cloneData);
            if (!cloneResponse.ok || cloneRespError) {
                throw new Error(cloneRespError || `複製失敗 (HTTP ${cloneResponse.status}) ${cloneText.slice(0, 200)}`);
            }
            if (!cloneData) throw new Error("服務商回的內容讀不出來，不確定有沒有複製成功。先按「同步」看清單裡有沒有");
            const nextVoiceId = voiceId;
            const clonedVoice: VoiceOption = {
                id: nextVoiceId,
                name: `克隆音色 (${nextVoiceId})`,
                createdAt: Date.now(),
            };
            if (!alive.current) { noteUnseenClone(config.id, nextVoiceId); return; }
            clearUnseenClone(config.id);
            applyVoices(config, [clonedVoice], nextVoiceId);
            setFetchedVoices(prev => {
                const current = prev[config.id] || [];
                return {
                    ...prev,
                    [config.id]: uniqueOptions([clonedVoice, ...current]),
                };
            });
            setCloneTargetId(null);
            setCloneVoiceId("");
            setCloneFile(null);
            setCloneError("");
            setManualVoiceIds(prev => ({ ...prev, [config.id]: false }));
        } catch (error: unknown) {
            const msg = error instanceof Error ? error.message : String(error);
            setCloneError(msg);
        } });
    };

    const fetchVoices = async (config: VoiceApiConfig) => {
        setIsFetching(prev => ({ ...prev, [config.id]: true }));
        setFetchError(prev => ({ ...prev, [config.id]: "" }));

        try {
            if (config.provider === "Minimax") {
                if (!config.apiKey.trim()) {
                    setFetchedVoices(prev => ({ ...prev, [config.id]: config.customVoices || [] }));
                    setFetchError(prev => ({ ...prev, [config.id]: "填寫 API Key 後可同步帳戶已複製音色" }));
                    return;
                }
                const response = await fetch("/api/voice/minimax-voices", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        apiKey: config.apiKey,
                        baseUrl: config.baseUrl || DEFAULT_MINIMAX_BASE_URL,
                    }),
                });
                const data = await response.json().catch(() => null);
                if (!response.ok) {
                    throw new Error(data?.message || serverErrorText(data?.error, response.status));
                }
                if (!data) throw new Error("回來的內容讀不出來，再同步一次");
                const clonedVoices = Array.isArray(data.voices) ? data.voices as VoiceOption[] : [];
                const nextCustomVoices = uniqueOptions([...clonedVoices, ...(config.customVoices || [])]);
                if (!applyVoices(config, clonedVoices)) return;
                setFetchedVoices(prev => ({ ...prev, [config.id]: nextCustomVoices }));

            } else if (config.provider === "OpenAI") {
                setFetchedVoices(prev => ({ ...prev, [config.id]: DEFAULT_OPENAI_VOICES }));
            } else {
                throw new Error("該服務商暫不支援抓取模型列表");
            }
        } catch (error: unknown) {
            const msg = error instanceof Error ? error.message : String(error);
            setFetchError(prev => ({ ...prev, [config.id]: msg }));
            setFetchedVoices(prev => ({ ...prev, [config.id]: [] }));
        } finally {
            setIsFetching(prev => ({ ...prev, [config.id]: false }));
        }
    };

    /** 按了才連線。只換清單，選好的模型不動；問不到就留著原本的 */
    const updateModels = async (config: VoiceApiConfig) => {
        setModelsBusy(true);
        setModelNote(null);
        try {
            const models = await fetchVoiceModels(config);
            const now = draftRef.current;
            // 等的時候關掉、換了別家或改了網址：這份不算
            if (now?.id !== config.id || now.provider !== config.provider || now.baseUrl !== config.baseUrl || now.apiKey !== config.apiKey) return;
            if (models.length === 0) {
                setModelNote({ variant: "warning", text: "服務商沒有列出語音模型，清單維持原本的。知道名稱可以選「手動輸入」" });
                return;
            }
            const known = voiceModelOptions(now).map(model => model.id), added = models.filter(id => !known.includes(id)).length;
            updateConfig(config.id, { customModels: models });
            setManualModelIds(prev => ({ ...prev, [config.id]: false }));
            setModelNote({ variant: "success", text: `${added ? `多了 ${added} 個模型` : "已經是最新的"}，你選的沒有動` });
        } catch (error) {
            if (draftRef.current?.id === config.id) setModelNote({ variant: "danger", text: `${error instanceof Error ? error.message : "沒有更新成功"}，清單維持原本的` });
        } finally {
            setModelsBusy(false);
        }
    };

    const stopAudio = () => {
        if (audioRef.current) {
            audioRef.current.onended = null;
            audioRef.current.onerror = null;
            audioRef.current.pause();
            audioRef.current = null;
        }
        if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = "";
    };
    // 離開這一頁：正在播的停掉，還在合成的回來也不播
    const stopAudioRef = useRef(stopAudio);
    stopAudioRef.current = stopAudio;
    useEffect(() => () => { previewTurn.current += 1; stopAudioRef.current(); }, []);

    const togglePreview = async (config: VoiceApiConfig) => {
        const turn = ++previewTurn.current;
        if (playingVoiceId === config.id) {
            stopAudio();
            setPlayingVoiceId(null);
            return;
        }

        stopAudio();

        setPlayingVoiceId(config.id);

        try {
            const previewText = config.provider === "Minimax" && config.languageBoost
                ? MINIMAX_PREVIEW_TEXT[config.languageBoost] || "你好，很高興認識你。這是一段語音試聽。"
                : "你好，我現在是" + (config.defaultVoice || "預設") + "音色。很高興認識你。";
            const blob = await synthesizeSpeech(
                previewText,
                config,
            );
            if (previewTurn.current !== turn) return;
            if (!blob) throw new Error("目前語音設定未返回真實音訊");
            const url = URL.createObjectURL(blob);

            const audio = new Audio(url);
            audioRef.current = audio;
            audioUrlRef.current = url;
            audio.onended = () => {
                stopAudio();
                setPlayingVoiceId(null);
            };
            audio.onerror = () => {
                previewTurn.current += 1;
                stopAudio();
                setPlayingVoiceId(null);
                alert("語音播不出來，再按一次試聽");
            };
            await audio.play();
        } catch (e: unknown) {
            if (previewTurn.current !== turn) return;
            stopAudio();
            const msg = e instanceof Error ? e.message : String(e);
            alert(`語音測試失敗: ${msg}`);
            setPlayingVoiceId(null);
        }
    };

    const modelField = (config: VoiceApiConfig) => {
        const options = voiceModelOptions(config);
        return (
            <div className="flex flex-col gap-1">
                <label className="menu-desc ml-1">語音模型</label>
                <div className="flex flex-col gap-2">
                    {manualModelIds[config.id] ? (
                        <div className="flex gap-2">
                            <Input
                                type="text"
                                value={config.model || ""}
                                onChange={(e) => updateConfig(config.id, { model: e.target.value })}
                                placeholder="手動輸入模型 ID"
                                className="flex-1"
                            />
                            <button
                                type="button"
                                onClick={() => setManualModelIds(prev => ({ ...prev, [config.id]: false }))}
                                className="ui-icon-btn"
                                aria-label="返回模型下拉選擇"
                                title="返回模型下拉選擇"
                            >
                                <List size={20} />
                            </button>
                        </div>
                    ) : (
                        <select
                            value={config.model || "__manual__"}
                            onChange={(e) => {
                                if (e.target.value === "__manual__") {
                                    setManualModelIds(prev => ({ ...prev, [config.id]: true }));
                                    return;
                                }
                                updateConfig(config.id, { model: e.target.value });
                            }}
                            className="ui-select"
                        >
                            {config.model && !options.some(m => m.id === config.model) && <option value={config.model}>{config.model}（自己填的）</option>}
                            {options.map(model => (
                                <option key={model.id} value={model.id}>{model.name}</option>
                            ))}
                            <option value="__manual__">手動輸入…</option>
                        </select>
                    )}
                    <button
                        type="button"
                        onClick={() => void updateModels(config)}
                        disabled={modelsBusy}
                        className="ui-btn ui-btn-soft-action w-full"
                    >
                        <RefreshCw size={16} className={modelsBusy ? "animate-spin" : ""} />
                        {modelsBusy ? "更新中…" : "更新模型清單"}
                    </button>
                    {modelNote && <Alert variant={modelNote.variant}>{modelNote.text}</Alert>}
                </div>
            </div>
        );
    };

    if (!isLoaded) return null;

    return (
        <div className="flex flex-col gap-6">
            {configs.length === 0 ? (
                <div className="ui-empty">
                    <div className="ui-icon-circle">
                        <Play size={24} />
                    </div>
                    <span className="menu-label font-semibold">沒有語音設定</span>
                    <span className="menu-desc max-w-[240px]">
                        設定語音 API 以啟用語音通話和回覆播報。
                    </span>
                    <button onClick={addConfig} className="ui-btn ui-btn-primary mt-2">
                        <Plus size={16} /> 新增設定
                    </button>
                </div>
            ) : (
                <div className="grid grid-cols-2 gap-3">
                    {configs.map(config => (
                        <div
                            key={config.id}
                            className="ui-config-card min-w-0 cursor-pointer"
                            style={{ aspectRatio: "3 / 2", padding: "12px", justifyContent: "space-between" }}
                            role="button"
                            tabIndex={0}
                            aria-label={`編輯 ${config.name || config.provider}`}
                            onClick={() => openEditor(config)}
                            onKeyDown={(event) => {
                                if (event.target !== event.currentTarget) return;
                                if (event.key === "Enter" || event.key === " ") {
                                    event.preventDefault();
                                    openEditor(config);
                                }
                            }}
                        >
                            <div className="min-w-0 flex flex-col gap-1">
                                <span className="truncate text-[length:calc(var(--type-body)*var(--app-text-scale,1))] font-bold leading-tight text-[var(--c-text-title)]">{config.name || config.provider}</span>
                                <span className="menu-desc truncate">{config.defaultVoice || config.model || config.provider || "未設定音色"}</span>
                            </div>
                            <div className="flex gap-2 shrink-0 items-center justify-end">
                                <button
                                    type="button"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        openEditor(config);
                                    }}
                                    className="ui-link-btn"
                                >
                                    <FileEdit size={18} />
                                </button>
                                <button
                                    type="button"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        setConfirmDeleteId(config.id);
                                    }}
                                    className="ui-link-btn"
                                    data-variant="danger"
                                >
                                    <Trash2 size={18} />
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {draft && (
                <div className="modal-overlay modal-overlay-bottom">
                    <div className="modal-sheet" data-ui="modal-sheet">
                        <div className="modal-header" data-ui="modal-header">
                            <button onClick={closeEditor} aria-label="取消" className="modal-header-btn modal-header-btn-muted"><X size={18} /></button>
                            <span className="modal-header-title">{isNewConfig ? "新增語音設定" : "編輯語音設定"}</span>
                            <button onClick={saveDraft} aria-label="儲存" className="modal-header-btn modal-header-btn-action"><Check size={18} /></button>
                        </div>

                        <div className="modal-body hide-scrollbar pb-10" data-ui="modal-body">
                            {(() => {
                                const config = draft;
                                return (
                                    <div className="flex flex-col gap-4">
                                        {draftHint && (
                                            <Alert variant="danger">
                                                {draftHint}
                                            </Alert>
                                        )}
                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">設定名稱</label>
                                            <Input
                                                type="text"
                                                value={config.name || ""}
                                                onChange={(e) => updateConfig(config.id, { name: e.target.value })}
                                                placeholder="例：我的語音助手"
                                            />
                                        </div>
                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">服務商</label>
                                            <select
                                                value={providerSelectValue(config)}
                                                onChange={(e) => updateProvider(config.id, e.target.value)}
                                                className="ui-select"
                                            >
                                                {VOICE_PROVIDER_OPTIONS.map(option => (
                                                    <option key={option.value} value={option.value}>{option.label}</option>
                                                ))}
                                            </select>
                                        </div>

                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">API Key</label>
                                            <Input
                                                type="password"
                                                value={config.apiKey}
                                                onChange={(e) => updateConfig(config.id, { apiKey: e.target.value })}
                                                placeholder="輸入金鑰…"
                                            />
                                        </div>
                                        {config.provider === "OpenAI" && (
                                            <>
                                                <div className="flex flex-col gap-1">
                                                    <label className="menu-desc ml-1">介面地址（Base URL）</label>
                                                    <Input
                                                        type="text"
                                                        value={config.baseUrl || ""}
                                                        onChange={(e) => updateConfig(config.id, { baseUrl: e.target.value })}
                                                        placeholder="https://api.openai.com/v1"
                                                    />
                                                </div>
                                                {modelField(config)}
                                                <div className="flex flex-col gap-1">
                                                    <label className="menu-desc ml-1">識別模型</label>
                                                    <Input
                                                        type="text"
                                                        value={config.sttModel || ""}
                                                        onChange={(e) => updateConfig(config.id, { sttModel: e.target.value })}
                                                        placeholder="whisper-1（留空使用預設）"
                                                    />
                                                    <span className="menu-desc ml-1">通話「按住說話」用它把錄音轉成文字（非 iOS 裝置生效），走同一個介面地址與金鑰</span>
                                                </div>
                                            </>
                                        )}

                                        {config.provider === "Minimax" && (
                                            <>
                                                <div className="flex flex-col gap-1">
                                                    <div className="flex items-center justify-between px-1">
                                                        <label className="menu-desc">語速</label>
                                                        <span className="menu-label font-medium">{(config.speechSpeed ?? DEFAULT_SPEECH_SPEED).toFixed(2)}×</span>
                                                    </div>
                                                    <input
                                                        type="range"
                                                        min={MINIMAX_SPEED_MIN}
                                                        max={MINIMAX_SPEED_MAX}
                                                        step={MINIMAX_SPEED_STEP}
                                                        value={config.speechSpeed ?? DEFAULT_SPEECH_SPEED}
                                                        onChange={(e) => updateConfig(config.id, { speechSpeed: Math.round(Number(e.target.value) * 100) / 100 })}
                                                        className="ui-slider w-full"
                                                        style={{ touchAction: "pan-y" }}
                                                        aria-label="Minimax 語速"
                                                    />
                                                    <div className="relative h-4 px-1 text-xs text-[var(--c-icon)]" aria-hidden="true">
                                                        <span className="absolute left-1 whitespace-nowrap">{MINIMAX_SPEED_MIN.toFixed(1)}×</span>
                                                        <span className="absolute whitespace-nowrap" style={{ left: "33.333%", transform: "translateX(-50%)" }}>1.0× 預設</span>
                                                        <span className="absolute right-1 whitespace-nowrap">{MINIMAX_SPEED_MAX.toFixed(1)}×</span>
                                                    </div>
                                                </div>
                                                <div className="flex flex-col gap-1 -mt-1">
                                                    <div className="flex items-center justify-between px-1">
                                                        <label className="menu-desc">音調</label>
                                                        <span className="menu-label font-medium">{config.speechPitch ?? DEFAULT_SPEECH_PITCH}</span>
                                                    </div>
                                                    <input
                                                        type="range"
                                                        min={MINIMAX_PITCH_MIN}
                                                        max={MINIMAX_PITCH_MAX}
                                                        step={MINIMAX_PITCH_STEP}
                                                        value={config.speechPitch ?? DEFAULT_SPEECH_PITCH}
                                                        onChange={(e) => updateConfig(config.id, { speechPitch: Number(e.target.value) })}
                                                        className="ui-slider w-full"
                                                        style={{ touchAction: "pan-y" }}
                                                        aria-label="Minimax 音調"
                                                    />
                                                    <div className="relative h-4 px-1 text-xs text-[var(--c-icon)]" aria-hidden="true">
                                                        <span className="absolute left-1 whitespace-nowrap">{MINIMAX_PITCH_MIN}</span>
                                                        <span className="absolute whitespace-nowrap" style={{ left: "50%", transform: "translateX(-50%)" }}>0 預設</span>
                                                        <span className="absolute right-1 whitespace-nowrap">+{MINIMAX_PITCH_MAX}</span>
                                                    </div>
                                                </div>
                                                <div className="flex flex-col gap-1 mt-1">
                                                    <label className="menu-desc ml-1">朗讀語言</label>
                                                    <select
                                                        value={config.languageBoost || ""}
                                                        onChange={(e) => updateConfig(config.id, { languageBoost: e.target.value || undefined })}
                                                        className="ui-select"
                                                    >
                                                        {MINIMAX_LANGUAGE_OPTIONS.map(option => (
                                                            <option key={option.value || "default"} value={option.value}>{option.label}</option>
                                                        ))}
                                                    </select>
                                                </div>
                                                {modelField(config)}
                                            </>
                                        )}

                                        <div className="flex flex-col gap-1">
                                            <label className="menu-desc ml-1">預設音色或自訂 Voice ID</label>
                                            <div className="flex flex-col gap-2">
                                                <div className="flex gap-2">
                                                    {manualVoiceIds[config.id] ? (
                                                        <>
                                                            <Input
                                                                type="text"
                                                                value={config.defaultVoice}
                                                                onChange={(e) => updateConfig(config.id, { defaultVoice: e.target.value })}
                                                                placeholder={config.provider === "OpenAI" ? "alloy" : "male-qn-qingse 或複製 Voice ID"}
                                                                className="flex-1"
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={() => setManualVoiceIds(prev => ({ ...prev, [config.id]: false }))}
                                                                className="ui-icon-btn"
                                                                aria-label="返回音色下拉選擇"
                                                                title="返回音色下拉選擇"
                                                            >
                                                                <List size={20} />
                                                            </button>
                                                        </>
                                                    ) : (
                                                        (() => {
                                                            const options = voiceOptionsForConfig(config, fetchedVoices);
                                                            return (
                                                                <select
                                                                    value={config.defaultVoice || "__manual__"}
                                                                    onChange={(e) => {
                                                                        if (e.target.value === "__manual__") {
                                                                            setManualVoiceIds(prev => ({ ...prev, [config.id]: true }));
                                                                            return;
                                                                        }
                                                                        updateConfig(config.id, { defaultVoice: e.target.value });
                                                                    }}
                                                                    className="ui-select flex-1"
                                                                >
                                                                    {config.defaultVoice && !options.some(v => v.id === config.defaultVoice) && <option value={config.defaultVoice}>{config.defaultVoice}（自己填的）</option>}
                                                                    {options.map(v => (
                                                                        <option key={v.id} value={v.id}>{v.name}</option>
                                                                    ))}
                                                                    <option value="__manual__">手動輸入…</option>
                                                                </select>
                                                            );
                                                        })()
                                                    )}
                                                    <button
                                                        onClick={() => togglePreview(config)}
                                                        className="ui-icon-btn"
                                                        data-active={playingVoiceId === config.id}
                                                    >
                                                        {playingVoiceId === config.id ? <Pause size={20} /> : <Play size={20} />}
                                                    </button>
                                                </div>

                                                <div className="flex gap-2 mt-0.5">
                                                    <button
                                                        onClick={() => fetchVoices(config)}
                                                        disabled={isFetching[config.id]}
                                                        className="ui-btn ui-btn ui-btn-soft-action w-full"
                                                    >
                                                        <RefreshCw size={16} className={isFetching[config.id] ? "animate-spin" : ""} />
                                                        {isFetching[config.id] ? "同步中…" : config.provider === "Minimax" ? "同步音色列表" : "顯示預設音色"}
                                                    </button>
                                                    {config.provider === "Minimax" && (
                                                        <button
                                                            onClick={() => openCloneModal(config)}
                                                            disabled={!config.apiKey.trim()}
                                                            className="ui-btn ui-btn-soft-action w-full"
                                                        >
                                                            <Upload size={16} />
                                                            上傳複製音色
                                                        </button>
                                                    )}
                                                </div>

                                                {fetchError[config.id] && (
                                                    <Alert variant="danger">
                                                        {fetchError[config.id]}
                                                    </Alert>
                                                )}
                                            </div>
                                        </div>

                                        <div className="ui-toggle-row">
                                            <span className="menu-label font-medium">啟用語音合成（TTS）</span>
                                            <Toggle checked={config.enableTTS} onChange={(v) => updateConfig(config.id, { enableTTS: v })} />
                                        </div>
                                    </div>
                                )
                            })()}
                        </div>
                    </div>
                </div>
            )}

            {cloneTargetId && (() => {
                const config = draft;
                if (!config || config.id !== cloneTargetId) return null;
                const doneAway = unseenClone(config.id);
                return (
                    <div className="modal-overlay">
                        <div className="modal-expand" data-ui="modal-dialog" style={{ width: "min(420px, calc(100% - 32px))", maxHeight: "82%" }}>
                            <div className="modal-header" data-ui="modal-header">
                                <button aria-label="關閉" onClick={closeCloneModal} disabled={isCloning} className="modal-header-btn modal-header-btn-muted"><X size={18} /></button>
                                <span className="modal-header-title">複製 Minimax 音色</span>
                                <button aria-label="完成" onClick={submitClone} disabled={isCloning} className="modal-header-btn modal-header-btn-action"><Check size={18} /></button>
                            </div>

                            <div className="modal-body hide-scrollbar" data-ui="modal-body">
                                <div className="flex flex-col gap-4">
                                    <div className="flex flex-col gap-1">
                                        <label className="menu-desc ml-1">新 Voice ID</label>
                                        <Input
                                            type="text"
                                            value={cloneVoiceId}
                                            onChange={(e) => setCloneVoiceId(e.target.value)}
                                            placeholder="例：voice_xxx"
                                            disabled={isCloning}
                                        />
                                    </div>
                                    <div className="flex flex-col gap-1">
                                        <span className="menu-desc ml-1">音訊樣本</span>
                                        <FileField
                                            label="音訊樣本"
                                            file={cloneFile}
                                            onPick={setCloneFile}
                                            accept="audio/mpeg,audio/mp3,audio/mp4,audio/x-m4a,audio/wav,.mp3,.m4a,.wav"
                                            disabled={isCloning}
                                        />
                                        <span className="menu-desc ml-1">建議上傳 10-30 秒、聲音清晰、背景噪音少的音訊。</span>
                                    </div>
                                    <Alert variant="warning">複製的音色第一次使用時，Minimax 會扣 9.9 元，試聽也算。</Alert>
                                    {doneAway && (
                                        <Alert variant="warning" role="status">剛才的「{doneAway}」已經複製好了，不用再複製一次。關掉這裡，按「同步」就會出現在清單。</Alert>
                                    )}

                                    {cloneError && (
                                        <Alert variant="danger">
                                            {cloneError}
                                        </Alert>
                                    )}

                                    <button
                                        type="button"
                                        onClick={submitClone}
                                        disabled={isCloning}
                                        className="ui-btn ui-btn-primary w-full"
                                    >
                                        {isCloning ? <RefreshCw size={16} className="animate-spin" /> : <Upload size={16} />}
                                        {isCloning ? "正在複製…" : "開始複製並寫入 Voice ID"}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {sorting && <SortSheet title="調整語音方案順序" items={configs.map(config => ({ id: config.id, name: config.name || config.provider }))} onSort={ids => persist(applySortOrder(configs, ids))} onClose={() => setSorting(false)} />}

            {confirmDeleteId && (
                <ConfirmDialog
                    title="確認刪除？"
                    message={`${describeDeleteImpact("voice", confirmDeleteId)}刪除設定後無法恢復。是否繼續？`}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="確認刪除"
                    cancelLabel="取消"
                    onConfirm={() => {
                        removeConfig(confirmDeleteId);
                        setConfirmDeleteId(null);
                    }}
                    onCancel={() => setConfirmDeleteId(null)}
                />
            )}
        </div>
    );
}
