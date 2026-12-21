// app/api/line/route.ts
// LINE Messaging API webhook＋中繼。
// 照微信 /api/weixin 的模式：服務端只做驗證與轉發，不存 token、不直接生成。
// 流程：LINE webhook → 驗 x-line-signature → 白名單過濾 → 寫入 Supabase 佇列 → 立即回 200。
// 手機開著時由 lib/line-bridge.ts 輪詢佇列、用同一條角色生成鏈路回覆（記憶共用）。
// 回覆一律經本路由轉發到 api.line.me，token 由手機設定帶來（與微信傳 botToken 同模式），
// 環境變數 LINE_CHANNEL_ACCESS_TOKEN 只當後備。
// Channel secret 只能放 Vercel 環境變數 LINE_CHANNEL_SECRET（服務端驗簽必需，手機設定讀不到它）。

import { NextResponse } from "next/server";
import {
    verifyLineSignature,
    parseLineWebhookBody,
    isLineSenderAllowed,
    shouldAutoLockOwner,
    type LineOwnerState,
    type ParsedLineEvent,
} from "@/lib/line-protocol";
import {
    getSupabaseServerConfig,
    supabaseRestFetch,
    formatSupabaseRestError,
} from "@/lib/server/supabase-rest";

export const runtime = "nodejs";

// LINE 要求 webhook 快速回 200；本路由只做驗簽＋寫佇列，25 秒綽綽有餘。
export const maxDuration = 25;

const LINE_API_BASE = "https://api.line.me";
const STALE_PROCESSING_MS = 10 * 60 * 1000;
const POLL_LIMIT = 10;

type LineEnv = {
    channelSecret: string;
    channelAccessToken: string;
    ownerUserId: string;
};

function getLineEnv(): LineEnv {
    return {
        channelSecret: process.env.LINE_CHANNEL_SECRET || "",
        channelAccessToken: process.env.LINE_CHANNEL_ACCESS_TOKEN || "",
        ownerUserId: process.env.LINE_OWNER_USER_ID || "",
    };
}

type InboxRow = {
    id: string;
    user_id: string;
    reply_token: string | null;
    event_type: string;
    message_type: string;
    message_text: string;
    event_timestamp_ms: number;
    status: string;
    payload: Record<string, unknown>;
    result_note?: string | null;
};

type ConfigRow = {
    id: string;
    owner_user_id: string | null;
    whitelist: string[];
};

function toInboxItem(row: InboxRow): Record<string, unknown> {
    // 群組／聊天室訊息要 Push 回群組，不是回傳訊者 1:1；目標從原始事件的 source 取。
    const source = (row.payload as { source?: { type?: unknown; groupId?: unknown; roomId?: unknown } } | null)?.source;
    const targetId = source?.type === "group" && typeof source.groupId === "string" && source.groupId
        ? source.groupId
        : source?.type === "room" && typeof source.roomId === "string" && source.roomId
            ? source.roomId
            : row.user_id;
    return {
        id: row.id,
        kind: row.event_type === "follow" ? "follow" : "message",
        userId: row.user_id,
        targetId,
        replyToken: row.reply_token ?? undefined,
        text: row.message_text,
        messageType: row.message_type,
        timestampMs: row.event_timestamp_ms,
        // 圖片要用訊息 id 向 LINE 取內容（action=content）
        ...(row.message_type === "image" ? { messageId: (row.payload as { message?: { id?: unknown } } | null)?.message?.id } : {}),
    };
}

async function loadConfigRow(): Promise<LineOwnerState> {
    const res = await supabaseRestFetch<ConfigRow[]>(
        "line_bot_config?select=id,owner_user_id,whitelist&id=eq.default",
    );
    if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) {
        return { ownerUserId: null, whitelist: [] };
    }
    const row = res.data[0];
    return {
        ownerUserId: typeof row.owner_user_id === "string" ? row.owner_user_id : null,
        whitelist: Array.isArray(row.whitelist) ? row.whitelist.filter((v): v is string => typeof v === "string") : [],
    };
}

async function ensureConfigRow(): Promise<void> {
    await supabaseRestFetch("line_bot_config?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=ignore-duplicates" },
        body: JSON.stringify({ id: "default", owner_user_id: null, whitelist: [] }),
    });
}

/** 只有擁有者尚未鎖定時才把 sender 寫為擁有者（先搶先贏）。 */
async function tryAutoLockOwner(senderUserId: string): Promise<boolean> {
    const res = await supabaseRestFetch<ConfigRow[]>(
        "line_bot_config?id=eq.default&owner_user_id=is.null",
        { method: "PATCH", body: JSON.stringify({ owner_user_id: senderUserId }) },
    );
    return res.ok && Array.isArray(res.data) && res.data.length > 0;
}

/** 非白名單傳訊者也留一筆 status='ignored' 的記錄（不進輪詢），擁有者才能在 Supabase 查到他的 userId、決定要不要加白名單。 */
async function enqueueEvent(ev: ParsedLineEvent, status: "pending" | "ignored" = "pending"): Promise<boolean> {
    const row: InboxRow = {
        id: ev.id,
        user_id: ev.userId,
        reply_token: ev.replyToken ?? null,
        event_type: ev.kind,
        message_type: ev.messageType,
        message_text: ev.text,
        event_timestamp_ms: ev.timestampMs,
        status,
        payload: ev.raw as unknown as Record<string, unknown>,
    };
    const res = await supabaseRestFetch("line_inbox?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=ignore-duplicates" },
        body: JSON.stringify(row),
    });
    return res.ok;
}

/** 手機端呼叫本路由發送時用的 token 檢查：有環境 token 時必須一致；沒設環境 token 時接受手機帶來的。 */
function checkClientToken(provided: unknown, env: LineEnv): { ok: boolean; token: string } {
    const providedToken = typeof provided === "string" ? provided.trim() : "";
    if (env.channelAccessToken && providedToken && providedToken !== env.channelAccessToken) {
        return { ok: false, token: "" };
    }
    const token = providedToken || env.channelAccessToken;
    if (!token) return { ok: false, token: "" };
    return { ok: true, token };
}

async function callLineApi(path: string, token: string, body: unknown): Promise<{ ok: boolean; status: number; text: string }> {
    const res = await fetch(`${LINE_API_BASE}${path}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
    });
    const text = await res.text().catch(() => "");
    return { ok: res.ok, status: res.status, text };
}

// ── webhook（LINE 呼叫） ──────────────────────────────────────
async function handleWebhook(request: Request): Promise<NextResponse> {
    const env = getLineEnv();
    if (!env.channelSecret) {
        return NextResponse.json({ error: "line_not_configured" }, { status: 503 });
    }

    // 必須用原始 body 驗簽：先讀 text，絕對不要先 JSON.parse 再 stringify。
    const rawBody = await request.text();
    const signature = request.headers.get("x-line-signature");
    const valid = await verifyLineSignature(rawBody, env.channelSecret, signature);
    if (!valid) {
        return NextResponse.json({ error: "invalid_signature" }, { status: 401 });
    }

    let body: unknown;
    try {
        body = JSON.parse(rawBody) as unknown;
    } catch {
        return NextResponse.json({ error: "invalid_json" }, { status: 400 });
    }

    const { events } = parseLineWebhookBody(body);
    if (events.length === 0) {
        // LINE Developers Console 按「Verify」時送來空 events 探測，驗簽通過即回 200。
        return NextResponse.json({ ok: true, received: 0, enqueued: 0, ignored: 0 });
    }

    if (!getSupabaseServerConfig()) {
        // 沒有 Supabase 就沒地方放佇列；回 503 讓 LINE 重試，設定頁也會顯示未設定。
        return NextResponse.json({ error: "line_queue_unavailable" }, { status: 503 });
    }

    let ownerState: LineOwnerState;
    try {
        ownerState = await loadConfigRow();
    } catch (err) {
        console.error(`[line] load config failed: ${formatSupabaseRestError(err)}`);
        return NextResponse.json({ error: "line_store_error" }, { status: 503 });
    }

    let enqueued = 0;
    let ignored = 0;
    for (const ev of events) {
        if (ev.kind === "ignore") continue;
        if (!isLineSenderAllowed(ev.userId, ownerState, env.ownerUserId)) {
            ignored++;
            // 留一筆 ignored 記錄，擁有者才能在 Supabase 查到他的 userId 加白名單。
            await enqueueEvent(ev, "ignored").catch(() => {});
            continue;
        }
        if (shouldAutoLockOwner(ownerState, env.ownerUserId)) {
            await ensureConfigRow();
            const locked = await tryAutoLockOwner(ev.userId);
            if (locked) {
                ownerState = { ...ownerState, ownerUserId: ev.userId };
            } else {
                // 另一位先鎖定了：重讀再判斷
                ownerState = await loadConfigRow();
                if (!isLineSenderAllowed(ev.userId, ownerState, env.ownerUserId)) {
                    ignored++;
                    continue;
                }
            }
        }
        try {
            const ok = await enqueueEvent(ev);
            if (ok) enqueued++;
        } catch (err) {
            console.error(`[line] enqueue failed: ${formatSupabaseRestError(err)}`);
        }
    }

    return NextResponse.json({ ok: true, received: events.length, enqueued, ignored });
}

// ── 手機端動作（JSON） ────────────────────────────────────────
async function handleClientAction(body: Record<string, unknown>): Promise<NextResponse> {
    const env = getLineEnv();
    const action = typeof body.action === "string" ? body.action : "";

    if (action === "send") {
        const mode = body.mode === "push" ? "push" : "reply";
        const tokenCheck = checkClientToken(body.token, env);
        if (!tokenCheck.ok) {
            return NextResponse.json({ error: "line_token_missing" }, { status: 503 });
        }
        const messages = body.messages;
        if (!Array.isArray(messages) || messages.length === 0 || messages.length > 5) {
            return NextResponse.json({ error: "invalid_messages" }, { status: 400 });
        }
        try {
            if (mode === "reply") {
                const replyToken = typeof body.replyToken === "string" ? body.replyToken : "";
                if (!replyToken) return NextResponse.json({ error: "missing_reply_token" }, { status: 400 });
                const res = await callLineApi("/v2/bot/message/reply", tokenCheck.token, { replyToken, messages });
                if (!res.ok) {
                    if (res.status === 400 && /invalid reply token/i.test(res.text)) {
                        return NextResponse.json({ ok: false, error: "invalid_reply_token" });
                    }
                    return NextResponse.json({ ok: false, error: "line_api_error", message: res.text.slice(0, 200) }, { status: 502 });
                }
                return NextResponse.json({ ok: true });
            }
            const to = typeof body.to === "string" ? body.to : "";
            if (!to) return NextResponse.json({ error: "missing_to" }, { status: 400 });
            const res = await callLineApi("/v2/bot/message/push", tokenCheck.token, { to, messages });
            if (!res.ok) {
                return NextResponse.json({ ok: false, error: "line_api_error", message: res.text.slice(0, 200) }, { status: 502 });
            }
            return NextResponse.json({ ok: true });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error(`[line] send failed: ${msg}`);
            return NextResponse.json({ ok: false, error: "line_api_error", message: msg.slice(0, 200) }, { status: 502 });
        }
    }

    if (action === "ack") {
        const tokenCheck = checkClientToken(body.token, env);
        if (!tokenCheck.ok) return NextResponse.json({ error: "line_token_missing" }, { status: 503 });
        const id = typeof body.id === "string" ? body.id : "";
        const status = body.status === "failed" ? "failed" : "done";
        if (!id) return NextResponse.json({ error: "missing_id" }, { status: 400 });
        if (!getSupabaseServerConfig()) return NextResponse.json({ error: "line_queue_unavailable" }, { status: 503 });
        const res = await supabaseRestFetch(`line_inbox?id=eq.${encodeURIComponent(id)}`, {
            method: "PATCH",
            body: JSON.stringify({ status, result_note: typeof body.note === "string" ? body.note.slice(0, 500) : null }),
        });
        if (!res.ok) return NextResponse.json({ error: "line_store_error" }, { status: 503 });
        return NextResponse.json({ ok: true });
    }

    if (action === "save-config") {
        const tokenCheck = checkClientToken(body.token, env);
        if (!tokenCheck.ok) return NextResponse.json({ error: "line_token_missing" }, { status: 503 });
        if (!getSupabaseServerConfig()) return NextResponse.json({ error: "line_queue_unavailable" }, { status: 503 });
        const whitelist = Array.isArray(body.whitelist)
            ? (body.whitelist as unknown[]).filter((v): v is string => typeof v === "string").map(v => v.trim()).filter(Boolean)
            : [];
        await ensureConfigRow();
        const res = await supabaseRestFetch("line_bot_config?on_conflict=id", {
            method: "POST",
            headers: { Prefer: "resolution=merge-duplicates" },
            body: JSON.stringify({ id: "default", whitelist }),
        });
        if (!res.ok) return NextResponse.json({ error: "line_store_error" }, { status: 503 });
        return NextResponse.json({ ok: true });
    }

    if (action === "reset-owner") {
        const tokenCheck = checkClientToken(body.token, env);
        if (!tokenCheck.ok) return NextResponse.json({ error: "line_token_missing" }, { status: 503 });
        if (!getSupabaseServerConfig()) return NextResponse.json({ error: "line_queue_unavailable" }, { status: 503 });
        const res = await supabaseRestFetch("line_bot_config?id=eq.default", {
            method: "PATCH",
            body: JSON.stringify({ owner_user_id: null }),
        });
        if (!res.ok) return NextResponse.json({ error: "line_store_error" }, { status: 503 });
        return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "unknown_action" }, { status: 400 });
}

export async function POST(request: Request) {
    try {
        // 有簽名頭的就是 LINE webhook；沒有的是手機端 JSON 動作。
        if (request.headers.has("x-line-signature")) {
            return await handleWebhook(request);
        }
        let body: Record<string, unknown>;
        try {
            body = (await request.json()) as Record<string, unknown>;
        } catch {
            return NextResponse.json({ error: "invalid_json" }, { status: 400 });
        }
        if (!body || typeof body !== "object") {
            return NextResponse.json({ error: "invalid_json" }, { status: 400 });
        }
        return await handleClientAction(body);
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[line] POST failed: ${msg}`);
        return NextResponse.json({ error: "internal", message: msg.slice(0, 200) }, { status: 500 });
    }
}

// ── 手機端查詢（GET） ─────────────────────────────────────────
export async function GET(request: Request) {
    try {
        const url = new URL(request.url);
        const action = url.searchParams.get("action") || "";
        const env = getLineEnv();

        if (action === "status") {
            const supabase = getSupabaseServerConfig();
            let queuePending: number | null = null;
            let ownerLocked = false;
            if (supabase) {
                const cfg = await loadConfigRow();
                ownerLocked = !!cfg.ownerUserId || !!env.ownerUserId;
                const pendingRes = await supabaseRestFetch<InboxRow[]>(
                    "line_inbox?select=id&status=eq.pending&limit=100",
                );
                if (pendingRes.ok && Array.isArray(pendingRes.data)) {
                    queuePending = pendingRes.data.length;
                }
            }
            return NextResponse.json({
                ok: true,
                configured: {
                    secret: !!env.channelSecret,
                    token: !!env.channelAccessToken,
                    supabase: !!supabase,
                },
                queuePending,
                ownerLocked,
            });
        }

        // 手機取 LINE 使用者傳來的圖片（LINE 圖片只能帶權杖向 api-data 拿，手機直接拿會被擋）。
        // 只收數字訊息 id、只回圖片、5MB 上限、8 秒逾時、不快取不記錄。
        if (action === "content") {
            const tokenCheck = checkClientToken(url.searchParams.get("token"), env);
            if (!tokenCheck.ok) return NextResponse.json({ error: "line_token_missing" }, { status: 503 });
            const messageId = url.searchParams.get("id") || "";
            if (!/^\d{1,24}$/.test(messageId)) return NextResponse.json({ error: "invalid_id" }, { status: 400 });
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 8000);
            try {
                const res = await fetch(`https://api-data.line.me/v2/bot/message/${messageId}/content`, {
                    headers: { Authorization: `Bearer ${tokenCheck.token}` },
                    signal: ctrl.signal,
                    cache: "no-store",
                });
                const type = res.headers.get("content-type") || "";
                if (!res.ok || !type.startsWith("image/")) return NextResponse.json({ error: "content_unavailable", status: res.status }, { status: 502 });
                const len = Number(res.headers.get("content-length") || 0);
                if (len > 5 * 1024 * 1024) return NextResponse.json({ error: "too_large" }, { status: 413 });
                const buf = await res.arrayBuffer();
                if (buf.byteLength > 5 * 1024 * 1024) return NextResponse.json({ error: "too_large" }, { status: 413 });
                return new NextResponse(buf, { status: 200, headers: { "Content-Type": type, "Cache-Control": "no-store" } });
            } catch {
                return NextResponse.json({ error: "content_timeout" }, { status: 504 });
            } finally {
                clearTimeout(timer);
            }
        }

        if (action === "poll" || action === "config") {
            const tokenCheck = checkClientToken(url.searchParams.get("token"), env);
            if (!tokenCheck.ok) {
                return NextResponse.json({ error: "line_token_missing" }, { status: 503 });
            }
            if (!getSupabaseServerConfig()) {
                return NextResponse.json({ error: "line_queue_unavailable" }, { status: 503 });
            }
            const cfg = await loadConfigRow();
            const pendingRes = await supabaseRestFetch<InboxRow[]>(
                "line_inbox?select=id&status=eq.pending&limit=100",
            );
            const queuePending = pendingRes.ok && Array.isArray(pendingRes.data) ? pendingRes.data.length : 0;
            const config = { ownerUserId: cfg.ownerUserId, whitelist: cfg.whitelist, queuePending };

            if (action === "config") {
                return NextResponse.json({ ok: true, ...config });
            }

            // 1. 超過 10 分鐘還在 processing 的放回 pending（手機中途關掉的保險）。
            const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS).toISOString();
            await supabaseRestFetch(
                `line_inbox?status=eq.processing&updated_at=lt.${encodeURIComponent(staleBefore)}`,
                { method: "PATCH", body: JSON.stringify({ status: "pending" }) },
            );
            // 2. 取最舊的 pending，認領為 processing。
            const listRes = await supabaseRestFetch<InboxRow[]>(
                `line_inbox?select=id,user_id,reply_token,event_type,message_type,message_text,event_timestamp_ms,payload,status&status=eq.pending&order=created_at.asc&limit=${POLL_LIMIT}`,
            );
            if (!listRes.ok || !Array.isArray(listRes.data)) {
                return NextResponse.json({ error: "line_store_error" }, { status: 503 });
            }
            const rows = listRes.data;
            if (rows.length > 0) {
                const ids = rows.map(r => encodeURIComponent(r.id)).join(",");
                await supabaseRestFetch(
                    `line_inbox?id=in.(${ids})&status=eq.pending`,
                    { method: "PATCH", body: JSON.stringify({ status: "processing" }) },
                );
            }
            return NextResponse.json({ ok: true, items: rows.map(toInboxItem), config });
        }

        return NextResponse.json({ error: "unknown_action" }, { status: 400 });
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[line] GET failed: ${msg}`);
        return NextResponse.json({ error: "internal", message: msg.slice(0, 200) }, { status: 500 });
    }
}
