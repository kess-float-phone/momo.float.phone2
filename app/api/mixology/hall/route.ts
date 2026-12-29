import { NextResponse } from "next/server";

import { getCurrentAccount } from "@/lib/server/account-auth";
import { getMixologySupabaseConfig, mixologyRestFetch, uploadMixologyCoverToStorage } from "@/lib/server/mixology-supabase";
import { normalizePartCondition, normalizeRecipeParts as normalizeParts, SINGLE_PART_KINDS, validateMechanismPayload, type RecipePartRef } from "@/lib/mixology/hall-parts";

// 獨家特調 · 酒材/配方 API：材料（mixology_items）與配方（mixology_recipes）共用一套路由，
// type=material|recipe 區分。全部經 service key 直連 Supabase REST，anon 無直讀。
//
// 配方條目的 materials 列只存"槽位引用"陣列 [{id,kind,name,builtin?,when?}]：
// builtin 指官方出廠件（客戶端本地解析）；其餘 id 指向 mixology_items 條目；
// when 是這一件的生效條件。同一 kind 可以出現多條（一格疊多件），陣列順序即疊放順序。
// 詳情介面現場聯表把引用換成完整材料內容；已下架的標 gone。

const MATERIAL_KINDS = ["character", "persona", "preface", "base", "flavor", "glass", "strength", "ticket", "garnish", "encore", "checklist", "filter", "mechanism"] as const;

const ITEM_SUMMARY_COLUMNS = "id,kind,name,hook,cover,tags,author_id,author_name,author_avatar,like_count,save_count,view_count,comment_count,created_at,updated_at";
const ITEM_COLUMNS = `${ITEM_SUMMARY_COLUMNS},payload`;
const RECIPE_SUMMARY_COLUMNS = "id,name,intro,cover,char_name,part_names,author_id,author_name,author_avatar,like_count,save_count,view_count,comment_count,created_at,updated_at";
const RECIPE_COLUMNS = `${RECIPE_SUMMARY_COLUMNS},materials`;

const MAX_MATERIAL_PAYLOAD = 900_000;
// 配方只存引用，不再內嵌材料內容，尺寸上限相應收緊
const MAX_RECIPE_PARTS_PAYLOAD = 20_000;

type HallType = "material" | "recipe";

const TABLES: Record<HallType, string> = {
  material: "mixology_items",
  recipe: "mixology_recipes",
};

/**
 * 列表（非"我的釋出"）的 CDN 快取頭：列表不含任何按使用者注入的欄位
 *（likedByMe/savedByMe 只在詳情裡給），響應對所有人相同，讓 Netlify 邊緣
 * 擋掉重複回源——列表帶封面 base64，是特調這邊 Supabase 出站的大頭。
 */
// 釋出/更新時把 base64 封面轉存到 Storage 公開桶，DB 只存公共 URL：
// 瀏覽器直連桶拉圖，函式與 PostgREST 都不再背封面位元組。轉存失敗回落
// 原 base64（老鏈路照常工作），空值或已是 URL 的原樣保留。
async function resolveCoverForWrite(type: HallType, id: string, rawCover: unknown): Promise<string> {
  const cover = cleanText(rawCover, 2_000_000);
  if (!cover.startsWith("data:image/")) return cover;
  const url = await uploadMixologyCoverToStorage(type, id, cover);
  return url || cover;
}

const CDN_LIST_CACHE_HEADERS = {
  "Cache-Control": "public, max-age=0, must-revalidate",
  "Netlify-CDN-Cache-Control": "public, durable, s-maxage=60, stale-while-revalidate=300",
  // 必須顯式讓快取鍵包含查詢引數：Netlify 對函式響應預設忽略 query，
  // 不加這行，第一份快取會頂掉所有 type/kind/mine/id 組合的響應
  "Netlify-Vary": "query",
} as const;

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, maxLength);
}

function clampCount(value: unknown): number {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 0;
  return Math.max(0, Math.round(amount));
}

function normalizeTags(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(item => cleanText(item, 24)).filter(Boolean).slice(0, 8);
  return [];
}

function encodeFilter(value: string): string {
  return encodeURIComponent(value);
}

function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function formatSupabaseError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const cause = err instanceof Error && "cause" in err ? String((err as { cause?: unknown }).cause ?? "") : "";
  const details = `${message} ${cause}`;
  if (/getaddrinfo|EAI_AGAIN|ENOTFOUND/i.test(details)) return "Supabase 域名解析失敗，請檢查目前 Next 執行環境的網路/DNS。";
  if (/fetch failed/i.test(message)) return "無法連線 Supabase，請檢查目前 Next 執行環境是否能訪問 Supabase。";
  return message;
}

function isMissingTableError(message: string): boolean {
  return /mixology_items|mixology_recipes|mixology_likes|mixology_saves|mixology_comments/i.test(message)
    && /schema cache|Could not find the table|Could not find.*column|PGRST204|PGRST205|does not exist/i.test(message);
}

async function supabaseFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<{ ok: true; data: T; status: number; total?: number } | { ok: false; error: string; status: number }> {
  // 特調只走特調庫：mixologyRestFetch 裡沒有主庫 fallback
  const result = await mixologyRestFetch<T>(path, init);
  if (!result.ok && isMissingTableError(result.error)) {
    return {
      ok: false,
      error: "獨家特調共享表尚未建立：請先在特調 Supabase 專案的 SQL Editor 執行 docs/mixology-supabase.sql。",
      status: result.status,
    };
  }
  return result;
}

function parseType(value: unknown): HallType | null {
  return value === "material" || value === "recipe" ? value : null;
}

/** 校驗配方槽位引用（實現在 lib/mixology/hall-parts.ts，那邊可脫離路由單測） */
function normalizeRecipeParts(value: unknown): { parts: RecipePartRef[] } | { error: string } {
  return normalizeParts(value, { materialKinds: MATERIAL_KINDS, maxPayload: MAX_RECIPE_PARTS_PAYLOAD });
}

/** 分享/更新配方前確認雲端引用的酒材條目都還在架上 */
async function verifyPartsOnShelf(parts: RecipePartRef[]): Promise<string | null> {
  // 一格疊多件時同一個 id 可能出現多次，去重免得白拉長查詢串
  const cloudIds = [...new Set(parts.filter(p => !p.builtin).map(p => p.id))];
  if (cloudIds.length === 0) return null;
  const result = await supabaseFetch<Array<{ id?: string }>>(
    `mixology_items?id=in.(${cloudIds.map(encodeFilter).join(",")})&deleted_at=is.null&select=id`,
  );
  if (!result.ok) return result.error;
  const found = new Set(result.data.map(item => cleanText(item.id, 160)));
  const missing = parts.filter(p => !p.builtin && !found.has(p.id)).map(p => p.name);
  if (missing.length > 0) return `這些材料不在酒材頁上（未上架或已下架）：${missing.join("、")}`;
  return null;
}

function normalizeEntry(type: HallType, value: unknown, options: { withPayload?: boolean } = {}): Record<string, unknown> | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = cleanText(record.id, 160);
  const name = cleanText(record.name, 80);
  if (!id || !name) return null;
  const base = {
    id,
    name,
    authorId: cleanText(record.author_id, 160) || "anonymous",
    authorName: cleanText(record.author_name, 80) || "匿名調酒師",
    authorAvatar: cleanText(record.author_avatar, 300_000),
    cover: cleanText(record.cover, 2_000_000),
    likeCount: clampCount(record.like_count),
    saveCount: clampCount(record.save_count),
    viewCount: clampCount(record.view_count),
    commentCount: clampCount(record.comment_count),
    createdAt: cleanText(record.created_at, 80),
    updatedAt: cleanText(record.updated_at, 80),
  };
  if (type === "material") {
    const kind = cleanText(record.kind, 20);
    if (!(MATERIAL_KINDS as readonly string[]).includes(kind)) return null;
    return {
      ...base,
      kind,
      hook: cleanText(record.hook, 200),
      tags: normalizeTags(record.tags),
      ...(options.withPayload ? { payload: record.payload ?? null } : {}),
    };
  }
  const rawParts = options.withPayload && Array.isArray(record.materials)
    ? record.materials.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map(item => {
        const kind = cleanText(item.kind, 20);
        const when = SINGLE_PART_KINDS.includes(kind) ? undefined : normalizePartCondition(item.when);
        return {
          id: cleanText(item.id, 160),
          kind,
          name: cleanText(item.name, 80),
          ...(item.builtin === true ? { builtin: true } : {}),
          ...(when ? { when } : {}),
        };
      })
      .filter(part => part.id && part.name && (MATERIAL_KINDS as readonly string[]).includes(part.kind))
    : undefined;
  return {
    ...base,
    intro: cleanText(record.intro, 400),
    charName: cleanText(record.char_name, 80),
    partNames: normalizeTags(record.part_names),
    ...(rawParts ? { parts: rawParts } : {}),
  };
}

/** 配方詳情聯表：把雲端引用換成酒材條目的完整內容，下架的標 gone */
async function hydrateRecipeParts(entry: Record<string, unknown>): Promise<{ error: string; status: number } | null> {
  const parts = Array.isArray(entry.parts) ? entry.parts as Array<Record<string, unknown>> : [];
  const cloudIds = [...new Set(parts.filter(p => p.builtin !== true).map(p => String(p.id)))];
  if (cloudIds.length === 0) return null;
  const result = await supabaseFetch<unknown[]>(
    `mixology_items?id=in.(${cloudIds.map(encodeFilter).join(",")})&deleted_at=is.null&select=${ITEM_COLUMNS}`,
  );
  // 查不到不等於下架：整份回錯誤讓她重試，別把每一味都標成 gone
  if (!result.ok) return { error: "材料暫時載入不了，請稍後再試。", status: result.status };
  const found = new Map<string, Record<string, unknown>>();
  for (const item of result.data) {
    const normalized = normalizeEntry("material", item, { withPayload: true });
    if (normalized) found.set(normalized.id as string, normalized);
  }
  entry.parts = parts.map(part => {
    if (part.builtin === true) return part;
    const item = found.get(String(part.id));
    const payload = item?.payload;
    if (!item || !payload || typeof payload !== "object") return { ...part, gone: true };
    return {
      id: item.id,
      kind: item.kind,
      name: item.name,
      ...(part.when ? { when: part.when } : {}),
      authorId: item.authorId,
      authorName: item.authorName,
      authorAvatar: item.authorAvatar,
      material: { ...(payload as Record<string, unknown>), id: item.id, kind: item.kind, name: item.name },
    };
  });
  return null;
}

async function annotateMine(type: HallType, entries: Record<string, unknown>[], userId: string): Promise<void> {
  if (!userId || entries.length === 0) return;
  const [likes, saves] = await Promise.all([
    supabaseFetch<Array<{ target_id?: string }>>(
      `mixology_likes?target_type=eq.${type}&user_id=eq.${encodeFilter(userId)}&select=target_id`,
    ),
    supabaseFetch<Array<{ target_id?: string }>>(
      `mixology_saves?target_type=eq.${type}&user_id=eq.${encodeFilter(userId)}&select=target_id`,
    ),
  ]);
  const likedIds = new Set(likes.ok ? likes.data.map(item => item.target_id).filter(Boolean) : []);
  const savedIds = new Set(saves.ok ? saves.data.map(item => item.target_id).filter(Boolean) : []);
  for (const entry of entries) {
    // 讀不到就留空，不能當成「沒按過」回給她
    if (likes.ok) entry.likedByMe = likedIds.has(entry.id as string);
    if (saves.ok) entry.savedByMe = savedIds.has(entry.id as string);
  }
}

/** 重新數筆數；清單一次最多回 1000 筆，所以請資料庫另外給總數。讀不到回 null。 */
async function countReactions(table: string, type: HallType, id: string): Promise<number | null> {
  try {
    const result = await supabaseFetch<unknown[]>(
      `${table}?target_type=eq.${type}&target_id=eq.${encodeFilter(id)}&select=user_id`,
      { headers: { Prefer: "count=exact" } },
    );
    return result.ok && Array.isArray(result.data) ? result.total ?? result.data.length : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const type = parseType(url.searchParams.get("type"));
    if (!type) return NextResponse.json({ ok: false, error: "missing_type", entries: [] }, { status: 400 });
    const account = await getCurrentAccount(request);
    const userId = account?.id || "";
    const table = TABLES[type];
    const requestedId = cleanText(url.searchParams.get("id"), 160);

    if (requestedId) {
      // 完整 payload 只發給登入使用者：創作者的整卡源資料不做匿名裸發
      if (!account) return NextResponse.json({ ok: false, error: "請先登入帳號再檢視詳情。" }, { status: 401 });
      const columns = type === "material" ? ITEM_COLUMNS : RECIPE_COLUMNS;
      const result = await supabaseFetch<unknown[]>(
        `${table}?id=eq.${encodeFilter(requestedId)}&deleted_at=is.null&select=${columns}&limit=1`,
      );
      if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
      const entry = normalizeEntry(type, result.data[0], { withPayload: true });
      if (!entry) return NextResponse.json({ ok: false, error: "沒有找到這份內容。" }, { status: 404 });
      if (type === "recipe") {
        const failed = await hydrateRecipeParts(entry);
        if (failed) return NextResponse.json({ ok: false, error: failed.error }, { status: failed.status });
      }
      await annotateMine(type, [entry], userId);
      // 瀏覽量 +1（盡力而為，不阻塞返回）
      void supabaseFetch<unknown[]>(
        `${table}?id=eq.${encodeFilter(requestedId)}&deleted_at=is.null&select=id`,
        {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ view_count: clampCount(entry.viewCount) + 1 }),
        },
      );
      return NextResponse.json({ ok: true, entry });
    }

    const columns = type === "material" ? ITEM_SUMMARY_COLUMNS : RECIPE_SUMMARY_COLUMNS;
    const filters = [`deleted_at=is.null`, `select=${columns}`, "order=updated_at.desc", "limit=100"];
    if (type === "material") {
      const kind = cleanText(url.searchParams.get("kind"), 20);
      if ((MATERIAL_KINDS as readonly string[]).includes(kind)) filters.unshift(`kind=eq.${kind}`);
    }
    const isMine = url.searchParams.get("mine") === "1";
    if (isMine) {
      if (!account) return NextResponse.json({ ok: true, entries: [] });
      filters.unshift(`author_id=eq.${encodeFilter(userId)}`);
    }
    const result = await supabaseFetch<unknown[]>(`${table}?${filters.join("&")}`);
    if (!result.ok) {
      if (/mixology-supabase\.sql/.test(result.error)) {
        return NextResponse.json({ ok: true, entries: [], setupRequired: true, error: result.error });
      }
      return NextResponse.json({ ok: false, error: result.error, entries: [] }, { status: result.status });
    }
    const entries = result.data
      .map(item => normalizeEntry(type, item))
      .filter(Boolean) as Record<string, unknown>[];
    // 列表不做按使用者標註（likedByMe/savedByMe 只在詳情用得到）：響應因此對所有人相同，
    // 公共列表可整體進 CDN 快取；「我的釋出」按賬號過濾，不快取
    return NextResponse.json({ ok: true, entries }, isMine ? undefined : { headers: CDN_LIST_CACHE_HEADERS });
  } catch (err) {
    return NextResponse.json({ ok: false, error: formatSupabaseError(err), entries: [] }, { status: getMixologySupabaseConfig() ? 500 : 503 });
  }
}

export async function POST(request: Request) {
  try {
    const account = await getCurrentAccount(request);
    if (!account) return NextResponse.json({ ok: false, error: "請先登入帳號。" }, { status: 401 });
    const body = await request.json();
    const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const type = parseType(record.type);
    if (!type) return NextResponse.json({ ok: false, error: "missing_type" }, { status: 400 });
    const name = cleanText(record.name, 80);
    if (!name) return NextResponse.json({ ok: false, error: "missing_name" }, { status: 400 });
    const now = new Date().toISOString();

    if (type === "material") {
      const kind = cleanText(record.kind, 20);
      if (!(MATERIAL_KINDS as readonly string[]).includes(kind)) {
        return NextResponse.json({ ok: false, error: "unknown_material_kind" }, { status: 400 });
      }
      const payload = record.payload;
      if (!payload || typeof payload !== "object") {
        return NextResponse.json({ ok: false, error: "missing_payload" }, { status: 400 });
      }
      if (JSON.stringify(payload).length > MAX_MATERIAL_PAYLOAD) {
        return NextResponse.json({ ok: false, error: "材料太大了（封面圖請壓小一點）。" }, { status: 413 });
      }
      if (kind === "mechanism") {
        const invalid = validateMechanismPayload(payload);
        if (invalid) return NextResponse.json({ ok: false, error: invalid }, { status: 400 });
      }
      const materialId = createId("mxi");
      const insert = await supabaseFetch<unknown[]>(
        `mixology_items?select=${ITEM_COLUMNS}`,
        {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({
            id: materialId,
            kind,
            name,
            hook: cleanText(record.hook, 200),
            cover: await resolveCoverForWrite("material", materialId, record.cover),
            tags: normalizeTags(record.tags),
            payload,
            author_id: account.id,
            author_name: cleanText(record.authorName, 80) || account.displayName,
            author_avatar: cleanText(record.authorAvatar, 300_000),
            created_at: now,
            updated_at: now,
          }),
        },
      );
      if (!insert.ok) return NextResponse.json({ ok: false, error: insert.error }, { status: insert.status });
      return NextResponse.json({ ok: true, entry: normalizeEntry("material", insert.data[0], { withPayload: true }) });
    }

    const normalized = normalizeRecipeParts(record.parts);
    if ("error" in normalized) {
      return NextResponse.json({ ok: false, error: normalized.error }, { status: 400 });
    }
    const shelfError = await verifyPartsOnShelf(normalized.parts);
    if (shelfError) return NextResponse.json({ ok: false, error: shelfError }, { status: 409 });
    const recipeId = createId("mxr");
    const insert = await supabaseFetch<unknown[]>(
      `mixology_recipes?select=${RECIPE_COLUMNS}`,
      {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          id: recipeId,
          name,
          intro: cleanText(record.intro, 400),
          cover: await resolveCoverForWrite("recipe", recipeId, record.cover),
          char_name: cleanText(record.charName, 80),
          part_names: normalizeTags(record.partNames),
          materials: normalized.parts,
          author_id: account.id,
          author_name: cleanText(record.authorName, 80) || account.displayName,
          author_avatar: cleanText(record.authorAvatar, 300_000),
          created_at: now,
          updated_at: now,
        }),
      },
    );
    if (!insert.ok) return NextResponse.json({ ok: false, error: insert.error }, { status: insert.status });
    return NextResponse.json({ ok: true, entry: normalizeEntry("recipe", insert.data[0], { withPayload: true }) });
  } catch (err) {
    return NextResponse.json({ ok: false, error: formatSupabaseError(err) }, { status: getMixologySupabaseConfig() ? 400 : 503 });
  }
}

export async function PUT(request: Request) {
  try {
    const account = await getCurrentAccount(request);
    if (!account) return NextResponse.json({ ok: false, error: "請先登入帳號。" }, { status: 401 });
    const body = await request.json();
    const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const type = parseType(record.type);
    const id = cleanText(record.id, 160);
    if (!type || !id) return NextResponse.json({ ok: false, error: "missing_target" }, { status: 400 });
    const name = cleanText(record.name, 80);
    if (!name) return NextResponse.json({ ok: false, error: "missing_name" }, { status: 400 });

    // 只改內容，不動 like/save/view/comment 計數與 created_at——更新不該清零社交資料
    let payload: Record<string, unknown>;
    if (type === "material") {
      const kind = cleanText(record.kind, 20);
      if (!(MATERIAL_KINDS as readonly string[]).includes(kind)) {
        return NextResponse.json({ ok: false, error: "unknown_material_kind" }, { status: 400 });
      }
      const materialPayload = record.payload;
      if (!materialPayload || typeof materialPayload !== "object") {
        return NextResponse.json({ ok: false, error: "missing_payload" }, { status: 400 });
      }
      if (JSON.stringify(materialPayload).length > MAX_MATERIAL_PAYLOAD) {
        return NextResponse.json({ ok: false, error: "材料太大了（封面圖請壓小一點）。" }, { status: 413 });
      }
      if (kind === "mechanism") {
        const invalid = validateMechanismPayload(materialPayload);
        if (invalid) return NextResponse.json({ ok: false, error: invalid }, { status: 400 });
      }
      payload = {
        kind,
        name,
        hook: cleanText(record.hook, 200),
        cover: await resolveCoverForWrite(type, id, record.cover),
        tags: normalizeTags(record.tags),
        payload: materialPayload,
        // 更新時同步重新整理署名與頭像：釋出身份以創作者資料當前值為準
        author_name: cleanText(record.authorName, 80) || account.displayName,
        author_avatar: cleanText(record.authorAvatar, 300_000),
        updated_at: new Date().toISOString(),
      };
    } else {
      const normalized = normalizeRecipeParts(record.parts);
      if ("error" in normalized) {
        return NextResponse.json({ ok: false, error: normalized.error }, { status: 400 });
      }
      const shelfError = await verifyPartsOnShelf(normalized.parts);
      if (shelfError) return NextResponse.json({ ok: false, error: shelfError }, { status: 409 });
      payload = {
        name,
        intro: cleanText(record.intro, 400),
        cover: await resolveCoverForWrite(type, id, record.cover),
        char_name: cleanText(record.charName, 80),
        part_names: normalizeTags(record.partNames),
        materials: normalized.parts,
        author_name: cleanText(record.authorName, 80) || account.displayName,
        author_avatar: cleanText(record.authorAvatar, 300_000),
        updated_at: new Date().toISOString(),
      };
    }

    const columns = type === "material" ? ITEM_COLUMNS : RECIPE_COLUMNS;
    const result = await supabaseFetch<unknown[]>(
      `${TABLES[type]}?id=eq.${encodeFilter(id)}&author_id=eq.${encodeFilter(account.id)}&deleted_at=is.null&select=${columns}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(payload),
      },
    );
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    if (!Array.isArray(result.data) || result.data.length === 0) {
      // 已被自己下架、或根本不是自己的——讓客戶端清掉本地的釋出標記，改走重新發布
      return NextResponse.json({ ok: false, error: "沒有找到可更新的發布內容，它可能已經下架了。", gone: true }, { status: 404 });
    }
    return NextResponse.json({ ok: true, entry: normalizeEntry(type, result.data[0], { withPayload: true }) });
  } catch (err) {
    return NextResponse.json({ ok: false, error: formatSupabaseError(err) }, { status: getMixologySupabaseConfig() ? 400 : 503 });
  }
}

export async function PATCH(request: Request) {
  try {
    const account = await getCurrentAccount(request);
    if (!account) return NextResponse.json({ ok: false, error: "請先登入帳號。" }, { status: 401 });
    const body = await request.json();
    const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const type = parseType(record.type);
    const id = cleanText(record.id, 160);
    const action = cleanText(record.action, 40);
    if (!type || !id) return NextResponse.json({ ok: false, error: "missing_target" }, { status: 400 });
    const table = TABLES[type];
    const userId = account.id;

    const currentResult = await supabaseFetch<unknown[]>(
      `${table}?id=eq.${encodeFilter(id)}&deleted_at=is.null&select=id,like_count,save_count`,
    );
    if (!currentResult.ok) return NextResponse.json({ ok: false, error: currentResult.error }, { status: currentResult.status });
    const current = currentResult.data[0] as Record<string, unknown> | undefined;
    if (!current) return NextResponse.json({ ok: false, error: "沒有找到這份內容。" }, { status: 404 });

    // 補封面：存量條目上架時還沒有"拍縮圖"這回事，坐在大廳裡等不到封面。
    // 作者這邊本地有整份材料，拍一張補上來即可。只寫 cover 這一列，不動
    // updated_at——補個封面不該把老條目全頂到大廳最前面。
    if (action === "thumb") {
      if (type !== "material") return NextResponse.json({ ok: false, error: "unsupported_target" }, { status: 400 });
      const owner = await supabaseFetch<unknown[]>(
        `${table}?id=eq.${encodeFilter(id)}&deleted_at=is.null&select=id,author_id,cover,updated_at&limit=1`,
      );
      if (!owner.ok) return NextResponse.json({ ok: false, error: owner.error }, { status: owner.status });
      const row = owner.data[0] as Record<string, unknown> | undefined;
      if (!row || cleanText(row.author_id, 160) !== userId) {
        return NextResponse.json({ ok: false, error: "只能給自己發布的內容補封面。" }, { status: 403 });
      }
      const cover = await resolveCoverForWrite("material", id, record.cover);
      const patch: Record<string, unknown> = { cover };
      // 替換已有封面（拍圖管線升版後的重拍）時把 updated_at 悄悄 +1 秒：
      // 列表封面走 /api/mixology/cover?v=updated_at 且 CDN 按年 immutable 快取，
      // v 不變的話新圖永遠被舊快取擋住；+1 秒不足以改變列表排序。
      // 首次補空封面仍只寫 cover，一如既往不把老條目頂到大廳最前面。
      const previous = cleanText(row.cover, 2_000_000);
      if (previous && previous !== cover) {
        const stamp = Date.parse(cleanText(row.updated_at, 80));
        if (Number.isFinite(stamp)) patch.updated_at = new Date(stamp + 1000).toISOString();
      }
      const written = await supabaseFetch<unknown[]>(
        `${table}?id=eq.${encodeFilter(id)}`,
        { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify(patch) },
      );
      if (!written.ok) return NextResponse.json({ ok: false, error: written.error }, { status: written.status });
      return NextResponse.json({ ok: true, cover });
    }

    let liked = false;
    let saved = false;
    let likeCount = clampCount(current.like_count);
    let saveCount = clampCount(current.save_count);

    if (action === "toggle_like") {
      const existing = await supabaseFetch<unknown[]>(
        `mixology_likes?target_type=eq.${type}&target_id=eq.${encodeFilter(id)}&user_id=eq.${encodeFilter(userId)}&select=target_id`,
      );
      if (!existing.ok) return NextResponse.json({ ok: false, error: existing.error }, { status: existing.status });
      if (existing.data.length > 0) {
        const removed = await supabaseFetch<unknown[]>(
          `mixology_likes?target_type=eq.${type}&target_id=eq.${encodeFilter(id)}&user_id=eq.${encodeFilter(userId)}`,
          { method: "DELETE" },
        );
        if (!removed.ok) return NextResponse.json({ ok: false, error: removed.error }, { status: removed.status });
        likeCount = Math.max(0, likeCount - 1);
        liked = false;
      } else {
        const added = await supabaseFetch<unknown[]>(
          "mixology_likes",
          {
            method: "POST",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({ target_type: type, target_id: id, user_id: userId }),
          },
        );
        if (!added.ok) return NextResponse.json({ ok: false, error: added.error }, { status: added.status });
        likeCount += 1;
        liked = true;
      }
    } else if (action === "save") {
      const existing = await supabaseFetch<unknown[]>(
        `mixology_saves?target_type=eq.${type}&target_id=eq.${encodeFilter(id)}&user_id=eq.${encodeFilter(userId)}&select=target_id`,
      );
      if (!existing.ok) return NextResponse.json({ ok: false, error: existing.error }, { status: existing.status });
      if (existing.data.length === 0) {
        const added = await supabaseFetch<unknown[]>(
          "mixology_saves",
          {
            method: "POST",
            headers: { Prefer: "return=minimal" },
            body: JSON.stringify({ target_type: type, target_id: id, user_id: userId }),
          },
        );
        if (!added.ok) return NextResponse.json({ ok: false, error: added.error }, { status: added.status });
        saveCount += 1;
      }
      saved = true;
    } else {
      return NextResponse.json({ ok: false, error: "unknown_action" }, { status: 400 });
    }

    // 讚或收藏已經存好了：總數重新數、只寫這次動到的那一欄；寫不回去也要回成功，
    // 不然她再按一次會變成取消
    const isLike = action === "toggle_like";
    const counted = await countReactions(isLike ? "mixology_likes" : "mixology_saves", type, id);
    if (counted !== null) {
      if (isLike) likeCount = counted;
      else saveCount = counted;
      await supabaseFetch<unknown[]>(
        `${table}?id=eq.${encodeFilter(id)}&deleted_at=is.null&select=id`,
        {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify(isLike ? { like_count: likeCount } : { save_count: saveCount }),
        },
      ).catch(() => null);
    }
    return NextResponse.json({ ok: true, liked, saved, likeCount, saveCount });
  } catch (err) {
    return NextResponse.json({ ok: false, error: formatSupabaseError(err) }, { status: getMixologySupabaseConfig() ? 400 : 503 });
  }
}

export async function DELETE(request: Request) {
  try {
    const account = await getCurrentAccount(request);
    if (!account) return NextResponse.json({ ok: false, error: "請先登入帳號。" }, { status: 401 });
    const body = await request.json().catch(() => ({}));
    const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const type = parseType(record.type);
    const id = cleanText(record.id, 160);
    if (!type || !id) return NextResponse.json({ ok: false, error: "missing_target" }, { status: 400 });
    const result = await supabaseFetch<unknown[]>(
      `${TABLES[type]}?id=eq.${encodeFilter(id)}&author_id=eq.${encodeFilter(account.id)}&deleted_at=is.null&select=id`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
      },
    );
    if (!result.ok) return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
    if (!Array.isArray(result.data) || result.data.length === 0) {
      return NextResponse.json({ ok: false, error: "沒有找到可下架的內容。" }, { status: 404 });
    }
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return NextResponse.json({ ok: false, error: formatSupabaseError(err) }, { status: getMixologySupabaseConfig() ? 400 : 503 });
  }
}
