// lib/mixology/transfer.ts
// 獨家特調 · 材料的離線搬運：匯出成 JSON 檔案、從 JSON 檔案匯入。
// 官網大廳之外的第二條路——備份、私下發給朋友、跨裝置遷移都不用聯網。

import { downloadFile } from "@/lib/download-utils";
import {
    MIX_SLOT_ORDER,
    createMixId,
    type MixCharacterCard,
    type MixMaterial,
    type MixMaterialKind,
    type MixRecipe,
    type MixSlotEntry,
} from "./types";
import { getMixMaterial, isMixBuiltinId, loadMixRecipes, MIX_CABINET_UPDATED_EVENT, saveMixMaterial, saveMixRecipe } from "./storage";
import { normalizeMixCardProfile } from "./card-freeform";

const FILE_MARK = "float-mixology-material";
const FILE_VERSION = 1;

/** PNG 卡的文本塊關鍵字——自有格式，故意與酒館卡（chara/ccv3）不同 */
const PNG_KEYWORD = "float-mixology-card";
/** 第三方角色卡格式的關鍵字（SillyTavern V2/V3 等），一律拒收 */
const THIRD_PARTY_PNG_KEYWORDS = ["chara", "ccv3"];

type MixTransferFile = {
    mark: typeof FILE_MARK;
    version: number;
    material: MixMaterial;
};

/** 雲端關聯是匯出者自己的，不隨檔案走 */
function withoutCloudLink(material: MixMaterial): MixMaterial {
    const { publishedId: _p, publishedAt: _a, ...rest } = material;
    return rest as MixMaterial;
}

function safeFileName(name: string): string {
    // 檔名裡不能出現的字元統一換成下劃線；中文保留
    const cleaned = name.replace(/[\\/:*?"<>|]/g, "_").trim();
    return cleaned || "material";
}


// ── PNG 卡：自有格式的圖內嵌資料 ──────────────────────
// 資料以 base64 JSON 寫進 PNG 的 tEXt 塊（關鍵字 float-mixology-card），
// 圖即是卡。解析時若發現酒館系關鍵字（chara/ccv3）直接報錯拒收。

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];

function isPng(u8: Uint8Array): boolean {
    return PNG_SIG.every((b, i) => u8[i] === b);
}

/** 遍歷 PNG 文本塊，返回 keyword → 文本 的對映（tEXt 為 latin1，iTXt 未壓縮段為 utf8） */
function readPngTextChunks(u8: Uint8Array): Map<string, string> {
    const out = new Map<string, string>();
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let offset = 8;
    while (offset + 12 <= u8.length) {
        const length = dv.getUint32(offset);
        const type = String.fromCharCode(u8[offset + 4], u8[offset + 5], u8[offset + 6], u8[offset + 7]);
        const data = u8.subarray(offset + 8, offset + 8 + length);
        if (type === "tEXt") {
            const sep = data.indexOf(0);
            if (sep > 0) {
                out.set(new TextDecoder().decode(data.subarray(0, sep)).toLowerCase(), new TextDecoder("latin1").decode(data.subarray(sep + 1)));
            }
        } else if (type === "iTXt") {
            const pos = data.indexOf(0);
            if (pos > 0) {
                const kw = new TextDecoder().decode(data.subarray(0, pos)).toLowerCase();
                const compressed = data[pos + 1];
                let cursor = pos + 3;
                cursor = data.indexOf(0, cursor) + 1; // 語言標籤
                cursor = data.indexOf(0, cursor) + 1; // 翻譯關鍵字
                if (compressed === 0 && cursor > 0) out.set(kw, new TextDecoder().decode(data.subarray(cursor)));
            }
        }
        if (type === "IEND") break;
        offset += 12 + length;
    }
    return out;
}

let _crcTable: Uint32Array | null = null;
function crc32(buf: Uint8Array): number {
    if (!_crcTable) {
        _crcTable = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            _crcTable[n] = c;
        }
    }
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ _crcTable[(crc ^ buf[i]) & 0xff];
    return (crc ^ 0xffffffff) >>> 0;
}

/** 在 IEND 前插入一個 tEXt 塊 */
function insertPngTextChunk(u8: Uint8Array, keyword: string, text: string): Uint8Array {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let offset = 8;
    let iendOffset = -1;
    while (offset + 12 <= u8.length) {
        const length = dv.getUint32(offset);
        const type = String.fromCharCode(u8[offset + 4], u8[offset + 5], u8[offset + 6], u8[offset + 7]);
        if (type === "IEND") { iendOffset = offset; break; }
        offset += 12 + length;
    }
    if (iendOffset < 0) throw new Error("PNG 結構異常。");
    const kwBytes = new TextEncoder().encode(keyword);
    const textBytes = Uint8Array.from(text, (ch) => ch.charCodeAt(0) & 0xff); // base64 是純 ASCII
    const payload = new Uint8Array(kwBytes.length + 1 + textBytes.length);
    payload.set(kwBytes, 0);
    payload[kwBytes.length] = 0;
    payload.set(textBytes, kwBytes.length + 1);
    const chunk = new Uint8Array(12 + payload.length);
    const cdv = new DataView(chunk.buffer);
    cdv.setUint32(0, payload.length);
    chunk.set(new TextEncoder().encode("tEXt"), 4);
    chunk.set(payload, 8);
    const crcBody = chunk.subarray(4, 8 + payload.length);
    cdv.setUint32(8 + payload.length, crc32(crcBody));
    const out = new Uint8Array(u8.length + chunk.length);
    out.set(u8.subarray(0, iendOffset), 0);
    out.set(chunk, iendOffset);
    out.set(u8.subarray(iendOffset), iendOffset + chunk.length);
    return out;
}

/** 從 PNG 卡解析材料；酒館卡等第三方格式一律報錯 */
export function parseMixMaterialsFromPng(buffer: ArrayBuffer): MixMaterial[] {
    const u8 = new Uint8Array(buffer);
    if (!isPng(u8)) throw new Error("這不是一個有效的 PNG 檔案。");
    const chunks = readPngTextChunks(u8);
    const ours = chunks.get(PNG_KEYWORD);
    if (ours) {
        let json: string;
        try {
            json = decodeURIComponent(escape(atob(ours.trim())));
        } catch {
            throw new Error("這張卡的資料已損壞，請重新匯出一張。");
        }
        return parseMixMaterialsFromJson(json);
    }
    if (THIRD_PARTY_PNG_KEYWORDS.some((kw) => chunks.has(kw))) {
        throw new Error("不支援第三方角色卡格式。");
    }
    throw new Error("這張 PNG 裡沒有特調卡資料。");
}

/** 把封面 dataURL 畫成 PNG 底圖；無封面時畫一張純色佔位卡 */
async function buildCardImage(card: MixMaterial): Promise<Uint8Array> {
    const W = 600;
    const H = 880;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("目前環境不支援畫布。");
    if (card.cover) {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error("封面解碼失敗"));
            el.src = card.cover as string;
        });
        // cover 填滿裁切
        const scale = Math.max(W / img.width, H / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    } else {
        const grad = ctx.createLinearGradient(0, 0, W * 0.7, H);
        grad.addColorStop(0, "#2a2438");
        grad.addColorStop(0.55, "#161320");
        grad.addColorStop(1, "#0c0a12");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = "rgba(242, 240, 247, 0.9)";
        ctx.font = "600 44px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(card.name.slice(0, 12), W / 2, H / 2);
    }
    const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG 編碼失敗"))), "image/png");
    });
    return new Uint8Array(await blob.arrayBuffer());
}

/**
 * 匯出一件材料為自有格式的 PNG 卡（圖即是卡）。
 * 落盤統一走 downloadFile：iOS 上是系統分享面板，其餘平臺是普通下載——
 * 與應用市場、主題包、正則組這些匯出保持同一種行為。
 */
export async function exportMixMaterialPng(material: MixMaterial): Promise<void> {
    const payload: MixTransferFile = { mark: FILE_MARK, version: FILE_VERSION, material: withoutCloudLink(material) };
    const base64 = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
    const png = insertPngTextChunk(await buildCardImage(material), PNG_KEYWORD, base64);
    const blob = new Blob([png.buffer as ArrayBuffer], { type: "image/png" });
    await downloadFile(blob, `${safeFileName(material.name)}.png`);
}

/** 匯出一件材料為 .json 檔案（同上：iOS 走系統分享） */
export async function exportMixMaterial(material: MixMaterial): Promise<void> {
    const payload: MixTransferFile = { mark: FILE_MARK, version: FILE_VERSION, material: withoutCloudLink(material) };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    await downloadFile(blob, `${safeFileName(material.name)}.json`);
}

function isMixKind(value: unknown): value is MixMaterialKind {
    return typeof value === "string" && (MIX_SLOT_ORDER as string[]).includes(value);
}

/**
 * AI 代寫的 JSON 有兩類高頻毛病，直接 JSON.parse 會掛，匯入前先救一把：
 * ① 包了 ``` 程式碼圍欄、或前後帶了說明文字——掐出首個 { 到最後一個 } 之間的部分；
 * ② 字串值裡混進了真實換行/製表符（JSON 不允許控制字元）——就地轉義。
 * 修不動的結構錯誤（少括號、缺逗號）照舊報"不是有效的 JSON"，不做魔改猜測。
 */
function repairJsonText(text: string): string | null {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    let body = fenced ? fenced[1] : text;
    const objStart = body.indexOf("{");
    const arrStart = body.indexOf("[");
    const start = objStart < 0 ? arrStart : arrStart < 0 ? objStart : Math.min(objStart, arrStart);
    const end = Math.max(body.lastIndexOf("}"), body.lastIndexOf("]"));
    if (start < 0 || end <= start) return null;
    body = body.slice(start, end + 1);
    let out = "";
    let inStr = false;
    for (let i = 0; i < body.length; i++) {
        const ch = body[i];
        if (!inStr) {
            if (ch === '"') inStr = true;
            out += ch;
            continue;
        }
        if (ch === "\\") { out += ch + (body[i + 1] ?? ""); i++; continue; }
        if (ch === '"') { inStr = false; out += ch; continue; }
        if (ch === "\n") { out += "\\n"; continue; }
        if (ch === "\r") continue;
        if (ch === "\t") { out += "\\t"; continue; }
        out += ch;
    }
    return out;
}

/**
 * 手寫或代寫的檔案常缺正文欄位，畫面與裝配器都直接拿它們做字串/陣列操作：
 * 落庫前補成空值，使用者打開編輯器時會照常被要求填寫。
 */
function withRequiredFields(record: Record<string, unknown>): Record<string, unknown> {
    const next = { ...record };
    const need = (...keys: string[]) => {
        for (const key of keys) if (typeof next[key] !== "string") next[key] = "";
    };
    switch (next.kind) {
        case "persona": case "preface": case "base": case "flavor": case "glass": case "strength": case "checklist":
            need("content");
            break;
        case "ticket":
            need("contract", "renderHtml");
            break;
        case "garnish":
            need("css");
            break;
        case "filter":
            next.rules = (Array.isArray(next.rules) ? next.rules : [])
                .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === "object" && typeof (r as Record<string, unknown>).find === "string")
                .map((r) => (typeof r.replace === "string" ? r : { ...r, replace: "" }));
            break;
    }
    return next;
}

/**
 * 解析匯入的 JSON 文本。
 * 相容三種寫法：本工具匯出的帶殼檔案、裸材料物件、以及一次多件的陣列。
 * 匯入一律換新 id，避免覆蓋酒櫃裡的同名舊件。
 */
export function parseMixMaterialsFromJson(text: string): MixMaterial[] {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        const repaired = repairJsonText(text);
        try {
            parsed = JSON.parse(repaired ?? "");
        } catch {
            throw new Error("這不是一個有效的 JSON 檔案。");
        }
    }

    const candidates: unknown[] = [];
    const collect = (value: unknown) => {
        if (Array.isArray(value)) {
            value.forEach(collect);
            return;
        }
        if (!value || typeof value !== "object") return;
        const record = value as Record<string, unknown>;
        if (record.mark === FILE_MARK && record.material) {
            collect(record.material);
            return;
        }
        candidates.push(record);
    };
    collect(parsed);

    const now = Date.now();
    const materials: MixMaterial[] = [];
    for (const candidate of candidates) {
        const record = candidate as Record<string, unknown>;
        if (!isMixKind(record.kind)) continue;
        const name = typeof record.name === "string" ? record.name.trim() : "";
        if (!name) continue;
        // 角色卡至少要有一句開場白，否則開不了局
        if (record.kind === "character") {
            const openings = Array.isArray(record.openings)
                ? record.openings.filter((o): o is string => typeof o === "string" && Boolean(o.trim()))
                : [];
            if (openings.length === 0) continue;
            // 檔案匯入一律視為自己的本地作品：換新 id、剝掉髮布關聯與匯入標記，
            // 修改/匯出/釋出全部照常（酒材頁入櫃的"別人的作品"限制與此無關）
            // 資料兩種寫法只留宣告的那種（一框式清分框欄位，分框清整段正文），
            // 手寫/舊版工具拼出來的檔案兩邊都有時不至於各讀各的
            materials.push(normalizeMixCardProfile({
                ...(record as unknown as MixCharacterCard),
                id: createMixId("mixmat"),
                publishedId: undefined,
                publishedAt: undefined,
                imported: undefined,
                name,
                openings,
                createdAt: now,
                updatedAt: now,
            } as MixCharacterCard));
            continue;
        }
        materials.push({
            ...(withRequiredFields(record) as unknown as MixMaterial),
            id: createMixId("mixmat"),
            publishedId: undefined,
            publishedAt: undefined,
            imported: undefined,
            name,
            createdAt: now,
            updatedAt: now,
        } as MixMaterial);
    }

    if (materials.length === 0) {
        // 酒館卡（SillyTavern V2/V3）等第三方 JSON：給出明確拒收提示而不是"認不出來"
        const isThirdPartyCard = (value: unknown): boolean => {
            if (!value || typeof value !== "object") return false;
            const record = value as Record<string, unknown>;
            const spec = typeof record.spec === "string" ? record.spec : "";
            if (/^chara_card/i.test(spec)) return true;
            if ("first_mes" in record || "mes_example" in record) return true;
            const data = record.data;
            return Boolean(data && typeof data === "object" && "first_mes" in (data as Record<string, unknown>));
        };
        if (candidates.some(isThirdPartyCard)) {
            throw new Error("不支援第三方角色卡格式。");
        }
        throw new Error("檔案裡沒有能認出來的材料。");
    }
    return materials;
}

// ── 配方檔案（整杯打包） ─────────────────────────────
// 材料檔案之外的第二種檔案：配方本體 + 它引用的全部非官方材料。
// 材料保留原 id——槽位靠 id 引用材料，改 id 就斷鏈；官方出廠件匯入端自帶，只留引用。

const RECIPE_FILE_MARK = "float-mixology-recipe";

type MixRecipeTransferFile = {
    mark: typeof RECIPE_FILE_MARK;
    version: number;
    recipe: MixRecipe;
    materials: MixMaterial[];
};

/** 匯出一杯配方為 .json 檔案：配方 + 引用的全部非官方材料打包 */
export async function exportMixRecipeFile(recipe: MixRecipe): Promise<void> {
    const ids = [...new Set(Object.values(recipe.slots).flatMap((entries) => (entries ?? []).map((e) => e.materialId)))];
    const owned = ids
        .map((id) => getMixMaterial(id))
        .filter((m): m is MixMaterial => Boolean(m) && !isMixBuiltinId(m!.id));
    // 別人的角色卡正文是封存的：整杯打包會把正文一起帶出去
    const others = owned.filter((m) => m.imported && m.kind === "character");
    if (others.length) {
        throw new Error(`這杯用了別人的角色卡（${others.map((m) => `「${m.name}」`).join("、")}），不能匯出。換成自己的角色卡再匯出。`);
    }
    // imported 由匯入端按來源重新打
    const materials = owned.map((m) => {
        const { imported: _i, ...rest } = withoutCloudLink(m);
        return rest as MixMaterial;
    });
    const { publishedId: _p, publishedAt: _a, imported: _i, ...cleanRecipe } = recipe;
    const payload: MixRecipeTransferFile = { mark: RECIPE_FILE_MARK, version: FILE_VERSION, recipe: cleanRecipe as MixRecipe, materials };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    await downloadFile(blob, `${safeFileName(recipe.name)}.配方.json`);
}

/**
 * 解析配方檔案。不是配方檔案（材料檔案、別的 JSON）返回 null，
 * 讓呼叫方退回材料解析；是配方檔案但內容壞了才拋錯。
 */
export function parseMixRecipeFile(text: string): { recipe: MixRecipe; materials: MixMaterial[] } | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return null;
    }
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (record.mark !== RECIPE_FILE_MARK) return null;
    const rawRecipe = record.recipe as Record<string, unknown> | undefined;
    if (!rawRecipe || typeof rawRecipe !== "object") throw new Error("配方檔案缺少配方本體。");
    const name = typeof rawRecipe.name === "string" ? rawRecipe.name.trim() : "";
    const slotsRaw = rawRecipe.slots;
    if (!name || !slotsRaw || typeof slotsRaw !== "object") throw new Error("配方檔案缺少名稱或槽位。");
    // 槽位只收認識的種類與合法條目；條件原樣帶過（渲染端自會容錯）
    const slots: MixRecipe["slots"] = {};
    for (const kind of MIX_SLOT_ORDER) {
        const entries = (slotsRaw as Record<string, unknown>)[kind];
        if (!Array.isArray(entries)) continue;
        const kept: MixSlotEntry[] = entries
            .filter((e): e is { materialId: string; when?: unknown } =>
                Boolean(e) && typeof e === "object" && typeof (e as Record<string, unknown>).materialId === "string")
            .map((e) => ({ materialId: e.materialId, when: e.when } as MixSlotEntry));
        if (kept.length) slots[kind] = kept;
    }
    if (!slots.character?.length) throw new Error("配方檔案缺角色卡槽。");
    const materialsRaw = Array.isArray(record.materials) ? record.materials : [];
    const materials: MixMaterial[] = [];
    for (const candidate of materialsRaw) {
        if (!candidate || typeof candidate !== "object") continue;
        const m = candidate as Record<string, unknown>;
        if (!isMixKind(m.kind)) continue;
        if (typeof m.id !== "string" || !m.id.trim()) continue;
        if (typeof m.name !== "string" || !m.name.trim()) continue;
        materials.push(withRequiredFields(m) as unknown as MixMaterial);
    }
    const id = typeof rawRecipe.id === "string" && rawRecipe.id.trim() ? rawRecipe.id : createMixId("mixrec");
    const now = Date.now();
    return {
        recipe: {
            id,
            name,
            slots,
            author: typeof rawRecipe.author === "string" ? rawRecipe.author : undefined,
            createdAt: typeof rawRecipe.createdAt === "number" ? rawRecipe.createdAt : now,
            updatedAt: now,
        },
        materials,
    };
}

/**
 * 把解析出的配方包落庫。配方與材料都打 imported——他人作品：
 * 配方可以換用材料（搭配可改），材料內容不可編輯、都不能釋出，角色卡正文封存。
 * 材料按 id 落櫃（槽位靠 id 引用）：櫃裡同 id 的自己原件保留沿用，
 * 已匯入的同 id 覆蓋更新；配方同理，自己的原杯不覆蓋。
 * 返回給使用者看的結果說明。
 */
/**
 * 一批材料裡信任模式機括的名字。信任模式不進沙盒、直接在頁面裡跑，
 * 每一條入櫃路徑（檔案、大廳、資源市場）落庫前都得拿這個名單向使用者明示。
 */
export function mixTrustedMechanismNames(materials: MixMaterial[]): string[] {
    return materials
        .filter((m) => m.kind === "mechanism" && m.trusted === true)
        .map((m) => m.name);
}

export function importMixRecipePack(pack: { recipe: MixRecipe; materials: MixMaterial[] }, author?: string): string {
    const signed = author?.trim() || undefined;
    // 角色卡檔案裡沒附、本機也沒有：存進去也開不了局，什麼都不寫
    const inPack = new Set(pack.materials.map((m) => m.id));
    const missing = (entry: MixSlotEntry) => !inPack.has(entry.materialId) && !getMixMaterial(entry.materialId);
    const characters = pack.recipe.slots.character ?? [];
    if (characters.every(missing)) {
        return `配方「${pack.recipe.name}」缺少角色卡：檔案裡沒附，本機也沒有，沒有匯入。請向對方要完整的配方檔案。`;
    }
    const lost = Object.values(pack.recipe.slots).flatMap((entries) => entries ?? []).filter(missing).length;
    const lostNote = lost > 0 ? `；另有 ${lost} 味材料檔案裡沒附、本機也沒有` : "";
    let kept = 0;
    for (const material of pack.materials) {
        const existing = getMixMaterial(material.id);
        if (existing && !existing.imported) {
            kept += 1;
            continue;
        }
        saveMixMaterial({ ...material, imported: true, author: signed || material.author });
    }
    // 配方寫完才廣播，收到通知的畫面才讀得到這一杯
    const notify = () => {
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(MIX_CABINET_UPDATED_EVENT));
    };
    const keptNote = kept > 0 ? `（其中 ${kept} 味櫃裡已有你自己的原件，直接沿用）` : "";
    const prior = loadMixRecipes().find((r) => r.id === pack.recipe.id);
    if (prior && !prior.imported) {
        notify();
        return `配方「${prior.name}」已是吧檯裡你自己的原杯，未覆蓋；${pack.materials.length} 味材料已處理${keptNote}${lostNote}`;
    }
    saveMixRecipe({
        ...pack.recipe,
        imported: true,
        author: signed || pack.recipe.author,
        createdAt: prior?.createdAt ?? pack.recipe.createdAt,
    });
    notify();
    return `配方「${pack.recipe.name}」已入吧檯，${pack.materials.length} 味材料入櫃${keptNote}——匯入的作品不能發布，材料內容不可改，搭配可以自己換${lostNote}`;
}
