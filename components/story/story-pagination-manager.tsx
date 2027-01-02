"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BackIcon } from "@/components/ui/back-icon";
import {
    ChevronRightIcon,
  ArrowDownTrayIcon,
  PlusIcon,
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { Avatar } from "@/components/ui/primitives";
import type { Character } from "@/lib/character-types";
import { StoryClothCover } from "./story-cloth-cover";
import { StoryScriptCover } from "./story-script-pages";
import { storyEndingIndex } from "@/lib/story-file";
import { storyChapterOf, storyChapters } from "@/lib/story-shelf";
import { loadStoryMessages, type StoryGroup, type StorySession } from "@/lib/story-storage";
import { fileToUserAvatarDataUrl } from "@/lib/user-avatar-image";

export type StoryBranchCreateInput = {
  name: string;
  inheritRecentMemory: boolean;
  independentStory: boolean;
};

type StoryPaginationManagerProps = {
  onClose: () => void;
  characters: Character[];
  activeCharacterId: string;
  activeGroupId: string;
  groups: StoryGroup[];
  sessions: StorySession[];
  activeSessionId: string;
  userName: string;
  /** 換一本：回書架 */
  onShelf: () => void;
  onGroupRename: (groupId: string, name: string) => void;
  onGroupDelete: (groupId: string) => void;
  onSessionSelect: (sessionId: string) => void;
  onBranchCreate: (input: StoryBranchCreateInput) => void;
  onBranchDelete: (sessionIds: string[]) => void;
  onSessionUpdate: (sessionId: string, updates: Partial<StorySession>) => void;
  onExportSession: (sessionId: string) => void;
  onExportAll: () => void;
};

export function StoryAvatarCollage({ characters }: { characters: Character[] }) {
  const visible = characters.slice(0, 4);
  if (visible.length <= 1) {
    const character = visible[0];
    return <Avatar src={character?.avatar || undefined} name={character?.name || "劇情"} size="lg" />;
  }
  return (
    <div className="story-group-avatar-grid" data-count={Math.min(visible.length, 4)}>
      {visible.map((character) => (
        <span key={character.id}><Avatar src={character.avatar || undefined} name={character.name} size="sm" /></span>
      ))}
    </div>
  );
}

export function StoryPaginationManager(props: StoryPaginationManagerProps) {
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [branchName, setBranchName] = useState("");
  const [inheritRecentMemory, setInheritRecentMemory] = useState(false);
  const [independentStory, setIndependentStory] = useState(false);
  const [deleteSelection, setDeleteSelection] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState("");
  const storyAvatarInputRef = useRef<HTMLInputElement>(null);

  const activeGroup = props.groups.find((group) => group.id === props.activeGroupId) || null;
  const activeOwnerCharacters = useMemo(() => {
    const ids = activeGroup?.characterIds || [props.activeCharacterId];
    return ids.map((id) => props.characters.find((character) => character.id === id)).filter((item): item is Character => Boolean(item));
  }, [activeGroup, props.activeCharacterId, props.characters]);
  const mainSession = props.sessions.find((session) => (session.branchId || "main") === "main") || props.sessions[0] || null;
  const activeSession = props.sessions.find((session) => session.id === props.activeSessionId) || mainSession;
  const title = activeGroup?.name || activeOwnerCharacters[0]?.name || "劇情";
  const pairText = activeGroup
    ? `${activeOwnerCharacters.map((character) => character.name).join(" × ")} × ${props.userName}`
    : `${activeOwnerCharacters[0]?.name || "char"} × ${props.userName}`;
  const tags = mainSession?.catalogTags || [];

  useEffect(() => {
    setDeleteSelection((current) => current.filter((id) => props.sessions.some((session) => session.id === id && (session.branchId || "main") !== "main")));
  }, [props.sessions]);

  // 收進書架的：結局那一段被刪掉或重寫就不算走完，不放在這裡
  const shelf = useMemo(() => props.sessions.flatMap((session) => {
    if (!session.shelvedAt || !session.script) return [];
    const turns = loadStoryMessages(session.id);
    const at = storyEndingIndex(turns);
    return at < 0 ? [] : [{ session, ending: turns[at].ending!.title }];
  }), [props.sessions]);

  const createBranch = () => {
    const name = branchName.trim();
    if (!name) return;
    props.onBranchCreate({
      name,
      inheritRecentMemory: independentStory ? false : inheritRecentMemory,
      independentStory,
    });
    setBranchName("");
    setInheritRecentMemory(false);
    setIndependentStory(false);
    setBranchModalOpen(false);
  };

  const addTag = () => {
    const tag = tagDraft.trim();
    if (!tag || !mainSession) return;
    props.onSessionUpdate(mainSession.id, { catalogTags: Array.from(new Set([...tags, tag])) });
    setTagDraft("");
  };

  const avatarPickRef = useRef(0);
  const changeStoryAvatar = async (file?: File) => {
    if (!file || !mainSession) return;
    const pick = ++avatarPickRef.current;
    try {
      const avatar = await fileToUserAvatarDataUrl(file);
      if (pick !== avatarPickRef.current) return; // 等的時候又換了一張、或按了恢復預設
      props.onSessionUpdate(mainSession.id, { storyAvatar: avatar });
    } catch {
      window.alert("劇情頭像處理失敗，請換一張圖片重試");
    }
  };

  return (
    <>

        <div className="story-catalog-overlay">
          <header className="story-settings-header">
            <button type="button" onClick={props.onClose} aria-label="返回劇情"><BackIcon /></button>
            <strong>劇情目錄</strong>
            <span />
          </header>
          <main className="story-catalog-scroll">
            <button type="button" className="story-settings-row-button story-settings-entry story-change-book" onClick={props.onShelf}>
              <span><strong>換一本</strong><small>回書架，換角色或開新的故事</small></span>
              <ChevronRightIcon width={17} aria-hidden="true" />
            </button>
            <section className="story-book-hero">
              <div>
                <button type="button" className="story-book-cover" aria-label="換封面" onClick={() => storyAvatarInputRef.current?.click()}><StoryClothCover image={mainSession?.storyAvatar} name={title} /></button>
                <button type="button" className="story-book-cover-pick" onClick={() => {
                  if (!mainSession?.storyAvatar) { storyAvatarInputRef.current?.click(); return; }
                  avatarPickRef.current += 1;
                  props.onSessionUpdate(mainSession.id, { storyAvatar: undefined });
                }}>{mainSession?.storyAvatar ? "恢復原本" : "換封面"}</button>
                <input ref={storyAvatarInputRef} type="file" accept="image/*" className="hidden" onChange={(event) => {
                  void changeStoryAvatar(event.target.files?.[0]);
                  event.target.value = "";
                }} />
              </div>
              <div className="story-book-meta">
                <h1>{title}</h1>
                <p>共 {storyChapters(props.sessions).length} 章</p>
                <p>{pairText}</p>
                {activeGroup ? (
                  <p className="story-book-group">
                    <button type="button" onClick={() => {
                      const next = window.prompt("這一組的名稱", activeGroup.name)?.trim();
                      if (next) props.onGroupRename(activeGroup.id, next);
                    }}>改名</button>
                    <button type="button" onClick={() => {
                      if (window.confirm(`刪除「${activeGroup.name}」和它的全部劇情分頁？無法復原。`)) props.onGroupDelete(activeGroup.id);
                    }}>刪除這一本</button>
                  </p>
                ) : null}
                <div className="story-book-tags">
                  {tags.map((tag) => (
                    <button key={tag} type="button" onClick={() => mainSession && props.onSessionUpdate(mainSession.id, { catalogTags: tags.filter((item) => item !== tag) })}>
                      {tag}<XMarkIcon width={10} />
                    </button>
                  ))}
                  <label><input value={tagDraft} maxLength={12} placeholder="新增標籤" onChange={(event) => setTagDraft(event.target.value)} onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); addTag(); }
                  }} /><button type="button" className="story-tag-add" aria-label="加入標籤" onClick={(event) => { event.preventDefault(); if (tagDraft.trim()) addTag(); }}><PlusIcon width={16} /></button></label>
                </div>
              </div>
            </section>

            {shelf.length ? (
              <section className="story-directory story-ended-shelf">
                <div className="story-directory-head"><h2>書架</h2></div>
                <div>
                  {shelf.map(({ session, ending }) => (
                    <button key={session.id} type="button" onClick={() => { props.onSessionSelect(session.id); }}>
                      <StoryScriptCover bookId={session.script!.bookId} theme={mainSession?.uiPrefs?.theme || "paper"} titled />
                      <span>{ending}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            <section className="story-directory">
              <div className="story-directory-head">
                <h2>目錄</h2>
                <div>
                  <button type="button" onClick={props.onExportAll}><ArrowDownTrayIcon width={16} />匯出全部</button>
                  <button type="button" onClick={() => setBranchModalOpen(true)}><PlusIcon width={16} />增加分線</button>
                  <button
                    type="button"
                    disabled={!deleteSelection.length}
                    onClick={() => {
                      if (!deleteSelection.length) return;
                      if (window.confirm(`刪除選中的 ${deleteSelection.length} 條分線？訊息也會一併刪除。`)) {
                        props.onBranchDelete(deleteSelection);
                        setDeleteSelection([]);
                      }
                    }}
                  ><TrashIcon width={16} />刪除</button>
                </div>
              </div>
              <div className="story-directory-list">
                {props.sessions.map((session) => {
                  const chapter = storyChapterOf(props.sessions, session.id);
                  const isMain = (session.branchId || "main") === "main";
                  const isSelected = deleteSelection.includes(session.id);
                  return (
                    <div key={session.id} className="story-directory-row" data-active={session.id === props.activeSessionId ? "true" : undefined}>
                      <label className="story-directory-check">
                        <input
                          type="checkbox"
                          disabled={isMain}
                          checked={!isMain && isSelected}
                          onChange={(event) => setDeleteSelection((current) => event.target.checked ? [...current, session.id] : current.filter((id) => id !== session.id))}
                        />
                      </label>
                      <div className="story-directory-open" role="button" tabIndex={0} onClick={() => {
                        props.onSessionSelect(session.id);
                      }} onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          props.onSessionSelect(session.id);
                        }
                      }}>
                        <span className="story-directory-number">{chapter ? `第 ${chapter} 章` : ""}</span>
                        <span>
                          {isMain ? <strong>主線劇情</strong> : (
                            <input
                              defaultValue={session.branchName || "分線劇情"}
                              aria-label="分線名稱"
                              onClick={(event) => event.stopPropagation()}
                              onKeyDown={(event) => event.stopPropagation()}
                              onChange={(event) => { if (event.target.value.trim()) props.onSessionUpdate(session.id, { branchName: event.target.value }); }}
                              onBlur={(event) => { if (!event.target.value.trim()) event.target.value = session.branchName || "分線劇情"; }}
                            />
                          )}
                          <small>
                            {isMain ? "預設主線 · 不可更名刪除" : [
                              session.independentStory ? "獨立劇情" : "角色記憶",
                              session.inheritRecentMemory ? "已繼承最近記憶" : "從建立時開始",
                            ].join(" · ")}
                          </small>
                          <small className="story-directory-date">最近聊天：{session.lastMessageAt || session.lastMessageId ? new Date(session.lastMessageAt || session.updatedAt).toLocaleString("zh-TW") : "還沒有聊天"}</small>
                        </span>
                      </div>
                      <div className="story-directory-actions">
                        {!isMain && session.independentStory && !session.includedInMemoryAt ? (
                          <button type="button" className="story-branch-memory" onClick={() => {
                            if (window.confirm("結束這條獨立劇情並把劇情摘要加入角色記憶？")) {
                              const now = new Date().toISOString();
                              props.onSessionUpdate(session.id, { endedAt: now, includedInMemoryAt: now });
                            }
                          }}>結束並加入記憶</button>
                        ) : null}
                        <button type="button" className="story-branch-export" aria-label={`匯出${session.branchName || "劇情"}`} onClick={() => props.onExportSession(session.id)}><ArrowDownTrayIcon width={16} /></button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </main>
        </div>

      {branchModalOpen ? (
        <div className="story-dialog-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setBranchModalOpen(false);
        }}>
          <section className="story-dialog" role="dialog" aria-modal="true" aria-label="增加分線">
            <header><strong>增加分線</strong><button type="button" onClick={() => setBranchModalOpen(false)}><XMarkIcon width={16} /></button></header>
            <label className="story-settings-field"><span>分線命名</span><input autoFocus value={branchName} onChange={(event) => setBranchName(event.target.value)} placeholder="例如：雨夜之後" /></label>
            <label className="story-settings-toggle-row">
              <span><strong>接入最近記憶</strong><small>繼承建立分線前的短期記憶；選擇後不可逆</small></span>
              <input type="checkbox" checked={inheritRecentMemory} disabled={independentStory} onChange={(event) => setInheritRecentMemory(event.target.checked)} />
            </label>
            <label className="story-settings-toggle-row">
              <span><strong>獨立劇情</strong><small>預設關閉；開啟後不參考角色記憶，結束時可手動加入記憶</small></span>
              <input type="checkbox" checked={independentStory} onChange={(event) => {
                setIndependentStory(event.target.checked);
                if (event.target.checked) setInheritRecentMemory(false);
              }} />
            </label>
            <footer><button type="button" onClick={() => setBranchModalOpen(false)}>取消</button><button type="button" className="story-settings-primary" disabled={!branchName.trim()} onClick={createBranch}>建立分線</button></footer>
          </section>
        </div>
      ) : null}
    </>
  );
}
