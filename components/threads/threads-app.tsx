// components/threads/threads-app.tsx — 脆（Threads）App（唯讀）。
// 只讀自己的貼文；角色回覆只存在本機，不會發到 Threads。
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, MessageCircle, RefreshCw, Trash2 } from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { loadCharacters } from "@/lib/character-storage";
import {
  addThreadsReply,
  clearThreadsAuth,
  connectThreads,
  deleteThreadsReply,
  fetchThreadsPosts,
  loadCachedThreadsPosts,
  loadThreadsAuth,
  loadThreadsReplies,
  threadsTimeAgo,
  type ThreadsAuth,
  type ThreadsPost,
  type ThreadsReply,
} from "@/lib/threads-client";
import { generateThreadsReply } from "@/lib/threads-reply-engine";

type CharacterLite = { id: string; name: string; avatar: string | null };

function errMsg(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function Avatar({ name, avatar }: { name: string; avatar?: string | null }) {
  const [broken, setBroken] = useState(false);
  if (avatar && !broken) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="threads-avatar" src={avatar} alt="" loading="lazy" onError={() => setBroken(true)} />;
  }
  return <span className="threads-avatar threads-avatar-fallback">{(name || "?").slice(0, 1)}</span>;
}

function PostThumb({ post }: { post: ThreadsPost }) {
  const [hidden, setHidden] = useState(false);
  const src = post.media_type === "VIDEO" ? post.thumbnail_url : post.media_url || post.thumbnail_url;
  if (!src || hidden) return null;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="threads-thumb" src={src} alt="" loading="lazy" onError={() => setHidden(true)} />;
}

export function ThreadsApp({ onClose }: { onClose: () => void }) {
  const [auth, setAuth] = useState<ThreadsAuth | null>(() => loadThreadsAuth());
  const [token, setToken] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);

  const [posts, setPosts] = useState<ThreadsPost[]>(() => loadCachedThreadsPosts());
  const [replies, setReplies] = useState<ThreadsReply[]>(() => loadThreadsReplies());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pickerPostId, setPickerPostId] = useState<string | null>(null);
  const [characters, setCharacters] = useState<CharacterLite[]>([]);
  const [busyPosts, setBusyPosts] = useState<Record<string, string>>({});
  const [postErrors, setPostErrors] = useState<Record<string, string>>({});

  const mountedRef = useRef(true);
  const repliesRef = useRef(replies);
  repliesRef.current = replies;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchThreadsPosts();
      if (mountedRef.current) setPosts(data);
    } catch (err) {
      if (mountedRef.current) setError(errMsg(err, "貼文讀取失敗"));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  const connected = auth !== null;
  useEffect(() => {
    if (connected) refresh();
  }, [connected, refresh]);

  const handleConnect = async () => {
    const value = token.trim();
    if (!value || connecting) return;
    setConnecting(true);
    setConnectError(null);
    try {
      const result = await connectThreads(value);
      if (!mountedRef.current) return;
      setToken("");
      setAuth(result);
      setPosts(loadCachedThreadsPosts());
    } catch (err) {
      if (mountedRef.current) setConnectError(errMsg(err, "連結失敗，請確認權杖是否正確"));
    } finally {
      if (mountedRef.current) setConnecting(false);
    }
  };

  const handleUnlink = () => {
    if (!confirmUnlink) {
      setConfirmUnlink(true);
      return;
    }
    clearThreadsAuth();
    setConfirmUnlink(false);
    setAuth(null);
    setPosts([]);
    setError(null);
  };

  const openPicker = (postId: string) => {
    if (pickerPostId === postId) {
      setPickerPostId(null);
      return;
    }
    setCharacters(loadCharacters().map(c => ({ id: c.id, name: c.name, avatar: c.avatar })));
    setPickerPostId(postId);
  };

  const askReply = async (post: ThreadsPost, character: CharacterLite) => {
    setPickerPostId(null);
    setPostErrors(prev => {
      const next = { ...prev };
      delete next[post.id];
      return next;
    });
    setBusyPosts(prev => ({ ...prev, [post.id]: character.name }));
    try {
      const result = await generateThreadsReply(
        post,
        character.id,
        repliesRef.current.filter(r => r.postId === post.id),
      );
      const all = addThreadsReply(result);
      if (mountedRef.current) setReplies(all);
    } catch (err) {
      if (mountedRef.current) setPostErrors(prev => ({ ...prev, [post.id]: errMsg(err, "回覆失敗，請稍後再試") }));
    } finally {
      if (mountedRef.current) {
        setBusyPosts(prev => {
          const next = { ...prev };
          delete next[post.id];
          return next;
        });
      }
    }
  };

  const removeReply = (id: string) => setReplies(deleteThreadsReply(id));

  const avatarOf = (characterId: string) => characters.find(c => c.id === characterId)?.avatar;
  const knownCharacters = characters.length ? characters : loadCharacters();

  return (
    <PageShell
      title="脆"
      onBack={onClose}
      rightAction={
        connected ? (
          <button
            type="button"
            className="threads-icon-btn"
            onClick={refresh}
            disabled={loading}
            aria-label="重新整理"
          >
            <RefreshCw size={19} className={loading ? "threads-spin" : undefined} />
          </button>
        ) : undefined
      }
    >
      <div className="threads-body">
        {!connected ? (
          <div className="threads-card threads-setup">
            <h2 className="threads-setup-title">連結你的脆帳號</h2>
            <p>到 Meta 開發者後台建立 App，開啟 threads_basic 權限，產生長效存取權杖，貼在下方。</p>
            <p>權杖只存在這台裝置，不會進備份。App 只讀你自己的貼文，不會發文或按讚。</p>
            <input
              type="password"
              className="threads-input"
              value={token}
              onChange={e => setToken(e.target.value)}
              placeholder="貼上存取權杖"
              autoComplete="off"
              disabled={connecting}
            />
            {connectError ? <p className="threads-error">{connectError}</p> : null}
            <button
              type="button"
              className="threads-primary-btn"
              onClick={handleConnect}
              disabled={connecting || !token.trim()}
            >
              {connecting ? "連結中…" : "連結"}
            </button>
          </div>
        ) : (
          <>
            <div className="threads-account">
              <span className="threads-username">@{auth?.username}</span>
              <button type="button" className="threads-text-btn" onClick={handleUnlink}>
                {confirmUnlink ? "再按一次確認" : "中斷連結"}
              </button>
            </div>

            {error && posts.length === 0 ? (
              <div className="threads-empty">
                <p>{error}</p>
                <button type="button" className="threads-primary-btn" onClick={refresh}>
                  再試一次
                </button>
              </div>
            ) : null}

            {!error && !loading && posts.length === 0 ? (
              <div className="threads-empty">
                <p>還沒有貼文</p>
              </div>
            ) : null}

            <ul className="threads-list motion-stack">
              {posts.map(post => {
                const postReplies = replies.filter(r => r.postId === post.id);
                const busyName = busyPosts[post.id];
                return (
                  <li key={post.id} className="threads-card">
                    {post.text ? <p className="threads-text">{post.text}</p> : null}
                    <PostThumb post={post} />
                    <div className="threads-meta">
                      <span>{threadsTimeAgo(post.timestamp)}</span>
                      {post.permalink ? (
                        <a href={post.permalink} target="_blank" rel="noreferrer" className="threads-link">
                          在脆開啟
                          <ExternalLink size={12} />
                        </a>
                      ) : null}
                    </div>

                    {postReplies.length > 0 ? (
                      <ul className="threads-replies">
                        {postReplies.map(r => (
                          <li key={r.id} className="threads-reply">
                            <Avatar name={r.characterName} avatar={avatarOf(r.characterId) ?? knownCharacters.find(c => c.id === r.characterId)?.avatar} />
                            <div className="threads-reply-main">
                              <span className="threads-reply-name">{r.characterName}</span>
                              <p className="threads-reply-text">{r.text}</p>
                            </div>
                            <button
                              type="button"
                              className="threads-icon-btn threads-del"
                              onClick={() => removeReply(r.id)}
                              aria-label="刪除回覆"
                            >
                              <Trash2 size={15} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}

                    {busyName ? <p className="threads-note">{busyName} 正在回覆…</p> : null}
                    {postErrors[post.id] ? <p className="threads-error">{postErrors[post.id]}</p> : null}

                    <button
                      type="button"
                      className="threads-ask-btn"
                      onClick={() => openPicker(post.id)}
                      disabled={Boolean(busyName)}
                    >
                      <MessageCircle size={15} />
                      請角色回覆
                    </button>

                    {pickerPostId === post.id ? (
                      <div className="threads-picker">
                        {characters.length === 0 ? (
                          <p className="threads-note">還沒有角色，先到「角色」建一個</p>
                        ) : (
                          characters.map(c => (
                            <button
                              key={c.id}
                              type="button"
                              className="threads-picker-item"
                              onClick={() => askReply(post, c)}
                            >
                              <Avatar name={c.name} avatar={c.avatar} />
                              <span>{c.name}</span>
                            </button>
                          ))
                        )}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>

            {error && posts.length > 0 ? <p className="threads-note">{error}（顯示上次抓到的內容）</p> : null}
            {loading && posts.length > 0 ? <p className="threads-note">更新中…</p> : null}
          </>
        )}
      </div>
    </PageShell>
  );
}
