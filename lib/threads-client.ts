// lib/threads-client.ts — 脆（Threads）App 的裝置端資料：權杖、貼文快取、角色回覆。
// 只讀自己的貼文（官方 Threads API，經 app/api/threads 代理）。
// 權杖只存在本機 kv，不進備份（見 data-management/modules.ts 的排除清單）。
// 角色回覆只存在本機，不會發到 Threads。

import { kvGet, kvRemove, kvSet, registerKvMigration } from "./kv-db";

export type ThreadsAuth = {
  token: string;
  username: string;
  savedAt: number;
  /** 上次成功延長權杖的時間 */
  refreshedAt?: number;
  /** 預估到期時間（延長成功後才知道） */
  expiresAt?: number;
};

export type ThreadsPost = {
  id: string;
  text?: string;
  timestamp?: string;
  permalink?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
};

export type ThreadsReply = {
  id: string;
  postId: string;
  characterId: string;
  characterName: string;
  text: string;
  createdAt: number;
};

const AUTH_KEY = "float_threads_auth_v1";
const POSTS_KEY = "float_threads_posts_v1";
const REPLIES_KEY = "float_threads_replies_v1";
/** 每篇貼文最多保留幾則角色回覆 */
const MAX_REPLIES_PER_POST = 20;
/** 距上次延長超過這麼久就自動再延長一次（長效權杖效期 60 天） */
const REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

registerKvMigration(AUTH_KEY);
registerKvMigration(POSTS_KEY);
registerKvMigration(REPLIES_KEY);

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = kvGet(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function loadThreadsAuth(): ThreadsAuth | null {
  const auth = readJson<ThreadsAuth | null>(AUTH_KEY, null);
  return auth && typeof auth.token === "string" && auth.token ? auth : null;
}

export const THREADS_REPLIES_CHANGED_EVENT = "float-threads-replies-changed";
const PROXY_TIMEOUT_MS = 40_000;

function saveThreadsAuth(auth: ThreadsAuth): void {
  kvSet(AUTH_KEY, JSON.stringify(auth));
}

/** 貼文逐欄檢查：缺欄位、型別錯的補空，沒有編號的略過 */
export function normalizeThreadsPosts(raw: unknown): ThreadsPost[] {
  if (!Array.isArray(raw)) return [];
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  return raw.flatMap((entry): ThreadsPost[] => {
    const post = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    const id = typeof post.id === "number" ? String(post.id) : text(post.id);
    if (!id) return [];
    return [{
      id,
      text: text(post.text),
      timestamp: text(post.timestamp),
      permalink: /^https?:/.test(text(post.permalink) ?? "") ? text(post.permalink) : undefined,
      media_type: text(post.media_type),
      media_url: text(post.media_url),
      thumbnail_url: text(post.thumbnail_url),
    }];
  });
}

export function clearThreadsAuth(): void {
  kvRemove(AUTH_KEY);
}

async function callProxy<T>(payload: Record<string, unknown>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);
  let res: Response;
  let data: (T & { error?: string }) | null;
  try {
    res = await fetch("/api/threads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  } catch {
    throw new Error(controller.signal.aborted ? "等太久沒有回應，請稍後再試。" : "網路連線失敗，請稍後再試。");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok || !data) throw new Error(data?.error || `讀取失敗（${res.status}）`);
  return data;
}

/** 貼上權杖：先讀個人資料確認可用，再存到本機。 */
export async function connectThreads(token: string): Promise<ThreadsAuth> {
  const clean = token.trim();
  if (!clean) throw new Error("請貼上權杖。");
  const { profile } = await callProxy<{ profile: { username?: string } }>({ action: "profile", token: clean });
  const auth: ThreadsAuth = { token: clean, username: profile?.username || "", savedAt: Date.now() };
  saveThreadsAuth(auth);
  // 試著立刻延長；剛核發不到 24 小時的權杖官方不給延長，失敗不影響使用
  await refreshThreadsTokenIfDue(auth, true);
  return loadThreadsAuth() ?? auth;
}

/** 長效權杖每 7 天自動延長一次；失敗就沿用原權杖，等真的過期才請使用者重貼。 */
export async function refreshThreadsTokenIfDue(auth: ThreadsAuth, force = false): Promise<void> {
  const last = auth.refreshedAt ?? auth.savedAt;
  if (!force && Date.now() - last < REFRESH_AFTER_MS) return;
  try {
    const { accessToken, expiresIn } = await callProxy<{ accessToken: string; expiresIn: number }>({
      action: "refresh",
      token: auth.token,
    });
    // 回來的東西不完整就沿用原本的；等的時候已經中斷連結、或換了權杖，也不把舊的寫回去
    if (typeof accessToken !== "string" || !accessToken || loadThreadsAuth()?.token !== auth.token) return;
    const now = Date.now();
    saveThreadsAuth({
      ...auth,
      token: accessToken,
      refreshedAt: now,
      expiresAt: expiresIn > 0 ? now + expiresIn * 1000 : auth.expiresAt,
    });
  } catch {
    // 保留原權杖
  }
}

export function loadCachedThreadsPosts(): ThreadsPost[] {
  const posts = readJson<ThreadsPost[]>(POSTS_KEY, []);
  return normalizeThreadsPosts(posts);
}

export async function fetchThreadsPosts(): Promise<ThreadsPost[]> {
  const auth = loadThreadsAuth();
  if (!auth) throw new Error("還沒連結脆帳號。");
  await refreshThreadsTokenIfDue(auth);
  const current = loadThreadsAuth() ?? auth;
  const { posts } = await callProxy<{ posts: ThreadsPost[] }>({ action: "posts", token: current.token, limit: 25 });
  // 沒有貼文清單不等於沒有貼文：留住上次抓到的
  if (!Array.isArray(posts)) throw new Error("回來的貼文不完整，請稍後再試。");
  const clean = normalizeThreadsPosts(posts);
  if (!loadThreadsAuth()) return clean;
  kvSet(POSTS_KEY, JSON.stringify(clean));
  return clean;
}

export function loadThreadsReplies(): ThreadsReply[] {
  const replies = readJson<ThreadsReply[]>(REPLIES_KEY, []);
  return Array.isArray(replies) ? replies : [];
}

export function addThreadsReply(reply: ThreadsReply): ThreadsReply[] {
  const all = [...loadThreadsReplies(), reply];
  const samePost = all.filter(r => r.postId === reply.postId);
  const overflow = new Set(samePost.slice(0, Math.max(0, samePost.length - MAX_REPLIES_PER_POST)).map(r => r.id));
  const next = all.filter(r => !overflow.has(r.id));
  kvSet(REPLIES_KEY, JSON.stringify(next));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(THREADS_REPLIES_CHANGED_EVENT));
  return next;
}

export function deleteThreadsReply(id: string): ThreadsReply[] {
  const next = loadThreadsReplies().filter(r => r.id !== id);
  kvSet(REPLIES_KEY, JSON.stringify(next));
  return next;
}

export function threadsTimeAgo(iso: string | undefined, nowMs = Date.now()): string {
  if (!iso) return "";
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const minutes = Math.max(0, Math.round((nowMs - at) / 60000));
  if (minutes < 1) return "剛剛";
  if (minutes < 60) return `${minutes} 分鐘前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} 小時前`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} 天前`;
  const date = new Date(at);
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}
