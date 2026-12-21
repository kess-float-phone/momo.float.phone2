import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";

import { getCurrentAccount } from "@/lib/server/account-auth";
import { encodeSupabaseFilter, formatSupabaseRestError, getSupabaseServerConfig, supabaseRestFetch } from "@/lib/server/supabase-rest";
import { isSelfHostedModeEnabled } from "@/lib/self-hosting";

// 聯機房間：建房/加入/關房/踢人。訊息本體不經過這裡（瀏覽器直連
// Supabase Realtime broadcast），本路由只管房間後設資料與准入控制。

type RoomRow = {
  id: string;
  code: string;
  channel: string;
  namespace: string;
  host_user_id: string;
  host_name: string;
  title: string;
  max_players: number;
  meta: Record<string, unknown>;
  banned_user_ids: string[];
  status: "open" | "closed";
  created_at: string;
};

const ROOM_COLUMNS = "id,code,channel,namespace,host_user_id,host_name,title,max_players,meta,banned_user_ids,status,created_at";
const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // 去掉易混淆的 0O1IL

function makeRoomCode(): string {
  const bytes = randomBytes(4);
  let code = "";
  for (let i = 0; i < 4; i += 1) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return code;
}

function normalizeNamespace(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!/^(custom_app|game):[\w.-]{1,120}$/.test(raw)) return "";
  return raw;
}

function publicRoom(row: RoomRow, viewerId: string) {
  return {
    id: row.id,
    code: row.code,
    channel: row.channel,
    namespace: row.namespace,
    hostUserId: row.host_user_id,
    hostName: row.host_name,
    title: row.title,
    maxPlayers: row.max_players,
    meta: row.meta ?? {},
    isHost: row.host_user_id === viewerId,
    createdAt: row.created_at,
  };
}

async function closeStaleRooms(): Promise<void> {
  const cutoff = new Date(Date.now() - ROOM_TTL_MS).toISOString();
  await supabaseRestFetch(
    `online_rooms?status=eq.open&created_at=lt.${encodeURIComponent(cutoff)}`,
    { method: "PATCH", body: JSON.stringify({ status: "closed", closed_at: new Date().toISOString(), updated_at: new Date().toISOString() }) },
  ).catch(() => undefined);
}

export async function POST(request: NextRequest) {
  try {
    if (isSelfHostedModeEnabled()) {
      return NextResponse.json({ ok: false, error: "聯機房間需要帳號系統（聯機模式），單機模式暫不支援。" }, { status: 400 });
    }
    if (!getSupabaseServerConfig()) {
      return NextResponse.json({ ok: false, error: "服務端未配置 Supabase。" }, { status: 503 });
    }
    const account = await getCurrentAccount(request);
    if (!account) {
      return NextResponse.json({ ok: false, error: "請先登入帳號再使用聯機功能。" }, { status: 401 });
    }
    if (account.status === "disabled") {
      return NextResponse.json({ ok: false, error: "目前帳號已被停用。" }, { status: 403 });
    }

    const body = await request.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(body.action ?? "").trim();
    const namespace = normalizeNamespace(body.namespace);
    if (!namespace) {
      return NextResponse.json({ ok: false, error: "namespace 無效。" }, { status: 400 });
    }

    if (action === "create") {
      await closeStaleRooms();
      // 同命名空間下同一使用者只保留一個開放房間：舊房自動關閉
      await supabaseRestFetch(
        `online_rooms?namespace=eq.${encodeSupabaseFilter(namespace)}&host_user_id=eq.${encodeSupabaseFilter(account.id)}&status=eq.open`,
        { method: "PATCH", body: JSON.stringify({ status: "closed", closed_at: new Date().toISOString(), updated_at: new Date().toISOString() }) },
      ).catch(() => undefined);

      const maxPlayersRaw = Number(body.maxPlayers ?? 8);
      const maxPlayers = Number.isFinite(maxPlayersRaw) ? Math.max(2, Math.min(32, Math.round(maxPlayersRaw))) : 8;
      const title = String(body.title ?? "").slice(0, 80);
      const meta = body.meta && typeof body.meta === "object" && !Array.isArray(body.meta) ? body.meta as Record<string, unknown> : {};
      if (JSON.stringify(meta).length > 4000) {
        return NextResponse.json({ ok: false, error: "meta 過大（上限 4000 字元）。" }, { status: 400 });
      }

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const row: RoomRow = {
          id: `room_${Date.now().toString(36)}_${randomBytes(5).toString("hex")}`,
          code: makeRoomCode(),
          channel: `olroom_${randomBytes(16).toString("hex")}`,
          namespace,
          host_user_id: account.id,
          host_name: account.displayName || account.username,
          title,
          max_players: maxPlayers,
          meta,
          banned_user_ids: [],
          status: "open",
          created_at: new Date().toISOString(),
        };
        const insert = await supabaseRestFetch<RoomRow[]>("online_rooms", {
          method: "POST",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify([row]),
        });
        if (insert.ok) {
          return NextResponse.json({ ok: true, room: publicRoom(insert.data[0] ?? row, account.id) });
        }
        // 房號撞車（部分唯一索引衝突）才重試，其他錯誤直接拋
        if (!/duplicate|unique/i.test(insert.error)) {
          return NextResponse.json({ ok: false, error: insert.error }, { status: 500 });
        }
      }
      return NextResponse.json({ ok: false, error: "房號分配失敗，請重試。" }, { status: 500 });
    }

    if (action === "join") {
      const code = String(body.code ?? "").trim().toUpperCase();
      if (!/^[A-Z0-9]{4}$/.test(code)) {
        return NextResponse.json({ ok: false, error: "房號格式不對（4 位字母數字）。" }, { status: 400 });
      }
      const found = await supabaseRestFetch<RoomRow[]>(
        `online_rooms?namespace=eq.${encodeSupabaseFilter(namespace)}&code=eq.${encodeSupabaseFilter(code)}&status=eq.open&select=${ROOM_COLUMNS}&limit=1`,
      );
      if (!found.ok) return NextResponse.json({ ok: false, error: found.error }, { status: 500 });
      const room = found.data[0];
      if (!room) return NextResponse.json({ ok: false, error: "房間不存在或已關閉。" }, { status: 404 });
      if ((room.banned_user_ids ?? []).includes(account.id)) {
        return NextResponse.json({ ok: false, error: "你已被房主移出該房間。" }, { status: 403 });
      }
      return NextResponse.json({ ok: true, room: publicRoom(room, account.id) });
    }

    if (action === "close" || action === "kick") {
      const roomId = String(body.roomId ?? "").trim();
      if (!roomId) return NextResponse.json({ ok: false, error: "缺少 roomId。" }, { status: 400 });
      const found = await supabaseRestFetch<RoomRow[]>(
        `online_rooms?id=eq.${encodeSupabaseFilter(roomId)}&namespace=eq.${encodeSupabaseFilter(namespace)}&select=${ROOM_COLUMNS}&limit=1`,
      );
      if (!found.ok) return NextResponse.json({ ok: false, error: found.error }, { status: 500 });
      const room = found.data[0];
      if (!room) return NextResponse.json({ ok: false, error: "房間不存在。" }, { status: 404 });
      if (room.host_user_id !== account.id) {
        return NextResponse.json({ ok: false, error: "只有房主可以執行該操作。" }, { status: 403 });
      }

      if (action === "close") {
        await supabaseRestFetch(`online_rooms?id=eq.${encodeSupabaseFilter(roomId)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "closed", closed_at: new Date().toISOString(), updated_at: new Date().toISOString() }),
        });
        return NextResponse.json({ ok: true });
      }

      const targetId = String(body.userId ?? "").trim();
      if (!targetId || targetId === account.id) {
        return NextResponse.json({ ok: false, error: "userId 無效。" }, { status: 400 });
      }
      const banned = Array.from(new Set([...(room.banned_user_ids ?? []), targetId])).slice(0, 200);
      await supabaseRestFetch(`online_rooms?id=eq.${encodeSupabaseFilter(roomId)}`, {
        method: "PATCH",
        body: JSON.stringify({ banned_user_ids: banned, updated_at: new Date().toISOString() }),
      });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: false, error: "未知 action。" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: formatSupabaseRestError(err) },
      { status: 500 },
    );
  }
}
