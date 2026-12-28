"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ArrowDownTrayIcon,
  PlusIcon,
  TrashIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { Avatar } from "@/components/ui/primitives";
import { NoOneHere } from "@/components/ui/no-one-here";
import type { Character } from "@/lib/character-types";
import { StoryClothCover } from "./story-cloth-cover";
import { StoryScriptCover } from "./story-script-pages";
import { storyEndingIndex } from "@/lib/story-file";
import { loadStoryMessages, type StoryGroup, type StorySession } from "@/lib/story-storage";
import { fileToUserAvatarDataUrl } from "@/lib/user-avatar-image";

export type StoryBranchCreateInput = {
  name: string;
  inheritRecentMemory: boolean;
  independentStory: boolean;
};

type StoryPaginationManagerProps = {
  view: "all" | "cast" | "catalog";
  onClose: () => void;
  characters: Character[];
  /** 選單只列這些人（角色顯示的順序，隱藏的不在） */
  pickable: Character[];
  activeCharacterId: string;
  activeGroupId: string;
  groups: StoryGroup[];
  sessions: StorySession[];
  activeSessionId: string;
  userName: string;
  onCharacterChange: (characterId: string) => void;
  onGroupSelect: (groupId: string) => void;
  onGroupCreate: (characterIds: string[], name: string) => void;
  onGroupRename: (groupId: string, name: string) => void;
  onGroupDelete: (groupId: string) => void;
  onSessionSelect: (sessionId: string) => void;
  onBranchCreate: (input: StoryBranchCreateInput) => void;
  onBranchDelete: (sessionIds: string[]) => void;
  onSessionUpdate: (sessionId: string, updates: Partial<StorySession>) => void;
  onExportSession: (sessionId: string) => void;
  onExportAll: () => void;
};

function AvatarCollage({ characters, large = false, customAvatar }: { characters: Character[]; large?: boolean; customAvatar?: string }) {
  if (customAvatar) {
    return <span className={`story-custom-avatar${large ? " is-large" : ""}`}><img src={customAvatar} alt="劇情頭像" /></span>;
  }
  const visible = characters.slice(0, 4);
  if (visible.length <= 1) {
    const character = visible[0];
    return <Avatar src={character?.avatar || undefined} name={character?.name || "劇情"} size="lg" />;
  }
  return (
    <div className={`story-group-avatar-grid${large ? " is-large" : ""}`} data-count={Math.min(visible.length, 4)}>
      {visible.map((character) => (
        <span key={character.id}><Avatar src={character.avatar || undefined} name={character.name} size={large ? "lg" : "sm"} /></span>
      ))}
    </div>
  );
}

export function StoryPaginationManager(props: StoryPaginationManagerProps) {
  const [catalogOpen, setCatalogOpen] = useState(props.view === "catalog");
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [selectedCharacterIds, setSelectedCharacterIds] = useState<string[]>([]);
  const [groupName, setGroupName] = useState("");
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

  // 從書頁直接開的目錄，關掉就回書頁
  const closeCatalog = () => (props.view === "catalog" ? props.onClose() : setCatalogOpen(false));

  const openGroupModal = () => {
    setSelectedCharacterIds([]);
    setGroupName("");
    setGroupModalOpen(true);
  };

  const createGroup = () => {
    if (selectedCharacterIds.length < 2) return;
    const fallbackName = selectedCharacterIds
      .map((id) => props.characters.find((character) => character.id === id)?.name)
      .filter(Boolean)
      .join("、");
    props.onGroupCreate(selectedCharacterIds, groupName.trim() || fallbackName || "多人劇情");
    setGroupModalOpen(false);
  };

  // 收進書架的：結局那一段被刪掉或重寫就不算走完，不放在這裡
  const shelf = useMemo(() => (catalogOpen ? props.sessions : []).flatMap((session) => {
    if (!session.shelvedAt || !session.script) return [];
    const turns = loadStoryMessages(session.id);
    const at = storyEndingIndex(turns);
    return at < 0 ? [] : [{ session, ending: turns[at].ending!.title }];
  }), [catalogOpen, props.sessions]);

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
      {props.view === "catalog" ? null : <>
      <section className="story-settings-card">
        <div className="story-settings-card-head">
          <div><h2>選擇見面對象</h2><p>點選角色後進入該角色上次停留的劇情分頁</p></div>
        </div>
        <div className="story-meeting-characters">
          {props.pickable.length === 0 ? <p className="story-settings-note"><NoOneHere hidden /></p> : null}
          {props.pickable.map((character) => (
            <button
              key={character.id}
              type="button"
              data-active={!props.activeGroupId && character.id === props.activeCharacterId ? "true" : undefined}
              onClick={() => props.onCharacterChange(character.id)}
            >
              <Avatar src={character.avatar || undefined} name={character.name} size="lg" />
              <span>{character.name}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="story-settings-card">
        <button type="button" className="story-group-heading" onClick={openGroupModal}>
          <span><strong>選擇多人見面對象</strong><small>多選角色，建立獨立的多人劇情與分頁</small></span>
          <ChevronRightIcon width={17} />
        </button>
        {props.groups.length ? (
          <div className="story-group-list">
            {props.groups.map((group) => {
              const members = group.characterIds
                .map((id) => props.characters.find((character) => character.id === id))
                .filter((item): item is Character => Boolean(item));
              return (
                <div key={group.id} className="story-group-card" data-active={group.id === props.activeGroupId ? "true" : undefined}>
                  <button type="button" className="story-group-select" onClick={() => props.onGroupSelect(group.id)}>
                    <AvatarCollage characters={members} />
                    <span><strong>{group.name}</strong><small>{members.map((item) => item.name).join("、")}</small></span>
                  </button>
                  <div className="story-group-card-actions">
                    <button type="button" onClick={() => {
                      const next = window.prompt("修改多人組名稱", group.name)?.trim();
                      if (next) props.onGroupRename(group.id, next);
                    }}>改名</button>
                    <button type="button" aria-label={`刪除${group.name}`} onClick={() => {
                      if (window.confirm(`刪除“${group.name}”及其全部劇情分頁？此操作不可恢復。`)) props.onGroupDelete(group.id);
                    }}><TrashIcon width={16} /></button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </section>

      <section className="story-settings-card story-owner-avatar-card">
        <div className="story-owner-avatar-preview">
          <AvatarCollage characters={activeOwnerCharacters} customAvatar={mainSession?.storyAvatar} />
        </div>
        <button type="button" className="story-owner-avatar-pick" onClick={() => storyAvatarInputRef.current?.click()}>
          <span><strong>為目前{activeGroup ? "多人組" : "角色"}設定單獨頭像</strong><small>從相簿選取，只用在目前的劇情</small></span>
          <ChevronRightIcon width={17} />
        </button>
        {mainSession?.storyAvatar ? <button type="button" className="story-owner-avatar-reset" onClick={() => { avatarPickRef.current += 1; props.onSessionUpdate(mainSession.id, { storyAvatar: undefined }); }}>恢復預設</button> : null}
        <input ref={storyAvatarInputRef} type="file" accept="image/*" className="hidden" onChange={(event) => {
          void changeStoryAvatar(event.target.files?.[0]);
          event.target.value = "";
        }} />
      </section>
      </>}

      {props.view === "all" ? <section className="story-settings-card">
        <div className="story-settings-card-head">
          <div><h2>劇情分頁設定</h2><p>主線固定為第一章；分線擁有各自獨立的訊息進度</p></div>
        </div>
        <div className="story-pagination-summary">
          <button
            type="button"
            data-active={(activeSession?.branchId || "main") === "main" ? "true" : undefined}
            onClick={() => mainSession && props.onSessionSelect(mainSession.id)}
          >
            <span><strong>主線劇情</strong><small>預設 · 不可刪除</small></span>
            <ChevronRightIcon width={16} />
          </button>
          <button type="button" onClick={() => setCatalogOpen(true)}>
            <span><strong>分線劇情</strong><small>{Math.max(0, props.sessions.length - 1)} 條分線 · 開啟目錄管理</small></span>
            <ChevronRightIcon width={16} />
          </button>
        </div>
      </section> : null}

      {catalogOpen ? (
        <div className="story-catalog-overlay">
          <header className="story-settings-header">
            <button type="button" onClick={closeCatalog} aria-label={props.view === "catalog" ? "返回劇情" : "返回劇情設定"}><ChevronLeftIcon width={21} /></button>
            <strong>劇情目錄</strong>
            <span />
          </header>
          <main className="story-catalog-scroll">
            <section className="story-book-hero">
              <div className="story-book-cover"><StoryClothCover image={mainSession?.storyAvatar} name={title} /></div>
              <div className="story-book-meta">
                <h1>{title}</h1>
                <p>共 {props.sessions.length} 章</p>
                <p>{pairText}</p>
                <div className="story-book-tags">
                  {tags.map((tag) => (
                    <button key={tag} type="button" onClick={() => mainSession && props.onSessionUpdate(mainSession.id, { catalogTags: tags.filter((item) => item !== tag) })}>
                      {tag}<XMarkIcon width={10} />
                    </button>
                  ))}
                  <label><input value={tagDraft} maxLength={12} placeholder="新增標籤" onChange={(event) => setTagDraft(event.target.value)} onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); addTag(); }
                  }} /><PlusIcon width={16} role="button" aria-label="加入標籤" onClick={(event) => { if (tagDraft.trim()) { event.preventDefault(); addTag(); } }} /></label>
                </div>
              </div>
            </section>

            {shelf.length ? (
              <section className="story-directory story-ended-shelf">
                <div className="story-directory-head"><h2>書架</h2></div>
                <div>
                  {shelf.map(({ session, ending }) => (
                    <button key={session.id} type="button" onClick={() => { props.onSessionSelect(session.id); setCatalogOpen(false); }}>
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
                {props.sessions.map((session, index) => {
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
                        setCatalogOpen(false);
                      }} onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          props.onSessionSelect(session.id);
                          setCatalogOpen(false);
                        }
                      }}>
                        <span className="story-directory-number">第 {index + 1} 章</span>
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
                          <small className="story-directory-date">最近聊天：{session.lastMessageAt || session.lastMessageId ? new Date(session.lastMessageAt || session.updatedAt).toLocaleString() : "還沒有聊天"}</small>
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
      ) : null}

      {groupModalOpen ? (
        <div className="story-dialog-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setGroupModalOpen(false);
        }}>
          <section className="story-dialog" role="dialog" aria-modal="true" aria-label="選擇多人見面對象">
            <header><strong>選擇多人見面對象</strong><button type="button" onClick={() => setGroupModalOpen(false)}><XMarkIcon width={16} /></button></header>
            <label className="story-settings-field"><span>多人組名稱</span><input value={groupName} onChange={(event) => setGroupName(event.target.value)} placeholder="例如：週末小隊" /></label>
            <div className="story-group-picker">
              {props.pickable.map((character) => {
                const checked = selectedCharacterIds.includes(character.id);
                return (
                  <label key={character.id} data-selected={checked ? "true" : undefined}>
                    <input type="checkbox" checked={checked} onChange={(event) => setSelectedCharacterIds((current) => event.target.checked ? [...current, character.id] : current.filter((id) => id !== character.id))} />
                    <Avatar src={character.avatar || undefined} name={character.name} size="md" />
                    <span>{character.name}</span>
                  </label>
                );
              })}
            </div>
            <p className="story-settings-note">至少選擇兩個角色。多人組會儲存自己的主線、分線與訊息，不會和單人劇情混在一起。</p>
            <footer><button type="button" onClick={() => setGroupModalOpen(false)}>取消</button><button type="button" className="story-settings-primary" disabled={selectedCharacterIds.length < 2} onClick={createGroup}>建立多人組</button></footer>
          </section>
        </div>
      ) : null}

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
