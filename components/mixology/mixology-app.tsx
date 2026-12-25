"use client";

// 獨家特調 · App 主殼：酒材/配方（官網線上共享頁）/ 吧檯（單槽輪盤調配）/
// 酒櫃（十類材料 TAG + 瀑布與列表）/ 對局（酒局記錄）。
// 視覺：近黑 + 紫羅蘭 + 琥珀金的暗色酒吧質感，見 styles/mixology.css。

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
    Archive, ChevronLeft, Copy, Download, GlassWater, ImageDown, Martini, MoreHorizontal, Pencil, Play, Plug, Plus, RefreshCw, Share2, SlidersHorizontal, Trash2, Upload, Users, Wine, X } from "lucide-react";
import {
    clearMixMaterialPublished,
    clearMixRecipePublished,
    deleteMixMaterial,
    deleteMixRecipe,
    deleteMixSession,
    getMixBuiltin,
    getMixMaterial,
    isMixBuiltinId,
    listMixPickables,
    MIX_CABINET_UPDATED_EVENT,
    loadMixCabinet,
    loadMixProfile,
    loadMixRecipes,
    loadMixSessions,
    markMixMaterialSynced,
    markMixRecipeSynced,
    saveMixMaterial,
    saveMixProfile,
    saveMixRecipe,
    type MixProfile,
} from "@/lib/mixology/storage";
import { mixRoundCount, runMixSessionStart, startMixSession } from "@/lib/mixology/engine";
import { disposeMixSandboxesForMaterial } from "@/lib/mixology/mechanism-runtime";
import { mixKindRunsActiveCode } from "@/lib/mixology/types";
import {
    createMixId,
    MIX_KIND_LABELS,
    MIX_KIND_SECTION_LABELS,
    MIX_SLOT_ORDER,
    mixCloudState,
    mixKindHasCover,
    type MixCharacterCard,
    type MixMaterial,
    type MixMaterialKind,
    type MixRecipe,
    type MixSession,
    mixSlotEntries,
    mixSlotFirstId,
    type MixSlotEntry,
} from "@/lib/mixology/types";
import { fetchCurrentAccount } from "@/lib/account-client";
import { MixHallGoneError, shareHallMaterial, shareHallRecipe, updateHallMaterial, updateHallRecipe } from "@/lib/mixology/hall-client";
import { exportMixMaterial, exportMixMaterialPng, exportMixRecipeFile, importMixRecipePack, mixTrustedMechanismNames, parseMixMaterialsFromJson, parseMixMaterialsFromPng, parseMixRecipeFile } from "@/lib/mixology/transfer";
import { MixMaterialEditor } from "./mixology-editor";
import { MixMatAutoCover, mixMatHasAutoCover } from "./mixology-preview";
import { MixologyGame } from "./mixology-game";
import { CommentThread, MixologyHall } from "./mixology-hall";
import { AuthorAvatar, KindGlyph, MatCard, MaterialDetail, MixConfirm, MixTagList, SealedNote, formatMixTime } from "./mixology-shared";
import { MixConnectorSheet } from "./connector-sheet";
import { MixSlotEditor } from "./slot-editor";
import { describeMixCondition } from "@/lib/mixology/state";
import { APP_PLAIN_DESCRIPTIONS } from "@/lib/desktop-config";

/** 頭像統一壓成 192px JPEG dataURL 的小圓圖，隨釋出上雲也不佔地方 */
async function readAvatarFile(file: File): Promise<string> {
    const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("讀取圖片失敗"));
        reader.readAsDataURL(file);
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("圖片解碼失敗"));
        el.src = dataUrl;
    });
    const size = 192;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const scale = Math.max(size / img.width, size / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    canvas.getContext("2d")?.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
    return canvas.toDataURL("image/jpeg", 0.85);
}

type MixTab = "menu" | "hall" | "bar" | "cabinet" | "games";

// ── 主元件 ──

export function MixologyApp({ onClose, onBusyChange }: { onClose: () => void; onBusyChange?: (busy: boolean) => void }) {
    const [tab, setTab] = useState<MixTab>("bar");
    const [cabinet, setCabinet] = useState<MixMaterial[]>(() => loadMixCabinet());
    const [recipes, setRecipes] = useState<MixRecipe[]>(() => loadMixRecipes());
    const [sessions, setSessions] = useState<MixSession[]>(() => loadMixSessions());
    const [cabinetKind, setCabinetKind] = useState<MixMaterialKind>("character");
    // 酒材/配方頁手動重新整理：令牌觸發子元件重拉，loading 驅動頭部圖示旋轉
    const [hallReload, setHallReload] = useState(0);
    const [hallLoading, setHallLoading] = useState(false);
    // 大廳（全部）/ 我的釋出：頭部重新整理按鈕左側的滑動切換，兩個線上頁共用
    const [hallScope, setHallScope] = useState<"all" | "mine">("all");
    // 酒材頁當前 TAG：狀態在殼層，TAG 行渲染在滾動容器之外（真固定，不隨橡皮筋回彈）
    const [hallKind, setHallKind] = useState<MixMaterialKind>("character");
    // 自己的賬號 id：酒櫃詳情裡的評論區用它判斷"哪條評論可刪"
    const [myId, setMyId] = useState("");
    // 創作者資料：釋出到酒材/配方頁時的署名與頭像（酒櫃頭部可編輯）
    const [profile, setProfile] = useState<MixProfile>(() => loadMixProfile());
    const [profileOpen, setProfileOpen] = useState(false);
    // 聯結器管理：玩家自己的外部介面配置（機括 mix.call 用），酒櫃頁頭部開啟
    const [connectorsOpen, setConnectorsOpen] = useState(false);
    const [profileName, setProfileName] = useState("");
    const [profileAvatar, setProfileAvatar] = useState("");
    const avatarFileRef = useRef<HTMLInputElement | null>(null);
    const [detail, setDetail] = useState<MixMaterial | null>(null);
    const [editor, setEditor] = useState<{ kind: MixMaterialKind; initial?: MixMaterial } | null>(null);
    const [barTab, setBarTab] = useState<"create" | "mine">("create");
    const [recipeMenu, setRecipeMenu] = useState<MixRecipe | null>(null);
    const [confirm, setConfirm] = useState<{
        title: string;
        body?: ReactNode;
        confirmText: string;
        tone?: "danger";
        run: () => void;
    } | null>(null);
    const [barSlots, setBarSlots] = useState<Partial<Record<MixMaterialKind, MixSlotEntry[]>>>({});
    /**
     * 吧檯的"改搭配存回原杯"模式：裝載匯入配方時記下原杯，存杯直接覆寫它
     * （保留 imported 標記與署名）。匯入的配方內容動不了，但用哪件材料隨便換。
     */
    const [barEditing, setBarEditing] = useState<MixRecipe | null>(null);
    const [slotPicker, setSlotPicker] = useState<MixMaterialKind | null>(null);
    const [slotEditor, setSlotEditor] = useState<MixMaterialKind | null>(null);
    const [nameSheetOpen, setNameSheetOpen] = useState(false);
    const [recipeName, setRecipeName] = useState("");
    const [openingPicker, setOpeningPicker] = useState<MixRecipe | null>(null);
    const [playing, setPlaying] = useState<string | null>(null);
    // 還在寫的對局：離開後先藏著收完，寫好的那段才不會不見
    const [busySessions, setBusySessions] = useState<string[]>([]);
    const anyBusy = busySessions.length > 0;
    useEffect(() => { onBusyChange?.(anyBusy); }, [anyBusy, onBusyChange]);
    const handleGameBusy = useCallback((id: string, busy: boolean) => {
        setBusySessions((prev) => (prev.includes(id) === busy ? prev : busy ? [...prev, id] : prev.filter((item) => item !== id)));
    }, []);
    const [toast, setToast] = useState("");
    const [wheelIndex, setWheelIndex] = useState(0);
    const wheelRef = useRef<HTMLDivElement | null>(null);
    const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const showToast = useCallback((message: string) => {
        setToast(message);
        if (toastTimer.current) clearTimeout(toastTimer.current);
        // 字多的停久一點，讀得完
        toastTimer.current = setTimeout(() => setToast(""), Math.max(2200, message.length * 130));
    }, []);

    /** 常駐型 toast：上傳這類要等一會兒的動作掛著不消失，結束時用定時 toast 頂掉 */
    const showStickyToast = useCallback((message: string) => {
        if (toastTimer.current) clearTimeout(toastTimer.current);
        toastTimer.current = null;
        setToast(message);
    }, []);

    useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

    useEffect(() => {
        let cancelled = false;
        void fetchCurrentAccount()
            .then((res) => { if (!cancelled && res.account) setMyId(res.account.id); })
            .catch(() => { /* 未登入/自部署：匿名瀏覽態 */ });
        return () => { cancelled = true; };
    }, []);

    const refresh = useCallback(() => {
        setCabinet(loadMixCabinet());
        setRecipes(loadMixRecipes());
        setSessions(loadMixSessions());
    }, []);

    // 藏著的那一局寫完：清單上的最近一句跟著換
    useEffect(() => { if (!anyBusy) refresh(); }, [anyBusy, refresh]);

    // 小卷工具直寫酒櫃/配方後廣播這個事件——不監聽的話，App 開著時
    // 助手替使用者建好的材料要等下一次自發操作才會出現在列表裡
    useEffect(() => {
        const onExternalUpdate = () => refresh();
        window.addEventListener(MIX_CABINET_UPDATED_EVENT, onExternalUpdate);
        return () => window.removeEventListener(MIX_CABINET_UPDATED_EVENT, onExternalUpdate);
    }, [refresh]);

    /**
     * 從酒材頁/大廳點「編輯」進來：那邊已經把自己的作品取回本地了，
     * 這裡負責切到酒櫃、切到它所在的 TAG，並直接開啟編輯頁（仍帶著雲端關聯）。
     */
    const openLocalEditor = useCallback((materialId: string) => {
        const material = getMixMaterial(materialId);
        if (!material) { showToast("沒找到這件材料。"); return; }
        refresh();
        setTab("cabinet");
        setCabinetKind(material.kind);
        setEditor({ kind: material.kind, initial: material });
    }, [refresh, showToast]);

    const cabinetFiltered = useMemo(
        () => cabinet.filter((m) => m.kind === cabinetKind),
        [cabinet, cabinetKind],
    );

    /** 吧檯每格已放的材料實體（一格可能疊了多件，按順序取全） */
    const slotMaterials = useMemo(() => {
        const map: Partial<Record<MixMaterialKind, MixMaterial[]>> = {};
        for (const kind of MIX_SLOT_ORDER) {
            const list: MixMaterial[] = [];
            for (const entry of mixSlotEntries(barSlots, kind)) {
                const found = getMixBuiltin(entry.materialId) ?? cabinet.find((m) => m.id === entry.materialId) ?? null;
                if (found && found.kind === kind) list.push(found);
            }
            if (list.length) map[kind] = list;
        }
        return map;
    }, [barSlots, cabinet]);

    /** 本杯小票裡勾了「記住」的項：變數條件的可選項就是這些 */
    const barVarNames = useMemo(() => {
        const names: string[] = [];
        for (const material of slotMaterials.ticket ?? []) {
            if (material.kind !== "ticket") continue;
            for (const item of material.vars ?? []) {
                const name = item.name.trim();
                if (name && !names.includes(name)) names.push(name);
            }
        }
        return names;
    }, [slotMaterials]);

    const handleWheelScroll = useCallback(() => {
        const el = wheelRef.current;
        if (!el) return;
        const center = el.scrollLeft + el.clientWidth / 2;
        let best = 0;
        let bestDist = Infinity;
        Array.from(el.children).forEach((child, i) => {
            const c = child as HTMLElement;
            const mid = c.offsetLeft + c.offsetWidth / 2;
            const dist = Math.abs(mid - center);
            if (dist < bestDist) { bestDist = dist; best = i; }
        });
        setWheelIndex(best);
    }, []);

    const handleBrew = () => {
        if (!mixSlotEntries(barSlots, "character").length) {
            showToast("先給第一槽挑一張角色卡。");
            return;
        }
        // 存回原杯模式：不彈起名，直接覆寫被裝載的那杯（imported 與署名原樣保留）
        if (barEditing) {
            saveMixRecipe({ ...barEditing, slots: { ...barSlots }, updatedAt: Date.now() });
            setBarSlots({});
            setBarEditing(null);
            refresh();
            setBarTab("mine");
            showToast(`「${barEditing.name}」的搭配已更新。`);
            return;
        }
        const character = slotMaterials.character?.[0];
        setRecipeName(character ? `${character.name}特調` : "我的特調");
        setNameSheetOpen(true);
    };

    const handleSaveRecipe = () => {
        const name = recipeName.trim();
        if (!name) {
            showToast("給這杯特調起個名字。");
            return;
        }
        const recipe: MixRecipe = {
            id: createMixId("mixrec"),
            name,
            slots: { ...barSlots },
            createdAt: Date.now(),
            updatedAt: Date.now(),
        };
        saveMixRecipe(recipe);
        setNameSheetOpen(false);
        setBarSlots({});
        refresh();
        setBarTab("mine");
        showToast(`「${name}」已入方案。`);
    };

    const handleStartRecipe = (recipe: MixRecipe) => {
        const characterId = mixSlotFirstId(recipe.slots, "character");
        const card = characterId ? getMixMaterial(characterId) : null;
        if (!card || card.kind !== "character") {
            showToast("這杯特調的角色卡已不在酒櫃裡。");
            return;
        }
        if (card.openings.length > 1) {
            setOpeningPicker(recipe);
            return;
        }
        startWithOpening(recipe, 0);
    };

    const startWithOpening = (recipe: MixRecipe, openingIndex: number) => {
        try {
            const session = startMixSession(recipe, { openingIndex });
            // 開局鉤子在後臺補一筆（初始化機括的儲存與記住的值），不擋跳轉
            void runMixSessionStart(session.id);
            setOpeningPicker(null);
            refresh();
            setPlaying(session.id);
        } catch (error) {
            showToast(error instanceof Error ? error.message : "開局失敗");
        }
    };

    const [sharing, setSharing] = useState(false);
    const importFileRef = useRef<HTMLInputElement | null>(null);
    const editorFileRef = useRef<HTMLInputElement | null>(null);
    // 換 key 強制重掛編輯器：表單各欄位只在掛載時按 initial 初始化一次
    const [editorSeq, setEditorSeq] = useState(0);

    /**
     * 編輯器裡的「上傳替換」：用檔案內容替掉表單，但身份與雲端關聯留在原件上——
     * id 不變，儲存後覆蓋同一條；已上架的那條也還認得它，點更新仍是覆蓋而不是另發。
     */
    const handleEditorReplace = async (file: File | undefined) => {
        if (!file || !editor) return;
        try {
            const isPng = file.type === "image/png" || /\.png$/i.test(file.name);
            const materials = isPng
                ? parseMixMaterialsFromPng(await file.arrayBuffer())
                : parseMixMaterialsFromJson(await file.text());
            // 一件都認不出時解析函式自己會拋錯，所以走到這裡 materials 一定非空
            const picked = materials.find((m) => m.kind === editor.kind);
            if (!picked) {
                const kinds = [...new Set(materials.map((m) => MIX_KIND_LABELS[m.kind]))];
                showToast(`這個檔案裡沒有${MIX_KIND_LABELS[editor.kind]}，只有${kinds.join("、")}。`);
                return;
            }
            const keep = editor.initial;
            const apply = () => {
                setEditor({
                    kind: editor.kind,
                    initial: keep
                        ? {
                            ...picked,
                            id: keep.id,
                            createdAt: keep.createdAt,
                            publishedId: keep.publishedId,
                            publishedAt: keep.publishedAt,
                            author: keep.author,
                            authorAvatar: keep.authorAvatar,
                        } as MixMaterial
                        : picked,
                });
                setEditorSeq((n) => n + 1);
                showToast(`表單已換成「${picked.name}」的內容，還沒儲存。`);
            };
            // 編輯器裡上傳的檔案帶信任模式：和酒櫃匯入同一道明示，別讓這條路繞過去
            if (picked.kind === "mechanism" && picked.trusted === true) {
                setConfirm({
                    title: "這個檔案是信任模式的機括",
                    body: <>「{picked.name}」的程式碼<b>會直接在對局頁面裡執行，不進沙盒</b>：能畫進正文、能聯網，也能讀寫這臺小手機上的資料。<br />只在你信任來源時載入。</>,
                    confirmText: "我知道，載入",
                    run: apply,
                });
                return;
            }
            apply();
        } catch (error) {
            showToast(error instanceof Error ? error.message : "讀取失敗");
        }
    };

    const handleImportFile = async (file: File | undefined) => {
        if (!file) return;
        try {
            const isPng = file.type === "image/png" || /\.png$/i.test(file.name);
            if (!isPng) {
                // 配方檔案（整杯打包）：配方與材料按他人作品落庫——搭配可換、內容不可改、不能釋出
                const pack = parseMixRecipeFile(await file.text());
                if (pack) {
                    const finishPack = () => {
                        showToast(importMixRecipePack(pack));
                        refresh();
                    };
                    // 整杯打包裡夾著信任模式的機括：和單件匯入一樣，入櫃前明示
                    const trustedInPack = mixTrustedMechanismNames(pack.materials);
                    if (trustedInPack.length) {
                        setConfirm({
                            title: "這杯配方里有信任模式的機括",
                            body: <>{trustedInPack.map((n) => `「${n}」`).join("、")}的程式碼<b>會直接在對局頁面裡執行，不進沙盒</b>：能畫進正文、能聯網，也能讀寫這臺小手機上的資料。<br />只在你信任來源時匯入。</>,
                            confirmText: "我知道，匯入",
                            run: finishPack,
                        });
                        return;
                    }
                    finishPack();
                    return;
                }
            }
            const materials = isPng
                ? parseMixMaterialsFromPng(await file.arrayBuffer())
                : parseMixMaterialsFromJson(await file.text());
            const finish = () => {
                materials.forEach(saveMixMaterial);
                refresh();
                showToast(materials.length > 1 ? `已匯入 ${materials.length} 件材料。` : `「${materials[0].name}」已入櫃。`);
            };
            // 檔案裡帶信任模式的機括：入櫃前明示（它不進沙盒，能碰本機資料）
            const trustedOnes = mixTrustedMechanismNames(materials);
            if (trustedOnes.length) {
                setConfirm({
                    title: "檔案裡有信任模式的機括",
                    body: <>{trustedOnes.map((n) => `「${n}」`).join("、")}的程式碼<b>會直接在對局頁面裡執行，不進沙盒</b>：能畫進正文、能聯網，也能讀寫這臺小手機上的資料。<br />只在你信任來源時匯入。</>,
                    confirmText: "我知道，匯入",
                    run: finish,
                });
                return;
            }
            finish();
        } catch (error) {
            showToast(error instanceof Error ? error.message : "匯入失敗");
        }
    };

    const handleShareMaterial = async (material: MixMaterial) => {
        if (sharing) return;
        setSharing(true);
        showStickyToast(`「${material.name}」上傳中…`);
        try {
            if (material.publishedId) {
                await updateHallMaterial(material.publishedId, material);
                markMixMaterialSynced(material.id, material.publishedId);
                refresh();
                showToast(`酒材頁上的「${material.name}」已更新。`);
            } else {
                const entry = await shareHallMaterial(material);
                // 記住線上身份，之後改了本地就能推更新，也不會重複釋出出一堆同名卡
                markMixMaterialSynced(material.id, entry.id);
                refresh();
                showToast(`「${material.name}」已分享到酒材頁。`);
            }
        } catch (error) {
            if (error instanceof MixHallGoneError) {
                clearMixMaterialPublished(material.id);
                refresh();
                showToast("它已經從酒材頁下架了，可以重新分享一次。");
            } else {
                showToast(error instanceof Error ? error.message : "分享失敗");
            }
        } finally {
            setSharing(false);
        }
    };

    /**
     * 配方分享計劃：配方線上只存"槽位引用"，材料各自以酒材頁條目為身份。
     * - 官方出廠件：人人本地都有，builtin 引用，不上架；
     * - 從酒材頁入櫃的別人材料（id 就是線上 id）：直接引用；
     * - 自己的材料：沒上架的要先上架（toPublish），改過沒同步的要先推更新（toSync）；
     * - 舊版"隨配方連料入櫃"的材料線上沒有條目，沒法引用（blockers）。
     */
    const planShareRecipe = (recipe: MixRecipe) => {
        // 保留「條目 ↔ 材料」的配對：分享出去時順序與生效條件都要跟著走
        const pairs = MIX_SLOT_ORDER
            .flatMap((k) => mixSlotEntries(recipe.slots, k)
                .map((entry) => {
                    const material = getMixBuiltin(entry.materialId) ?? cabinet.find((m) => m.id === entry.materialId) ?? null;
                    return material ? { entry, material } : null;
                }))
            .filter((pair): pair is { entry: MixSlotEntry; material: MixMaterial } => Boolean(pair));
        const materials = pairs.map((pair) => pair.material);
        const character = materials.find((m) => m.kind === "character");
        const own = materials.filter((m) => !isMixBuiltinId(m.id) && !m.imported);
        return {
            pairs,
            materials,
            character: character && character.kind === "character" ? character : null,
            toPublish: own.filter((m) => !m.publishedId),
            toSync: own.filter((m) => mixCloudState(m) === "dirty"),
            blockers: materials.filter((m) => m.imported && !m.id.startsWith("mxi_")),
        };
    };

    const handleShareRecipe = async (recipe: MixRecipe) => {
        if (sharing) return;
        const plan = planShareRecipe(recipe);
        if (!plan.character) {
            showToast("這杯特調缺角色卡，沒法分享。");
            return;
        }
        setSharing(true);
        showStickyToast(`「${recipe.name}」上傳中…`);
        try {
            // 第一步：把自己的材料推上雲端——沒上架的上架，改過的同步（雲端丟失就重新上架）
            for (const material of plan.materials) {
                if (isMixBuiltinId(material.id) || material.imported) continue;
                if (!material.publishedId || mixCloudState(material) === "dirty") {
                    showStickyToast(`「${material.name}」上傳中…`);
                }
                if (!material.publishedId) {
                    const entry = await shareHallMaterial(material);
                    markMixMaterialSynced(material.id, entry.id);
                } else if (mixCloudState(material) === "dirty") {
                    try {
                        await updateHallMaterial(material.publishedId, material);
                        markMixMaterialSynced(material.id, material.publishedId);
                    } catch (error) {
                        if (!(error instanceof MixHallGoneError)) throw error;
                        const entry = await shareHallMaterial(material);
                        markMixMaterialSynced(material.id, entry.id);
                    }
                }
            }
            // 第二步：拿到最新的 publishedId 對映，拼出引用陣列
            const fresh = loadMixCabinet();
            // 順序 = pairs 的順序（按槽位、格內自上而下），生效條件隨件帶上
            const parts = plan.pairs.map(({ entry, material }) => {
                const when = entry.when;
                const base = isMixBuiltinId(material.id)
                    ? { id: material.id, kind: material.kind, name: material.name, builtin: true as const }
                    : material.imported
                        ? { id: material.id, kind: material.kind, name: material.name }
                        : { id: fresh.find((m) => m.id === material.id)?.publishedId ?? material.publishedId ?? material.id, kind: material.kind, name: material.name };
                return when ? { ...base, when } : base;
            });
            showStickyToast(`「${recipe.name}」配方上傳中…`);
            const character = plan.character;
            const input = {
                name: recipe.name,
                cover: character.cover ?? "",
                charName: character.charName,
                partNames: plan.materials.filter((m) => m.kind !== "character").map((m) => m.name).slice(0, 8),
                parts,
            };
            if (recipe.publishedId) {
                await updateHallRecipe(recipe.publishedId, input);
                markMixRecipeSynced(recipe.id, recipe.publishedId);
                refresh();
                showToast(`配方頁上的「${recipe.name}」已更新，材料已同步。`);
            } else {
                const entry = await shareHallRecipe(input);
                markMixRecipeSynced(recipe.id, entry.id);
                refresh();
                showToast(`「${recipe.name}」已分享到配方頁。`);
            }
        } catch (error) {
            if (error instanceof MixHallGoneError) {
                clearMixRecipePublished(recipe.id);
                refresh();
                showToast("它已經從配方頁下架了，可以重新分享一次。");
            } else {
                refresh(); // 材料可能已部分上架成功，把徽章刷出來
                showToast(error instanceof Error ? error.message : "分享失敗");
            }
        } finally {
            setSharing(false);
        }
    };

    const handleDeleteMaterial = (material: MixMaterial) => {
        if (!deleteMixMaterial(material.id)) {
            showToast("官方出廠件不能刪除。");
            return;
        }
        setDetail(null);
        refresh();
        showToast(`「${material.name}」已移出酒櫃。`);
    };

    // ── 對局畫面全屏接管 ──
    const games = [...new Set([...(playing ? [playing] : []), ...busySessions])].map((id) => (
        <div key={id} className="mixology-app" style={id === playing ? undefined : { display: "none" }}>
            <MixologyGame
                sessionId={id}
                onBack={() => { setPlaying(null); refresh(); }}
                onToast={showToast}
                onBusyChange={handleGameBusy}
            />
            {confirm && id === playing ? (
                <MixConfirm
                    title={confirm.title}
                    body={confirm.body}
                    confirmText={confirm.confirmText}
                    tone={confirm.tone}
                    onConfirm={() => { const run = confirm.run; setConfirm(null); run(); }}
                    onCancel={() => setConfirm(null)}
                />
            ) : null}

            {toast && id === playing ? <div className="mix-toast">{toast}</div> : null}
        </div>
    ));
    // 後面的 null 要留著：跟下面那個 return 的位置對齊，切換時正在寫的對局才不會被重建
    if (playing) return <>{games}{null}</>;

    const ingredients = MIX_SLOT_ORDER.flatMap(kind => slotMaterials[kind] ?? []);
    const openingCardId = openingPicker ? mixSlotFirstId(openingPicker.slots, "character") : undefined;
    const openingCard = openingCardId ? getMixMaterial(openingCardId) : null;

    // 酒櫃詳情裡的評論區：自己釋出過的（publishedId）或從酒材頁整件入櫃的
    // （imported 且 id 就是線上 id，字首 mxi_）能對上線上條目；隨配方連料入櫃的
    // 材料 id 是作者本地 id，線上沒有對應條目，不顯示評論區。
    const detailHallId = detail
        ? detail.publishedId ?? (detail.imported && detail.id.startsWith("mxi_") ? detail.id : null)
        : null;

    return (
        <>
        {games}
        <div className="mixology-app">
            <div className="mix-header">
                <button type="button" className="mix-icon-btn" onClick={onClose} aria-label="返回"><ChevronLeft size={20} /></button>
                <div className="mix-header-title">獨家<em>特調</em><small className="mix-header-desc">{APP_PLAIN_DESCRIPTIONS.mixology}</small></div>
                {tab === "cabinet" ? (
                    <>
                        <button
                            type="button"
                            className="mix-profile-chip"
                            onClick={() => {
                                setProfileName(profile.name ?? "");
                                setProfileAvatar(profile.avatar ?? "");
                                setProfileOpen(true);
                            }}
                            title="創作者資料：發布到酒材/配方頁時的署名與頭像"
                        >
                            <AuthorAvatar name={profile.name || "我"} avatar={profile.avatar} size={32} />
                            <span className="mix-profile-name">{profile.name || "起個筆名"}</span>
                            <Pencil size={12} />
                        </button>
                        <button type="button" className="mix-icon-btn" onClick={() => setConnectorsOpen(true)} aria-label="聯結器" title="聯結器：給機括用的外部介面"><Plug size={17} /></button>
                        <button type="button" className="mix-icon-btn" onClick={() => importFileRef.current?.click()} aria-label="匯入材料" title="從檔案匯入"><Upload size={17} /></button>
                    </>
                ) : null}
                {tab === "menu" || tab === "hall" ? (
                    <>
                        <div className="mix-scope-toggle" role="tablist" aria-label="範圍切換">
                            <button type="button" data-active={hallScope === "all" ? "true" : undefined} onClick={() => setHallScope("all")}>大廳</button>
                            <button type="button" data-active={hallScope === "mine" ? "true" : undefined} onClick={() => setHallScope("mine")}>我的發布</button>
                        </div>
                        <button
                            type="button"
                            className="mix-icon-btn"
                            onClick={() => setHallReload((n) => n + 1)}
                            disabled={hallLoading}
                            aria-label="重新整理"
                            title="重新整理"
                        >
                            <RefreshCw size={17} className={hallLoading ? "mix-spin" : undefined} />
                        </button>
                    </>
                ) : null}
            </div>

            {/* TAG 行在滾動容器之外：真固定，橡皮筋回彈只作用下面的內容區 */}
            {tab === "menu" || tab === "cabinet" ? (
                <div className="mix-topbar">
                    <div className="mix-chip-row">
                        {MIX_SLOT_ORDER.map((kind) => {
                            const active = (tab === "menu" ? hallKind : cabinetKind) === kind;
                            return (
                                <button
                                    type="button"
                                    className="mix-chip"
                                    data-two-line="true"
                                    data-active={active ? "true" : undefined}
                                    onClick={() => (tab === "menu" ? setHallKind(kind) : setCabinetKind(kind))}
                                    key={kind}
                                >
                                    <span>{MIX_KIND_LABELS[kind]}</span>
                                    <small>{MIX_KIND_SECTION_LABELS[kind]}</small>
                                </button>
                            );
                        })}
                    </div>
                </div>
            ) : null}

            <div className="mix-body" data-fill={tab === "bar" && barTab === "create" ? "true" : undefined}>
                {tab === "menu" ? (
                    <MixologyHall mode="menu" kind={hallKind} scope={hallScope} onToast={showToast} onImported={refresh} reloadToken={hallReload} onLoadingChange={setHallLoading} onEditLocal={openLocalEditor} />
                ) : null}

                {tab === "hall" ? (
                    <MixologyHall mode="hall" scope={hallScope} onToast={showToast} onImported={refresh} reloadToken={hallReload} onLoadingChange={setHallLoading} onEditLocal={openLocalEditor} />
                ) : null}

                {tab === "bar" ? (
                    <>
                        <div className="mix-subtabs">
                            <button type="button" aria-pressed={barTab === "create"} data-active={barTab === "create" ? "true" : undefined} onClick={() => setBarTab("create")}>建立配方</button>
                            <button type="button" aria-pressed={barTab === "mine"} data-active={barTab === "mine" ? "true" : undefined} onClick={() => setBarTab("mine")}>
                                我的配方{recipes.length ? ` · ${recipes.length}` : ""}
                            </button>
                        </div>
                    {barTab === "create" ? (
                    <div className="mix-bar-stage" data-centered="true">
                        {barEditing ? (
                            <div className="mix-bar-hint" style={{ color: "var(--mix-gold)" }}>
                                正在改「{barEditing.name}」的搭配，存杯將存回這杯 ·{" "}
                                <span style={{ textDecoration: "underline", cursor: "pointer" }} onClick={() => { setBarEditing(null); setBarSlots({}); }}>放棄</span>
                            </div>
                        ) : null}
                        <section className="mix-order" aria-label="本杯配方">
                            <svg viewBox="0 0 108 122" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
                                <ellipse cx="54" cy="110" rx="38" ry="6" fill="currentColor" opacity=".1" stroke="none" />
                                <path d="M54 73v30l-21 6h42l-21-6M11 26h86L54 75Z" />
                                <path d="M18 29h72L54 70Z" fill="currentColor" stroke="none" opacity=".08" />
                                {ingredients.length > 0 && <>
                                    <path d="M25 37q15-4 29 1t28-1L54 69Z" fill="var(--mix-violet)" stroke="none" opacity=".75" />
                                    <path d="M31 44q14-2 23 3t20-1L54 69Z" fill="currentColor" stroke="none" opacity=".4" />
                                    <path d="m39 36 10 11m-5-5 7 8" stroke="var(--ui-light)" strokeLinecap="round" />
                                    <circle cx="77" cy="26" r="14" fill="var(--mix-panel)" stroke="var(--mix-gold)" />
                                    <path d="M65 26h24m-12-12v24m-8-20 16 16m0-16L69 34" stroke="var(--mix-gold)" />
                                    <path d="M36 29 24 8H13" strokeLinecap="round" />
                                </>}
                            </svg>
                            <div>
                                <div className="mix-order-label">本杯配方 · {ingredients.length} 件材料</div>
                                <h2>{barEditing?.name || slotMaterials.character?.[0]?.name || "挑選角色卡"}</h2>
                                <strong>{slotMaterials.character?.length ? "可以調配" : "尚缺必選材料"}</strong>
                            </div>
                            {ingredients.length > 0 && (
                                <div className="mix-order-items">
                                    {MIX_SLOT_ORDER.map(kind => slotMaterials[kind]?.length ? (
                                        <button type="button" key={kind} onClick={() => setSlotEditor(kind)}>
                                            <KindGlyph kind={kind} size={15} />
                                            <span>{MIX_KIND_LABELS[kind]}</span>
                                            <b>{slotMaterials[kind]?.map(item => item.name).join(" + ")}</b>
                                            <ChevronLeft size={15} />
                                        </button>
                                    ) : null)}
                                </div>
                            )}
                        </section>
                        <div className="mix-bar-hint">左右滑動切換槽位 · 點選槽位選材料 · 一格可以疊多件</div>
                        <div className="mix-wheel" ref={wheelRef} onScroll={handleWheelScroll}>
                            {MIX_SLOT_ORDER.map((kind) => {
                                const stack = slotMaterials[kind] ?? [];
                                const chosen = stack[0];
                                const extra = stack.length - 1;
                                return (
                                    <div
                                        className="mix-slot"
                                        role="button"
                                        tabIndex={0}
                                        onKeyDown={event => {
                                            if (event.key === "Enter" || event.key === " ") {
                                                event.preventDefault();
                                                event.currentTarget.click();
                                            }
                                        }}
                                        data-filled={chosen ? "true" : undefined}
                                        key={kind}
                                        // 空格子直接進選料（少點一下）；已有料的進這一格的編輯，能疊、能排序、能設條件
                                        onClick={() => (chosen ? setSlotEditor(kind) : setSlotPicker(kind))}
                                    >
                                        <div className="mix-slot-kind">
                                            <b>{MIX_KIND_LABELS[kind]}</b>
                                            {kind === "character"
                                                ? <i className="mix-slot-required">必選</i>
                                                : <i>可留空</i>}
                                        </div>
                                        <div className="mix-slot-body">
                                            {chosen ? (
                                                <>
                                                    {chosen.kind === "character" && chosen.cover ? (
                                                        // eslint-disable-next-line @next/next/no-img-element
                                                        <img className="mix-slot-cover" src={chosen.cover} alt={chosen.name} />
                                                    ) : (
                                                        <div className="mix-slot-glyph"><KindGlyph kind={kind} size={34} /></div>
                                                    )}
                                                    <div className="mix-slot-name">{chosen.name}{extra > 0 ? ` +${extra}` : ""}</div>
                                                    {stack.length > 1 ? (
                                                        <div className="mix-slot-stack">
                                                            {mixSlotEntries(barSlots, kind).map((entry, i) => {
                                                                const mat = stack[i];
                                                                if (!mat) return null;
                                                                return (
                                                                    <span className="mix-slot-stack-item" key={`${entry.materialId}-${i}`}>
                                                                        {mat.name}
                                                                        <i>{describeMixCondition(entry.when)}</i>
                                                                    </span>
                                                                );
                                                            })}
                                                        </div>
                                                    ) : chosen.hook ? (
                                                        <div className="mix-slot-hook">{chosen.hook}</div>
                                                    ) : null}
                                                    {stack.length === 1 && mixSlotEntries(barSlots, kind)[0]?.when ? (
                                                        <div className="mix-slot-when">{describeMixCondition(mixSlotEntries(barSlots, kind)[0].when)}</div>
                                                    ) : null}
                                                </>
                                            ) : (
                                                <>
                                                    <div className="mix-slot-plus"><Plus size={26} /></div>
                                                    <div className="mix-slot-empty-text">從酒櫃裡挑一件{MIX_KIND_LABELS[kind]}</div>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                        <div className="mix-wheel-dots">
                            {MIX_SLOT_ORDER.map((kind, i) => (
                                <span className="mix-wheel-dot" data-active={i === wheelIndex ? "true" : undefined} key={kind} />
                            ))}
                        </div>
                        <button type="button" className="mix-brew-btn" onClick={handleBrew} disabled={!mixSlotEntries(barSlots, "character").length}>
                            <Martini size={17} />調 配
                        </button>
                    </div>
                    ) : recipes.length === 0 ? (
                            <div className="mix-empty" style={{ paddingTop: 70 }}>
                                <Wine size={32} strokeWidth={1.4} />
                                還沒有儲存過特調——
                                <br />
                                去「建立配方」配齊材料，按下「調配」。
                            </div>
                        ) : (
                            recipes.map((recipe) => {
                                const recipeCardId = mixSlotFirstId(recipe.slots, "character");
                                const card = recipeCardId ? cabinet.find((m) => m.id === recipeCardId) : null;
                                const parts = MIX_SLOT_ORDER
                                    .filter((k) => k !== "character")
                                    .flatMap((k) => mixSlotEntries(recipe.slots, k)
                                        .map((entry) => (getMixBuiltin(entry.materialId) ?? cabinet.find((m) => m.id === entry.materialId))?.name))
                                    .filter(Boolean);
                                // 配方的雲端徽章：自己改過搭配、或任一自有材料沒上架/沒同步，都算"有未上架修改"
                                const cloudBadge = (() => {
                                    if (recipe.imported || !recipe.publishedId) return null;
                                    const partsDirty = MIX_SLOT_ORDER.some((k) => mixSlotEntries(recipe.slots, k).some((entry) => {
                                        if (isMixBuiltinId(entry.materialId)) return false;
                                        const m = cabinet.find((x) => x.id === entry.materialId);
                                        return Boolean(m) && !m!.imported && mixCloudState(m!) !== "synced";
                                    }));
                                    return mixCloudState(recipe) === "dirty" || partsDirty ? "有未上架修改" : "已上架";
                                })();
                                return (
                                    <div className="mix-recipe-card mix-saved" key={recipe.id}>
                                        {card?.cover ? <div className="mix-recipe-bg" style={{ backgroundImage: `url(${card.cover})` }} /> : null}
                                        <div className="mix-recipe-main">
                                            <small>{parts.length + (card ? 1 : 0)} 件材料</small>
                                            <div className="mix-recipe-name">
                                                {recipe.name}
                                                {cloudBadge ? <span className="mix-cloud-badge" data-dirty={cloudBadge === "已上架" ? undefined : "true"}>{cloudBadge}</span> : null}
                                            </div>
                                            <div className="mix-recipe-parts">
                                                {card ? card.name : "（角色卡缺失）"}
                                                {parts.length ? ` · ${parts.join(" · ")}` : " · 素杯"}
                                            </div>
                                        </div>
                                        <div className="mix-recipe-actions">
                                            <button
                                                type="button"
                                                className="mix-round-btn"
                                                data-tone="gold"
                                                onClick={() => handleStartRecipe(recipe)}
                                                aria-label="開始對局"
                                                title="開始"
                                            >
                                                <Play size={17} fill="currentColor" />
                                            </button>
                                            <button
                                                type="button"
                                                className="mix-round-btn"
                                                onClick={() => setRecipeMenu(recipe)}
                                                aria-label="更多操作"
                                                title="更多"
                                            >
                                                <MoreHorizontal size={18} />
                                            </button>
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </>
                ) : null}

                {tab === "cabinet" ? (
                    <>
                        {cabinetFiltered.length === 0 ? (
                            <div className="mix-empty">
                                <Archive size={32} strokeWidth={1.4} />
                                這一格還空著——
                                <br />
                                點右下角 ＋ 自建一件{MIX_KIND_LABELS[cabinetKind]}。
                            </div>
                        ) : (
                            <div className={mixKindHasCover(cabinetKind) ? "mix-waterfall" : "mix-mat-list"}>
                                {cabinetFiltered.map((material) => (
                                    <MatCard
                                        kind={material.kind}
                                        name={material.name}
                                        hook={material.hook}
                                        tags={material.tags}
                                        cover={material.kind === "character" ? material.cover : undefined}
                                        preview={mixMatHasAutoCover(material) ? <MixMatAutoCover material={material} /> : undefined}
                                        badge={isMixBuiltinId(material.id)
                                            ? "官方"
                                            : material.imported || mixCloudState(material) === "local"
                                                ? undefined
                                                : mixCloudState(material) === "dirty" ? "有未上架修改" : "已上架"}
                                        author={!isMixBuiltinId(material.id) ? material.author : undefined}
                                        onClick={() => setDetail(material)}
                                        key={material.id}
                                    />
                                ))}
                            </div>
                        )}
                    </>
                ) : null}

                {tab === "games" ? (
                    <>
                        <div className="mix-section-title" style={{ marginTop: 14 }}>酒局<small>{sessions.length ? `${sessions.length} 場` : ""}</small></div>
                        {sessions.length === 0 ? (
                            <div className="mix-empty">
                                <Martini size={32} strokeWidth={1.4} />
                                還沒開過局——
                                <br />
                                去吧檯調一杯，按「開始」。
                            </div>
                        ) : (
                            sessions.map((session) => {
                                const sessionCardId = mixSlotFirstId(session.recipe.slots, "character");
                                const card = sessionCardId ? cabinet.find((m) => m.id === sessionCardId) : null;
                                return (
                                    <div className="mix-session-row" key={session.id} onClick={() => setPlaying(session.id)}>
                                        {card?.cover ? (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img className="mix-session-ava" src={card.cover} alt={session.charName} />
                                        ) : (
                                            <div className="mix-session-ava-fallback">{session.charName.slice(0, 1)}</div>
                                        )}
                                        <div className="mix-session-info">
                                            <div className="mix-session-name">{session.charName} · {session.recipe.name}</div>
                                            <div className="mix-session-sub">{mixRoundCount(session.turns)} 輪 · {formatMixTime(session.updatedAt)}</div>
                                        </div>
                                        <button
                                            type="button"
                                            className="mix-icon-btn"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setConfirm({
                                                    title: "刪除這場酒局？",
                                                    body: <>「{session.charName} · {session.recipe.name}」的 {mixRoundCount(session.turns)} 輪對話會一起消失，無法找回。</>,
                                                    confirmText: "刪除",
                                                    tone: "danger",
                                                    run: () => { deleteMixSession(session.id); refresh(); },
                                                });
                                            }}
                                            aria-label="刪除對局"
                                        >
                                            <Trash2 size={16} />
                                        </button>
                                    </div>
                                );
                            })
                        )}
                    </>
                ) : null}
            </div>

            {/* 懸浮建立按鈕：必須在滾動容器之外，否則列表滾動後按鈕會跟著內容座標漂移 */}
            {tab === "cabinet" ? (
                <button
                    type="button"
                    className="mix-fab"
                    onClick={() => setEditor({ kind: cabinetKind })}
                    aria-label={`自建一件${MIX_KIND_LABELS[cabinetKind]}`}
                    title={`自建一件${MIX_KIND_LABELS[cabinetKind]}`}
                >
                    <Plus size={24} />
                </button>
            ) : null}

            <div className="mix-nav">
                <button type="button" className="mix-nav-btn" data-active={tab === "menu" ? "true" : undefined} onClick={() => setTab("menu")}>
                    <Wine size={19} strokeWidth={1.8} />酒材
                </button>
                <button type="button" className="mix-nav-btn" data-active={tab === "hall" ? "true" : undefined} onClick={() => setTab("hall")}>
                    <Users size={19} strokeWidth={1.8} />配方
                </button>
                <button type="button" className="mix-nav-btn" data-active={tab === "bar" ? "true" : undefined} onClick={() => setTab("bar")}>
                    <Martini size={19} strokeWidth={1.8} />吧檯
                </button>
                <button type="button" className="mix-nav-btn" data-active={tab === "cabinet" ? "true" : undefined} onClick={() => setTab("cabinet")}>
                    <Archive size={19} strokeWidth={1.8} />酒櫃
                </button>
                <button type="button" className="mix-nav-btn" data-active={tab === "games" ? "true" : undefined} onClick={() => setTab("games")}>
                    <GlassWater size={19} strokeWidth={1.8} />對局
                </button>
            </div>

            {/* 材料詳情 */}
            {detail ? (
                <div className="mix-sheet-mask" onClick={() => setDetail(null)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        {detail.kind === "character" && detail.cover ? (
                            <div className="mix-sheet-backdrop" style={{ backgroundImage: `url(${detail.cover})` }} />
                        ) : null}
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">
                                {detail.name}
                                {isMixBuiltinId(detail.id) ? <span className="mix-mat-badge" style={{ marginLeft: 6 }}>官方</span> : null}
                                {!isMixBuiltinId(detail.id) && !detail.imported && mixCloudState(detail) !== "local" ? (
                                    <span className="mix-cloud-badge" data-dirty={mixCloudState(detail) === "dirty" ? "true" : undefined}>
                                        {mixCloudState(detail) === "dirty" ? "有未上架修改" : "已上架"}
                                    </span>
                                ) : null}
                            </div>
                            {!detail.imported ? (
                                <button
                                    type="button"
                                    className="mix-icon-btn"
                                    onClick={() => {
                                        // 複製＝斷開雲端關聯的新件：基於原件繼續改，不影響已上架的版本
                                        const { publishedId: _p, publishedAt: _a, imported: _i, ...rest } = detail;
                                        const now = Date.now();
                                        const dup = { ...rest, id: createMixId("mixmat"), name: `${detail.name} 副本`, createdAt: now, updatedAt: now } as MixMaterial;
                                        saveMixMaterial(dup);
                                        setDetail(null);
                                        refresh();
                                        showToast(`已複製為「${dup.name}」，不關聯雲端。`);
                                    }}
                                    aria-label="複製一份（不關聯雲端）"
                                    title="複製一份（不關聯雲端）"
                                >
                                    <Copy size={16} />
                                </button>
                            ) : null}
                            {/* 匯入的別人的作品（全部種類）：不能匯出、不能編輯、不能二次釋出——只能刪除或入櫃再取。
                                與應用市場同規矩；正文封存僅角色卡（isSealedMaterial），但操作限制對所有匯入件生效 */}
                            {!detail.imported ? (
                                <>
                                    <button
                                        type="button"
                                        className="mix-icon-btn"
                                        onClick={() => { void exportMixMaterial(detail).catch((err) => showToast(err instanceof Error ? err.message : "匯出失敗")); }}
                                        aria-label="匯出 JSON"
                                        title="匯出 JSON"
                                    >
                                        <Download size={16} />
                                    </button>
                                    <button
                                        type="button"
                                        className="mix-icon-btn"
                                        onClick={() => { void exportMixMaterialPng(detail).catch((err) => showToast(err instanceof Error ? err.message : "匯出失敗")); }}
                                        aria-label="匯出 PNG 卡"
                                        title="匯出 PNG 卡（圖即是卡）"
                                    >
                                        <ImageDown size={16} />
                                    </button>
                                </>
                            ) : null}
                            {/* 官方件不可改：想改就複製一份自建的——進酒櫃、直接開啟編輯器 */}
                            {isMixBuiltinId(detail.id) ? (
                                <button
                                    type="button"
                                    className="mix-icon-btn"
                                    onClick={() => {
                                        const now = Date.now();
                                        const copy = {
                                            ...detail,
                                            id: createMixId("mixmat"),
                                            name: `${detail.name.replace(/^官方\s*·\s*/, "")} 副本`,
                                            author: undefined,
                                            tags: (detail.tags ?? []).filter((t) => t !== "官方"),
                                            publishedId: undefined,
                                            publishedAt: undefined,
                                            imported: undefined,
                                            createdAt: now,
                                            updatedAt: now,
                                        } as MixMaterial;
                                        saveMixMaterial(copy);
                                        refresh();
                                        setDetail(null);
                                        setEditor({ kind: copy.kind, initial: copy });
                                        showToast(`已複製為自建材料「${copy.name}」，可以隨意改了。`);
                                    }}
                                    aria-label="複製為自建"
                                    title="複製為自建：得到一份可編輯的副本"
                                >
                                    <Copy size={16} />
                                </button>
                            ) : null}
                            {!isMixBuiltinId(detail.id) && !detail.imported ? (
                                <>
                                    <button
                                        type="button"
                                        className="mix-icon-btn"
                                        onClick={() => setConfirm(detail.publishedId ? {
                                            title: "更新酒材頁上的版本？",
                                            body: <>會把「{detail.name}」在酒材頁上的內容替換成現在這一份。<br />點贊、入櫃數與評論都會保留。</>,
                                            confirmText: "更新",
                                            run: () => { const t = detail; setDetail(null); void handleShareMaterial(t); },
                                        } : {
                                            title: mixKindRunsActiveCode(detail.kind) ? "把這件機括髮出去？" : "分享到酒材頁？",
                                            body: mixKindRunsActiveCode(detail.kind) ? (
                                                <>「{detail.name}」將出現在酒材頁上，別人下載後<b>它的程式碼會在對方的對局裡按輪執行</b>——能改寫對方發出去的話、改寫看到的正文、以對方的身份發言。<br />請確認這份程式碼是你自己寫的、你清楚它做了什麼。</>
                                            ) : (
                                                <>「{detail.name}」將出現在酒材頁上，<b>其他人能看到它的完整內容</b>，也能加進自己的酒櫃。<br />不想公開就先別發。</>
                                            ),
                                            confirmText: "分享",
                                            run: () => { const t = detail; setDetail(null); void handleShareMaterial(t); },
                                        })}
                                        disabled={sharing}
                                        aria-label={detail.publishedId ? "更新酒材頁上的版本" : "分享到酒材頁"}
                                        title={detail.publishedId ? "更新酒材頁上的版本" : "分享到酒材頁"}
                                    >
                                        {detail.publishedId ? <RefreshCw size={16} /> : <Share2 size={16} />}
                                    </button>
                                    <button type="button" className="mix-icon-btn" onClick={() => { setEditor({ kind: detail.kind, initial: detail }); setDetail(null); }} aria-label="編輯"><Pencil size={16} /></button>
                                </>
                            ) : null}
                            {!isMixBuiltinId(detail.id) ? (
                                <button
                                    type="button"
                                    className="mix-icon-btn"
                                    onClick={() => setConfirm({
                                        title: "刪除這件材料？",
                                        body: <>
                                            「{detail.name}」將從酒櫃裡移除，用到它的特調會缺一味。
                                            <br />
                                            {detail.imported ? "之後可以再去酒材頁入櫃一次。" : "這一步不能撤銷，只刪本地，已上架的版本不受影響。"}
                                        </>,
                                        confirmText: "刪除",
                                        tone: "danger",
                                        run: () => handleDeleteMaterial(detail),
                                    })}
                                    aria-label="刪除"
                                >
                                    <Trash2 size={16} />
                                </button>
                            ) : null}
                            <button type="button" className="mix-icon-btn" onClick={() => setDetail(null)} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <div className="mix-author-row" style={{ marginTop: 2 }}>
                                {detail.imported ? (
                                    <>
                                        <AuthorAvatar name={detail.author || "匿名調酒師"} avatar={detail.authorAvatar} />
                                        <span className="mix-author-name">@{detail.author || "匿名調酒師"}</span>
                                    </>
                                ) : (
                                    <>
                                        <AuthorAvatar name={profile.name || "我"} avatar={profile.avatar} />
                                        <span className="mix-author-name">{profile.name || "我"}</span>
                                        <span className="mix-mat-stats">發布時以創作者資料為準</span>
                                    </>
                                )}
                            </div>
                            <MixTagList tags={detail.tags} />
                            {/* 與酒材頁同一套展示：角色卡點開看門面（畫布/一句話介紹），設定正文進「編輯」看 */}
                            {detail.kind === "character" ? (
                                <SealedNote hook={detail.hook} canvas={(detail as MixCharacterCard).canvas} charName={(detail as MixCharacterCard).charName} />
                            ) : (
                                <MaterialDetail material={detail} />
                            )}
                            {detailHallId ? (
                                <CommentThread
                                    type="material"
                                    targetId={detailHallId}
                                    myId={myId}
                                    onToast={showToast}
                                    onCountChange={() => { /* 酒櫃不落地線上評論數 */ }}
                                    requestConfirm={setConfirm}
                                />
                            ) : null}
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 創作者資料編輯 */}
            {connectorsOpen ? <MixConnectorSheet onClose={() => setConnectorsOpen(false)} onToast={showToast} /> : null}
            {profileOpen ? (
                <div className="mix-sheet-mask" onClick={() => setProfileOpen(false)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">創作者資料</div>
                            <button type="button" className="mix-icon-btn" onClick={() => setProfileOpen(false)} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <div className="mix-struct-note" style={{ marginTop: 4 }}>
                                發布或更新到酒材頁/配方頁時，條目會展示這裡的頭像和筆名。筆名留空則用帳號暱稱。
                            </div>
                            <label className="mix-form-label">頭像</label>
                            <div className="mix-cover-picker">
                                <AuthorAvatar name={profileName || profile.name || "我"} avatar={profileAvatar} size={88} />
                                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                    <button type="button" className="mix-pill-btn" onClick={() => avatarFileRef.current?.click()}>選擇圖片</button>
                                    {profileAvatar ? (
                                        <button type="button" className="mix-pill-btn" data-tone="ghost" onClick={() => setProfileAvatar("")}>移除</button>
                                    ) : null}
                                </div>
                                <input
                                    ref={avatarFileRef}
                                    type="file"
                                    accept="image/*"
                                    style={{ display: "none" }}
                                    onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        e.target.value = "";
                                        if (!file) return;
                                        void readAvatarFile(file)
                                            .then(setProfileAvatar)
                                            .catch(() => showToast("頭像讀取失敗，換一張試試。"));
                                    }}
                                />
                            </div>
                            <label className="mix-form-label">筆名</label>
                            <input
                                className="mix-input"
                                value={profileName}
                                onChange={(e) => setProfileName(e.target.value)}
                                placeholder="發布時的署名，留空用帳號暱稱"
                                maxLength={24}
                            />
                            <div className="mix-form-footer">
                                <button type="button" className="mix-ghost-btn" onClick={() => setProfileOpen(false)}>取消</button>
                                <button
                                    type="button"
                                    className="mix-brew-btn"
                                    onClick={() => {
                                        const next: MixProfile = { name: profileName.trim() || undefined, avatar: profileAvatar || undefined };
                                        saveMixProfile(next);
                                        setProfile(next);
                                        setProfileOpen(false);
                                        showToast("創作者資料已儲存，之後的發布/更新都用它。");
                                    }}
                                >
                                    儲存
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 編輯器 */}
            {editor ? (
                <div className="mix-sheet-mask">
                    <div className="mix-sheet" style={{ maxHeight: "92%" }}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">{editor.initial ? "編輯" : "自建"}{MIX_KIND_LABELS[editor.kind]}</div>
                            {/* 上傳替換：改現成的件時先問一聲，表單裡已經有內容了 */}
                            <button
                                type="button"
                                className="mix-icon-btn"
                                onClick={() => {
                                    if (!editor.initial) { editorFileRef.current?.click(); return; }
                                    setConfirm({
                                        title: "用檔案替換表單內容？",
                                        body: <>會把「{editor.initial.name}」現在填的內容整份換成檔案裡的那一份（JSON 或 PNG 卡都行）。<br />換完還沒儲存，看一眼不對可以直接關掉不存。<br />已上架的關聯不會丟，儲存後點更新仍是覆蓋同一條。</>,
                                        confirmText: "選擇檔案",
                                        run: () => editorFileRef.current?.click(),
                                    });
                                }}
                                aria-label="上傳替換"
                                title="上傳檔案替換表單內容（JSON / PNG 卡）"
                            >
                                <Upload size={17} />
                            </button>
                            <button type="button" className="mix-icon-btn" onClick={() => setEditor(null)} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <MixMaterialEditor
                                key={`${editor.kind}-${editorSeq}`}
                                kind={editor.kind}
                                initial={editor.initial}
                                onSave={(material) => {
                                    // 編輯器不經手釋出記賬欄位，儲存時從原件帶回來，別把雲端關聯弄丟；
                                    // updatedAt 會被重打，所以儲存後自然進入"有未上架修改"態
                                    saveMixMaterial(editor.initial?.publishedId
                                        ? { ...material, publishedId: editor.initial.publishedId, publishedAt: editor.initial.publishedAt }
                                        : material);
                                    // 機括改完，正在跑的沙盒裡還是老程式碼——收掉，下次呼叫重建
                                    if (material.kind === "mechanism") disposeMixSandboxesForMaterial(material.id);
                                    setEditor(null);
                                    refresh();
                                    showToast(`「${material.name}」已入櫃。`);
                                }}
                                onCancel={() => setEditor(null)}
                            />
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 吧檯選材 */}
            {slotEditor ? (
                <MixSlotEditor
                    kind={slotEditor}
                    entries={mixSlotEntries(barSlots, slotEditor)}
                    resolve={(id) => getMixBuiltin(id) ?? cabinet.find((m) => m.id === id) ?? null}
                    varNames={barVarNames}
                    onChange={(next) => setBarSlots((prev) => {
                        const merged = { ...prev };
                        if (next.length) merged[slotEditor] = next;
                        else delete merged[slotEditor];
                        return merged;
                    })}
                    onPickMore={() => setSlotPicker(slotEditor)}
                    onClose={() => setSlotEditor(null)}
                />
            ) : null}

            {slotPicker ? (
                <div className="mix-sheet-mask" onClick={() => setSlotPicker(null)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">挑一件{MIX_KIND_LABELS[slotPicker]}</div>
                            {slotPicker !== "character" && mixSlotEntries(barSlots, slotPicker).length ? (
                                <button
                                    type="button"
                                    className="mix-pill-btn"
                                    data-tone="ghost"
                                    onClick={() => {
                                        setBarSlots((prev) => {
                                            const next = { ...prev };
                                            delete next[slotPicker];
                                            return next;
                                        });
                                        setSlotPicker(null);
                                    }}
                                >
                                    不加這味
                                </button>
                            ) : null}
                            <button type="button" className="mix-icon-btn" onClick={() => setSlotPicker(null)} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            {listMixPickables(slotPicker).length === 0 ? (
                                <div className="mix-empty">
                                    <Archive size={30} strokeWidth={1.4} />
                                    酒櫃裡還沒有{MIX_KIND_LABELS[slotPicker]}——
                                    <br />
                                    去酒櫃頁點 ＋ 自建一件。
                                </div>
                            ) : (
                                <div className={mixKindHasCover(slotPicker) ? "mix-waterfall" : "mix-mat-list"}>
                                    {listMixPickables(slotPicker).map((material) => (
                                        <MatCard
                                            kind={material.kind}
                                            name={material.name}
                                            hook={material.hook}
                                            tags={material.tags}
                                            cover={material.kind === "character" ? material.cover : undefined}
                                            preview={mixMatHasAutoCover(material) ? <MixMatAutoCover material={material} /> : undefined}
                                            badge={isMixBuiltinId(material.id) ? "官方" : undefined}
                                            onClick={() => {
                                                const add = () => {
                                                    setBarSlots((prev) => {
                                                        const current = mixSlotEntries(prev, slotPicker);
                                                        // 已經在這一格里就不重複加
                                                        if (current.some((e) => e.materialId === material.id)) return prev;
                                                        return { ...prev, [slotPicker]: [...current, { materialId: material.id }] };
                                                    });
                                                    setSlotPicker(null);
                                                };
                                                // 信任模式的機括不進沙盒：裝進配方前讓人知道自己在裝什麼（與外掛安裝同一規矩）
                                                if (material.kind === "mechanism" && material.trusted) {
                                                    setConfirm({
                                                        title: "這件機括是信任模式",
                                                        body: <>「{material.name}」的程式碼<b>直接在對局頁面裡執行，不進沙盒</b>：它能畫進正文、能自己聯網，也能讀寫這臺小手機上的資料。<br />只在你信任作者、清楚它做了什麼時裝入。</>,
                                                        confirmText: "我知道，裝入",
                                                        run: add,
                                                    });
                                                    return;
                                                }
                                                add();
                                            }}
                                            key={material.id}
                                        />
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 命名並儲存特調 */}
            {nameSheetOpen ? (
                <div className="mix-sheet-mask" onClick={() => setNameSheetOpen(false)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">給這杯特調命名</div>
                            <button type="button" className="mix-icon-btn" onClick={() => setNameSheetOpen(false)} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <input className="mix-input" value={recipeName} onChange={(e) => setRecipeName(e.target.value)} placeholder="特調名" />
                            <div className="mix-detail-label" style={{ margin: "12px 2px 6px" }}>這杯裡有</div>
                            <div className="mix-detail-value">
                                {MIX_SLOT_ORDER.filter((k) => slotMaterials[k]?.length)
                                    .map((k) => `${MIX_KIND_LABELS[k]} · ${(slotMaterials[k] ?? []).map((m) => m.name).join(" + ")}`)
                                    .join("\n")}
                            </div>
                            <div className="mix-form-footer">
                                <button type="button" className="mix-ghost-btn" onClick={() => setNameSheetOpen(false)}>再想想</button>
                                <button type="button" className="mix-brew-btn" onClick={handleSaveRecipe}>存入方案</button>
                            </div>
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 特調更多操作 */}
            {recipeMenu ? (
                <div className="mix-sheet-mask" onClick={() => setRecipeMenu(null)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">{recipeMenu.name}</div>
                            <button type="button" className="mix-icon-btn" onClick={() => setRecipeMenu(null)} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            <div className="mix-author-row" style={{ margin: "2px 0 8px" }}>
                                {recipeMenu.imported ? (
                                    <>
                                        <AuthorAvatar name={recipeMenu.author || "匿名調酒師"} avatar={recipeMenu.authorAvatar} />
                                        <span className="mix-author-name">@{recipeMenu.author || "匿名調酒師"}</span>
                                    </>
                                ) : (
                                    <>
                                        <AuthorAvatar name={profile.name || "我"} avatar={profile.avatar} />
                                        <span className="mix-author-name">{profile.name || "我"}</span>
                                        <span className="mix-mat-stats">發布時以創作者資料為準</span>
                                    </>
                                )}
                            </div>
                            <button
                                type="button"
                                className="mix-action-row"
                                onClick={() => {
                                    setBarSlots({ ...recipeMenu.slots });
                                    // 匯入的配方：進"存回原杯"模式——材料內容動不了，但換用哪件隨便
                                    setBarEditing(recipeMenu.imported ? recipeMenu : null);
                                    setBarTab("create");
                                    setRecipeMenu(null);
                                    showToast(recipeMenu.imported ? "已裝回吧檯——換好材料點存杯，直接存回這杯。" : "已裝回吧檯，可以微調。");
                                }}
                            >
                                <SlidersHorizontal size={17} />
                                <span>裝載到吧檯<i>{recipeMenu.imported ? "換用哪件材料可以改，存杯存回這杯" : "把這杯的材料放回槽位，改一改再存"}</i></span>
                            </button>
                            {recipeMenu.imported ? null : (
                            <button
                                type="button"
                                className="mix-action-row"
                                onClick={() => {
                                    const target = recipeMenu;
                                    setRecipeMenu(null);
                                    void exportMixRecipeFile(target)
                                        .then(() => showToast("配方檔案已匯出：整杯打包，含引用的全部非官方材料。"))
                                        .catch((error) => showToast(error instanceof Error ? error.message : "匯出失敗"));
                                }}
                            >
                                <Download size={17} />
                                <span>匯出檔案<i>整杯打包成 JSON，可發資源市場或私下分享</i></span>
                            </button>
                            )}
                            {recipeMenu.imported ? null : (
                            <button
                                type="button"
                                className="mix-action-row"
                                onClick={() => {
                                    const { publishedId: _p, publishedAt: _a, imported: _i, ...rest } = recipeMenu;
                                    const now = Date.now();
                                    const dup: MixRecipe = { ...rest, id: createMixId("mixrec"), name: `${recipeMenu.name} 副本`, createdAt: now, updatedAt: now };
                                    saveMixRecipe(dup);
                                    setRecipeMenu(null);
                                    refresh();
                                    showToast(`已複製為「${dup.name}」，不關聯雲端。`);
                                }}
                            >
                                <Copy size={17} />
                                <span>複製配方<i>生成一杯不關聯雲端的新配方，基於它繼續改</i></span>
                            </button>
                            )}
                            {recipeMenu.imported ? null : (
                            <button
                                type="button"
                                className="mix-action-row"
                                disabled={sharing}
                                onClick={() => {
                                    const target = recipeMenu;
                                    const plan = planShareRecipe(target);
                                    if (!plan.character) {
                                        showToast("這杯特調缺角色卡，沒法分享。");
                                        return;
                                    }
                                    if (plan.blockers.length > 0) {
                                        showToast(`「${plan.blockers[0].name}」是舊版隨配方匯入的材料，雲端沒有條目，換成酒材頁上的版本再分享。`);
                                        return;
                                    }
                                    setRecipeMenu(null);
                                    const syncNotes = (
                                        <>
                                            {plan.toPublish.length > 0 ? (
                                                <><br /><b>{plan.toPublish.length} 味材料會先上架到酒材頁</b>（完整內容公開、可被單獨入櫃）：{plan.toPublish.map((m) => m.name).join("、")}。</>
                                            ) : null}
                                            {plan.toSync.length > 0 ? (
                                                <><br />{plan.toSync.length} 味已上架材料的本地修改會同步到雲端：{plan.toSync.map((m) => m.name).join("、")}。</>
                                            ) : null}
                                        </>
                                    );
                                    setConfirm(target.publishedId ? {
                                        title: "更新配方頁上的版本？",
                                        body: <>會把「{target.name}」在配方頁上的搭配替換成現在這一份。<br />點贊、入櫃數與評論都會保留。{syncNotes}</>,
                                        confirmText: "更新",
                                        run: () => void handleShareRecipe(target),
                                    } : {
                                        title: "分享到配方頁？",
                                        body: <>「{target.name}」發布的是<b>搭配與引用</b>，材料內容以酒材頁上各自的條目為準，別人可以一鍵連料入櫃。{syncNotes}</>,
                                        confirmText: "分享",
                                        run: () => void handleShareRecipe(target),
                                    });
                                }}
                            >
                                {recipeMenu.publishedId ? <RefreshCw size={17} /> : <Share2 size={17} />}
                                <span>
                                    {recipeMenu.publishedId ? "更新配方頁上的版本" : "分享到配方頁"}
                                    <i>{recipeMenu.publishedId ? "用現在這一份替換掉配方頁上的舊版，社交資料保留" : "連同材料一起發布，別人可以連料入櫃"}</i>
                                </span>
                            </button>
                            )}
                            <button
                                type="button"
                                className="mix-action-row"
                                data-tone="danger"
                                onClick={() => {
                                    const target = recipeMenu;
                                    setRecipeMenu(null);
                                    setConfirm({
                                        title: "刪除這杯特調？",
                                        body: <>只刪「{target.name}」這個搭配，裡面的材料還留在酒櫃裡。</>,
                                        confirmText: "刪除",
                                        tone: "danger",
                                        run: () => {
                                            deleteMixRecipe(target.id);
                                            refresh();
                                            showToast("這杯特調已倒掉。");
                                        },
                                    });
                                }}
                            >
                                <Trash2 size={17} />
                                <span>刪除這杯<i>材料還在酒櫃裡，只刪配方本身</i></span>
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}

            {/* 開場白選擇 */}
            {openingPicker && openingCard?.kind === "character" ? (
                <div className="mix-sheet-mask" onClick={() => setOpeningPicker(null)}>
                    <div className="mix-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="mix-sheet-head">
                            <div className="mix-sheet-title">選一段開場</div>
                            <button type="button" className="mix-icon-btn" onClick={() => setOpeningPicker(null)} aria-label="關閉"><X size={18} /></button>
                        </div>
                        <div className="mix-sheet-body">
                            {(openingCard as MixCharacterCard).openings.map((opening, i) => (
                                <button type="button" className="mix-opening-option" key={i} onClick={() => startWithOpening(openingPicker, i)}>
                                    {opening.length > 120 ? `${opening.slice(0, 120)}…` : opening}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            ) : null}

            <input
                ref={importFileRef}
                type="file"
                accept="application/json,.json,image/png,.png"
                style={{ display: "none" }}
                onChange={(e) => { void handleImportFile(e.target.files?.[0]); e.target.value = ""; }}
            />

            {/* 編輯器裡的上傳替換用的是另一個 input：它不入櫃，只替表單 */}
            <input
                ref={editorFileRef}
                type="file"
                accept="application/json,.json,image/png,.png"
                style={{ display: "none" }}
                onChange={(e) => { void handleEditorReplace(e.target.files?.[0]); e.target.value = ""; }}
            />

            {confirm ? (
                <MixConfirm
                    title={confirm.title}
                    body={confirm.body}
                    confirmText={confirm.confirmText}
                    tone={confirm.tone}
                    onConfirm={() => { const run = confirm.run; setConfirm(null); run(); }}
                    onCancel={() => setConfirm(null)}
                />
            ) : null}

            {toast ? <div className="mix-toast">{toast}</div> : null}
        </div>
        </>
    );
}
