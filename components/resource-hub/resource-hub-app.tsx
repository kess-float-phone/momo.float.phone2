"use client";

// 資源集市：社群資源市場（GitHub 倉庫當後端，瀏覽走 CDN）。
import "./market.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BackIcon } from "@/components/ui/back-icon";
import { currentPresetName } from "@/lib/preset-brand-lines";
import { hydrateKvDb, kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";
import { loadCharacters } from "@/lib/character-storage";
import { orderByCharacter } from "@/lib/character-view";
import { loadChatContacts } from "@/lib/chat-storage";
import {
    checkImportFileForDestination,
    downloadResourceHubFile,
    fetchShareIndex,
    importResourceHubFile,
    fetchPresetEntry,
    applyPresetEntry,
    fetchResourceHubText,
    loadResourceHubSource,
    purgeShareIndexCache,
    resolveResourceHubAssetUrl,
    saveResourceHubSource,
} from "@/lib/resource-hub-client";
import {
    IMPORT_DESTINATIONS,
    stripAssetImageMark,
    type ImportDestination,
    type ResourceHubSource,
    type ShareIndex,
    type ShareIndexEntry,
} from "@/lib/resource-hub-types";
import {
    editResource,
    fileToUploadEntry,
    loadMyUploads,
    loadUploadConfig,
    ownerDeleteViaService,
    saveUploadConfig,
    uploadResource,
    type MyUploadRecord,
    type ResourceHubUploadConfig,
} from "@/lib/resource-hub-upload";
import { avatarBase64, fileToAvatarDataUrl, loadHubProfile, saveHubProfile, type HubProfile } from "@/lib/resource-hub-profile";
import { CONTRIB_WALL_PATH, fetchMergedContributions, parseContribWallJson, type MergedContribution } from "@/lib/community-contrib";
import {
    ensureIdentityKey,
    exportKeyBundle,
    parseKeyBundle,
    setIdentityKey,
    sha256Hex,
} from "@/lib/resource-hub-identity";
import { mergeMyUploads, submitOwnershipClaim } from "@/lib/resource-hub-upload";
import { BusyHourglass, DefaultAvatar, FileTypeIcon, fileExtension } from "@/components/resource-hub/market-icons";
import { loadPresets } from "@/lib/settings-storage";
import { displayOrderPrompts } from "@/lib/preset-entry-import";
import type { Prompt, PresetConfig } from "@/lib/settings-types";
// 標題欄圖示用 lucide 向量圖：⚙/⟳ 這些字元在 iOS 上會被當彩色 emoji 畫、
// 或者字形本身偏小，各裝置長相不一；向量圖示則處處一致且小尺寸清晰。
import { BookOpen, CircleUserRound, Clapperboard, FileText, Folder, Gamepad2, Globe, Hourglass, LayoutGrid, Martini, Medal, MessageCircle, MessagesSquare, Puzzle, ReceiptText, Regex, Signal, SlidersHorizontal, type LucideIcon, KeyRound, MoreHorizontal, Palette, Pencil, ChevronRight, RotateCw, Search, Settings, Trash2, TriangleAlert, X } from "lucide-react";
import { LineIcon } from "@/components/ui/feedback";
import { deleteShareEntry } from "@/lib/resource-hub-review";
import { MediaPreviewOverlay } from "@/components/chat/media-preview-overlay";
import { fetchFlowerCounts, hasSentFlowerToday, sendFlower, type FlowerCounts } from "@/lib/resource-hub-flowers";
import { STICKER_NAMES, StickerPixelIcon } from "@/components/resource-hub/pixel-stickers";
import { plainRichText, RICH_COLORS, RichText } from "@/components/resource-hub/rich-text";
import { useReturnScroll } from "@/lib/use-return-scroll";
import { RichEditor, type RichEditorHandle } from "@/components/resource-hub/rich-editor";

const destinationIcons: Record<ImportDestination, LucideIcon> = {
    preset: SlidersHorizontal, regex: Regex, worldbook: BookOpen, character: CircleUserRound,
    chat_session_css: MessageCircle, chat_app_css: MessagesSquare, global_css: Globe,
    custom_app: LayoutGrid, game: Gamepad2, theater: Clapperboard, plugin: Puzzle,
    theme: Palette, preset_entry: FileText, status_bar: Signal, mixology: Martini,
};

function DestinationIcon({ dest }: { dest: ImportDestination }) {
    const Icon = destinationIcons[dest];
    return <Icon size={26} strokeWidth={1.55} aria-hidden="true" />;
}

/** 攤位收到的花。八片花瓣共用同一條曲線，跟著日夜配色。 */
function StallFlower({ size = 20 }: { size?: number } = {}) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.35" role="img" aria-label="收到的花">
            {Array.from({ length: 8 }, (_, i) => (
                <path key={i} transform={`rotate(${i * 45 + 7} 12 12)`} d="M10.8 9.55C9.8 7.4 7.7 1.6 12 1.6S14.2 7.4 13.2 9.55" />
            ))}
            <circle cx="12" cy="12" r="2.65" />
            <circle cx="12" cy="12" r=".8" stroke="none" fill="currentColor" />
        </svg>
    );
}

type LoadState = "loading" | "ready" | "error";

/** 富文本編輯器的四個落點：上傳彈窗和編輯彈窗各有標題與說明 */
type RichField = "uploadTitle" | "uploadDesc" | "editTitle" | "editDesc";

function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * 再次點選擇器時追加到已選清單，而不是把之前選的頂掉——使用者沒叉掉就不該丟。
 * 同名檔案會原地替換成新選的那份：上傳後按檔名落庫，留兩份同名的必然互相覆蓋。
 */
function appendPickedFiles(current: File[], incoming: File[]): File[] {
    const next = [...current];
    for (const file of incoming) {
        const at = next.findIndex(f => f.name === file.name);
        if (at >= 0) next[at] = file;
        else next.push(file);
    }
    return next;
}

function formatEntryDate(iso: string | null): string {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * 開屏須知的「永不顯示」記憶鍵（值為 "1" 即不再彈）。
 * 須知內容有實質改動時要升版本號：舊鍵的「永不顯示」不該壓住新內容，
 * 否則老使用者永遠看不到新增的隱私告知。
 */
const NOTICE_DISMISSED_KEY = "ai_phone_resource_hub_notice_v2";
registerKvMigration(NOTICE_DISMISSED_KEY);
/** 攤主鑰匙強制備份：確認儲存過一次後不再打擾 */
const KEY_BACKUP_DONE_KEY = "ai_phone_resource_hub_key_backup_v1";

export function ResourceHubApp({ onClose, onNotice }: { onClose: () => void; onNotice?: (msg: string) => void }) {
    const [showDirectory, setShowDirectory] = useState(false);
    const [source, setSource] = useState<ResourceHubSource>(() => loadResourceHubSource());
    const [index, setIndex] = useState<ShareIndex | null>(null);
    const [loadState, setLoadState] = useState<LoadState>("loading");
    const [loadError, setLoadError] = useState("");
    const [activeFolder, setActiveFolder] = useState<string | null>(null);
    const [activeEntry, setActiveEntry] = useState<ShareIndexEntry | null>(null);
    const [selectedFile, setSelectedFile] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState("");
    const [confirmDeleteEntry, setConfirmDeleteEntry] = useState<ShareIndexEntry | null>(null);
    const [deleting, setDeleting] = useState(false);
    // 瀏覽集市 / 我的貨攤
    const [viewMode, setViewMode] = useState<"market" | "mine" | "build">("market");
    // 共同建設：貢獻牆（只展示已被官方採納=已合併的社群 PR）
    const [buildWall, setBuildWall] = useState<MergedContribution[] | null>(null);
    const [buildWallState, setBuildWallState] = useState<"idle" | "loading" | "error">("idle");
    const enterBuildTab = useCallback(() => {
        setViewMode("build");
        setActiveFolder(null);
        setSearchQuery("");
        if (buildWall || buildWallState === "loading") return;
        setBuildWallState("loading");
        void (async () => {
            // 首選：share 倉庫裡的 _wall.json 靜態快照，走集市同款三映象
            // （jsDelivr 國內可達、免限流、不花函式額度）。自定義資源倉庫沒有
            // 這個檔案時靜默落空，走下面的直連兜底。
            try {
                const wall = parseContribWallJson(await fetchResourceHubText(source, CONTRIB_WALL_PATH));
                if (wall) {
                    setBuildWall(wall);
                    setBuildWallState("idle");
                    return;
                }
            } catch { /* 快照讀不到 → 直連 GitHub search 兜底 */ }
            try {
                setBuildWall(await fetchMergedContributions());
                setBuildWallState("idle");
            } catch {
                setBuildWallState("error");
            }
        })();
    }, [buildWall, buildWallState, source]);
    // 圖片全屏預覽（點開可儲存）
    const [previewImage, setPreviewImage] = useState<string | null>(null);
    // 送花：各資源花數（我的貨攤展示用）+ 非阻塞小提示
    const [flowerCounts, setFlowerCounts] = useState<FlowerCounts | null>(null);
    const [toast, setToast] = useState<string | null>(null);
    // 攤主資料（暱稱 + 頭像，本機存；上傳/編輯時頭像一併釋出）
    const [profile, setProfile] = useState<HubProfile>(() => loadHubProfile());
    const [editingNickname, setEditingNickname] = useState(false);
    // 攤主鑰匙與它的指紋：指紋用來在索引裡認領"哪些資源是我發的"。
    // 鑰匙只在這個 effect 裡取一次（要等儲存載入完），渲染期一律讀這份狀態。
    const [identityKey, setIdentityKeyState] = useState("");
    const [identityHash, setIdentityHash] = useState("");
    const [showKeyDialog, setShowKeyDialog] = useState(false);
    // 釋出成功後的強制鑰匙備份彈窗（存過檔案/複製過才能點「我已儲存好」）
    const [showKeyBackup, setShowKeyBackup] = useState(false);
    const [keyBackupTouched, setKeyBackupTouched] = useState(false);
    // 找回作品：丟了鑰匙的作者選擇資源 + 上傳證明材料，開申請等管理員人工稽核
    const [showClaim, setShowClaim] = useState(false);
    const [claimFolder, setClaimFolder] = useState("");
    const [claimPath, setClaimPath] = useState("");
    const [claimFiles, setClaimFiles] = useState<File[]>([]);
    const [claimNote, setClaimNote] = useState("");
    const [claimSubmitting, setClaimSubmitting] = useState(false);
    const [keyImportText, setKeyImportText] = useState("");
    // 作者編輯已釋出資源
    const [editEntry, setEditEntry] = useState<ShareIndexEntry | null>(null);
    const [editRecord, setEditRecord] = useState<MyUploadRecord | null>(null);
    const [editAuthor, setEditAuthor] = useState("");
    const [editTitle, setEditTitle] = useState("");
    const [editDesc, setEditDesc] = useState("");
    const [editAddFiles, setEditAddFiles] = useState<File[]>([]);
    const [editAddImages, setEditAddImages] = useState<File[]>([]);
    const [editRemoved, setEditRemoved] = useState<string[]>([]);
    const [savingEdit, setSavingEdit] = useState(false);
    const editTitleRef = useRef<RichEditorHandle | null>(null);
    const editDescRef = useRef<RichEditorHandle | null>(null);
    // 聯網中的按鈕（各自顯示畫素沙漏）
    const [sendingFlower, setSendingFlower] = useState(false);
    const [importingTo, setImportingTo] = useState<string | null>(null);
    const [busyFile, setBusyFile] = useState<string | null>(null);
    // 匯入流程：選檔案 → 選目的地 →（聊天室CSS再選角色）
    const [importFile, setImportFile] = useState<string | null>(null);
    const [pickCharacterFor, setPickCharacterFor] = useState<string | null>(null);
    const [showSourceEditor, setShowSourceEditor] = useState(false);
    const [sourceDraft, setSourceDraft] = useState<ResourceHubSource>(source);
    // 上傳（分類下拉：CUSTOM_FOLDER 表示自定義新分類，配合手動輸入框）
    const CUSTOM_FOLDER = "__custom__";
    const [showUpload, setShowUpload] = useState(false);
    const [uploadFolder, setUploadFolder] = useState("");
    const [uploadFolderCustom, setUploadFolderCustom] = useState("");
    const [uploadName, setUploadName] = useState("");
    const [uploadAuthor, setUploadAuthor] = useState("");
    const [uploadDesc, setUploadDesc] = useState("");
    const [uploadFiles, setUploadFiles] = useState<File[]>([]);
    const [uploadImages, setUploadImages] = useState<File[]>([]);
    const [uploading, setUploading] = useState(false);
    // 使用者自己改過的分類、投稿人算草稿的一部分，重開表單時不蓋掉
    const uploadTouchedRef = useRef({ folder: false, author: false });
    // 提交前的公開性確認（資源會進公開倉庫，先讓人心裡有數）
    const [confirmUpload, setConfirmUpload] = useState(false);
    // 開屏版權提示（勾了「永不顯示」就不再彈）
    const [showNotice, setShowNotice] = useState(false);
    // 安裝外掛前的風險告知：待安裝的外掛檔案路徑
    const [confirmPlugin, setConfirmPlugin] = useState<string | null>(null);
    // 應用主題包前的覆蓋確認：待匯入的主題包檔案路徑
    const [confirmTheme, setConfirmTheme] = useState<string | null>(null);
    // 特調資源裡夾著信任模式機括：檔案要先取下來才知道，所以是匯入中途彈出、等使用者答覆
    const [confirmTrusted, setConfirmTrusted] = useState<{ names: string[]; resolve: (ok: boolean) => void } | null>(null);
    // 「預設條目」四步流程：取到的條目 → 選新增/覆蓋 → 選預設 → 選位置
    const [entryImport, setEntryImport] = useState<{
        prompt: Prompt;
        mode: "insert" | "replace" | null;
        preset: PresetConfig | null;
    } | null>(null);
    const [entryBusy, setEntryBusy] = useState(false);
    const [uploadCfg, setUploadCfg] = useState<ResourceHubUploadConfig>(() => loadUploadConfig());
    // 所見即所得編輯器：貼紙/顏色面板都記著"當前作用於哪個輸入框"。
    // 上傳和編輯兩個彈窗各有標題+說明兩處，共四個目標，面板必須認得出是誰開的，
    // 否則在編輯彈窗裡點貼紙會插進上傳彈窗的編輯器。
    const [stickerPickerFor, setStickerPickerFor] = useState<RichField | null>(null);
    const [colorPickerFor, setColorPickerFor] = useState<RichField | null>(null);
    const uploadNameRef = useRef<RichEditorHandle | null>(null);
    const uploadDescRef = useRef<RichEditorHandle | null>(null);

    /**
     * 這條資源是不是我發的：先看本機記錄，再看索引裡的鑰匙指紋是否與本機鑰匙吻合。
     * 後者讓換了裝置、只匯入了鑰匙的人也能直接編輯/刪除自己的舊釋出。
     */
    const myRecordFor = useCallback((path: string): MyUploadRecord | null => {
        const local = loadMyUploads().find(r => r.path === path);
        if (local) return local;
        const entry = index?.entries.find(e => e.path === path);
        if (identityHash && identityKey && entry?.ownerHash && entry.ownerHash === identityHash) {
            return { path, name: entry.name, ownerKey: identityKey, uploadedAt: entry.updatedAt || "" };
        }
        return null;
    }, [identityHash, identityKey, index]);

    const showToast = useCallback((msg: string) => {
        setToast(msg);
        window.setTimeout(() => setToast(current => (current === msg ? null : current)), 2600);
    }, []);

    const editorRefFor = useCallback((field: RichField) => (
        field === "uploadTitle" ? uploadNameRef
            : field === "uploadDesc" ? uploadDescRef
                : field === "editTitle" ? editTitleRef
                    : editDescRef
    ), []);

    // 顏色/字號/加粗都是"選中文字再操作"：沒選中就提示
    const wrapTag = useCallback((tag: string, field: RichField) => {
        if (!editorRefFor(field).current?.applyTag(tag)) showToast("先選中要排版的文字，再點按鈕");
    }, [editorRefFor, showToast]);

    // 顏色和字號都只能「加」不能「減」：調色盤裡沒有黑、字號只有大和小，
    // 套錯了就退不回預設。這裡統一給一個「清除」把選區還原成普通文字。
    const clearFormat = useCallback((field: RichField) => {
        if (!editorRefFor(field).current?.clearFormat()) showToast("先選中要還原的文字，再點清除");
    }, [editorRefFor, showToast]);

    // 換彈窗時把面板收掉，免得殘留的目標指向另一個彈窗裡的編輯器
    const closeRichPickers = useCallback(() => {
        setStickerPickerFor(null);
        setColorPickerFor(null);
    }, []);

    // 工具欄按鈕按下時不搶走編輯器焦點，選區才能保住（iOS 上尤其關鍵）
    const keepSelection = useCallback((e: React.PointerEvent) => e.preventDefault(), []);

    // 本機鑰匙取一次就夠（鑰匙不變）。必須等 kv 從 IndexedDB 載入完再判斷，
    // 否則冷啟動瞬間會誤判成"沒有鑰匙"而新生成一把，把原來的覆蓋掉。
    useEffect(() => {
        let cancelled = false;
        void ensureIdentityKey().then(async key => {
            if (cancelled) return;
            setIdentityKeyState(key);
            const hash = await sha256Hex(key);
            if (!cancelled) setIdentityHash(hash);
        });
        return () => { cancelled = true; };
    }, []);

    // 開屏版權提示：必須等 kv 從 IndexedDB 載入完再判斷，
    // 否則冷啟動瞬間讀不到「永不顯示」，每次進來都會彈一遍。
    useEffect(() => {
        let cancelled = false;
        void hydrateKvDb().then(() => {
            if (!cancelled && kvGet(NOTICE_DISMISSED_KEY) !== "1") setShowNotice(true);
        });
        return () => { cancelled = true; };
    }, []);

    // 編輯彈窗開啟時把現有標題/正文灌進所見即所得編輯器（編輯器是非受控的）
    useEffect(() => {
        if (!editEntry) return;
        editTitleRef.current?.setMarkup(editEntry.name);
        editDescRef.current?.setMarkup(editEntry.description);
    }, [editEntry]);

    // 上傳視窗關掉再打開，把寫到一半的名稱和說明放回去（檔案本來就留著）
    const uploadDraftRef = useRef({ name: "", desc: "" });
    uploadDraftRef.current = showUpload ? uploadDraftRef.current : { name: uploadName, desc: uploadDesc };
    useLayoutEffect(() => {
        if (!showUpload) return;
        const { name, desc } = uploadDraftRef.current;
        if (name) uploadNameRef.current?.setMarkup(name);
        if (desc) uploadDescRef.current?.setMarkup(desc);
    }, [showUpload]);

    // 有暱稱卻把投稿人清空，就是要匿名：頭像也不帶
    const avatarFor = (author: string) => (!author.trim() && profile.nickname.trim()
        ? undefined
        : avatarBase64(profile.avatarDataUrl) || undefined);

    const activeEntryRef = useRef(activeEntry);
    activeEntryRef.current = activeEntry;

    const reload = useCallback((activeSource: ResourceHubSource, options?: { purge?: boolean }) => {
        setLoadState("loading");
        setLoadError("");
        const run = () => fetchShareIndex(activeSource)
            .then(data => {
                setIndex(data);
                setLoadState("ready");
                // 開著的詳情頁換成新資料；目錄裡已經沒有就退回清單
                const open = activeEntryRef.current;
                if (!open) return;
                const fresh = data.entries.find(e => e.path === open.path) ?? null;
                setActiveEntry(fresh);
                setSelectedFile(current => (current && fresh?.files.includes(current) ? current : fresh?.files[0] ?? null));
                if (!fresh) showToast("這個資源已經下架了");
            })
            .catch(err => {
                setLoadError(err instanceof Error ? err.message : String(err));
                setLoadState("error");
            });
        if (options?.purge) {
            // 手動重新整理時先強刷 CDN，讓新上架的資源儘快可見
            purgeShareIndexCache(activeSource);
            setTimeout(run, 1500);
        } else {
            void run();
        }
    }, [showToast]);

    useEffect(() => { reload(source); }, [reload, source]);

    const folderEntries = useMemo(() => {
        if (!index || !activeFolder) return [];
        return index.entries
            .filter(e => e.folder === activeFolder)
            .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "") || a.name.localeCompare(b.name, "zh"));
    }, [index, activeFolder]);

    // 關鍵詞搜尋：跨全部分類，匹配名稱/說明/分類/檔名
    const searchResults = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q || !index) return null;
        return index.entries
            .filter(e => [e.name, e.description, e.folder, ...e.files, ...e.images]
                .join(" ").toLowerCase().includes(q))
            .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "") || a.name.localeCompare(b.name, "zh"));
    }, [index, searchQuery]);

    // 我的貨攤：本機上傳記錄與目錄比對——在目錄裡的可點進詳情，不在的顯示待審/未上架
    const myStall = useMemo(() => {
        const records = loadMyUploads();
        const published: ShareIndexEntry[] = [];
        const pending: { name: string; uploadedAt: string }[] = [];
        const claimed = new Set<string>();
        for (const record of records) {
            const entry = index?.entries.find(e => e.path === record.path);
            if (entry) { published.push(entry); claimed.add(entry.path); }
            else pending.push({ name: record.name, uploadedAt: record.uploadedAt });
        }
        // 換裝置後本機沒有記錄，但索引裡的鑰匙指紋對得上，一樣是我的攤位
        if (identityHash) {
            for (const entry of index?.entries ?? []) {
                if (!claimed.has(entry.path) && entry.ownerHash && entry.ownerHash === identityHash) {
                    published.push(entry);
                    claimed.add(entry.path);
                }
            }
        }
        return { published, pending };
        // index 變化或切到貨攤時重算
    }, [index, viewMode, identityHash]); // eslint-disable-line react-hooks/exhaustive-deps

    // 花數仍只顯示本人發佈的資源。一般攤位沿用詳情頁的送花操作。
    const myPaths = useMemo(() => new Set(myStall.published.map(entry => entry.path)), [myStall]);
    useEffect(() => {
        if (!myPaths.size) return;
        let cancelled = false;
        void fetchFlowerCounts(source).then(counts => { if (!cancelled) setFlowerCounts(counts); });
        return () => { cancelled = true; };
    }, [source, myPaths]);

    const chatContacts = useMemo(() => {
        if (pickCharacterFor === null) return [];
        const characters = loadCharacters();
        // ChatSession.contactId 存的是「角色 id」（全倉 createOrGetSession 都傳角色 id，
        // chat-storage 也用它反查角色名）。這裡必須給 characterId，給 contact.id 會建出
        // 一個誰都匹配不上的游離會話，CSS 寫進去等於扔了。
        return orderByCharacter(loadChatContacts(), contact => contact.characterId).map(contact => ({
            contactId: contact.characterId,
            name: contact.nickname || characters.find(c => c.id === contact.characterId)?.name || "未知角色",
        }));
    }, [pickCharacterFor]);

    // 手動送花（詳情頁按鈕）。自動送花複用同一函式。
    const handleSendFlower = useCallback(async (entryPath: string, silent = false) => {
        if (!silent) setSendingFlower(true);
        try {
            const sent = await sendFlower(loadUploadConfig().endpoint, entryPath);
            if (sent) showToast("已送出一朵花");
            else if (!silent) showToast(hasSentFlowerToday(entryPath, loadUploadConfig().endpoint)
                ? "今天已經給它送過花啦"
                : "送花沒有成功，請稍後再試");
        } finally {
            if (!silent) setSendingFlower(false);
        }
    }, [showToast]);

    const handleDownload = useCallback(async (path: string) => {
        setBusyFile(path);
        try {
            await downloadResourceHubFile(source, path);
            // 下載成功預設送出一朵花（今天送過則靜默跳過，失敗不影響下載）
            if (activeEntry) void handleSendFlower(activeEntry.path, true);
        } catch (err) {
            onNotice?.(`下載失敗：${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setBusyFile(null);
        }
    }, [activeEntry, handleSendFlower, onNotice, source]);

    // 匯入時彈窗不立刻關閉：在剛點的那個圖示上轉沙漏，做完再關，
    // 免得反饋跑到別的位置去（使用者看不到自己點的東西有反應）
    const runImport = useCallback(async (path: string, destination: ImportDestination, contactId?: string) => {
        setBusyFile(path);
        setImportingTo(contactId ?? destination);
        try {
            // authorName：條目投稿人署名，特調入櫃時隨材料帶入（別的目的地忽略）
            const message = await importResourceHubFile(source, path, destination, {
                contactId,
                authorName: activeEntry?.author?.trim() || undefined,
                confirmTrusted: (names) => new Promise<boolean>((resolve) => setConfirmTrusted({ names, resolve })),
            });
            onNotice?.(message);
        } catch (err) {
            onNotice?.(`匯入失敗：${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setBusyFile(null);
            setImportingTo(null);
            setImportFile(null);
            setPickCharacterFor(null);
        }
    }, [activeEntry, onNotice, source]);

    /** 第三步點下去：落盤並收尾。 */
    const runEntryImport = useCallback(async (anchorIdentifier: string | null) => {
        if (!entryImport?.mode || !entryImport.preset) return;
        setEntryBusy(true);
        try {
            const message = await applyPresetEntry(entryImport.prompt, entryImport.preset.id, entryImport.mode, anchorIdentifier);
            onNotice?.(message);
            setEntryImport(null);
        } catch (err) {
            onNotice?.(`匯入失敗：${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setEntryBusy(false);
        }
    }, [entryImport, onNotice]);

    const handlePickDestination = useCallback((destination: ImportDestination) => {
        if (!importFile) return;
        const typeError = checkImportFileForDestination(destination, importFile);
        if (typeError) {
            onNotice?.(typeError);
            return;
        }
        if (destination === "chat_session_css") {
            setPickCharacterFor(importFile);
            setImportFile(null);
            return;
        }
        // 外掛與本應用同許可權，裝上即執行；集市來源必然是陌生人寫的程式碼，先問一句
        if (destination === "plugin") {
            setConfirmPlugin(importFile);
            setImportFile(null);
            return;
        }
        // 主題包是整體覆蓋當前外觀（主題色/桌布/圖示/元件/桌面佈局），不是疊加
        if (destination === "theme") {
            setConfirmTheme(importFile);
            setImportFile(null);
            return;
        }
        // 預設條目：先把條目取下來（順便校驗是不是單條），再走選預設/選位置
        if (destination === "preset_entry") {
            const target = importFile;
            setImportingTo(destination);
            void fetchPresetEntry(source, target)
                .then(prompt => {
                    setEntryImport({ prompt, mode: null, preset: null });
                    setImportFile(null);
                })
                .catch(err => onNotice?.(`匯入失敗：${err instanceof Error ? err.message : String(err)}`))
                .finally(() => setImportingTo(null));
            return;
        }
        void runImport(importFile, destination);
    }, [importFile, onNotice, runImport]);

    const openEdit = useCallback((entry: ShareIndexEntry) => {
        const record = myRecordFor(entry.path);
        if (!record) { showToast("只有發布者本人可以編輯"); return; }
        closeRichPickers();
        setEditRecord(record);
        setEditEntry(entry);
        setEditTitle(entry.name);
        setEditDesc(entry.description);
        setEditAuthor(entry.author?.trim() || "");
        setEditAddFiles([]);
        setEditAddImages([]);
        setEditRemoved([]);
    }, [closeRichPickers, myRecordFor, showToast]);

    const handleSaveEdit = useCallback(async () => {
        if (!editEntry || !editRecord) return;
        const title = editTitle.trim();
        if (!title) { showToast("標題不能為空"); return; }
        setSavingEdit(true);
        try {
            // 與上傳一致：「資原始檔」裡的圖片要標成資源本體（PNG 角色卡、表情包），
            // 不標的話索引會按副檔名把它當配圖，詳情頁裡就只能看不能下載。
            const addFiles = await Promise.all([
                ...editAddFiles.map(file => fileToUploadEntry(file, { asset: true })),
                ...editAddImages.map(file => fileToUploadEntry(file)),
            ]);
            await editResource(source, editRecord, {
                title,
                author: editAuthor.trim(),
                description: editDesc.trim(),
                avatarBase64: avatarFor(editAuthor),
                addFiles,
                removeFiles: editRemoved,
            });
            // 樂觀更新：CDN 索引重建要一會兒，先讓介面顯示新內容
            const keep = (list: string[]) => list.filter(f => !editRemoved.includes(f));
            const updated: ShareIndexEntry = {
                ...editEntry,
                name: title,
                description: editDesc.trim(),
                author: editAuthor.trim(),
                files: keep(editEntry.files),
                images: keep(editEntry.images),
            };
            setIndex(current => current
                ? { ...current, entries: current.entries.map(e => (e.path === updated.path ? updated : e)) }
                : current);
            setActiveEntry(current => (current?.path === updated.path ? updated : current));
            setSelectedFile(current => (current && editRemoved.includes(current) ? updated.files[0] ?? null : current));
            setEditEntry(null);
            closeRichPickers();
            setEditRecord(null);
            onNotice?.("已儲存，索引重新整理後所有人都能看到新內容");
        } catch (err) {
            onNotice?.(`儲存失敗：${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setSavingEdit(false);
        }
    }, [editAddFiles, editAddImages, editAuthor, editDesc, editEntry, editRecord, editRemoved, editTitle, onNotice, profile.avatarDataUrl, profile.nickname, showToast, source]);

    const handlePickAvatar = useCallback(async (file: File) => {
        try {
            const dataUrl = await fileToAvatarDataUrl(file);
            // 轉換期間暱稱可能已經改過，要接在最新的資料上
            setProfile(current => {
                const next = { ...current, avatarDataUrl: dataUrl };
                saveHubProfile(next);
                return next;
            });
            showToast("頭像已更新（發布新資源時同步）");
        } catch {
            showToast("這張圖片處理失敗，換一張試試");
        }
    }, [showToast]);

    const handleDeleteEntry = useCallback(async (entry: ShareIndexEntry) => {
        setDeleting(true);
        try {
            // 本人上傳的用刪除憑證走上傳服務；否則按管理員 Token 直刪。
            // 認人必須和顯示刪除按鈕用同一套判斷（myRecordFor）：它除了本機記錄，
            // 還認索引裡的鑰匙指紋。之前這裡只查本機記錄，換了裝置、只匯入了鑰匙，
            // 或者本機記錄的路徑和服務端安全化後的資料夾名對不上時，按鈕照常顯示，
            // 點下去卻走了管理員 Token 那條路，普通作者就會看到「請先填入 GitHub Token」。
            const myRecord = myRecordFor(entry.path);
            if (myRecord) {
                await ownerDeleteViaService(loadUploadConfig().endpoint, myRecord);
            } else {
                await deleteShareEntry(entry.path);
            }
            setConfirmDeleteEntry(null);
            setActiveEntry(null);
            // 樂觀更新本地目錄，CDN 快取重新整理前列表就正確
            setIndex(current => current ? {
                ...current,
                entries: current.entries.filter(e => e.path !== entry.path),
                folders: current.folders.map(f => f.name === entry.folder ? { ...f, count: Math.max(0, f.count - 1) } : f),
            } : current);
            onNotice?.(`「${plainRichText(entry.name)}」已下架`);
        } catch (err) {
            onNotice?.(`刪除失敗：${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setDeleting(false);
        }
    }, [myRecordFor, onNotice]);

    const handleSubmitClaim = useCallback(async () => {
        const entry = index?.entries.find(e => e.path === claimPath);
        if (!entry) { showToast("請選擇要找回的作品"); return; }
        if (claimFiles.length === 0) { showToast("請上傳證明檔案"); return; }
        if (!identityHash) { showToast("攤主鑰匙尚未就緒，稍等兩秒再試"); return; }
        setClaimSubmitting(true);
        try {
            const files = await Promise.all(claimFiles.map(file => fileToUploadEntry(file)));
            await submitOwnershipClaim({
                endpoint: uploadCfg.endpoint,
                path: entry.path,
                name: entry.name,
                ownerHash: identityHash,
                nickname: profile.nickname || "匿名",
                note: claimNote.trim(),
                files,
            });
            setShowClaim(false);
            setClaimPath(""); setClaimFiles([]); setClaimNote("");
            onNotice?.("找回申請已提交。管理員核實證明後，作品所有權會自動綁定到這臺裝置的鑰匙上");
        } catch (err) {
            onNotice?.(`提交失敗：${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setClaimSubmitting(false);
        }
    }, [claimFiles, claimNote, claimPath, identityHash, index, onNotice, profile.nickname, showToast, uploadCfg.endpoint]);

    const handleUploadSubmit = useCallback(async () => {
        const folder = (uploadFolder === CUSTOM_FOLDER ? uploadFolderCustom : uploadFolder).trim();
        const name = uploadName.trim();
        if (!folder || !name) { onNotice?.("請填寫分類和資源名稱"); return; }
        // 檔案不再是必須的：資原始檔、配圖都可以沒有，純說明文字也能發帖。
        // 只有分類和名稱仍然必填（它們決定資源在倉庫裡的落點）。
        setUploading(true);
        try {
            // 「選擇資原始檔」裡的圖片要標成資源本體（PNG 角色卡、表情包），
            // 否則索引會按副檔名把它當配圖，詳情頁裡就只能看不能下載了。
            const files = await Promise.all([
                ...uploadFiles.map(file => fileToUploadEntry(file, { asset: true })),
                ...uploadImages.map(file => fileToUploadEntry(file)),
            ]);
            const result = await uploadResource(source, {
                folder, name,
                author: uploadAuthor.trim(),   // 清空就是匿名
                description: uploadDesc.trim(),
                files,
                // 頭像隨資源釋出，別人在詳情頁也能看到作者頭像
                avatarBase64: avatarFor(uploadAuthor),
            });
            setShowUpload(false);
            closeRichPickers();
            uploadTouchedRef.current = { folder: false, author: false };
            setUploadName(""); setUploadDesc("");
            setUploadFiles([]); setUploadImages([]); setUploadFolderCustom("");
            onNotice?.(result.merged
                ? `「${plainRichText(name)}」已上架（CDN 快取重新整理後可見）`
                : `「${plainRichText(name)}」已提交，等待管理員審核上架`);
            // 沒確認備份過攤主鑰匙的，釋出完強制提醒一次（直到確認為止）
            if (kvGet(KEY_BACKUP_DONE_KEY) !== "1") {
                setKeyBackupTouched(false);
                setShowKeyBackup(true);
            }
        } catch (err) {
            onNotice?.(`上傳失敗：${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setUploading(false);
        }
    }, [onNotice, profile, source, uploadAuthor, uploadDesc, uploadFiles, uploadFolder, uploadFolderCustom, uploadImages, uploadName]);

    // 貼紙/顏色面板 + 排版工具欄：上傳彈窗和編輯彈窗共用，靠 field 決定寫進哪個編輯器
    const renderStickerPanel = (field: RichField) => (
        <div className="rh-sticker-panel">
            {STICKER_NAMES.map(name => (
                <button key={name} type="button" className="rh-sticker-btn" title={name} onPointerDown={keepSelection} onClick={() => {
                    editorRefFor(field).current?.insertSticker(name);
                    setStickerPickerFor(null);
                }}>
                    <StickerPixelIcon name={name} size={24} />
                </button>
            ))}
        </div>
    );
    const renderColorPanel = (field: RichField) => (
        <div className="rh-color-panel">
            {Object.entries(RICH_COLORS).filter(([, hex], i, all) => all.findIndex(c => c[1] === hex) === i).map(([name, hex]) => (
                <button key={name} type="button" className="rh-color-chip" style={{ background: hex }} title={name} onPointerDown={keepSelection}
                    onClick={() => { wrapTag(name, field); setColorPickerFor(null); }} />
            ))}
        </div>
    );
    /** 標題那種單行輸入只給貼紙；說明是整條工具欄 */
    const renderStickerButton = (field: RichField) => (
        <button type="button" className="rh-fmt-btn" data-active={stickerPickerFor === field ? "1" : undefined} onPointerDown={keepSelection}
            onClick={() => { setStickerPickerFor(current => current === field ? null : field); setColorPickerFor(null); }}>貼紙</button>
    );
    const renderFormatBar = (field: RichField) => (
        <div className="rh-fmt-bar">
            {renderStickerButton(field)}
            <button type="button" className="rh-fmt-btn" data-active={colorPickerFor === field ? "1" : undefined} onPointerDown={keepSelection}
                onClick={() => { setColorPickerFor(current => current === field ? null : field); setStickerPickerFor(null); }}>顏色</button>
            <button type="button" className="rh-fmt-btn" onPointerDown={keepSelection} onClick={() => wrapTag("大", field)}>大</button>
            <button type="button" className="rh-fmt-btn" onPointerDown={keepSelection} onClick={() => wrapTag("小", field)}>小</button>
            <button type="button" className="rh-fmt-btn rh-fmt-bold" onPointerDown={keepSelection} onClick={() => wrapTag("粗", field)}>粗</button>
            <button type="button" className="rh-fmt-btn" onPointerDown={keepSelection} onClick={() => clearFormat(field)}>清除</button>
        </div>
    );
    const renderRichPanels = (field: RichField) => (
        <>
            {stickerPickerFor === field && renderStickerPanel(field)}
            {colorPickerFor === field && renderColorPanel(field)}
        </>
    );

    // 取消：沒儲存的輸入一律丟掉
    const closeSourceEditor = () => {
        setUploadCfg(loadUploadConfig());
        setShowSourceEditor(false);
    };

    const bodyScroll = useReturnScroll<HTMLDivElement>(activeFolder ?? viewMode, Boolean(activeEntry));
    const title = activeEntry ? activeEntry.name : activeFolder ? activeFolder : "資源集市";
    const handleBack = activeEntry
        ? () => setActiveEntry(null)
        : activeFolder
            ? () => setActiveFolder(null)
            : onClose;

    /** 作者頭像：優先用隨資源釋出的 .avatar.png；自己的帖子退回本機頭像；都沒有就用預設頭像 */
    const renderAuthorAvatar = (entry: ShareIndexEntry | null, size: number) => {
        const published = entry?.avatar ? resolveResourceHubAssetUrl(source, entry.avatar) : "";
        const local = !entry || myRecordFor(entry.path) ? profile.avatarDataUrl : "";
        const url = published || local;
        return (
            <span className="rh-avatar" style={{ width: size, height: size }}>
                {url
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={url} alt="" width={size} height={size} />
                    : <DefaultAvatar size={size} />}
            </span>
        );
    };

    /** 已選檔案清單：圖示 + 檔名，可單個移除（比只報個數量有用得多） */
    const renderPickedFiles = (files: File[], onRemove: (index: number) => void) => (
        files.length > 0 ? (
            <div className="rh-picked-list">
                {files.map((file, index) => (
                    <div key={`${file.name}-${index}`} className="rh-picked">
                        <FileTypeIcon filename={file.name} size={20} />
                        <span className="rh-picked-name">{file.name}</span>
                        <span className="rh-picked-size">{formatFileSize(file.size)}</span>
                        <button type="button" className="rh-picked-x" aria-label={`移除 ${file.name}`}
                            onClick={e => { e.preventDefault(); onRemove(index); }}><X size={17} aria-hidden="true" /></button>
                    </div>
                ))}
            </div>
        ) : null
    );

    const renderEntryRow = (entry: ShareIndexEntry, showFolder = false) => {
        const own = myPaths.has(entry.path);
        return (
            <button type="button" key={entry.path} className="rh-entry" onClick={() => { setActiveEntry(entry); setSelectedFile(entry.files[0] ?? null); }}>
                <span className="rh-entry-main">
                    <span className="rh-entry-title"><RichText text={entry.name} mode="sticker" /></span>
                    <span className="rh-entry-desc"><RichText text={entry.description || [showFolder ? entry.folder : "", formatEntryDate(entry.updatedAt), entry.files.length + " 個檔案"].filter(Boolean).join(" · ")} mode="inline" /></span>
                </span>
                {own ? (
                    <span className="rh-stall-count"><StallFlower />{flowerCounts ? (flowerCounts[entry.path] ?? 0) : "…"}</span>
                ) : <ChevronRight size={16} strokeWidth={1.6} aria-hidden="true" />}
            </button>
        );
    };

    const atMarket = viewMode === "market" && !activeEntry && !activeFolder && !searchQuery.trim();
    return (
        <div className="rh-root rh-fair page-shell" data-market={atMarket || undefined}>
            <div className="rh-window">
                <header className="rh-masthead">
                    <button type="button" aria-label="返回" onClick={handleBack}><BackIcon /></button>
                    <h1><RichText text={title} mode="sticker" /></h1>
                    <div>
                        <button type="button" aria-label="資料夾與設定" aria-expanded={showDirectory} onClick={() => setShowDirectory(true)}>
                            <MoreHorizontal size={20} strokeWidth={1.5} />
                        </button>
                        <button type="button" className="rh-upload" onClick={() => setConfirmUpload(true)}>上傳</button>
                    </div>
                </header>

                {/* 瀏覽集市 / 我的貨攤 切換 */}
                {!activeEntry && (
                    <div className="rh-tabs">
                        <button className="rh-tab" aria-pressed={viewMode === "market"} data-active={viewMode === "market" ? "1" : undefined}
                            onClick={() => setViewMode("market")}>瀏覽集市</button>
                        <button className="rh-tab" aria-pressed={viewMode === "mine"} data-active={viewMode === "mine" ? "1" : undefined}
                            onClick={() => { setViewMode("mine"); setActiveFolder(null); setSearchQuery(""); }}>我的貨攤</button>
                        <button className="rh-tab" aria-pressed={viewMode === "build"} data-active={viewMode === "build" ? "1" : undefined}
                            onClick={enterBuildTab}>共同建設</button>
                    </div>
                )}

                {/* 內容區 */}
                <div key={activeEntry?.path ?? activeFolder ?? viewMode} ref={bodyScroll} className={`rh-body${activeEntry ? " rh-body-detail" : ""}`}>
                    {loadState === "loading" && <div className="rh-center-hint">正在讀取目錄，請稍候...</div>}

                    {loadState === "error" && (
                        <div className="rh-center-hint">

                            資源倉庫暫時連不上（{/failed to fetch|load failed|networkerror/i.test(loadError) ? "網路連線失敗" : loadError}）。
                            <br />可能是網路問題或倉庫尚未就緒，可從右上角選單重新整理。
                        </div>
                    )}

                    {/* 我的貨攤 */}
                    {loadState === "ready" && viewMode === "mine" && !activeEntry && (
                        (myStall.published.length > 0 || myStall.pending.length > 0) ? (
                            <div className="rh-entry-list">
                                {/* 攤主資料卡：頭像 + 暱稱 + 統計 */}
                                <div className="rh-profile-card">
                                    <label className="rh-profile-avatar" title="點選更換頭像">
                                        {renderAuthorAvatar(null, 54)}
                                        <input type="file" accept="image/*" hidden
                                            onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void handlePickAvatar(f); }} />
                                        <span className="rh-profile-avatar-hint">換頭像</span>
                                    </label>
                                    <div className="rh-profile-main">
                                        <div className="rh-profile-name-row">
                                        {editingNickname ? (
                                            <input
                                                className="rh-input rh-profile-nickname-input"
                                                autoFocus
                                                value={profile.nickname}
                                                placeholder="給自己起個暱稱"
                                                maxLength={24}
                                                onChange={e => setProfile(current => ({ ...current, nickname: e.target.value }))}
                                                onBlur={() => { saveHubProfile(profile); setEditingNickname(false); }}
                                                onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                                            />
                                        ) : (
                                            <h2 className="contents"><button className="rh-profile-nickname" onClick={() => setEditingNickname(true)}>
                                                {profile.nickname || "點這裡起個暱稱"} <span className="rh-profile-edit-hint"><Pencil size={13} strokeWidth={1.4} aria-hidden="true" /></span>
                                            </button></h2>
                                        )}
                                            <button className="rh-key-link" onClick={() => { setClaimFolder(""); setClaimPath(""); setClaimFiles([]); setClaimNote(""); setShowClaim(true); }}><ReceiptText size={15} aria-hidden="true" /> 找回作品</button>
                                        </div>
                                        <div className="rh-profile-stats">
                                            <span>已發布 <b>{myStall.published.length}</b></span>
                                            <span>待審核 <b>{myStall.pending.length}</b></span>
                                            <span>收到 <b>{flowerCounts
                                                ? myStall.published.reduce((sum, e) => sum + (flowerCounts[e.path] ?? 0), 0)
                                                : "…"}</b> <StallFlower size={15} /></span>
                                            <button className="rh-key-link" onClick={() => { setKeyImportText(""); setShowKeyDialog(true); }}><KeyRound size={15} aria-hidden="true" /> 攤主鑰匙</button>
                                        </div>
                                    </div>
                                </div>
                                {myStall.published.length > 0 && (
                                    <div className="rh-stall-flowers">
                                        {flowerCounts
                                            ? <><StallFlower size={16} /> 共收到 {myStall.published.reduce((sum, e) => sum + (flowerCounts[e.path] ?? 0), 0)} 朵花</>
                                            : <><BusyHourglass size={13} /> 正在統計收到的花…</>}
                                    </div>
                                )}
                                {myStall.published.map(entry => renderEntryRow(entry, true))}
                                {myStall.pending.map(item => (
                                    <div key={item.name + item.uploadedAt} className="rh-entry rh-entry-pending">
                                        <span className="rh-entry-thumb rh-entry-thumb-blank"><Hourglass size={18} strokeWidth={1.3} aria-hidden="true" /></span>
                                        <span className="rh-entry-main">
                                            <span className="rh-entry-title"><RichText text={item.name} mode="sticker" /></span>
                                            <span className="rh-entry-meta">待管理員審核，或索引尚未更新</span>
                                        </span>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <>
                                <div className="rh-profile-card">
                                    <label className="rh-profile-avatar" title="點選更換頭像">
                                        {renderAuthorAvatar(null, 54)}
                                        <input type="file" accept="image/*" hidden
                                            onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void handlePickAvatar(f); }} />
                                        <span className="rh-profile-avatar-hint">換頭像</span>
                                    </label>
                                    <div className="rh-profile-main">
                                        <div className="rh-profile-name-row">
                                        {editingNickname ? (
                                            <input
                                                className="rh-input rh-profile-nickname-input"
                                                autoFocus
                                                value={profile.nickname}
                                                placeholder="給自己起個暱稱"
                                                maxLength={24}
                                                onChange={e => setProfile(current => ({ ...current, nickname: e.target.value }))}
                                                onBlur={() => { saveHubProfile(profile); setEditingNickname(false); }}
                                                onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                                            />
                                        ) : (
                                            <h2 className="contents"><button className="rh-profile-nickname" onClick={() => setEditingNickname(true)}>
                                                {profile.nickname || "點這裡起個暱稱"} <span className="rh-profile-edit-hint"><Pencil size={13} strokeWidth={1.4} aria-hidden="true" /></span>
                                            </button></h2>
                                        )}
                                            <button className="rh-key-link" onClick={() => { setClaimFolder(""); setClaimPath(""); setClaimFiles([]); setClaimNote(""); setShowClaim(true); }}><ReceiptText size={15} aria-hidden="true" /> 找回作品</button>
                                        </div>
                                        <div className="rh-profile-stats">
                                            <span>已發布 <b>0</b></span>
                                            <span>待審核 <b>0</b></span>
                                            <span>收到 <b>0</b> <StallFlower size={15} /></span>
                                            <button className="rh-key-link" onClick={() => { setKeyImportText(""); setShowKeyDialog(true); }}><KeyRound size={15} aria-hidden="true" /> 攤主鑰匙</button>
                                        </div>
                                    </div>
                                </div>
                                <div className="rh-center-hint">你還沒有上傳過資源，點右上角「上傳」擺個攤吧</div>
                            </>
                        )
                    )}

                    {/* 搜尋框（首頁與資料夾頁顯示） */}
                    {loadState === "ready" && viewMode === "market" && !activeEntry && (
                        <div className="rh-directory">
                            <div className="rh-search-row">
                                <label>
                                    <Search size={16} aria-hidden="true" />
                                    <input
                                        className="rh-input rh-search-input"
                                        value={searchQuery}
                                        onChange={e => setSearchQuery(e.target.value)}
                                        aria-label="搜尋資源"
                                        placeholder="搜尋資源名稱、說明、檔名..."
                                    />
                                </label>
                                {searchQuery.trim() && (
                                    <button className="rh-btn" onClick={() => setSearchQuery("")}>清除</button>
                                )}
                            </div>
                            <div className="rh-directory-summary" role="status">
                                <strong>{searchResults ? "搜尋結果" : activeFolder ? "資料夾內容" : "資源目錄"}</strong>
                                <span>{searchResults ? `${searchResults.length} 筆結果`
                                    : activeFolder ? `${folderEntries.length} 個物件`
                                    : `${index?.folders.length ?? 0} 個資料夾 · ${index?.entries.length ?? 0} 筆資源`}</span>
                            </div>
                        </div>
                    )}

                    {/* 搜尋結果（有關鍵詞時替代當前列表） */}
                    {loadState === "ready" && viewMode === "market" && !activeEntry && searchResults && (
                        searchResults.length > 0 ? (
                            <div className="rh-entry-list">
                                {searchResults.map(entry => renderEntryRow(entry, true))}
                            </div>
                        ) : (
                            <div className="rh-center-hint">沒有匹配「{searchQuery.trim()}」的資源</div>
                        )
                    )}

                    {/* 共同建設：說明 + 貢獻牆（只列已採納） */}
                    {viewMode === "build" && !activeEntry && (
                        <div className="rh-build">
                            <div className="rh-build-intro">

                                <div className="rh-build-title">一起改進小手機吧～</div>
                                <p>
                                    貢獻公開倉庫功能已接入<b>工坊</b>，<br />
                                    可以<b className="rh-build-hot">讓小坊將你的修改貢獻到公開倉庫哦～</b><br />
                                    float 很快會審核，感謝您的付出～
                                </p>
                                <div className="rh-build-note">需要自己架設版本（有自己的 fork）</div>
                            </div>
                            <div className="rh-build-wall-head">
                                <span className="rh-build-wall-line" />
                                <span className="rh-build-wall-title"><Medal size={17} aria-hidden="true" /> 貢 獻 牆 <Medal size={17} aria-hidden="true" /></span>
                                <span className="rh-build-wall-line" />
                            </div>
                            <div className="rh-build-wall-sub">每一條被採納的改進，都會刻在這裡</div>
                            {buildWallState === "loading" && <div className="rh-center-hint">正在讀取貢獻牆...</div>}
                            {buildWallState === "error" && (
                                <div className="rh-center-hint">貢獻牆暫時讀取失敗（網路不通或 GitHub 介面限流），稍後再來看看</div>
                            )}
                            {buildWall && buildWall.length === 0 && (
                                <div className="rh-center-hint">虛位以待——第一個被採納的改進會出現在這裡</div>
                            )}
                            {buildWall && buildWall.length > 0 && (
                                <div className="rh-build-wall">
                                    {buildWall.map(item => (
                                        <div key={item.number} className="rh-build-card">
                                            <div className="rh-build-card-medal"><Medal size={24} aria-hidden="true" /></div>
                                            <div className="rh-build-card-main">
                                                <div className="rh-build-card-title">{item.title}</div>
                                                <div className="rh-build-card-meta">
                                                    <span className="rh-build-card-name">{item.contributor}</span>
                                                    <span className="rh-build-card-date">{item.mergedAt ? new Date(item.mergedAt).toLocaleDateString("zh-TW") : ""} 採納</span>
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {loadState === "ready" && atMarket && (
                        index?.entries.length ? (
                            <div className="rh-entry-list">{index.entries.map(entry => renderEntryRow(entry, true))}</div>
                        ) : <div className="rh-center-hint">集市還沒有資源</div>
                    )}

                    {/* 資料夾頁：論壇式列表 */}
                    {loadState === "ready" && viewMode === "market" && activeFolder && !activeEntry && !searchResults && (
                        folderEntries.length > 0 ? (
                            <div className="rh-entry-list">
                                {folderEntries.map(entry => renderEntryRow(entry))}
                            </div>
                        ) : (
                            <div className="rh-center-hint">這個資料夾還是空的</div>
                        )
                    )}

                    {/* 資源詳情頁：上=圖文內容區，下=橫滑檔案條 + 操作按鈕 */}
                    {loadState === "ready" && activeEntry && (
                        <div className="rh-detail2">
                            <div className="rh-detail2-main">
                                {/* 發帖式排版：標題 → 正文 → 圖片（標記語法經 RichText 安全渲染） */}
                                {/* 第一行：頭像 + 暱稱/時間 +（作者才有的）編輯、刪除 */}
                                <div className="rh-detail2-head">
                                    {renderAuthorAvatar(activeEntry, 40)}
                                    <div className="rh-detail2-head-main">
                                        <div className="rh-detail2-author">
                                            {activeEntry.author?.trim() || "匿名投稿人"}
                                        </div>
                                        <div className="rh-detail2-time">{formatEntryDate(activeEntry.updatedAt)}</div>
                                    </div>
                                    {myRecordFor(activeEntry.path) && (
                                        <div className="rh-detail2-head-actions">
                                            <button className="rh-icon-btn" aria-label="編輯" title="編輯"
                                                onClick={() => openEdit(activeEntry)}><Pencil size={16} strokeWidth={1.5} aria-hidden="true" /></button>
                                            <button className="rh-icon-btn rh-icon-btn-danger" aria-label="刪除" title="刪除"
                                                onClick={() => setConfirmDeleteEntry(activeEntry)}><Trash2 size={16} /></button>
                                        </div>
                                    )}
                                </div>
                                <div className="rh-detail2-title">
                                    <RichText text={activeEntry.name} mode="sticker" />
                                </div>
                                {selectedFile && (
                                    <div className="rh-selection" role="status">
                                        <strong>已選檔案</strong>
                                        <span>{stripAssetImageMark(selectedFile.split("/").pop() || selectedFile)}</span>
                                    </div>
                                )}
                                {activeEntry.description
                                    ? <div className="rh-detail2-desc"><RichText text={activeEntry.description} mode="full" /></div>
                                    : <div className="rh-detail2-desc rh-detail2-desc-empty">（該資源沒有說明文字）</div>}
                                {activeEntry.images.map(img => {
                                    const url = resolveResourceHubAssetUrl(source, img);
                                    return (
                                        // 點選層放在外層 div 而非 img 本身：iOS WebKit 對非互動元素
                                        // 的點選合成不可靠，聊天頁同款結構在 iOS 上驗證可用
                                        <div
                                            key={img}
                                            className="rh-detail2-imgwrap"
                                            role="button"
                                            style={{ cursor: "pointer" }}
                                            onClick={e => { e.stopPropagation(); setPreviewImage(url); }}
                                        >
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img src={url} alt="" loading="lazy" />
                                        </div>
                                    );
                                })}
                            </div>

                            {activeEntry.files.length > 0 ? (
                                    <div className="rh-file-strip">
                                        {activeEntry.files.map(file => {
                                            const base = stripAssetImageMark(file.split("/").pop() || file);
                                            const ext = fileExtension(base);
                                            return (
                                                <button
                                                    key={file}
                                                    className="rh-file-tile"
                                                aria-pressed={selectedFile === file}
                                                    data-selected={selectedFile === file ? "1" : undefined}
                                                    onClick={() => setSelectedFile(file)}
                                                >
                                                    <FileTypeIcon filename={base} size={36} />
                                                    <span className="rh-file-tile-ext">{ext ? `.${ext.toUpperCase()}` : "FILE"}</span>
                                                    <span className="rh-file-tile-name">{base}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                            ) : (
                                <div className="rh-center-hint">該資源沒有可下載的檔案</div>
                            )}
                            {/* 操作行不依賴檔案：純文字/純配圖的帖子也要能送花、能被管理員下架 */}
                            <div className="rh-detail2-actions">
                                <button
                                    className="rh-btn rh-flower-btn"
                                    disabled={sendingFlower || hasSentFlowerToday(activeEntry.path, loadUploadConfig().endpoint)}
                                    title="給作者送一朵花"
                                    onClick={() => void handleSendFlower(activeEntry.path)}
                                >
                                    {sendingFlower
                                        ? <><BusyHourglass size={13} /> 送出中</>
                                        : <>{hasSentFlowerToday(activeEntry.path, loadUploadConfig().endpoint) ? "已送" : "送花"} <StallFlower size={16} /></>}
                                </button>
                                {activeEntry.files.length > 0 && (
                                    <>
                                        <button className="rh-btn rh-action-half" disabled={!selectedFile || busyFile === selectedFile} onClick={() => selectedFile && handleDownload(selectedFile)}>
                                            {busyFile === selectedFile && !importingTo
                                                ? <><BusyHourglass size={13} /> 下載中</>
                                                : "下載"}
                                        </button>
                                        <button className="rh-btn rh-btn-primary rh-action-half" disabled={!selectedFile || busyFile === selectedFile} onClick={() => selectedFile && setImportFile(selectedFile)}>
                                            {busyFile === selectedFile && importingTo
                                                ? <><BusyHourglass size={13} /> 匯入中</>
                                                : "匯入"}
                                        </button>
                                    </>
                                )}
                                {/* 作者的編輯/刪除已移到頂部作者行；這裡只留管理員下架入口 */}
                                {uploadCfg.githubToken.trim() && !myRecordFor(activeEntry.path) && (
                                    <button className="rh-btn rh-action-del" onClick={() => setConfirmDeleteEntry(activeEntry)}>下架</button>
                                )}
                            </div>
                        </div>
                    )}
                </div>

            </div>

            {showDirectory && (
                <div className="rh-dialog-overlay" onClick={() => setShowDirectory(false)}>
                    <div className="rh-dialog" role="dialog" aria-modal="true" aria-label="資料夾與設定"
                        onKeyDown={e => { if (e.key === "Escape") setShowDirectory(false); }}
                        onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar">
                            <span className="rh-titlebar-text">資料夾與設定</span>
                            <button autoFocus className="rh-tb-btn" aria-label="關閉" onClick={() => setShowDirectory(false)}><X size={18} /></button>
                        </div>
                        <div className="rh-dialog-body">
                            <div className="rh-folder-grid">
                                {(index?.folders ?? []).map(folder => (
                                    <button key={folder.name} className="rh-folder" onClick={() => {
                                        setShowDirectory(false); setSearchQuery(""); setActiveEntry(null);
                                        setViewMode("market"); setActiveFolder(folder.name);
                                    }}>
                                        <Folder size={18} strokeWidth={1.25} />
                                        <span className="rh-folder-name">{folder.name}</span>
                                        <span className="rh-folder-count">{folder.count} 個物件</span>
                                        <ChevronRight size={15} aria-hidden="true" />
                                    </button>
                                ))}
                            </div>
                            <p className="rh-form-hint">資源倉庫　{source.owner}/{source.repo}</p>
                        </div>
                        <div className="rh-dialog-footer">
                            <button className="rh-btn" onClick={() => { setShowDirectory(false); setSourceDraft(source); setUploadCfg(loadUploadConfig()); setShowSourceEditor(true); }}>
                                <Settings size={15} />倉庫設定
                            </button>
                            <button className="rh-btn" disabled={loadState === "loading"} onClick={() => { setShowDirectory(false); reload(source, { purge: true }); }}>
                                <RotateCw size={15} />重新整理
                            </button>
                            <button className="rh-btn" onClick={onClose}>離開集市</button>
                        </div>
                    </div>
                </div>
            )}

            {/* 匯入目的地選擇 */}
            {importFile && (
                <div className="rh-dialog-overlay" onClick={importingTo ? undefined : () => setImportFile(null)}>
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar">
                            <span className="rh-titlebar-text">匯入到...</span>
                            <span className="rh-titlebar-controls">
                                <button className="rh-tb-btn" aria-label="關閉" disabled={!!importingTo} onClick={() => setImportFile(null)}><X size={17} aria-hidden="true" /></button>
                            </span>
                        </div>
                        {/* 檔案全名（檔案條裡顯示不全，這裡完整展示） */}
                        <div className="rh-import-filename">{stripAssetImageMark(importFile.split("/").pop() || importFile)}</div>
                        <div className="rh-dialog-body rh-dest-grid">
                            {IMPORT_DESTINATIONS.map(dest => (
                                <button key={dest.key} className="rh-dest-tile" title={dest.hint}
                                    disabled={!!importingTo} onClick={() => handlePickDestination(dest.key)}>
                                    {/* 正在匯入的那一格換成沙漏，反饋就在剛點的位置上 */}
                                    {importingTo === dest.key ? <BusyHourglass size={34} /> : <DestinationIcon dest={dest.key} />}
                                    <span className="rh-dest-tile-label">{importingTo === dest.key ? "匯入中…" : dest.label}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {/* 聊天室 CSS：選擇角色 */}
            {pickCharacterFor && (
                <div className="rh-dialog-overlay" onClick={importingTo ? undefined : () => setPickCharacterFor(null)}>
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar">
                            <span className="rh-titlebar-text">套用到哪個角色的聊天室？</span>
                            <span className="rh-titlebar-controls">
                                <button className="rh-tb-btn" aria-label="關閉" disabled={!!importingTo} onClick={() => setPickCharacterFor(null)}><X size={17} aria-hidden="true" /></button>
                            </span>
                        </div>
                        <div className="rh-dialog-body rh-dest-list">
                            {chatContacts.length > 0 ? chatContacts.map(contact => (
                                <button key={contact.contactId} className="rh-dest" disabled={!!importingTo}
                                    onClick={() => void runImport(pickCharacterFor, "chat_session_css", contact.contactId)}>
                                    <span className="rh-dest-label">
                                        {importingTo === contact.contactId && <><BusyHourglass size={13} /> </>}
                                        {contact.name}
                                    </span>
                                </button>
                            )) : (
                                <div className="rh-center-hint">還沒有聊天聯絡人，先去聊天裡新增角色吧</div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* 刪除確認（管理員） */}
            {confirmDeleteEntry && (
                <div className="rh-dialog-overlay" onClick={deleting ? undefined : () => setConfirmDeleteEntry(null)}>
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar"><span className="rh-titlebar-text">下架資源</span></div>
                        <div className="rh-dialog-body">
                            <Trash2 className="rh-dialog-icon" aria-hidden="true" size={28} strokeWidth={1.25} />
                            確認刪除「{plainRichText(confirmDeleteEntry.name)}」？將從資源倉庫移除其全部檔案，此操作對所有使用者生效。
                        </div>
                        <div className="rh-dialog-footer">
                            <button className="rh-btn" disabled={deleting} onClick={() => setConfirmDeleteEntry(null)}>取消</button>
                            <button className="rh-btn rh-action-del rh-confirm-delete" disabled={deleting} onClick={() => void handleDeleteEntry(confirmDeleteEntry)}>
                                {deleting ? <><BusyHourglass size={13} /> 刪除中…</> : "確認刪除"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 攤主鑰匙：換裝置時帶走它，就能繼續管理自己的釋出 */}
            {showKeyDialog && (
                <div className="rh-dialog-overlay" onClick={() => setShowKeyDialog(false)}>
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar">
                            <span className="rh-titlebar-text">攤主鑰匙</span>
                            <span className="rh-titlebar-controls">
                                <button className="rh-tb-btn" aria-label="關閉" onClick={() => setShowKeyDialog(false)}><X size={17} aria-hidden="true" /></button>
                            </span>
                        </div>
                        <div className="rh-dialog-body rh-form">
                            <div className="rh-key-warning">
                                <LineIcon icon={KeyRound} strokeWidth={1.4} /><span>這串碼就是你對自己所有發布的所有權證明。<b>換手機/重灌前請存好</b>，
                                在新裝置貼上它，貨攤和編輯權限就都回來了。<b>不要發給任何人</b>——
                                拿到的人能改能刪你的全部資源。</span>
                            </div>
                            <div className="rh-form-field">
                                <span>我的鑰匙（長按可複製）</span>
                                <textarea className="rh-input rh-key-text" readOnly rows={3} value={exportKeyBundle(identityKey)}
                                    onFocus={e => e.currentTarget.select()} />
                            </div>
                            <button className="rh-btn" onClick={async () => {
                                try {
                                    await navigator.clipboard.writeText(exportKeyBundle(identityKey));
                                    showToast("鑰匙已複製，找個安全地方存好");
                                } catch {
                                    showToast("複製失敗，請長按上面的文字手動複製");
                                }
                            }}>複製鑰匙</button>
                            <div className="rh-form-field">
                                <span>在新裝置上：貼上鑰匙並匯入</span>
                                <textarea className="rh-input rh-key-text" rows={3} value={keyImportText}
                                    placeholder="貼上從舊裝置複製的鑰匙…"
                                    onChange={e => setKeyImportText(e.target.value)} />
                            </div>
                            <button className="rh-btn rh-btn-primary" disabled={!keyImportText.trim()} onClick={() => {
                                try {
                                    const parsed = parseKeyBundle(keyImportText);
                                    setIdentityKey(parsed.identity);
                                    setIdentityKeyState(parsed.identity);
                                    if (parsed.legacy.length) mergeMyUploads(parsed.legacy);
                                    void sha256Hex(parsed.identity).then(setIdentityHash);
                                    setShowKeyDialog(false);
                                    setKeyImportText("");
                                    onNotice?.("鑰匙已匯入，你的發布正在認領回來");
                                } catch (err) {
                                    showToast(err instanceof Error ? err.message : "匯入失敗");
                                }
                            }}>匯入鑰匙</button>
                            <div className="rh-form-hint">
                                匯入後本機原來的鑰匙會被替換。如果兩臺裝置都發過資源，
                                請先在另一臺匯出、這裡匯入，兩邊的發布才會合併到一把鑰匙下管理。
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* 找回作品：選資源 + 傳證明，開申請給管理員人工稽核 */}
            {showClaim && (
                <div className="rh-dialog-overlay" onClick={claimSubmitting ? undefined : () => setShowClaim(false)}>
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar">
                            <span className="rh-titlebar-text">找回作品</span>
                            <span className="rh-titlebar-controls">
                                <button className="rh-tb-btn" aria-label="關閉" disabled={claimSubmitting} onClick={() => setShowClaim(false)}><X size={17} aria-hidden="true" /></button>
                            </span>
                        </div>
                        <div className="rh-dialog-body rh-form">
                            <div className="rh-form-hint">
                                換裝置或丟失攤主鑰匙後，可以在這裡申請找回自己發布的作品。
                                管理員核實證明材料後，作品所有權會綁定到你現在這臺裝置的鑰匙上。
                            </div>
                            <div className="rh-form-field">
                                <span>要找回的作品</span>
                                <select className="rh-input" value={claimFolder}
                                    onChange={e => { setClaimFolder(e.target.value); setClaimPath(""); }}>
                                    <option value="">先選資料夾…</option>
                                    {(index?.folders ?? []).map(folder => (
                                        <option key={folder.name} value={folder.name}>{folder.name}</option>
                                    ))}
                                </select>
                                <select className="rh-input" value={claimPath} disabled={!claimFolder}
                                    onChange={e => setClaimPath(e.target.value)}>
                                    <option value="">{claimFolder ? "再選作品…" : "（先選上面的資料夾）"}</option>
                                    {(index?.entries ?? [])
                                        .filter(entry => entry.folder === claimFolder && !myRecordFor(entry.path))
                                        .map(entry => (
                                            <option key={entry.path} value={entry.path}>{plainRichText(entry.name)}</option>
                                        ))}
                                </select>
                            </div>
                            <div className="rh-form-field">
                                <span>證明檔案（必傳，最多 6 個，共 ≤4MB）</span>
                                <label className="rh-btn rh-file-pick-btn">
                                    選擇證明檔案…
                                    <input type="file" multiple hidden onChange={e => {
                                        const picked = Array.from(e.target.files ?? []);
                                        setClaimFiles(current => [...current, ...picked].slice(0, 6));
                                        e.target.value = "";
                                    }} />
                                </label>
                                {claimFiles.length > 0 && (
                                    <div className="rh-claim-files">
                                        {claimFiles.map((file, i) => (
                                            <button key={`${file.name}-${i}`} className="rh-claim-file" title="點選移除"
                                                onClick={() => setClaimFiles(current => current.filter((_, idx) => idx !== i))}>
                                                {file.name} ✕
                                            </button>
                                        ))}
                                    </div>
                                )}
                                <div className="rh-form-hint">
                                    需要能<b>完整證明作品是你創作的</b>的材料：原始工程檔案、創作過程截圖、
                                    帶時間的草稿等。證明不足會被拒絕。
                                </div>
                            </div>
                            <div className="rh-form-field">
                                <span>備註（選填）</span>
                                <textarea className="rh-input" rows={2} maxLength={500} value={claimNote}
                                    placeholder="例如：換手機丟了鑰匙，原暱稱是……"
                                    onChange={e => setClaimNote(e.target.value)} />
                            </div>
                        </div>
                        <div className="rh-dialog-footer">
                            <button className="rh-btn" disabled={claimSubmitting} onClick={() => setShowClaim(false)}>取消</button>
                            <button className="rh-btn rh-btn-primary" disabled={claimSubmitting || !claimPath || claimFiles.length === 0}
                                onClick={() => void handleSubmitClaim()}>
                                {claimSubmitting ? <><BusyHourglass size={13} /> 提交中</> : "提交申請"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 釋出成功後的強制鑰匙備份（不可跳過：必須儲存或複製後才能關閉） */}
            {showKeyBackup && (
                <div className="rh-dialog-overlay">
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar"><span className="rh-titlebar-text">請備份你的攤主鑰匙</span></div>
                        <div className="rh-dialog-body rh-form">
                            <div className="rh-key-danger"><LineIcon icon={TriangleAlert} strokeWidth={1.4} />鑰匙丟失將無法找回作品所有權</div>
                            <div className="rh-form-hint">
                                這串碼是你對自己所有發布的唯一所有權證明，換裝置、清理瀏覽器資料後全靠它找回。
                                請立刻儲存到檔案或備忘錄（只需這一次）。不要發給任何人。
                            </div>
                            <textarea className="rh-input rh-key-text" readOnly rows={3} value={exportKeyBundle(identityKey)}
                                onFocus={e => e.currentTarget.select()} />
                            <div className="rh-key-backup-actions">
                                <button className="rh-btn" onClick={() => {
                                    try {
                                        const blob = new Blob([exportKeyBundle(identityKey)], { type: "text/plain;charset=utf-8" });
                                        const url = URL.createObjectURL(blob);
                                        const anchor = document.createElement("a");
                                        anchor.href = url;
                                        anchor.download = "小手機攤主鑰匙.txt";
                                        anchor.click();
                                        setTimeout(() => URL.revokeObjectURL(url), 4000);
                                        setKeyBackupTouched(true);
                                        showToast("已開始儲存，請確認檔案存好了");
                                    } catch {
                                        showToast("儲存失敗，請用「複製鑰匙」");
                                    }
                                }}>儲存為檔案</button>
                                <button className="rh-btn" onClick={async () => {
                                    try {
                                        await navigator.clipboard.writeText(exportKeyBundle(identityKey));
                                        setKeyBackupTouched(true);
                                        showToast("已複製，請立刻貼上到備忘錄儲存");
                                    } catch {
                                        showToast("複製失敗，請長按上面的文字手動複製");
                                    }
                                }}>複製鑰匙</button>
                            </div>
                        </div>
                        <div className="rh-dialog-footer">
                            <button className="rh-btn rh-btn-primary" disabled={!keyBackupTouched}
                                title={keyBackupTouched ? undefined : "先儲存或複製鑰匙"}
                                onClick={() => { kvSet(KEY_BACKUP_DONE_KEY, "1"); setShowKeyBackup(false); }}>
                                我已儲存好
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 編輯已釋出的資源（僅作者，憑本機憑證） */}
            {editEntry && (
                <div className="rh-dialog-overlay" onClick={savingEdit ? undefined : () => { setEditEntry(null); closeRichPickers(); }}>
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar">
                            <span className="rh-titlebar-text">編輯資源</span>
                            <span className="rh-titlebar-controls">
                                <button className="rh-tb-btn" aria-label="關閉" disabled={savingEdit} onClick={() => { setEditEntry(null); closeRichPickers(); }}><X size={17} aria-hidden="true" /></button>
                            </span>
                        </div>
                        <div className="rh-dialog-body rh-form">
                            <div className="rh-form-field">
                                <span>標題（可加畫素貼紙）</span>
                                <div className="rh-input-row">
                                    <RichEditor ref={editTitleRef} className="rh-input rh-editor rh-editor-line"
                                        placeholder="標題" ariaLabel="編輯標題" singleLine onChange={setEditTitle} />
                                    {renderStickerButton("editTitle")}
                                </div>
                                {renderRichPanels("editTitle")}
                            </div>
                            <label>投稿人
                                <input className="rh-input" value={editAuthor} maxLength={24}
                                    onChange={e => setEditAuthor(e.target.value)} />
                            </label>
                            <div className="rh-form-field">
                                <span>說明文字（選中文字後點按鈕排版）</span>
                                {renderFormatBar("editDesc")}
                                {renderRichPanels("editDesc")}
                                <RichEditor ref={editDescRef} className="rh-input rh-editor rh-editor-area"
                                    placeholder="寫點介紹吧～" ariaLabel="編輯說明" onChange={setEditDesc} />
                            </div>
                            <div className="rh-form-field">
                                <span>現有檔案（打叉即移除）</span>
                                <div className="rh-edit-files">
                                    {[...editEntry.files, ...editEntry.images].map(file => {
                                        const base = stripAssetImageMark(file.split("/").pop() || file);
                                        const removed = editRemoved.includes(file);
                                        const isImage = editEntry.images.includes(file);
                                        return (
                                            <button key={file} className="rh-edit-file" data-removed={removed ? "1" : undefined}
                                                onClick={() => setEditRemoved(current =>
                                                    removed ? current.filter(f => f !== file) : [...current, file])}>
                                                <span className="rh-edit-file-name">{isImage ? `${base}（配圖）` : base}</span>
                                                <span className="rh-edit-file-x">{removed ? "撤銷" : "✕"}</span>
                                            </button>
                                        );
                                    })}
                                    {editEntry.files.length + editEntry.images.length === 0 && (
                                        <span className="rh-form-hint">（這個資源還沒有檔案）</span>
                                    )}
                                </div>
                            </div>
                            <label className="rh-file-picker">
                                <span className="rh-btn">{editAddFiles.length > 0 ? "繼續新增資源檔案" : "新增/替換資源檔案"}</span>
                                <input type="file" multiple hidden onChange={e => { const picked = Array.from(e.target.files ?? []); setEditAddFiles(current => appendPickedFiles(current, picked)); e.target.value = ""; }} />
                            </label>
                            {renderPickedFiles(editAddFiles, index => setEditAddFiles(current => current.filter((_, i) => i !== index)))}
                            <label className="rh-file-picker">
                                <span className="rh-btn">{editAddImages.length > 0 ? "繼續新增配圖" : "新增配圖"}</span>
                                <input type="file" accept="image/*" multiple hidden onChange={e => { const picked = Array.from(e.target.files ?? []); setEditAddImages(current => appendPickedFiles(current, picked)); e.target.value = ""; }} />
                            </label>
                            {renderPickedFiles(editAddImages, index => setEditAddImages(current => current.filter((_, i) => i !== index)))}
                            <div className="rh-form-hint">同名檔案會被覆蓋；儲存後立即生效，索引重新整理後所有人可見。</div>
                        </div>
                        <div className="rh-dialog-footer">
                            <button className="rh-btn" disabled={savingEdit} onClick={() => { setEditEntry(null); closeRichPickers(); }}>取消</button>
                            <button className="rh-btn rh-btn-primary" disabled={savingEdit} onClick={() => void handleSaveEdit()}>
                                {savingEdit ? <><BusyHourglass size={13} /> 儲存中…</> : "儲存"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 上傳對話方塊 */}
            {showUpload && (
                <div className="rh-dialog-overlay" onClick={uploading ? undefined : () => { setShowUpload(false); closeRichPickers(); }}>
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar">
                            <span className="rh-titlebar-text">上傳資源</span>
                            <span className="rh-titlebar-controls">
                                <button className="rh-tb-btn" aria-label="關閉" disabled={uploading} onClick={() => { setShowUpload(false); closeRichPickers(); }}><X size={17} aria-hidden="true" /></button>
                            </span>
                        </div>
                        <div className="rh-dialog-body rh-form">
                            <label>分類
                                <select className="rh-input" value={uploadFolder} onChange={e => { uploadTouchedRef.current.folder = true; setUploadFolder(e.target.value); }}>
                                    <option value="">請選擇分類...</option>
                                    {(index?.folders ?? []).map(f => <option key={f.name} value={f.name}>{f.name}</option>)}
                                    <option value={CUSTOM_FOLDER}>＋ 自訂新分類</option>
                                </select>
                            </label>
                            {uploadFolder === CUSTOM_FOLDER && (
                                <label>新分類名
                                    <input className="rh-input" value={uploadFolderCustom} placeholder="例如：表情包" onChange={e => setUploadFolderCustom(e.target.value)} />
                                </label>
                            )}
                            <div className="rh-form-field">
                                <span>資源名稱（可加畫素貼紙）</span>
                                <div className="rh-input-row">
                                    <RichEditor
                                        ref={uploadNameRef}
                                        className="rh-input rh-editor rh-editor-line"
                                        placeholder="例如：雨夜電台世界書"
                                        ariaLabel="資源名稱"
                                        singleLine
                                        onChange={setUploadName}
                                    />
                                    {renderStickerButton("uploadTitle")}
                                </div>
                                {renderRichPanels("uploadTitle")}
                            </div>
                            <label>投稿人（可選）
                                <input className="rh-input" value={uploadAuthor} onChange={e => { uploadTouchedRef.current.author = true; setUploadAuthor(e.target.value); }} />
                            </label>
                            <div className="rh-form-field">
                                <span>說明文字（可選，會顯示在列表裡。選中文字後點按鈕排版）</span>
                                {renderFormatBar("uploadDesc")}
                                {renderRichPanels("uploadDesc")}
                                <RichEditor
                                    ref={uploadDescRef}
                                    className="rh-input rh-editor rh-editor-area"
                                    placeholder="寫點介紹吧～選中文字可以改顏色、字號、加粗"
                                    ariaLabel="說明文字"
                                    onChange={setUploadDesc}
                                />
                            </div>
                            <label className="rh-file-picker">
                                <span className="rh-btn">{uploadFiles.length > 0 ? "繼續新增檔案" : "選擇資源檔案"}</span>
                                <input type="file" multiple hidden onChange={e => { const picked = Array.from(e.target.files ?? []); setUploadFiles(current => appendPickedFiles(current, picked)); e.target.value = ""; }} />
                            </label>
                            {renderPickedFiles(uploadFiles, index => setUploadFiles(current => current.filter((_, i) => i !== index)))}
                            <label className="rh-file-picker">
                                <span className="rh-btn">{uploadImages.length > 0 ? "繼續新增配圖" : "選擇配圖（可選）"}</span>
                                <input type="file" accept="image/*" multiple hidden onChange={e => { const picked = Array.from(e.target.files ?? []); setUploadImages(current => appendPickedFiles(current, picked)); e.target.value = ""; }} />
                            </label>
                            {renderPickedFiles(uploadImages, index => setUploadImages(current => current.filter((_, i) => i !== index)))}
                            <div className="rh-form-hint">
                                {uploadCfg.githubToken
                                    ? "將使用你的 GitHub Token 提交（有倉庫權限則直接上架，否則生成待審核投稿）。"
                                    : "將匿名提交到審核佇列，管理員通過後上架。單次總量 ≤5MB。"}
                            </div>
                        </div>
                        <div className="rh-dialog-footer">
                            <button className="rh-btn" disabled={uploading} onClick={() => { setShowUpload(false); closeRichPickers(); }}>取消</button>
                            <button className="rh-btn rh-btn-primary" disabled={uploading} onClick={() => void handleUploadSubmit()}>
                                {uploading ? <><BusyHourglass size={13} /> 提交中…</> : "提交"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* 公開性確認：點「上傳」先過這一關，確認後才打開上傳表單 */}
            {confirmUpload && (
                <div className="rh-dialog-overlay" onClick={() => setConfirmUpload(false)}>
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar"><span className="rh-titlebar-text">確認上傳</span></div>
                        <div className="rh-dialog-body">
                            <TriangleAlert className="rh-dialog-icon" aria-hidden="true" size={28} strokeWidth={1.25} />
                            <span>
                                上傳檔案將會上傳到公開 GitHub 倉庫，<b>所有人可見</b>，請確保這是你的意願。
                            </span>
                        </div>
                        <div className="rh-dialog-footer">
                            <button className="rh-btn" onClick={() => setConfirmUpload(false)}>取消</button>
                            <button className="rh-btn rh-btn-primary" onClick={() => {
                                setConfirmUpload(false);
                                if (!uploadTouchedRef.current.folder) setUploadFolder(activeFolder || "");
                                if (!uploadTouchedRef.current.author) setUploadAuthor(profile.nickname);
                                setShowUpload(true);
                                closeRichPickers();
                            }}>確認</button>
                        </div>
                    </div>
                </div>
            )}

            {/* 預設條目：新增 or 覆蓋 → 選預設 → 選位置 */}
            {entryImport && (
                <div className="rh-dialog-overlay" onClick={entryBusy ? undefined : () => setEntryImport(null)}>
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar">
                            <span className="rh-titlebar-text">
                                {!entryImport.mode ? "匯入預設條目"
                                    : !entryImport.preset ? "匯入到哪個預設？"
                                        : entryImport.mode === "insert" ? "插到哪一條後面？" : "覆蓋哪一條？"}
                            </span>
                            <span className="rh-titlebar-controls">
                                <button className="rh-tb-btn" aria-label="關閉" disabled={entryBusy} onClick={() => setEntryImport(null)}><X size={17} aria-hidden="true" /></button>
                            </span>
                        </div>
                        <div className="rh-import-filename">條目：{currentPresetName(entryImport.prompt.name) || entryImport.prompt.identifier}</div>

                        {/* 第一步：新增還是覆蓋 */}
                        {!entryImport.mode && (
                            <div className="rh-dialog-body rh-dest-list">
                                <button className="rh-dest" onClick={() => setEntryImport(v => v && { ...v, mode: "insert" })}>
                                    <span className="rh-dest-label">新增 —— 插入到某一條之後</span>
                                </button>
                                <button className="rh-dest" onClick={() => setEntryImport(v => v && { ...v, mode: "replace" })}>
                                    <span className="rh-dest-label">覆蓋 —— 替換掉某一條</span>
                                </button>
                            </div>
                        )}

                        {/* 第二步：選預設 */}
                        {entryImport.mode && !entryImport.preset && (
                            <div className="rh-dialog-body rh-dest-list">
                                {loadPresets().length > 0 ? loadPresets().map(preset => (
                                    <button key={preset.id} className="rh-dest"
                                        onClick={() => setEntryImport(v => v && { ...v, preset })}>
                                        <span className="rh-dest-label">{preset.name}</span>
                                        <span className="rh-dest-hint">{preset.prompts.length} 條</span>
                                    </button>
                                )) : <div className="rh-center-hint">還沒有任何預設，先去設定裡建一個吧</div>}
                            </div>
                        )}

                        {/* 第三步：選位置。用顯示順序，與預設管理頁看到的一致 */}
                        {entryImport.mode && entryImport.preset && (
                            <div className="rh-dialog-body rh-dest-list">
                                {entryImport.mode === "insert" && (
                                    <button className="rh-dest" disabled={entryBusy}
                                        onClick={() => void runEntryImport(null)}>
                                        <span className="rh-dest-label">▲ 放到最前面</span>
                                    </button>
                                )}
                                {displayOrderPrompts(entryImport.preset).map(p => (
                                    <button key={p.identifier} className="rh-dest" disabled={entryBusy}
                                        onClick={() => void runEntryImport(p.identifier)}>
                                        <span className="rh-dest-label">
                                            {entryBusy && <><BusyHourglass size={13} /> </>}
                                            {currentPresetName(p.name) || p.identifier}
                                        </span>
                                        <span className="rh-dest-hint">{p.marker ? "佔位條目" : p.role}</span>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* 主題包覆蓋確認：主題包是整體替換當前外觀，不是疊加 */}
            {confirmTheme && (
                <div className="rh-dialog-overlay" onClick={importingTo ? undefined : () => setConfirmTheme(null)}>
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar"><span className="rh-titlebar-text">套用主題包</span></div>
                        <div className="rh-dialog-body">
                            <Palette className="rh-dialog-icon" aria-hidden="true" size={28} strokeWidth={1.25} />
                            <span>
                                主題包會<b>整體覆蓋你目前的外觀</b>——主題色、桌布、圖示樣式、桌面元件和圖示位置都會換成這一套。
                                想留住現在的樣子，可以先去外觀頁匯出一份自己的主題包。已安裝的自訂 App 圖示會自動排回桌面空位，不會丟。
                            </span>
                        </div>
                        <div className="rh-dialog-footer">
                            <button className="rh-btn" disabled={!!importingTo} onClick={() => setConfirmTheme(null)}>取消</button>
                            <button className="rh-btn rh-btn-primary" disabled={!!importingTo} onClick={() => {
                                const target = confirmTheme;
                                setConfirmTheme(null);
                                void runImport(target, "theme");
                            }}>確認套用</button>
                        </div>
                    </div>
                </div>
            )}

            {/* 特調信任模式告知：這類機括不進沙盒，與外掛同許可權，落庫前必須問一句 */}
            {confirmTrusted && (
                <div className="rh-dialog-overlay">
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar"><span className="rh-titlebar-text">這份資源裡有信任模式的機括</span></div>
                        <div className="rh-dialog-body">
                            <TriangleAlert className="rh-dialog-icon" aria-hidden="true" size={28} strokeWidth={1.25} />
                            <span>
                                {confirmTrusted.names.map(n => `「${n}」`).join("、")}的程式碼<b>不進沙盒，直接在你的對局頁面裡執行</b>：
                                它能畫進正文、能自己聯網，也能讀寫這臺小手機上的資料（包括 API 設定與聊天記錄）。
                                這和安裝聊天外掛是同一級別的信任，只在你信任作者時入櫃。
                            </span>
                        </div>
                        <div className="rh-dialog-footer">
                            <button className="rh-btn" onClick={() => { const c = confirmTrusted; setConfirmTrusted(null); c.resolve(false); }}>取消</button>
                            <button className="rh-btn rh-btn-primary" onClick={() => { const c = confirmTrusted; setConfirmTrusted(null); c.resolve(true); }}>我知道，入櫃</button>
                        </div>
                    </div>
                </div>
            )}

            {/* 外掛安裝告知：外掛與本應用同許可權，裝上即執行，必須先問一句 */}
            {confirmPlugin && (
                <div className="rh-dialog-overlay" onClick={importingTo ? undefined : () => setConfirmPlugin(null)}>
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar"><span className="rh-titlebar-text">安裝外掛</span></div>
                        <div className="rh-dialog-body">
                            <TriangleAlert className="rh-dialog-icon" aria-hidden="true" size={28} strokeWidth={1.25} />
                            <span>
                                外掛將與應用本身擁有<b>相同的能力</b>（包括讀取你的 API 設定與全部聊天資料），
                                且安裝後立即啟用。這是其他使用者上傳的程式碼，請只安裝你信任的來源。確認安裝嗎？
                            </span>
                        </div>
                        <div className="rh-dialog-footer">
                            <button className="rh-btn" disabled={!!importingTo} onClick={() => setConfirmPlugin(null)}>取消</button>
                            <button className="rh-btn rh-btn-primary" disabled={!!importingTo} onClick={() => {
                                const target = confirmPlugin;
                                setConfirmPlugin(null);
                                void runImport(target, "plugin");
                            }}>確認安裝</button>
                        </div>
                    </div>
                </div>
            )}

            {/* 開屏版權提示：進 app 先說清楚集市作品只能本機用，「永不顯示」寫進 kv 後不再彈 */}
            {showNotice && (
                <div className="rh-dialog-overlay">
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar"><span className="rh-titlebar-text">資源集市須知</span></div>
                        <div className="rh-dialog-body rh-notice-body">
                            <p>
                                <span className="rh-notice-no">1.</span>
                                上傳內容將會發佈於公開倉庫，你設定的頭像、暱稱、正文內容、資源檔案<b>所有人可見</b>，
                                請確保你知曉以上內容，<b>保護個人隱私</b>，並發布<b>網路允許的安全內容</b>。
                            </p>
                            <p>
                                <span className="rh-notice-no">2.</span>
                                為了保護創作者權益，從資源集市匯入的他人作品，僅限於本機執行，
                                <b>不能將他人的作品發布市場</b>。
                            </p>
                        </div>
                        <div className="rh-dialog-footer">
                            <button className="rh-btn" onClick={() => {
                                kvSet(NOTICE_DISMISSED_KEY, "1");
                                setShowNotice(false);
                            }}>永不顯示</button>
                            <button className="rh-btn rh-btn-primary" onClick={() => setShowNotice(false)}>確認</button>
                        </div>
                    </div>
                </div>
            )}

            {/* 資源倉庫設定 */}
            {showSourceEditor && (
                <div className="rh-dialog-overlay" onClick={closeSourceEditor}>
                    <div className="rh-dialog" onClick={e => e.stopPropagation()}>
                        <div className="rh-titlebar"><span className="rh-titlebar-text">資源倉庫</span></div>
                        <div className="rh-dialog-body rh-form">
                            <label>GitHub 使用者/組織
                                <input className="rh-input" value={sourceDraft.owner} onChange={e => setSourceDraft(prev => ({ ...prev, owner: e.target.value }))} />
                            </label>
                            <label>倉庫名
                                <input className="rh-input" value={sourceDraft.repo} onChange={e => setSourceDraft(prev => ({ ...prev, repo: e.target.value }))} />
                            </label>
                            <label>分支
                                <input className="rh-input" value={sourceDraft.branch} placeholder="main" onChange={e => setSourceDraft(prev => ({ ...prev, branch: e.target.value }))} />
                            </label>
                            <div className="rh-form-hint">資源經 jsDelivr CDN 讀取，公開倉庫無需登入。除非換資源源，一般不用改。</div>
                            <label>GitHub Token（可選，上傳直傳用）
                                <input className="rh-input" type="password" value={uploadCfg.githubToken} placeholder="不填則上傳走匿名審核佇列" onChange={e => setUploadCfg(prev => ({ ...prev, githubToken: e.target.value }))} />
                            </label>
                            <label>上傳服務地址
                                <input className="rh-input" value={uploadCfg.endpoint} onChange={e => setUploadCfg(prev => ({ ...prev, endpoint: e.target.value }))} />
                            </label>
                        </div>
                        <div className="rh-dialog-footer">
                            <button className="rh-btn" onClick={closeSourceEditor}>取消</button>
                            <button className="rh-btn rh-btn-primary" onClick={() => {
                                const next: ResourceHubSource = {
                                    owner: sourceDraft.owner.trim(),
                                    repo: sourceDraft.repo.trim(),
                                    branch: sourceDraft.branch.trim() || "main",
                                };
                                if (!next.owner || !next.repo) { onNotice?.("倉庫 owner 和名稱不能為空"); return; }
                                saveResourceHubSource(next);
                                saveUploadConfig(uploadCfg);
                                setUploadCfg(loadUploadConfig());
                                setSource(next);
                                setFlowerCounts(null);
                                setActiveFolder(null);
                                setActiveEntry(null);
                                setShowSourceEditor(false);
                            }}>儲存</button>
                        </div>
                    </div>
                </div>
            )}

            {/* 非阻塞小提示（送花等輕量反饋） */}
            {toast && <div className="rh-toast">{toast === "已送出一朵花" && <StallFlower size={16} />}{toast}</div>}

            {/* 圖片全屏預覽（與聊天/動態頁一致，含儲存按鈕） */}
            {previewImage && (
                <MediaPreviewOverlay
                    imageUrl={previewImage}
                    saveFilename={(previewImage.split("/").pop() || "圖片").split("?")[0]}
                    onClose={() => setPreviewImage(null)}
                />
            )}

            <style>{`
                .rh-root {
                    position: absolute;
                    inset: 0;
                    font-variant-numeric: tabular-nums;
                    overflow-wrap: anywhere;
                    display: flex;
                    flex-direction: column;
                    overflow: hidden;
                }
                .rh-root button:enabled:active { filter: brightness(.82); }
                .rh-root :is(button, input, select, textarea):focus-visible {
                    outline: 2px solid var(--rh-link);
                    outline-offset: -3px;
                }
                .rh-window {
                    flex: 1;
                    min-height: 0;
                    display: flex;
                    flex-direction: column;
                    background: var(--rh-base);
                    border: 2px solid;
                    border-color: var(--rh-raised);
                    box-shadow: 2px 2px 0 var(--ui-depth);
                }
                .rh-titlebar {
                    display: flex;
                    align-items: center;
                    gap: 6px;
                    padding: 3px 4px 3px 6px;
                    background: var(--rh-title);
                    color: white;
                    font-size: calc(13px * var(--app-text-scale, 1));
                    font-weight: var(--float-weight, 400);
                    user-select: none;
                    flex-shrink: 0;
                }
                .rh-titlebar-text {
                    flex: 1;
                    min-width: 0;
                    overflow-x: auto;
                    scrollbar-width: none;
                    white-space: nowrap;
                }
                .rh-titlebar-controls { display: flex; gap: 3px; }
                .rh-tb-btn {
                    width: 28px;
                    height: 24px;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    background: var(--rh-base);
                    color: var(--c-text-title);
                    font-size: calc(15px * var(--app-text-scale, 1));
                    border: 2px solid;
                    border-color: var(--rh-raised);
                    cursor: pointer;
                    padding: 0;
                }
                .rh-tb-btn:active { border-color: var(--rh-inset); }
                /* 觸控範圍至少 44px：外觀放大一點，再用透明範圍補足 */
                .rh-titlebar { padding-top: 6px; padding-bottom: 6px; }
                .rh-tb-btn { position: relative; width: 40px; height: 32px; }
                .rh-tb-btn::before { content: ""; position: absolute; inset: -8px -2px; }
                .rh-btn, .rh-tab { min-height: 44px; }
                .rh-toolbar {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    padding: 5px 6px;
                    border-bottom: 1px solid var(--c-text);
                    box-shadow: 0 1px 0 var(--c-panel);
                    flex-shrink: 0;
                }
                .rh-address {
                    flex: 1;
                    min-width: 0;
                    background: var(--c-panel);
                    border: 2px solid;
                    border-color: var(--rh-inset);
                    padding: 3px 6px;
                    font-size: calc(11px * var(--app-text-scale, 1));
                    color: var(--c-text-title);
                    overflow-x: auto;
                    scrollbar-width: none;
                    white-space: nowrap;
                }
                .rh-btn {
                    background: var(--rh-base);
                    color: var(--c-text-title);
                    font-size: calc(var(--type-help) * var(--app-text-scale, 1));
                    padding: 4px 12px;
                    border: 2px solid;
                    border-color: var(--rh-raised);
                    cursor: pointer;
                    white-space: nowrap;
                }
                .rh-btn:active { border-color: var(--rh-inset); }
                /* 忙碌態：按鈕裡的沙漏與文字並排居中 */
                .rh-btn { display: inline-flex; align-items: center; justify-content: center; gap: 4px; }
                .rh-btn-primary, .rh-upload {
                    font-weight: var(--float-weight, 400);
                    background: var(--rh-link);
                    color: var(--c-panel);
                }
                .rh-btn:disabled { background: var(--rh-base); color: var(--c-text); text-shadow: none; opacity: .72; cursor: default; }
                .rh-root .rh-confirm-delete { background: color-mix(in srgb, var(--c-danger) 68%, var(--ui-depth)); color: white; }
                /* 瀏覽集市 / 我的貨攤 切換 */
                .rh-tabs {
                    display: flex;
                    gap: 4px;
                    padding: 5px 6px 0;
                    flex-shrink: 0;
                }
                .rh-tab {
                    flex: 1;
                    padding: 5px 0;
                    background: var(--rh-base);
                    color: var(--c-text);
                    font-size: calc(var(--type-help) * var(--app-text-scale, 1));
                    border: 2px solid;
                    border-color: var(--rh-raised);
                    cursor: pointer;
                }
                .rh-tab[data-active] {
                    background: var(--c-panel);
                    color: var(--rh-link);
                    font-weight: var(--float-weight, 400);
                    border-color: var(--rh-inset);
                    box-shadow: inset 0 -3px var(--rh-link);
                }
                .rh-body {
                    flex: 1;
                    min-height: 0;
                    overflow-y: auto;
                    background: var(--c-panel);
                    border: 2px solid;
                    border-color: var(--rh-inset);
                    margin: 6px;
                    color: var(--c-text-title);
                }
                .rh-center-hint {
                    padding: 42px 20px;
                    text-align: center;
                    text-wrap: balance;
                    color: var(--c-text);
                    font-size: calc(var(--type-help) * var(--app-text-scale, 1));
                    line-height: 1.8;
                }
                /* 目錄長名稱保留完整，件數獨立對齊。 */
                .rh-folder-grid { display: grid; grid-template-columns: minmax(0, 1fr); }
                .rh-folder {
                    display: grid;
                    grid-template-columns: auto minmax(0, 1fr) auto auto;
                    align-items: center;
                    gap: 8px;
                    min-height: 60px;
                    text-align: left;
                    padding: 10px 12px;
                    border-bottom: 1px solid var(--ui-hairline);
                    cursor: pointer;
                }
                .rh-folder:nth-child(even) { background: color-mix(in srgb, var(--rh-base) 32%, transparent); }
                .rh-folder:active { background: var(--rh-selected); }
                .rh-folder-icon { font-size: 26px; line-height: 1; }
                .rh-folder svg, .rh-entry > svg { color: var(--rh-muted); flex: none; align-self: center; }
                .rh-build { display: flex; flex-direction: column; gap: 12px; padding: 6px 2px; }
                .rh-build-intro { padding: 14px 8px 6px; text-align: center; }
                .rh-build-stickers { font-size: 19px; letter-spacing: 7px; margin-bottom: 8px; }
                .rh-build-title { font-weight: var(--float-weight, 400); font-size: calc(var(--type-title) * var(--app-text-scale, 1)); color: var(--rh-link); margin-bottom: 7px; }
                .rh-build-intro p { margin: 0; font-size: calc(var(--type-help) * var(--app-text-scale, 1)); line-height: 1.9; color: var(--c-text-title); }
                .rh-build-intro p b { color: var(--rh-link); }
                .rh-build-intro p b.rh-build-hot { color: var(--rh-link); }
                .rh-build-note { font-size: calc(11px * var(--app-text-scale, 1)); color: var(--c-text); margin-top: 7px; }
                .rh-build-wall-head { display: flex; align-items: center; gap: 8px; margin-top: 2px; }
                .rh-build-wall-line { flex: 1; height: 0; border-top: 1px solid var(--c-text); box-shadow: 0 1px 0 var(--c-panel); }
                .rh-build-wall-title { font-weight: var(--float-weight, 400); font-size: calc(13px * var(--app-text-scale, 1)); color: var(--rh-link); white-space: nowrap; }
                .rh-build-wall-sub { text-align: center; font-size: calc(11px * var(--app-text-scale, 1)); color: var(--c-text); margin-top: -6px; }
                .rh-build-wall { display: flex; flex-direction: column; gap: 8px; }
                .rh-build-card {
                    display: flex; align-items: center; gap: 10px;
                    border: 1px solid var(--ui-hairline);
                    background: var(--c-panel);
                    padding: 10px 10px;
                }
                .rh-build-card-medal { font-size: 22px; line-height: 1; flex: none; }
                .rh-build-card-main { flex: 1; min-width: 0; }
                .rh-build-card-title { font-size: calc(var(--type-help) * var(--app-text-scale, 1)); font-weight: var(--float-weight, 400); line-height: 1.5; color: var(--c-text-title); }
                .rh-build-card-meta { display: flex; justify-content: space-between; align-items: baseline; font-size: calc(11px * var(--app-text-scale, 1)); margin-top: 4px; }
                .rh-build-card-name { font-weight: var(--float-weight, 400); color: var(--rh-link); }
                .rh-build-card-date { color: var(--c-text); }
                .rh-folder-name {
                    font-size: calc(var(--type-body) * var(--app-text-scale, 1));
                    font-weight: var(--float-weight, 400);
                    line-height: 1.5;
                    color: var(--c-text-title);
                }
                .rh-folder-count {
                    font-size: calc(11px * var(--app-text-scale, 1));
                    color: var(--rh-link);
                    background: var(--rh-selected);
                    border-radius: 999px;
                    padding: 3px 9px;
                    white-space: nowrap;
                }
                @media (max-width: 355px) {
                    .rh-folder { grid-template-columns: auto minmax(0, 1fr) auto; row-gap: 2px; }
                    .rh-folder-icon { grid-row: 1 / span 2; }
                    .rh-folder-count { grid-column: 2; justify-self: start; }
                    .rh-folder svg { grid-area: 1 / 3 / 3 / 4; }
                }
                /* 論壇式條目列表 */
                .rh-entry-list { display: flex; flex-direction: column; }
                .rh-entry {
                    display: flex;
                    align-items: flex-start;
                    gap: 10px;
                    padding: 10px;
                    background: none;
                    border: none;
                    border-bottom: 1px solid var(--ui-hairline);
                    cursor: pointer;
                    text-align: left;
                }
                .rh-entry:active { background: var(--rh-selected); }
                .rh-entry-pending { cursor: default; opacity: 0.72; }
                .rh-entry-pending:active { background: none; }
                .rh-entry-pending .rh-entry-title { color: var(--c-text); text-decoration: none; }
                .rh-entry-thumb {
                    width: 52px;
                    height: 52px;
                    flex-shrink: 0;
                    object-fit: cover;
                    border: 1px solid var(--rh-line);
                    background: var(--c-page-body-bg);
                }
                .rh-entry-thumb-blank {
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    font-size: 24px;
                }
                .rh-entry-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
                .rh-entry-title {
                    font-size: calc(15px * var(--app-text-scale, 1));
                    color: var(--rh-link);
                    font-weight: var(--float-weight, 400);
                    text-decoration: underline;
                    word-break: break-all;
                }
                .rh-entry-desc {
                    font-size: calc(13px * var(--app-text-scale, 1));
                    color: var(--c-text);
                    line-height: 1.5;
                    white-space: pre-line;
                }
                .rh-entry-meta { font-size: calc(11px * var(--app-text-scale, 1)); color: var(--c-text); }
                /* 詳情：上=圖文內容區（內部滾動），下=橫滑檔案條 + 操作按鈕（釘底） */
                .rh-body-detail { overflow: hidden; display: flex; }
                .rh-detail2 {
                    flex: 1;
                    /* min-width 不能省：外層 .rh-body-detail 是橫向 flex，本項預設 min-width:auto
                       不許縮到內容最小寬以下，而檔案條的格子全部 flex-shrink:0，檔案一多（4 個起）
                       最小內容寬就超過容器，把整列撐爆——正文按撐爆後的寬度換行、右側被裁，
                       檔案條 clientWidth==scrollWidth 變得根本沒有可滾區間。 */
                    min-width: 0;
                    min-height: 0;
                    display: flex;
                    flex-direction: column;
                }
                .rh-detail2-main {
                    flex: 1;
                    min-height: 0;
                    overflow-y: auto;
                    padding: 10px;
                    display: flex;
                    flex-direction: column;
                    gap: 10px;
                }
                .rh-detail2-imgwrap {
                    display: flex;
                    justify-content: center;
                    -webkit-tap-highlight-color: rgba(0, 0, 128, 0.15);
                }
                /* 只作用於配圖；寫成 .rh-detail2-main img 會連作者頭像一起套住，
                   頭像格子才 36px 寬，88% 一算就縮成 31px，右邊空出一條 */
                .rh-detail2-imgwrap img {
                    max-width: min(300px, 88%);
                    max-height: 360px;
                    width: auto;
                    height: auto;
                    align-self: center;
                    border: 1px solid var(--rh-line);
                    pointer-events: none;
                }
                /* 發帖式排版：標題字號更大更粗，下帶分隔線 */
                .rh-selection {
                    display: flex;
                    flex-wrap: wrap;
                    gap: 4px 8px;
                    font-size: calc(var(--type-help) * var(--app-text-scale, 1));
                    background: var(--rh-selected);
                    padding: 8px 10px;
                    color: var(--rh-link);
                }
                .rh-detail2-title {
                    font-size: calc(var(--type-large) * var(--app-text-scale, 1));
                    font-weight: var(--float-weight, 400);
                    color: var(--c-text-title);
                    line-height: 1.4;
                    word-break: break-all;
                    padding-bottom: 8px;
                    border-bottom: 1px solid var(--ui-hairline);
                }
                /* 詳情頁第一行：頭像 + 暱稱/時間 + 作者操作 */
                .rh-detail2-head {
                    display: flex;
                    align-items: center;
                    gap: 8px;
                }
                .rh-detail2-head-main { flex: 1; min-width: 0; }
                .rh-detail2-author {
                    font-size: calc(var(--type-help) * var(--app-text-scale, 1));
                    font-weight: var(--float-weight, 400);
                    color: var(--rh-link);
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                }
                .rh-detail2-time { font-size: calc(11px * var(--app-text-scale, 1)); color: var(--c-text); }
                .rh-detail2-head-actions { display: flex; gap: 4px; flex-shrink: 0; }
                .rh-icon-btn {
                    width: 44px;
                    height: 44px;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    font-size: calc(13px * var(--app-text-scale, 1));
                    background: var(--rh-base);
                    color: var(--c-text-title);
                    border: 2px solid;
                    border-color: var(--rh-raised);
                    cursor: pointer;
                    padding: 0;
                }
                .rh-icon-btn:active { border-color: var(--rh-inset); }
                .rh-icon-btn-danger { color: var(--rh-muted); }
                /* 頭像：矩形，帶凹邊框 */
                .rh-avatar {
                    display: inline-block;
                    flex-shrink: 0;
                    overflow: hidden;
                    background: var(--rh-base);
                    border: 2px solid;
                    border-color: var(--rh-inset);
                }
                .rh-avatar img { width: 100%; height: 100%; object-fit: cover; display: block; }
                /* 我的貨攤資料卡 */
                .rh-profile-card {
                    display: flex;
                    align-items: center;
                    gap: 10px;
                    padding: 10px;
                    background: var(--c-page-body-bg);
                    border-bottom: 1px solid var(--c-text);
                }
                .rh-profile-avatar { position: relative; cursor: pointer; display: inline-block; }
                .rh-profile-avatar-hint {
                    position: absolute;
                    left: 0;
                    right: 0;
                    bottom: 0;
                    text-align: center;
                    font-size: calc(9px * var(--app-text-scale, 1));
                    color: white;
                    background: rgba(0, 0, 0, 0.55);
                    padding: 1px 0;
                }
                .rh-profile-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
                .rh-profile-nickname {
                    align-self: flex-start;
                    max-width: 100%;
                    background: none;
                    border: none;
                    padding: 0;
                    font-size: calc(var(--type-body) * var(--app-text-scale, 1));
                    font-weight: var(--float-weight, 400);
                    color: var(--rh-link);
                    cursor: pointer;
                    text-align: left;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                }
                .rh-profile-edit-hint { font-size: calc(11px * var(--app-text-scale, 1)); color: var(--c-text); }
                .rh-profile-nickname-input { font-size: calc(13px * var(--app-text-scale, 1)); }
                .rh-profile-stats {
                    display: flex;
                    flex-wrap: wrap;
                    align-items: center;
                    min-height: var(--tap);
                    gap: 10px;
                    font-size: calc(11px * var(--app-text-scale, 1));
                    color: var(--c-text);
                }
                .rh-profile-stats b { color: var(--c-text-title); font-size: calc(13px * var(--app-text-scale, 1)); }
                /* 攤主鑰匙 */
                .rh-key-link {
                    background: none;
                    border: none;
                    padding: 0;
                    font-size: calc(11px * var(--app-text-scale, 1));
                    color: var(--rh-link);
                    text-decoration: underline;
                    cursor: pointer;
                }
                .rh-profile-name-row { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: var(--tap); position: relative; z-index: 2; }
                .rh-profile-name-row .rh-key-link { margin-left: auto; flex: none; }
                .rh-profile-name-row .rh-profile-nickname { min-width: 0; height: var(--tap); }
                .rh-profile-name-row .rh-profile-nickname-input { flex: 1; min-width: 0; }
                .rh-profile-stats .rh-key-link { margin-left: auto; }
                .rh-claim-files { display: flex; flex-wrap: wrap; gap: 4px; }
                .rh-claim-file {
                    background: var(--c-panel);
                    border: 1px solid var(--ui-hairline);
                    padding: 3px 8px;
                    font-size: calc(11px * var(--app-text-scale, 1));
                    cursor: pointer;
                    max-width: 100%;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                }
                .rh-file-pick-btn { align-self: flex-start; }
                .rh-key-danger {
                    color: var(--rh-link);
                    font-weight: var(--float-weight, 400);
                    font-size: calc(var(--type-body) * var(--app-text-scale, 1));
                    text-align: center;
                }
                .rh-key-backup-actions { display: flex; gap: 8px; }
                .rh-key-backup-actions .rh-btn { flex: 1; }
                .rh-key-warning {
                    background: var(--rh-selected);
                    border: 1px solid var(--rh-line);
                    border-radius: 16px;
                    padding: 8px;
                    font-size: calc(11px * var(--app-text-scale, 1));
                    line-height: 1.7;
                    color: var(--c-text-title);
                }
                .rh-key-text {
                    font-family: Consolas, "Courier New", monospace;
                    font-size: calc(var(--type-note) * var(--app-text-scale, 1));
                    word-break: break-all;
                    resize: none;
                }
                /* 已選檔案清單（上傳/編輯彈窗共用） */
                .rh-picked-list { display: flex; flex-direction: column; gap: 3px; }
                .rh-picked {
                    display: flex;
                    align-items: center;
                    gap: 6px;
                    padding: 4px 6px;
                    background: var(--c-panel);
                    border: 1px solid var(--rh-line);
                }
                .rh-picked-name {
                    flex: 1;
                    min-width: 0;
                    font-size: calc(11px * var(--app-text-scale, 1));
                    color: var(--c-text-title);
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                }
                .rh-picked-size {
                    font-size: calc(var(--type-note) * var(--app-text-scale, 1));
                    color: var(--c-text);
                    flex-shrink: 0;
                }
                .rh-picked-x {
                    flex-shrink: 0;
                    width: 44px;
                    height: 44px;
                    display: inline-flex;
                    align-items: center;
                    justify-content: center;
                    padding: 0;
                    font-size: calc(11px * var(--app-text-scale, 1));
                    color: var(--rh-muted);
                    background: none;
                    border: none;
                    cursor: pointer;
                }
                /* 編輯彈窗的檔案清單 */
                .rh-edit-files { display: flex; flex-direction: column; gap: 3px; }
                .rh-edit-file {
                    display: flex;
                    align-items: center;
                    gap: 6px;
                    padding: 4px 6px;
                    background: var(--c-panel);
                    border: 1px solid var(--rh-line);
                    cursor: pointer;
                    text-align: left;
                }
                .rh-edit-file[data-removed] { background: var(--rh-selected); text-decoration: line-through; color: var(--c-text); }
                .rh-edit-file-name {
                    flex: 1;
                    min-width: 0;
                    font-size: calc(11px * var(--app-text-scale, 1));
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                }
                .rh-edit-file-x { font-size: calc(11px * var(--app-text-scale, 1)); color: var(--rh-muted); flex-shrink: 0; }
                .rh-detail2-desc {
                    font-size: calc(var(--type-help) * var(--app-text-scale, 1));
                    line-height: 1.8;
                    white-space: pre-wrap;
                    color: var(--c-text-title);
                }
                .rh-detail2-desc-empty { color: var(--c-text); }
                .rh-file-strip {
                    flex-shrink: 0;
                    display: flex;
                    gap: 6px;
                    overflow-x: auto;
                    padding: 8px;
                    background: var(--rh-base);
                    border-top: 2px solid;
                    border-color: var(--c-text) transparent transparent transparent;
                    box-shadow: inset 0 1px 0 var(--c-text);
                }
                .rh-file-tile {
                    flex-shrink: 0;
                    width: 84px;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    gap: 2px;
                    padding: 7px 4px 5px;
                    background: var(--c-panel);
                    border: 2px solid;
                    border-color: var(--rh-raised);
                    cursor: pointer;
                }
                .rh-file-tile[data-selected] {
                    border-color: var(--rh-link);
                    background: var(--rh-selected);
                    outline: 1px solid var(--rh-link);
                }
                .rh-file-tile-ext {
                    font-size: calc(var(--type-note) * var(--app-text-scale, 1));
                    font-weight: var(--float-weight, 400);
                    color: var(--rh-link);
                    letter-spacing: 0.04em;
                }
                .rh-file-tile-name {
                    max-width: 100%;
                    font-size: calc(var(--type-note) * var(--app-text-scale, 1));
                    color: var(--c-text-title);
                    overflow: hidden;
                    text-overflow: ellipsis;
                    white-space: nowrap;
                }
                .rh-detail2-actions {
                    flex-shrink: 0;
                    display: flex;
                    gap: 8px;
                    padding: 8px;
                    background: var(--rh-base);
                    border-top: 1px solid var(--c-panel);
                }
                .rh-action-half { flex: 1; padding: 8px 0; }
                .rh-action-del { color: var(--c-text); font-weight: var(--float-weight, 400); padding: 8px 10px; }
                .rh-flower-btn { padding: 8px 8px; }
                /* 我的貨攤：花數彙總行 */
                .rh-stall-flowers {
                    padding: 8px 10px;
                    font-size: calc(12px * var(--app-text-scale, 1));
                    font-weight: var(--float-weight, 400);
                    color: var(--rh-link);
                    background: var(--rh-selected);
                    border-bottom: 1px solid var(--ui-hairline);
                }
                /* 非阻塞小提示 */
                .rh-toast {
                    position: absolute;
                    left: 50%;
                    /* 下面是下載、匯入按鈕，提示放上方 */
                    top: calc(var(--page-header-safe-top, 48px) + 108px);
                    transform: translateX(-50%);
                    z-index: 70;
                    /* 底要實色，不然會跟下面的標題疊在一起 */
                    background: linear-gradient(var(--rh-selected), var(--rh-selected)), var(--c-panel);
                    color: var(--c-text-title);
                    font-size: calc(var(--type-help) * var(--app-text-scale, 1));
                    padding: 6px 16px;
                    border: 1px solid var(--rh-line);
                    border-radius: 24px;
                    white-space: nowrap;
                    pointer-events: none;
                }
                .rh-directory {
                    position: sticky;
                    top: 0;
                    z-index: 1;
                    background: var(--c-panel);
                    border-bottom: 1px solid var(--rh-line);
                }
                .rh-directory-summary {
                    display: flex;
                    align-items: center;
                    justify-content: space-between;
                    flex-wrap: wrap;
                    gap: 4px;
                    background: var(--rh-base);
                    padding: 7px 12px;
                    font-size: calc(11px * var(--app-text-scale, 1));
                    color: var(--rh-link);
                }
                .rh-directory-summary strong { font-size: calc(13px * var(--app-text-scale, 1)); }
                .rh-search-row { display: flex; gap: 6px; padding: 10px; }
                .rh-search-row label {
                    display: flex;
                    align-items: center;
                    flex: 1;
                    min-width: 0;
                    min-height: 44px;
                    gap: 6px;
                    padding: 0 10px;
                    background: var(--c-page-body-bg);
                    color: var(--c-text);
                    border: 1px solid var(--rh-line);
                    border-radius: var(--ui-radius);
                }
                .rh-search-row label:focus-within { box-shadow: inset 0 0 0 1px var(--rh-link); }
                .rh-root .rh-search-input:focus-visible { outline: none; }
                .rh-input.rh-search-input { flex: 1; min-width: 0; border: none; padding: 0; background: transparent; }
                .rh-statusbar {
                    display: flex;
                    justify-content: space-between;
                    gap: 8px;
                    padding: 3px 8px;
                    font-size: calc(var(--type-note) * var(--app-text-scale, 1));
                    color: var(--c-text-title);
                    border-top: 1px solid var(--c-panel);
                    box-shadow: 0 -1px 0 var(--c-text);
                    flex-shrink: 0;
                }
                .rh-statusbar span {
                    overflow-x: auto;
                    scrollbar-width: none;
                    white-space: nowrap;
                }
                /* 對話方塊 */
                .rh-dialog-overlay {
                    position: absolute;
                    inset: 0;
                    background: rgba(0, 0, 0, 0.3);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    z-index: 60;
                    padding: 20px;
                }
                .rh-dialog {
                    width: min(340px, 92%);
                    max-height: 76vh;
                    display: flex;
                    flex-direction: column;
                    background: var(--rh-base);
                    border: 2px solid;
                    border-color: var(--rh-raised);
                    box-shadow: 2px 2px 0 var(--ui-depth);
                }
                .rh-dialog-body {
                    padding: 14px 12px;
                    font-size: calc(13px * var(--app-text-scale, 1));
                    color: var(--c-text-title);
                    overflow-y: auto;
                    display: flex;
                    align-items: center;
                    gap: 10px;
                }
                .rh-dialog-icon { flex: none; color: var(--c-text-title); }
                .rh-key-warning, .rh-key-danger { display: flex; align-items: baseline; gap: 6px; }
                .rh-key-danger { justify-content: center; }
                .rh-notice-body { flex-direction: column; align-items: stretch; gap: 10px; line-height: 1.6; }
                .rh-notice-body p { margin: 0; }
                .rh-notice-no { font-weight: var(--float-weight, 400); margin-right: 2px; }
                .rh-dialog-footer {
                    display: flex;
                    flex-wrap: wrap;
                    justify-content: center;
                    gap: 10px;
                    padding: 0 12px 12px;
                }
                /* 匯入彈窗：檔案全名（不截斷，允許換行） */
                .rh-import-filename {
                    padding: 8px 12px 0;
                    font-size: calc(var(--type-help) * var(--app-text-scale, 1));
                    font-weight: var(--float-weight, 400);
                    color: var(--c-text-title);
                    word-break: break-all;
                    line-height: 1.5;
                }
                .rh-dest-list { flex-direction: column; align-items: stretch; gap: 3px; }
                /* 目的地圖示網格（仿桌面圖示：圖示 + 名字，一行三個） */
                .rh-dest-grid {
                    display: grid;
                    grid-template-columns: 1fr 1fr 1fr;
                    gap: 6px;
                    align-items: stretch;
                }
                .rh-dest-tile {
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    gap: 5px;
                    padding: 12px 4px 9px;
                    background: none;
                    border: 1px dotted transparent;
                    cursor: pointer;
                }
                .rh-dest-tile:active { border-color: var(--rh-link); background: var(--rh-selected); }
                .rh-dest-tile-label {
                    font-size: calc(11px * var(--app-text-scale, 1));
                    color: var(--c-text-title);
                    text-align: center;
                    line-height: 1.3;
                    word-break: break-all;
                }
                .rh-dest {
                    display: flex;
                    flex-direction: column;
                    align-items: flex-start;
                    gap: 1px;
                    padding: 7px 10px;
                    background: var(--c-panel);
                    border: 1px solid var(--rh-line);
                    cursor: pointer;
                    text-align: left;
                }
                .rh-dest:active { background: var(--rh-link); }
                .rh-dest:active .rh-dest-label, .rh-dest:active .rh-dest-hint { color: var(--c-panel); }
                .rh-dest-label { font-size: calc(13px * var(--app-text-scale, 1)); color: var(--c-text-title); font-weight: var(--float-weight, 400); }
                .rh-dest-hint { font-size: calc(11px * var(--app-text-scale, 1)); color: var(--c-text); }
                .rh-form { flex-direction: column; align-items: stretch; gap: 8px; }
                .rh-form label, .rh-form-field {
                    display: flex;
                    flex-direction: column;
                    gap: 3px;
                    font-size: calc(11px * var(--app-text-scale, 1));
                    color: var(--c-text-title);
                }
                /* 排版工具欄（上傳彈窗：貼紙/顏色/字號/加粗/預覽） */
                .rh-input-row { display: flex; gap: 4px; }
                .rh-input-row .rh-input { flex: 1; min-width: 0; }
                .rh-fmt-bar { display: flex; gap: 4px; flex-wrap: wrap; }
                .rh-fmt-btn {
                    background: var(--rh-base);
                    color: var(--c-text-title);
                    font-size: calc(11px * var(--app-text-scale, 1));
                    padding: 2px 8px;
                    border: 2px solid;
                    border-color: var(--rh-raised);
                    cursor: pointer;
                }
                .rh-fmt-btn:active, .rh-fmt-btn[data-active] { border-color: var(--rh-inset); background: var(--rh-selected); }
                .rh-fmt-bold { font-weight: var(--float-weight, 400); }
                .rh-sticker-panel {
                    display: grid;
                    grid-template-columns: repeat(8, 1fr);
                    gap: 2px;
                    padding: 4px;
                    background: var(--c-panel);
                    border: 1px solid var(--rh-line);
                }
                .rh-sticker-btn {
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    padding: 3px;
                    background: none;
                    border: 1px dotted transparent;
                    cursor: pointer;
                }
                .rh-sticker-btn:active { border-color: var(--rh-link); background: var(--rh-selected); }
                .rh-color-panel { display: flex; gap: 4px; padding: 4px; background: var(--c-panel); border: 1px solid var(--rh-line); }
                .rh-color-chip { width: 20px; height: 20px; border: 1px solid var(--c-text); cursor: pointer; padding: 0; }
                .rh-desc-preview {
                    background: var(--c-panel);
                    border: 1px solid var(--rh-line);
                    padding: 8px;
                    font-size: calc(var(--type-help) * var(--app-text-scale, 1));
                    line-height: 1.7;
                    white-space: pre-wrap;
                    color: var(--c-text-title);
                }
                /* 所見即所得編輯器：外觀與 rh-input 一致，內容直接顯示排版效果 */
                .rh-editor {
                    line-height: 1.7;
                    word-break: break-word;
                    white-space: pre-wrap;
                    -webkit-user-select: text;
                    user-select: text;
                    cursor: text;
                }
                .rh-editor-line { min-height: calc(20px * var(--app-text-scale, 1)); overflow-x: auto; white-space: nowrap; }
                .rh-editor-area { min-height: calc(66px * var(--app-text-scale, 1)); max-height: 40vh; overflow-y: auto; }
                .rh-editor[data-empty]::before {
                    content: attr(data-placeholder);
                    color: var(--c-text);
                    pointer-events: none;
                }
                .rh-editor img { display: inline; vertical-align: -0.22em; }
                .rh-preview-label {
                    font-size: calc(var(--type-note) * var(--app-text-scale, 1));
                    color: var(--c-text);
                    margin-bottom: 5px;
                }
                .rh-preview-title {
                    font-weight: var(--float-weight, 400);
                    font-size: calc(var(--type-body) * var(--app-text-scale, 1));
                    border-bottom: 1px solid var(--ui-hairline);
                    padding-bottom: 4px;
                    margin-bottom: 6px;
                }
                .rh-input {
                    background: var(--c-panel);
                    border: 2px solid;
                    border-color: var(--rh-inset);
                    padding: 4px 6px;
                    font-size: calc(13px * var(--app-text-scale, 1));
                    color: var(--c-text-title);
                    outline: none;
                }
                /* 分類下拉：Win98 風格，去掉系統原生外觀 */
                select.rh-input {
                    appearance: none;
                    -webkit-appearance: none;
                    background-color: var(--c-panel);
                    background-image: linear-gradient(45deg, transparent 50%, var(--c-text-title) 50%), linear-gradient(135deg, var(--c-text-title) 50%, transparent 50%);
                    background-position: calc(100% - 13px) center, calc(100% - 8px) center;
                    background-size: 5px 5px, 5px 5px;
                    background-repeat: no-repeat;
                    padding-right: 26px;
                    border-radius: 0;
                }
                .rh-form-hint { font-size: calc(var(--type-note) * var(--app-text-scale, 1)); color: var(--c-text); line-height: 1.6; }
                .rh-file-picker { cursor: pointer; }
                .rh-file-picker .rh-btn { display: block; text-align: center; }
                textarea.rh-input { resize: vertical; font-family: inherit; }
            `}</style>
        </div>
    );
}
