// components/threads/threads-app.tsx — 脆（Threads）App（唯讀）。
// 只讀自己的貼文；角色回覆只存在本機，不會發到 Threads。
"use client";

import { firstChar } from "@/lib/first-char";
import { useCallback, useEffect, useRef, useState } from "react";
import { AtSign, ChevronDown, CircleAlert, ExternalLink, Link2, LockKeyhole, MessageCircle, RefreshCw, RotateCw, Trash2 } from "lucide-react";
import { PageShell } from "@/components/ui/page-shell";
import { loadCharacters } from "@/lib/character-storage";
import { CHARACTER_GONE_MESSAGE, isCharacterGone } from "@/lib/gone";
import { isHiddenIn, visibleCharacters } from "@/lib/character-view";
import { useCharacterView } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import {
  THREADS_REPLIES_CHANGED_EVENT,
  addThreadsReply, isRepeatedReply,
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
import { isGenerationRunning, listGenerationRuns, runGenerationOnce, subscribeGenerationRuns, takeGenerationFailure } from "@/lib/generation-runs";

/** 正在回覆的貼文記在畫面外面：離開再回來還看得到，同一篇不會同時請兩次 */
const REPLY_RUN_PREFIX = "threads-reply:";
const readBusyPosts = (): Record<string, string> =>
  Object.fromEntries(listGenerationRuns(REPLY_RUN_PREFIX).map(run => [run.key.slice(REPLY_RUN_PREFIX.length), run.note ?? ""]));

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
  return <span className="threads-avatar threads-avatar-fallback">{firstChar(name || "?")}</span>;
}

/** round：重新整理成功的次數。換了網址或重新整理過，載入失敗的圖就再試一次 */
function PostThumb({ post, round }: { post: ThreadsPost; round: number }) {
  const [failed, setFailed] = useState("");
  const src = post.media_type === "VIDEO" ? post.thumbnail_url : post.media_url || post.thumbnail_url;
  if (!src) return null;
  const attempt = `${round}:${src}`;
  if (failed === attempt) return <p className="threads-note">圖片載入不出來，重新整理或到脆看原文</p>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="threads-thumb" src={src} alt="" loading="lazy" onError={() => setFailed(attempt)} />;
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
  const [round, setRound] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [confirmReplyId, setConfirmReplyId] = useState<string | null>(null);
  const [pickerPostId, setPickerPostId] = useState<string | null>(null);
  const [characters, setCharacters] = useState<CharacterLite[]>([]);
  const [busyPosts, setBusyPosts] = useState<Record<string, string>>(readBusyPosts);
  const [postErrors, setPostErrors] = useState<Record<string, string>>({});

  const unlinkRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  const repliesRef = useRef(replies);
  repliesRef.current = replies;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    // 沒寫成的原因：這裡或離開期間失敗的，都從畫面外面拿
    const sync = () => {
      setBusyPosts(readBusyPosts());
      const missed = loadCachedThreadsPosts()
        .map(post => [post.id, takeGenerationFailure(REPLY_RUN_PREFIX + post.id)] as const)
        .filter((entry): entry is readonly [string, string] => Boolean(entry[1]));
      if (missed.length > 0) setPostErrors(prev => ({ ...prev, ...Object.fromEntries(missed) }));
    };
    const reload = () => setReplies(loadThreadsReplies());
    const unsubscribe = subscribeGenerationRuns(sync);
    window.addEventListener(THREADS_REPLIES_CHANGED_EVENT, reload);
    sync();
    return () => {
      unsubscribe();
      window.removeEventListener(THREADS_REPLIES_CHANGED_EVENT, reload);
    };
  }, []);

  // 「再按一次確認」只等幾秒；點了別的地方或切出去也退回，免得之後誤按
  useEffect(() => {
    if (!confirmUnlink) return;
    const cancel = () => setConfirmUnlink(false);
    const onPointerDown = (event: PointerEvent) => {
      if (!unlinkRef.current?.contains(event.target as Node)) cancel();
    };
    const timer = window.setTimeout(cancel, 4000);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("visibilitychange", cancel);
    };
  }, [confirmUnlink]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchThreadsPosts();
      if (mountedRef.current) {
        setPosts(data);
        setRound(prev => prev + 1);
      }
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
      // 連結途中另一邊按了中斷：停在連結畫面
      if (!mountedRef.current || !loadThreadsAuth()) return;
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
    setConfirmReplyId(null);
    setPickerPostId(null);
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
    setCharacters(visibleCharacters("threads", loadCharacters()).map(c => ({ id: c.id, name: c.name, avatar: c.avatar })));
    setPickerPostId(postId);
  };

  const askReply = async (post: ThreadsPost, character: CharacterLite) => {
    setPickerPostId(null);
    setPostErrors(prev => {
      const next = { ...prev };
      delete next[post.id];
      return next;
    });
    const runKey = REPLY_RUN_PREFIX + post.id;
    if (isGenerationRunning(runKey)) return;
    try {
      await runGenerationOnce(runKey, async () => {
        const reply = await generateThreadsReply(
          post,
          character.id,
          repliesRef.current.filter(r => r.postId === post.id),
        );
        // 等的時候角色被刪了：不存
        if (isCharacterGone(character.id) || !loadCharacters().some(c => c.id === character.id)) throw new Error(CHARACTER_GONE_MESSAGE);
        // 跟他上一則一模一樣：不重複放，也不自己再打一次
        if (isRepeatedReply(repliesRef.current, reply)) throw new Error(`${character.name}這次回的跟上一則一樣，沒有重複放。想再試就再請一次`);
        addThreadsReply(reply);
      }, character.name);
    } catch (err) {
      if (mountedRef.current) setPostErrors(prev => ({ ...prev, [post.id]: errMsg(err, "回覆失敗，請稍後再試") }));
    }
  };

  const removeReply = (id: string) => setReplies(deleteThreadsReply(id));

  const avatarOf = (characterId: string) => characters.find(c => c.id === characterId)?.avatar;
  const knownCharacters = loadCharacters();
  useCharacterView();
  // 名單打開之後才隱藏或刪掉的，跟著拿掉
  const pickable = characters.filter(c => !isHiddenIn("threads", c.id) && knownCharacters.some(k => k.id === c.id));

  return (
    <PageShell
      className="threads-app"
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
            <RotateCw size={20} className={loading ? "threads-spin" : undefined} />
          </button>
        ) : undefined
      }
    >
      <div className="threads-body">
        {!connected ? (
          <div className="threads-card threads-setup">
            <div className="threads-setup-heading">
              <span className="threads-mark"><AtSign size={24} /></span>
              <h2 className="threads-setup-title">連結你的脆帳號</h2>
            </div>
            <p>到 Meta 開發者後台建立 App，開啟 threads_basic 權限，產生長效存取權杖，貼在下方。</p>
            <div className="threads-privacy">
              <LockKeyhole size={16} aria-hidden="true" />
              <p>權杖只存在這台裝置，不會進備份。App 只讀你自己的貼文，不會發文或按讚。</p>
            </div>
            <input
              type="password"
              className="threads-input"
              value={token}
              onChange={e => setToken(e.target.value)}
              aria-label="貼上存取權杖"
              placeholder="貼上存取權杖"
              autoComplete="off"
              disabled={connecting}
            />
            {connectError ? <p className="threads-error" role="alert">{connectError}</p> : null}
            <button
              type="button"
              className="threads-primary-btn"
              onClick={handleConnect}
              disabled={connecting || !token.trim()}
            >
              {connecting ? <RefreshCw className="threads-spin" size={16} /> : <Link2 size={18} />}
              {connecting ? "連結中…" : "連結"}
            </button>
          </div>
        ) : (
          <>
            <div className="threads-account">
              <span className="threads-mark"><AtSign size={23} aria-hidden="true" /></span>
              <div className="threads-identity">
                <strong className="threads-username">@{auth?.username}</strong>
                <div className="threads-status" role="status">
                  {loading ? <><RefreshCw className="threads-spin" size={13} />更新中…</>
                    : error ? <><CircleAlert size={14} />更新失敗</>
                    : <><Link2 size={15} />已連結</>}
                  {posts.length > 0 ? <span>{posts.length} 篇貼文</span> : null}
                </div>
              </div>
              <button ref={unlinkRef} type="button" className="threads-text-btn" data-confirm={confirmUnlink} onClick={handleUnlink}>
                {confirmUnlink ? "再按一次確認" : "中斷連結"}
              </button>
            </div>

            {error && posts.length > 0 ? (
              <p className="threads-note threads-stale" role="alert">{error}（顯示上次抓到的內容）</p>
            ) : null}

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
                <MessageCircle size={28} aria-hidden="true" />
                <p>還沒有貼文</p>
              </div>
            ) : null}

            <ul className="threads-list motion-stack">
              {posts.map(post => {
                const postReplies = replies.filter(r => r.postId === post.id && !isHiddenIn("threads", r.characterId));
                const busyName = busyPosts[post.id];
                return (
                  <li key={post.id} className="threads-card threads-post">
                    <div className="threads-meta">
                      <div className="threads-byline">
                        <Avatar name="我" />
                        <strong>@{auth?.username}</strong>
                        <time dateTime={post.timestamp}>{threadsTimeAgo(post.timestamp)}</time>
                      </div>
                      {post.permalink ? (
                        <a href={post.permalink} target="_blank" rel="noreferrer" className="threads-link">
                          在脆開啟
                          <ExternalLink size={12} />
                        </a>
                      ) : null}
                    </div>

                    {post.text ? <p className="threads-text">{post.text}</p> : null}
                    <PostThumb post={post} round={round} />

                    <div className="threads-conversation">
                      <button
                        type="button"
                        className="threads-ask-btn"
                        onClick={() => openPicker(post.id)}
                        aria-expanded={pickerPostId === post.id}
                        disabled={Boolean(busyName)}
                      >
                        <MessageCircle size={16} />
                        請角色回覆
                        <ChevronDown size={14} />
                      </button>
                      <span className="threads-count">
                        <LockKeyhole size={13} aria-hidden="true" />
                        本機回覆 {postReplies.length}
                      </span>
                    </div>
                    {busyName ? <p className="threads-note" role="status">{busyName} 正在回覆…</p> : null}
                    {postErrors[post.id] ? <p className="threads-error" role="alert">{postErrors[post.id]}</p> : null}

                    {pickerPostId === post.id ? (
                      <div className="threads-picker" role="group" aria-label="選擇回覆角色">
                        {pickable.length === 0 ? (
                          <p className="threads-note"><NoOneHere hidden={knownCharacters.length > 0}>還沒有角色，先到「角色」建一個</NoOneHere></p>
                        ) : (
                          pickable.map(c => (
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
                              onClick={() => setConfirmReplyId(confirmReplyId === r.id ? null : r.id)}
                              aria-label="刪除回覆"
                              aria-expanded={confirmReplyId === r.id}
                            >
                              <Trash2 size={16} />
                            </button>
                            {confirmReplyId === r.id ? (
                              <div className="threads-confirm" role="group" aria-label="刪除這則回覆？">
                                <button type="button" className="threads-text-btn" onClick={() => setConfirmReplyId(null)}>
                                  取消
                                </button>
                                <button
                                  type="button"
                                  className="threads-text-btn threads-confirm-delete"
                                  onClick={() => {
                                    setConfirmReplyId(null);
                                    removeReply(r.id);
                                  }}
                                >
                                  確認刪除
                                </button>
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </PageShell>
  );
}
