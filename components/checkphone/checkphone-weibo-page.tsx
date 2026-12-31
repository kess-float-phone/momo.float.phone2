"use client";

import { firstChar } from "@/lib/first-char";
import { CHECKPHONE_EMPTY_HINT } from "@/lib/checkphone-config";
import { AtSign as EmptyMark } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useScrollReturn } from "./use-scroll-return";
import { ChevronLeft, Eraser, Heart, House, MessageCircle, Repeat2, RotateCcw, Search, Send, UserRound, UsersRound } from "lucide-react";
import { CheckPhoneBilingualText, normalizeCheckPhoneText } from "@/components/checkphone/checkphone-bilingual-text";
import { CheckPhoneDebugErrorCard } from "@/components/checkphone/checkphone-debug-error-card";
import { ConfirmDialog } from "@/components/ui";
import type { Character } from "@/lib/character-types";
import type {
  CheckPhoneSnapshot,
  CheckPhoneWeiboPayload,
  CheckPhoneWeiboPost,
  CheckPhoneWeiboThread,
} from "@/lib/checkphone-config";
import { generateCheckPhoneWeibo } from "@/lib/checkphone-engine";
import {
  clearPhoneSnapshot,
  loadPhoneSnapshot,
  savePhoneSnapshot,
} from "@/lib/checkphone-storage";
import {
  beginCheckPhoneRefresh,
  endCheckPhoneRefresh,
  isCheckPhoneRefreshing,
  subscribeCheckPhoneRefresh,
  takeCheckPhoneFailure,
} from "@/lib/checkphone-refresh-tracker";
import { splitBilingualText } from "@/lib/bilingual-text";
import { formatCheckPhoneTimeLabel } from "@/lib/checkphone-text-compat";

type CheckPhoneWeiboPageProps = {
  character: Character;
  onBack: () => void;
};

type WeiboTabId = "home" | "trending" | "messages" | "profile";
type WeiboComment = CheckPhoneWeiboPost["comments"][number];

const WEIBO_TABS = [
  { id: "home", label: "首頁", icon: House },
  { id: "trending", label: "搜尋", icon: Search },
  { id: "messages", label: "動態", icon: Heart },
  { id: "profile", label: "個人檔案", icon: UserRound },
] as const satisfies readonly { id: WeiboTabId; label: string; icon: unknown }[];

/** 一萬以上寫「1.2萬」，其餘照數字 */
function formatCount(count: number): string {
  if (count >= 10000)
    return `${(count / 10000).toFixed(count >= 100000 ? 0 : 1).replace(/\.0$/, "")}萬`;
  return count.toLocaleString("en-US");
}

/** 話題後面那個數字：只有數字的寫成幾則討論，其他文字照存的寫 */
export function formatTopicHeat(label: string): string {
  const text = label.trim();
  const plain = text.replace(/[,，\s]/g, "");
  if (/^\d+$/.test(plain)) return `${formatCount(Number(plain))} 則討論`;
  return /^\d+(\.\d+)?[萬万億亿kKmM]$/.test(plain) ? `${text} 則討論` : text;
}

function getThreadPreview(thread: CheckPhoneWeiboThread): string {
  const last = thread.messages[thread.messages.length - 1];
  return last?.text?.trim() || "";
}

function getWeiboListPlainText(text: string): string {
  const normalized = normalizeCheckPhoneText(text);
  return splitBilingualText(normalized)?.original ?? normalized;
}

function getThreadTime(thread: CheckPhoneWeiboThread): string {
  const last = thread.messages[thread.messages.length - 1];
  return last?.timeLabel || "";
}

function orderWeiboCommentsForDisplay(
  comments: CheckPhoneWeiboPost["comments"],
): CheckPhoneWeiboPost["comments"] {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const indexById = new Map(comments.map((comment, index) => [comment.id, index]));
  const childrenByParent = new Map<string, CheckPhoneWeiboPost["comments"]>();
  const childIds = new Set<string>();

  function wouldCreateCycle(commentId: string, parentId: string) {
    const seen = new Set<string>([commentId]);
    let currentId = parentId;
    while (currentId) {
      if (seen.has(currentId)) return true;
      seen.add(currentId);
      currentId = byId.get(currentId)?.replyToCommentId || "";
    }
    return false;
  }

  comments.forEach((comment) => {
    const parentId = comment.replyToCommentId;
    if (!parentId || !byId.has(parentId) || wouldCreateCycle(comment.id, parentId)) return;
    childIds.add(comment.id);
    const children = childrenByParent.get(parentId) ?? [];
    children.push(comment);
    childrenByParent.set(parentId, children);
  });

  childrenByParent.forEach((children) => {
    children.sort((a, b) => (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0));
  });

  const ordered: CheckPhoneWeiboPost["comments"] = [];
  const visited = new Set<string>();
  function visit(comment: WeiboComment) {
    if (visited.has(comment.id)) return;
    visited.add(comment.id);
    ordered.push(comment);
    (childrenByParent.get(comment.id) ?? []).forEach(visit);
  }

  comments.filter((comment) => !childIds.has(comment.id)).forEach(visit);
  comments.forEach(visit);
  return ordered;
}

const isSelf = (name: string, payload: CheckPhoneWeiboPayload, character: Character) =>
  Boolean(name) && (name === payload.profile.name || name === character.name);

type WeiboActivity = { key: string; post: CheckPhoneWeiboPost } & ({ kind: "like"; count: number } | { kind: "reply"; comment: WeiboComment; toComment: boolean });
/** 一則串文最多在動態列幾則回覆，其餘點進串文看 */
const ACTIVITY_REPLIES = 3;

/** 動態通知只從存著的內容整理：別人回他的串文、回他的留言、串文的讚 */
function buildActivity(payload: CheckPhoneWeiboPayload, character: Character): WeiboActivity[] {
  const mine = (name: string) => isSelf(name, payload, character);
  const items: WeiboActivity[] = [];
  for (const post of payload.myPosts) {
    for (const comment of post.comments.filter(item => !mine(item.authorName)).slice(0, ACTIVITY_REPLIES)) items.push({ key: comment.id, post, kind: "reply", comment, toComment: false });
    if (post.likeCount > 0) items.push({ key: `${post.id}_like`, post, kind: "like", count: post.likeCount });
  }
  for (const post of payload.homePosts) {
    const own = new Set(post.comments.filter(item => mine(item.authorName)).map(item => item.id));
    for (const comment of post.comments) {
      if (!mine(comment.authorName) && (own.has(comment.replyToCommentId ?? "") || mine(comment.replyTo ?? ""))) items.push({ key: comment.id, post, kind: "reply", comment, toComment: true });
    }
  }
  return items;
}

/** 頭像跟桌面的 Threads 同一種：細圈、第一個字 */
function WeiboAvatar({ name, className = "", children }: { name: string; className?: string; children?: ReactNode }) {
  return <span aria-hidden="true" className={`threads-avatar threads-avatar-fallback cp-weibo-avatar ${className}`.trim()}>{children ?? firstChar(name.trim() || "？")}</span>;
}

function WeiboActions({ post }: { post: CheckPhoneWeiboPost }) {
  const count = (value: number) => value > 0 ? <span>{formatCount(value)}</span> : null;
  return (
    <div className="cp-weibo-actions">
      <span aria-label={`${post.likeCount} 個讚`}><Heart size={18} />{count(post.likeCount)}</span>
      <span aria-label={`${post.commentCount} 則回覆`}><MessageCircle size={18} />{count(post.commentCount)}</span>
      <span aria-label={`${post.repostCount} 次轉發`}><Repeat2 size={19} />{count(post.repostCount)}</span>
      <span aria-hidden="true"><Send size={17} /></span>
    </div>
  );
}

/** 名字、身份、正文、圖和下面那排圖示。貼文沒有存時間，不寫時間。 */
function WeiboPostMain({ post }: { post: CheckPhoneWeiboPost }) {
  return (
    <div className="cp-weibo-main">
      <div className="cp-weibo-byline">
        <strong>{post.authorName}</strong>
        {post.authorBadge && post.authorBadge !== "本人" ? <span>{post.authorBadge}</span> : null}
      </div>
      <p className="threads-text cp-weibo-text"><CheckPhoneBilingualText text={post.body} tone="weibo" /></p>
      {post.mediaIcon ? <span className="cp-weibo-media" aria-hidden="true">{post.mediaIcon}</span> : null}
      <WeiboActions post={post} />
    </div>
  );
}

function WeiboPostCard({ post, onOpen }: { post: CheckPhoneWeiboPost; onOpen: () => void }) {
  // 有附回覆的，細線從頭像接到底下回覆的人
  const people = [...new Map(post.comments.map(comment => [comment.authorName, comment])).values()].slice(0, 2);
  return (
    <button type="button" className="cp-weibo-item" onClick={onOpen}>
      <span className="cp-weibo-rail" data-line={people.length > 0 || undefined}>
        <WeiboAvatar name={post.authorName} />
        {people.length > 0 ? <span className="cp-weibo-faces">{people.map(comment => <WeiboAvatar key={comment.id} name={comment.authorName} />)}</span> : null}
      </span>
      <WeiboPostMain post={post} />
    </button>
  );
}

export function CheckPhoneWeiboPage({
  character,
  onBack,
}: CheckPhoneWeiboPageProps) {
  const [snapshot, setSnapshot] =
    useState<CheckPhoneSnapshot<CheckPhoneWeiboPayload> | null>(null);
  const [selectedTab, setSelectedTab] = useState<WeiboTabId>("home");
  const [inbox, setInbox] = useState<"activity" | "direct">("activity");
  const [profileTab, setProfileTab] = useState<"posts" | "replies">("posts");
  const listRef = useScrollReturn(`${selectedTab}:${inbox}:${profileTab}`);
  const [selectedPostId, setSelectedPostId] = useState<string | null>(null);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [debugRawOutput, setDebugRawOutput] = useState<string | null>(null);
  const [debugParseMode, setDebugParseMode] = useState<
    "raw" | "sanitized" | "failed" | null
  >(null);
  const [debugParseError, setDebugParseError] = useState<string | null>(null);
  const [debugNormalizeError, setDebugNormalizeError] = useState<string | null>(
    null,
  );
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  // 重新整理拿到新內容後，進頁時讀到的舊資料晚到就不套用
  const freshRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const refreshKey = `${character.id}:weibo`;
    setLoaded(false);
    setError(null);
    setSnapshot(null);
    setDebugRawOutput(null);
    setDebugParseMode(null);
    setDebugParseError(null);
    setDebugNormalizeError(null);
    setSelectedTab("home");
    setInbox("activity");
    setProfileTab("posts");
    setSelectedPostId(null);
    setSelectedThreadId(null);
    // Reflect a refresh that's still running in the background (started before we
    // navigated away and came back), so the spinner keeps turning.
    setLoading(isCheckPhoneRefreshing(refreshKey));
    const missed = isCheckPhoneRefreshing(refreshKey) ? null : takeCheckPhoneFailure(refreshKey);
    if (missed) setError(missed);
    const seq = freshRef.current;
    (async () => {
      const cached = await loadPhoneSnapshot<CheckPhoneWeiboPayload>(
        character.id,
        "weibo",
      );
      if (cancelled || seq !== freshRef.current) return;
      setSnapshot(cached);
      setLoaded(true);
    })();
    // When the background refresh ends (possibly started by a previous mount),
    // stop the spinner and pull in the freshly-saved snapshot.
    const unsubscribe = subscribeCheckPhoneRefresh(() => {
      if (cancelled) return;
      const refreshing = isCheckPhoneRefreshing(refreshKey);
      setLoading(refreshing);
      if (!refreshing) {
        const failure = takeCheckPhoneFailure(refreshKey);
        if (failure) setError(failure);
        void loadPhoneSnapshot<CheckPhoneWeiboPayload>(character.id, "weibo").then((latest) => {
          if (!cancelled) setSnapshot(latest);
        });
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [character.id]);

  async function handleRefresh() {
    const refreshKey = `${character.id}:weibo`;
    if (loading || isCheckPhoneRefreshing(refreshKey)) return;
    let failure: string | undefined;
    beginCheckPhoneRefresh(refreshKey);
    setLoading(true);
    setError(null);
    setDebugRawOutput(null);
    setDebugParseMode(null);
    setDebugParseError(null);
    try {
      const {
        payload,
        summary,
        error: nextError,
        debugRawOutput: nextDebugRawOutput,
        debugParseMode: nextDebugParseMode,
        debugParseError: nextDebugParseError,
        debugNormalizeError: nextDebugNormalizeError,
      } = await generateCheckPhoneWeibo(
        character.id,
        snapshot?.payload ?? null,
        snapshot?.updatedAt,
      );
      if (payload) {
        const now = new Date().toISOString();
        const nextSnapshot: CheckPhoneSnapshot<CheckPhoneWeiboPayload> = {
          id: `${character.id}:weibo`,
          characterId: character.id,
          appId: "weibo",
          generatedAt: snapshot?.generatedAt ?? now,
          updatedAt: now,
          summary,
          payload,
        };
        await savePhoneSnapshot(nextSnapshot);
        freshRef.current += 1;
        setSnapshot(nextSnapshot);
        setSelectedPostId(null);
        setSelectedThreadId(null);
      }
      failure = nextError;
      setError(nextError ?? null);
      setDebugRawOutput(nextDebugRawOutput ?? null);
      setDebugParseMode(nextDebugParseMode ?? null);
      setDebugParseError(nextDebugParseError ?? null);
      setDebugNormalizeError(nextDebugNormalizeError ?? null);
      setLoaded(true);
    } finally {
      // Runs even if the page was unmounted mid-refresh; clears the global
      // in-flight flag so any (re)mounted page instance stops its spinner.
      endCheckPhoneRefresh(refreshKey, failure);
      setLoading(false);
    }
  }

  async function handleClear() {
    if (loading) return;
    await clearPhoneSnapshot(character.id, "weibo");
    setSnapshot(null);
    setSelectedTab("home");
    setInbox("activity");
    setProfileTab("posts");
    setSelectedPostId(null);
    setSelectedThreadId(null);
    setError(null);
    setDebugRawOutput(null);
    setDebugParseMode(null);
    setDebugParseError(null);
    setDebugNormalizeError(null);
    setLoaded(true);
    setConfirmClearOpen(false);
  }

  const payload = snapshot?.payload ?? null;
  const allPosts = useMemo(
    () => (payload ? [...payload.homePosts, ...payload.myPosts] : []),
    [payload],
  );
  const activePost = useMemo(
    () => allPosts.find((post) => post.id === selectedPostId) ?? null,
    [allPosts, selectedPostId],
  );
  const activePostComments = useMemo(
    () => (activePost ? orderWeiboCommentsForDisplay(activePost.comments) : []),
    [activePost],
  );
  const activeThread = useMemo(
    () =>
      payload?.messageThreads.find(
        (thread) => thread.id === selectedThreadId,
      ) ?? null,
    [payload, selectedThreadId],
  );
  const activity = useMemo(() => (payload ? buildActivity(payload, character) : []), [payload, character]);
  /** 他在別人串文底下的留言 */
  const myReplies = useMemo(
    () => (payload ? payload.homePosts.flatMap((post) => post.comments.filter((comment) => isSelf(comment.authorName, payload, character)).map((comment) => ({ post, comment }))) : []),
    [payload, character],
  );
  const shownProfileTab = myReplies.length > 0 ? profileTab : "posts";
  const unreadDirect = payload?.messageThreads.some((thread) => thread.unread) ?? false;
  const overview = payload
    ? ([["提及", payload.messageOverview?.mentionsCount], ["回覆", payload.messageOverview?.commentsCount], ["讚", payload.messageOverview?.likesCount]] as const).filter(([, count]) => (count ?? 0) > 0)
    : [];

  const backAction = activePost
    ? () => setSelectedPostId(null)
    : activeThread
      ? () => setSelectedThreadId(null)
      : onBack;
  const title = activePost ? "串文" : activeThread ? getWeiboListPlainText(activeThread.name) : selectedTab === "home" ? "Threads" : WEIBO_TABS.find((tab) => tab.id === selectedTab)!.label;

  return (
    <div className="cp-weibo-module">
      <header className="cp-weibo-appbar">
        <button type="button" className="cp-weibo-back" onClick={backAction} aria-label="返回"><ChevronLeft size={26} /></button>
        <div className="cp-weibo-header-stack"><div className="cp-weibo-header-title">{title}</div></div>
        {activePost || activeThread ? null : (
          <div className="cp-weibo-tools">
            <button type="button" onClick={handleRefresh} disabled={loading} aria-label="重新整理"><RotateCcw size={20} className={loading ? "cp-spin" : ""} /></button>
            <button type="button" onClick={() => setConfirmClearOpen(true)} disabled={loading || !snapshot} aria-label="清除"><Eraser size={20} /></button>
          </div>
        )}
      </header>

      {loading && (
        <div
          className="cp-refresh-indicator cp-refresh-indicator--floating"
          aria-live="polite"
        >
          <span className="cp-refresh-indicator-text">正在重新整理 Threads</span>
          <span className="cp-refresh-indicator-dots" aria-hidden="true">
            <i></i>
            <i></i>
            <i></i>
          </span>
        </div>
      )}

      <div className="cp-weibo-body">
        {!loaded && <div className="cp-weibo-status">同步中…</div>}

        {loaded && !payload && !loading && (
          <div className="cp-weibo-status cp-empty-copy">
            <EmptyMark aria-hidden="true" className="cp-empty-mark" size={39} strokeWidth={1.15} />
            <p>還沒有 Threads 內容</p>
            <span className="cp-weibo-hint">{CHECKPHONE_EMPTY_HINT}</span>
          </div>
        )}

        {error ? (
          <CheckPhoneDebugErrorCard
            onRetry={handleRefresh}
            title="暫時無法解析 Threads 內容。"
            error={error}
            debugParseMode={debugParseMode}
            debugParseError={debugParseError}
            debugNormalizeError={debugNormalizeError}
            debugRawOutput={debugRawOutput}
          />
        ) : null}

        {payload && !activePost && !activeThread && (
          <>
            <div ref={listRef} className="cp-weibo-scroll">
              {selectedTab === "home" && (
                <section data-cp-list="" className="cp-weibo-feed">
                  {payload.homePosts.map((post) => (
                    <WeiboPostCard key={post.id} post={post} onOpen={() => setSelectedPostId(post.id)} />
                  ))}
                  {payload.homePosts.length === 0 ? <p className="cp-weibo-none">首頁還沒有串文</p> : null}
                </section>
              )}

              {selectedTab === "trending" && (
                <section data-cp-list="" className="cp-weibo-topics">
                  {payload.trendingTopics.map((topic) => (
                    <article key={topic.id} className="cp-weibo-topic">
                      <strong><CheckPhoneBilingualText text={topic.title} tone="weibo" variant="inline" /></strong>
                      {topic.summary ? <p><CheckPhoneBilingualText text={topic.summary} tone="weibo" variant="inline" /></p> : null}
                      {topic.heatLabel ? <span>{formatTopicHeat(topic.heatLabel)}</span> : null}
                    </article>
                  ))}
                  {payload.trendingTopics.length === 0 ? <p className="cp-weibo-none">還沒有話題</p> : null}
                </section>
              )}

              {selectedTab === "messages" && (
                <section>
                  <div className="cp-weibo-segments" role="group" aria-label="動態和私訊">
                    {([["activity", "動態"], ["direct", "私訊"]] as const).map(([id, label]) => (
                      <button key={id} type="button" aria-pressed={inbox === id} onClick={() => setInbox(id)}>
                        {label}{id === "direct" && unreadDirect ? <i className="cp-weibo-dot" role="img" aria-label="有未讀" /> : null}
                      </button>
                    ))}
                  </div>
                  {inbox === "activity" ? (
                    <div data-cp-list="" className="cp-weibo-feed">
                      {overview.length > 0 ? <p className="cp-weibo-overview">新的通知：{overview.map(([label, count]) => `${label} ${formatCount(count ?? 0)}`).join("・")}</p> : null}
                      {activity.map((item) => (
                        <button key={item.key} type="button" className="cp-weibo-item" onClick={() => setSelectedPostId(item.post.id)}>
                          <span className="cp-weibo-rail">
                            {item.kind === "like" ? <WeiboAvatar name=""><Heart size={16} /></WeiboAvatar> : <WeiboAvatar name={item.comment.authorName} />}
                          </span>
                          <div className="cp-weibo-main">
                            {item.kind === "like" ? (
                              <div className="cp-weibo-byline"><strong>{formatCount(item.count)} 個讚</strong><span>你的串文</span></div>
                            ) : (
                              <>
                                <div className="cp-weibo-byline"><strong>{item.comment.authorName}</strong><span>{item.toComment ? "回覆了你的留言" : "回覆了你的串文"}</span></div>
                                <p className="threads-text cp-weibo-text">{getWeiboListPlainText(item.comment.text)}</p>
                              </>
                            )}
                            <p className="cp-weibo-quote">{getWeiboListPlainText(item.post.body)}</p>
                          </div>
                        </button>
                      ))}
                      {activity.length === 0 ? <p className="cp-weibo-none">還沒有動態</p> : null}
                    </div>
                  ) : (
                    <div data-cp-list="" className="cp-weibo-feed">
                      {payload.messageThreads.map((thread) => (
                        <button key={thread.id} type="button" className="cp-weibo-item cp-weibo-direct" data-unread={thread.unread || undefined} onClick={() => setSelectedThreadId(thread.id)}>
                          <WeiboAvatar name={thread.name}>{thread.type === "group" ? <UsersRound size={18} /> : undefined}</WeiboAvatar>
                          <div className="cp-weibo-main">
                            <div className="cp-weibo-byline"><strong>{getWeiboListPlainText(thread.name)}</strong><time>{formatCheckPhoneTimeLabel(getThreadTime(thread))}</time></div>
                            <p className="cp-weibo-quote">{getWeiboListPlainText(getThreadPreview(thread))}</p>
                          </div>
                          {thread.unread ? <i className="cp-weibo-dot" role="img" aria-label="未讀" /> : null}
                        </button>
                      ))}
                      {payload.messageThreads.length === 0 ? <p className="cp-weibo-none">還沒有私訊</p> : null}
                    </div>
                  )}
                </section>
              )}

              {selectedTab === "profile" && (
                <section>
                  <div className="cp-weibo-profile">
                    <div>
                      <h2>{payload.profile.name || character.name}</h2>
                      {payload.profile.handle ? <span className="cp-weibo-handle">{payload.profile.handle}</span> : null}
                    </div>
                    <WeiboAvatar className="cp-weibo-avatar--large" name={payload.profile.name || character.name} />
                    {payload.profile.bio ? <p className="threads-text cp-weibo-text"><CheckPhoneBilingualText text={payload.profile.bio} tone="weibo" /></p> : null}
                    <span className="cp-weibo-follow">{formatCount(payload.profile.followerCount)} 位粉絲・追蹤 {formatCount(payload.profile.followingCount)} 人</span>
                  </div>
                  <div className="cp-weibo-segments" role="group" aria-label="串文和回覆">
                    {([["posts", "串文"], ...(myReplies.length > 0 ? [["replies", "回覆"] as const] : [])] as const).map(([id, label]) => (
                      <button key={id} type="button" aria-pressed={shownProfileTab === id} onClick={() => setProfileTab(id)}>{label}</button>
                    ))}
                  </div>
                  <div data-cp-list="" className="cp-weibo-feed">
                    {shownProfileTab === "posts" ? payload.myPosts.map((post) => (
                      <WeiboPostCard key={post.id} post={post} onOpen={() => setSelectedPostId(post.id)} />
                    )) : myReplies.map(({ post, comment }) => (
                      <button key={comment.id} type="button" className="cp-weibo-item cp-weibo-pair" onClick={() => setSelectedPostId(post.id)}>
                        <span className="cp-weibo-rail" data-line=""><WeiboAvatar name={post.authorName} /></span>
                        <div className="cp-weibo-main">
                          <div className="cp-weibo-byline"><strong>{post.authorName}</strong></div>
                          <p className="threads-text cp-weibo-text">{getWeiboListPlainText(post.body)}</p>
                        </div>
                        <span className="cp-weibo-rail"><WeiboAvatar name={comment.authorName} /></span>
                        <div className="cp-weibo-main">
                          <div className="cp-weibo-byline"><strong>{comment.authorName}</strong></div>
                          <p className="threads-text cp-weibo-text">{getWeiboListPlainText(comment.text)}</p>
                        </div>
                      </button>
                    ))}
                    {shownProfileTab === "posts" && payload.myPosts.length === 0 ? <p className="cp-weibo-none">還沒有串文</p> : null}
                  </div>
                </section>
              )}
            </div>

            <nav className="cp-weibo-tabbar" aria-label="Threads 導覽">
              {WEIBO_TABS.map(({ id, label, icon: Icon }) => (
                <button key={id} type="button" className={`cp-weibo-tab ${selectedTab === id ? "is-active" : ""}`} aria-label={label} aria-current={selectedTab === id ? "page" : undefined} onClick={() => setSelectedTab(id)}>
                  <Icon size={25} />
                  {id === "messages" && unreadDirect ? <i className="cp-weibo-dot" aria-hidden="true" /> : null}
                </button>
              ))}
            </nav>
          </>
        )}

        {payload && activePost && (
          <div className="cp-weibo-scroll cp-weibo-scroll--detail">
            <article className="cp-weibo-item">
              <span className="cp-weibo-rail" data-line={activePostComments.length > 0 || undefined}><WeiboAvatar name={activePost.authorName} /></span>
              <WeiboPostMain post={activePost} />
            </article>
            {activePostComments.length > 0 ? (
              <ul className="cp-weibo-replies">
                {activePostComments.map((comment, index) => {
                  const previous = activePostComments[index - 1];
                  const next = activePostComments[index + 1];
                  // 緊接在被回覆的那則下面時，細線已經看得出來是回誰
                  const joined = Boolean(comment.replyToCommentId) && previous?.id === comment.replyToCommentId;
                  const target = joined ? "" : comment.replyTo || (comment.replyToCommentId ? activePostComments.find((item) => item.id === comment.replyToCommentId)?.authorName ?? "" : "");
                  return (
                    <li key={comment.id} className="cp-weibo-item" data-joined={joined || undefined}>
                      <span className="cp-weibo-rail" data-line={next?.replyToCommentId === comment.id || undefined}><WeiboAvatar name={comment.authorName} /></span>
                      <div className="cp-weibo-main">
                        <div className="cp-weibo-byline"><strong>{comment.authorName}</strong>{target ? <span>回覆 {target}</span> : null}</div>
                        <p className="threads-text cp-weibo-text"><CheckPhoneBilingualText text={comment.text} tone="weibo" variant="inline" /></p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="cp-weibo-mini-empty">{activePost.commentCount > 0 ? "這次沒有附上回覆內容。" : "這則串文暫時還沒有回覆。"}</div>
            )}
          </div>
        )}

        {payload && activeThread && (
          <div className="cp-weibo-scroll cp-weibo-scroll--detail cp-weibo-chat">
            {activeThread.tagLabel ? <p className="cp-weibo-chat-tag">{activeThread.tagLabel === "私信" ? "私訊" : activeThread.tagLabel}</p> : null}
            {activeThread.messages.map((message, index) => {
              const outgoing = message.direction === "outgoing";
              const showTime = Boolean(message.timeLabel) && message.timeLabel !== activeThread.messages[index - 1]?.timeLabel;
              return (
                <div key={message.id} className="cp-weibo-chat-row" data-outgoing={outgoing || undefined}>
                  {showTime ? <time>{formatCheckPhoneTimeLabel(message.timeLabel)}</time> : null}
                  {outgoing ? null : <WeiboAvatar name={message.authorName || activeThread.name} />}
                  <div className="cp-weibo-bubble">
                    {activeThread.type === "group" && !outgoing ? <span className="cp-weibo-chat-name">{message.authorName}</span> : null}
                    <p><CheckPhoneBilingualText text={message.text} tone={outgoing ? "light" : "weibo"} variant="inline" /></p>
                  </div>
                </div>
              );
            })}
            {activeThread.messages.length === 0 ? <p className="cp-weibo-none">這次沒有附上訊息內容</p> : null}
          </div>
        )}
      </div>

      {confirmClearOpen && (
        <ConfirmDialog
          title="清空 Threads 內容？"
          message="確認後會清空目前 Threads 快取。之後重新整理時，不會再帶入舊 Threads 內容。"
          variant="danger"
          confirmLabel="確認清空"
          cancelLabel="取消"
          onConfirm={handleClear}
          onCancel={() => setConfirmClearOpen(false)}
        />
      )}
    </div>
  );
}
