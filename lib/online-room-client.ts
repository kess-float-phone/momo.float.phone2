// 聯機房間客戶端：房間後設資料走自己的服務端路由（登入/封禁/准入校驗），
// 房內訊息走瀏覽器直連 Supabase Realtime（broadcast + presence，不落庫）。
// 自定義 APP 橋與遊戲大廳橋共用這一份實現。

import { RealtimeChannel, RealtimeClient } from "@supabase/realtime-js";

import { fetchCurrentAccount, type AccountProfile } from "./account-client";

export type OnlineRoomInfo = {
  id: string;
  code: string;
  channel: string;
  namespace: string;
  hostUserId: string;
  hostName: string;
  title: string;
  maxPlayers: number;
  meta: Record<string, unknown>;
  isHost: boolean;
  createdAt: string;
};

export type OnlineRoomPlayer = {
  userId: string;
  name: string;
  isHost: boolean;
  joinedAt: number;
};

export type OnlineRoomEvents = {
  onMessage?: (message: { from: { userId: string; name: string }; payload: unknown; sentAt: number }) => void;
  onPlayers?: (players: OnlineRoomPlayer[]) => void;
  onState?: (state: Record<string, unknown>) => void;
  onClosed?: (reason: "host_closed" | "host_left" | "kicked" | "connection_lost") => void;
};

type OnlineConfig = { supabaseUrl: string; anonKey: string };

const HOST_LEAVE_GRACE_MS = 30_000;
// 玩家瞬斷寬限：iOS Safari 鎖屏/切後臺會掛起 WebSocket，presence 短暫消失後又回來。
// 寬限期內不把"離開"上報給應用——否則應用會把重連的原局玩家當新人處理（狼人殺踢人事故）。
const PEER_LEAVE_GRACE_MS = 20_000;
const STATE_REBROADCAST_DEBOUNCE_MS = 600;
const SEND_WINDOW_MS = 1000;
const SEND_WINDOW_MAX = 25;
const MAX_PAYLOAD_CHARS = 16_000;

let _configPromise: Promise<OnlineConfig | null> | null = null;

async function fetchOnlineConfig(): Promise<OnlineConfig | null> {
  if (!_configPromise) {
    _configPromise = (async () => {
      try {
        const response = await fetch("/api/online/config", { cache: "no-store" });
        const data = await response.json().catch(() => ({})) as {
          configured?: boolean; supabaseUrl?: string; anonKey?: string;
        };
        if (data.configured && data.supabaseUrl && data.anonKey) {
          return { supabaseUrl: data.supabaseUrl, anonKey: data.anonKey };
        }
        return null;
      } catch {
        _configPromise = null;
        return null;
      }
    })();
  }
  return _configPromise;
}

export async function isOnlinePlayAvailable(): Promise<boolean> {
  return (await fetchOnlineConfig()) !== null;
}

async function requireAccount(): Promise<AccountProfile> {
  const result = await fetchCurrentAccount();
  if (!result.ok || !result.account) throw new Error("聯機功能需要先登入帳號。");
  if (result.account.status === "disabled") throw new Error("當前帳號已被停用。");
  return result.account;
}

async function roomApi(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch("/api/online/rooms", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok || data.ok !== true) {
    throw new Error(String(data.error ?? `聯機房間介面失敗（HTTP ${response.status}）`));
  }
  return data;
}

/** 一個已連線的聯機房間。用完必須呼叫 leave()（宿主在 APP/遊戲關閉時兜底）。 */
export class OnlineRoomConnection {
  readonly info: OnlineRoomInfo;
  readonly selfUserId: string;
  readonly selfName: string;

  private client: RealtimeClient;
  private channel: RealtimeChannel;
  private events: OnlineRoomEvents;
  private playersMap = new Map<string, OnlineRoomPlayer>();
  private currentState: Record<string, unknown> = {};
  private hostLeaveTimer: number | null = null;
  private stateRebroadcastTimer: number | null = null;
  private sendTimestamps: number[] = [];
  private closed = false;
  // 瞬斷寬限：presence 裡暫時消失的玩家 → 定時器；寬限內回來就取消，不驚動應用
  private pendingLeaveTimers = new Map<string, number>();
  private rawPresentIds = new Set<string>();
  private selfPresencePayload: { userId: string; name: string; isHost: boolean; joinedAt: number } | null = null;
  private visibilityHandler: (() => void) | null = null;

  private constructor(input: {
    info: OnlineRoomInfo;
    account: AccountProfile;
    client: RealtimeClient;
    channel: RealtimeChannel;
    events: OnlineRoomEvents;
  }) {
    this.info = input.info;
    this.selfUserId = input.account.id;
    this.selfName = input.account.displayName || input.account.username;
    this.client = input.client;
    this.channel = input.channel;
    this.events = input.events;
  }

  static async create(input: {
    namespace: string;
    title?: string;
    maxPlayers?: number;
    meta?: Record<string, unknown>;
  }, events: OnlineRoomEvents = {}): Promise<OnlineRoomConnection> {
    const account = await requireAccount();
    const data = await roomApi({
      action: "create",
      namespace: input.namespace,
      title: input.title ?? "",
      maxPlayers: input.maxPlayers ?? 8,
      meta: input.meta ?? {},
    });
    return OnlineRoomConnection.connect(data.room as OnlineRoomInfo, account, events);
  }

  static async join(input: { namespace: string; code: string }, events: OnlineRoomEvents = {}): Promise<OnlineRoomConnection> {
    const account = await requireAccount();
    const data = await roomApi({ action: "join", namespace: input.namespace, code: input.code });
    return OnlineRoomConnection.connect(data.room as OnlineRoomInfo, account, events);
  }

  private static async connect(
    info: OnlineRoomInfo,
    account: AccountProfile,
    events: OnlineRoomEvents,
  ): Promise<OnlineRoomConnection> {
    const config = await fetchOnlineConfig();
    if (!config) throw new Error("站點未配置聯機（缺少 SUPABASE_ANON_KEY）。");

    const realtimeUrl = `${config.supabaseUrl.replace(/^http/, "ws")}/realtime/v1`;
    const client = new RealtimeClient(realtimeUrl, {
      params: { apikey: config.anonKey },
      heartbeatIntervalMs: 25_000,
    });
    const channel = client.channel(info.channel, {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: account.id },
      },
    });

    const connection = new OnlineRoomConnection({ info, account, client, channel, events });
    connection.wireChannel();

    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error("連線聯機服務超時。")), 15_000);
      channel.subscribe(async (status, err) => {
        if (status === "SUBSCRIBED") {
          window.clearTimeout(timeout);
          try {
            connection.selfPresencePayload = {
              userId: account.id,
              name: account.displayName || account.username,
              isHost: info.isHost,
              joinedAt: Date.now(),
            };
            await channel.track(connection.selfPresencePayload);
            resolve();
          } catch (trackErr) {
            reject(trackErr instanceof Error ? trackErr : new Error(String(trackErr)));
          }
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          window.clearTimeout(timeout);
          reject(new Error(err?.message || "聯機通道連線失敗。"));
        }
      });
    }).catch(err => {
      connection.teardown();
      throw err;
    });

    // 滿員校驗：presence 同步後如果除自己外已達上限，退房
    if (!info.isHost) {
      await connection.waitForFirstSync();
      const others = connection.players().filter(player => player.userId !== account.id);
      if (others.length >= info.maxPlayers) {
        connection.teardown();
        throw new Error("房間已滿。");
      }
    }

    return connection;
  }

  private firstSyncResolve: (() => void) | null = null;
  private firstSyncDone = false;

  private waitForFirstSync(): Promise<void> {
    if (this.firstSyncDone) return Promise.resolve();
    return new Promise(resolve => {
      this.firstSyncResolve = resolve;
      window.setTimeout(() => { this.firstSyncDone = true; resolve(); }, 3000);
    });
  }

  private wireChannel(): void {
    this.channel.on("presence", { event: "sync" }, () => {
      const state = this.channel.presenceState<{ userId: string; name: string; isHost: boolean; joinedAt: number }>();
      this.rawPresentIds = new Set<string>();
      let changed = false;
      let rejoined = false;
      for (const presences of Object.values(state)) {
        for (const presence of presences) {
          if (!presence.userId) continue;
          this.rawPresentIds.add(presence.userId);
          // 瞬斷的玩家回來了：取消離開寬限，不驚動應用（但要給 TA 補發狀態）
          const pending = this.pendingLeaveTimers.get(presence.userId);
          if (pending !== undefined) {
            window.clearTimeout(pending);
            this.pendingLeaveTimers.delete(presence.userId);
            rejoined = true;
          }
          if (!this.playersMap.has(presence.userId)) changed = true;
          this.playersMap.set(presence.userId, {
            userId: presence.userId,
            name: presence.name || "玩家",
            isHost: presence.userId === this.info.hostUserId,
            joinedAt: Number(presence.joinedAt) || this.playersMap.get(presence.userId)?.joinedAt || Date.now(),
          });
        }
      }
      // presence 裡消失的玩家：進入寬限期（iOS 掛起重連的常態），到點仍未回來才真正移除
      for (const userId of this.playersMap.keys()) {
        if (this.rawPresentIds.has(userId) || this.pendingLeaveTimers.has(userId)) continue;
        const timer = window.setTimeout(() => {
          this.pendingLeaveTimers.delete(userId);
          if (this.closed || this.rawPresentIds.has(userId)) return;
          this.playersMap.delete(userId);
          this.watchHostPresence();
          this.events.onPlayers?.(this.players());
        }, PEER_LEAVE_GRACE_MS);
        this.pendingLeaveTimers.set(userId, timer);
      }
      if (!this.firstSyncDone) {
        this.firstSyncDone = true;
        this.firstSyncResolve?.();
      }
      this.watchHostPresence();
      if (changed) this.events.onPlayers?.(this.players());
      // 房主：有人進來（或瞬斷重連）後補發一次權威狀態（去抖，避免連環重發）——
      // 重連玩家靠這份快照找回掛起期間錯過的狀態
      if (this.info.isHost && (changed || rejoined) && Object.keys(this.currentState).length > 0) {
        this.scheduleStateRebroadcast();
      }
    });

    // iOS 鎖屏/切後臺會掛起 WebSocket；頁面恢復可見時立即重連 + 重報 presence，
    // 把"掉線視窗"壓到最短（不然要等下一個心跳週期才發現連線死了）
    if (typeof document !== "undefined") {
      this.visibilityHandler = () => {
        if (document.visibilityState !== "visible" || this.closed) return;
        try {
          this.client.connect();
          if (this.selfPresencePayload) void this.channel.track(this.selfPresencePayload).catch(() => {});
        } catch { /* 盡力而為 */ }
      };
      document.addEventListener("visibilitychange", this.visibilityHandler);
    }

    this.channel.on("broadcast", { event: "msg" }, ({ payload }) => {
      const record = payload as { from?: { userId?: string; name?: string }; payload?: unknown; sentAt?: number };
      if (!record?.from?.userId || record.from.userId === this.selfUserId) return;
      this.events.onMessage?.({
        from: { userId: String(record.from.userId), name: String(record.from.name ?? "玩家") },
        payload: record.payload,
        sentAt: Number(record.sentAt) || Date.now(),
      });
    });

    this.channel.on("broadcast", { event: "state" }, ({ payload }) => {
      const record = payload as { state?: Record<string, unknown>; from?: string };
      // 只認房主發出的權威狀態
      if (record?.from !== this.info.hostUserId || !record.state || typeof record.state !== "object") return;
      this.currentState = record.state;
      this.events.onState?.(this.currentState);
    });

    this.channel.on("broadcast", { event: "kick" }, ({ payload }) => {
      const record = payload as { userId?: string; from?: string };
      if (record?.from !== this.info.hostUserId) return;
      if (record.userId === this.selfUserId) {
        this.finish("kicked");
      }
    });

    this.channel.on("broadcast", { event: "closed" }, ({ payload }) => {
      const record = payload as { from?: string };
      if (record?.from !== this.info.hostUserId) return;
      this.finish("host_closed");
    });
  }

  private watchHostPresence(): void {
    if (this.info.isHost) return;
    const hostPresent = this.playersMap.has(this.info.hostUserId);
    if (hostPresent) {
      if (this.hostLeaveTimer !== null) {
        window.clearTimeout(this.hostLeaveTimer);
        this.hostLeaveTimer = null;
      }
      return;
    }
    if (this.hostLeaveTimer !== null || this.closed) return;
    this.hostLeaveTimer = window.setTimeout(() => {
      this.hostLeaveTimer = null;
      if (!this.playersMap.has(this.info.hostUserId)) this.finish("host_left");
    }, HOST_LEAVE_GRACE_MS);
  }

  private scheduleStateRebroadcast(): void {
    if (this.stateRebroadcastTimer !== null) return;
    this.stateRebroadcastTimer = window.setTimeout(() => {
      this.stateRebroadcastTimer = null;
      if (this.closed) return;
      void this.channel.send({
        type: "broadcast",
        event: "state",
        payload: { state: this.currentState, from: this.selfUserId },
      });
    }, STATE_REBROADCAST_DEBOUNCE_MS);
  }

  players(): OnlineRoomPlayer[] {
    return [...this.playersMap.values()].sort((a, b) => a.joinedAt - b.joinedAt);
  }

  state(): Record<string, unknown> {
    return this.currentState;
  }

  private assertSendable(payload: unknown): void {
    if (this.closed) throw new Error("房間連線已關閉。");
    const serialized = JSON.stringify(payload ?? null);
    if (serialized.length > MAX_PAYLOAD_CHARS) {
      throw new Error(`訊息過大（上限 ${MAX_PAYLOAD_CHARS} 字元）。`);
    }
    const now = Date.now();
    this.sendTimestamps = this.sendTimestamps.filter(ts => now - ts < SEND_WINDOW_MS);
    if (this.sendTimestamps.length >= SEND_WINDOW_MAX) {
      throw new Error(`傳送太頻繁（每秒上限 ${SEND_WINDOW_MAX} 條）。`);
    }
    this.sendTimestamps.push(now);
  }

  async send(payload: unknown): Promise<void> {
    this.assertSendable(payload);
    await this.channel.send({
      type: "broadcast",
      event: "msg",
      payload: { from: { userId: this.selfUserId, name: this.selfName }, payload, sentAt: Date.now() },
    });
  }

  /** 房主權威狀態：整份替換並廣播；新進玩家自動收到最新一份。 */
  async setState(state: Record<string, unknown>): Promise<void> {
    if (!this.info.isHost) throw new Error("只有房主可以寫房間狀態。");
    if (!state || typeof state !== "object" || Array.isArray(state)) throw new Error("state 必須是物件。");
    this.assertSendable(state);
    this.currentState = state;
    this.events.onState?.(this.currentState);
    await this.channel.send({
      type: "broadcast",
      event: "state",
      payload: { state, from: this.selfUserId },
    });
  }

  async kick(userId: string): Promise<void> {
    if (!this.info.isHost) throw new Error("只有房主可以踢人。");
    const target = String(userId ?? "").trim();
    if (!target || target === this.selfUserId) throw new Error("userId 無效。");
    await roomApi({ action: "kick", namespace: this.info.namespace, roomId: this.info.id, userId: target });
    await this.channel.send({ type: "broadcast", event: "kick", payload: { userId: target, from: this.selfUserId } });
  }

  async close(): Promise<void> {
    if (!this.info.isHost) throw new Error("只有房主可以關閉房間。");
    await roomApi({ action: "close", namespace: this.info.namespace, roomId: this.info.id }).catch(() => undefined);
    await this.channel.send({ type: "broadcast", event: "closed", payload: { from: this.selfUserId } }).catch(() => undefined);
    this.finish("host_closed", { silent: true });
  }

  leave(): void {
    if (this.info.isHost) {
      // 房主直接離開視為關房（非同步盡力通知，不阻塞解除安裝路徑）
      void roomApi({ action: "close", namespace: this.info.namespace, roomId: this.info.id }).catch(() => undefined);
      void this.channel.send({ type: "broadcast", event: "closed", payload: { from: this.selfUserId } }).catch(() => undefined);
    }
    this.teardown();
  }

  private finish(reason: "host_closed" | "host_left" | "kicked" | "connection_lost", options?: { silent?: boolean }): void {
    if (this.closed) return;
    this.teardown();
    if (!options?.silent) this.events.onClosed?.(reason);
  }

  private teardown(): void {
    this.closed = true;
    if (this.hostLeaveTimer !== null) window.clearTimeout(this.hostLeaveTimer);
    if (this.stateRebroadcastTimer !== null) window.clearTimeout(this.stateRebroadcastTimer);
    for (const timer of this.pendingLeaveTimers.values()) window.clearTimeout(timer);
    this.pendingLeaveTimers.clear();
    if (this.visibilityHandler && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.visibilityHandler);
      this.visibilityHandler = null;
    }
    try { void this.channel.unsubscribe(); } catch { /* noop */ }
    try { this.client.disconnect(); } catch { /* noop */ }
  }

  get isClosed(): boolean {
    return this.closed;
  }
}

// ── 非同步共享文件（cloud 層）──

export async function onlineCloudApi(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch("/api/online/docs", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok || data.ok !== true) {
    throw new Error(String(data.error ?? `雲端共享資料介面失敗（HTTP ${response.status}）`));
  }
  return data;
}
