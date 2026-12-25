"use client";

// 角色首頁：黃昏天空上的一張大頭像＋下面一排角色，左右滑切換。
// 只負責看和選；新增、匯入、世界、搬移的實際動作都由 phone-character-app 傳進來。

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, ChevronRight, MessageCircle, Pencil } from "lucide-react";
import type { Character } from "@/lib/character-types";
import type { CharacterWorldGroup } from "@/lib/character-world-storage";

/** 頭像怎麼裁：在編輯頁調過取景就照調的；沒調過時偏上裁，長圖、立繪才不會切掉臉。 */
export function portraitStyle(char: Pick<Character, "polaroidImageX" | "polaroidImageY" | "polaroidImageZoom">): CSSProperties {
  const x = char.polaroidImageX ?? 50;
  const y = char.polaroidImageY ?? 50;
  const zoom = char.polaroidImageZoom ?? 1;
  if (x === 50 && y === 50 && zoom === 1) return { objectPosition: "50% 8%" };
  return { objectPosition: `${100 - x}% ${100 - y}%`, transform: zoom === 1 ? undefined : `scale(${zoom})` };
}

function initialOf(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? "?";
}

/** 頭像；沒有圖（或圖壞了）就用名字的一個字排成一張小海報。 */
export function Portrait({ char, large = false }: {
  char: Pick<Character, "name" | "avatar" | "polaroidImageX" | "polaroidImageY" | "polaroidImageZoom">;
  large?: boolean;
}) {
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  if (char.avatar && char.avatar !== brokenSrc) {
    return <img src={char.avatar} alt="" draggable={false} decoding="async" style={portraitStyle(char)} onError={() => setBrokenSrc(char.avatar)} />;
  }
  return (
    <span className="cs-letter" data-large={large || undefined} aria-hidden="true">
      <b>{initialOf(char.name)}</b>
      {large && <i>{char.name}</i>}
    </span>
  );
}

/** 這個 App 共用的底部面板（top＝貼上方，給要打字的搜尋用） */
export function SkySheet({ title, note, top = false, onClose, children }: {
  title: string;
  note?: ReactNode;
  top?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="cs-scrim" data-top={top || undefined} onClick={onClose}>
      <section className="cs-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={event => event.stopPropagation()}>
        <header>
          <div>
            <h2>{title}</h2>
            {note && <p>{note}</p>}
          </div>
          <button type="button" onClick={onClose}>關閉</button>
        </header>
        <div className="cs-sheet-body">{children}</div>
      </section>
    </div>
  );
}

export function SheetRow({ icon, label, hint, checked, onClick }: {
  icon?: ReactNode;
  label: string;
  hint?: ReactNode;
  /** 有給就是單選清單 */
  checked?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className="cs-row" aria-pressed={checked} onClick={onClick}>
      {icon}
      <span className="cs-row-label">{label}</span>
      {hint !== undefined && <span className="cs-row-hint">{hint}</span>}
      {checked === undefined ? <ChevronRight size={16} aria-hidden="true" />
        : <Check size={17} aria-hidden="true" style={{ visibility: checked ? "visible" : "hidden" }} />}
    </button>
  );
}

function motionOff(element: Element | null): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches || Boolean(element?.closest('[data-ui-motion="off"]'));
}

export function CharacterHome({ characters, worldName, selectedId, onSelect, onOpen, onEdit, onChat, onOpenWorlds, onCreate, onImport }: {
  /** 目前世界的角色 */
  characters: Character[];
  worldName: string;
  selectedId: string;
  onSelect: (id: string) => void;
  onOpen: (char: Character) => void;
  onEdit: (char: Character) => void;
  onChat: (char: Character) => void;
  onOpenWorlds: () => void;
  onCreate: () => void;
  onImport: () => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  // 點下面的角色時大圖會自己滑過去；滑到之前不讓途中經過的位置改掉選擇
  const goalRef = useRef<number | null>(null);
  const placedRef = useRef(false);
  const index = Math.max(0, characters.findIndex(char => char.id === selectedId));
  const current = characters[index];

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const width = stage.clientWidth;
    const at = width ? Math.round(stage.scrollLeft / width) : 0;
    if (at !== index) {
      const smooth = placedRef.current && Math.abs(at - index) === 1 && !motionOff(stage);
      goalRef.current = smooth ? index : null;
      stage.scrollTo({ left: index * width, behavior: smooth ? "smooth" : "instant" });
    }
    const rail = railRef.current;
    const item = rail?.children[index] as HTMLElement | undefined;
    if (rail && item) {
      rail.scrollTo({
        left: item.offsetLeft - (rail.clientWidth - item.offsetWidth) / 2,
        behavior: placedRef.current && !motionOff(rail) ? "smooth" : "instant",
      });
    }
    placedRef.current = true;
  }, [index, characters.length]);

  // 轉向或改字級後寬度變了，大圖對回目前這位
  const indexRef = useRef(index);
  indexRef.current = index;
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") return;
    let width = stage.clientWidth;
    const observer = new ResizeObserver(() => {
      if (stage.clientWidth === width) return;
      width = stage.clientWidth;
      stage.scrollTo({ left: indexRef.current * width, behavior: "instant" });
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [characters.length === 0]);

  function handleScroll() {
    const stage = stageRef.current;
    if (!stage?.clientWidth) return;
    const at = Math.min(characters.length - 1, Math.max(0, Math.round(stage.scrollLeft / stage.clientWidth)));
    if (goalRef.current !== null) {
      if (at === goalRef.current) goalRef.current = null;
      return;
    }
    if (at !== index) onSelect(characters[at].id);
  }

  return (
    <div className="cs-home">
      <button type="button" className="cs-world" aria-haspopup="dialog" onClick={onOpenWorlds}>
        <span>{worldName}</span>
        <svg width="9" height="6" viewBox="0 0 9 6" aria-hidden="true"><path d="M.4.3h8.2L4.5 5.7z" fill="currentColor" /></svg>
      </button>

      {current ? (
        <>
          <div ref={stageRef} className="cs-stage" onScroll={handleScroll} onPointerDown={() => { goalRef.current = null; }}>
            {characters.map((char, i) => (
              <div key={char.id} className="cs-slide" inert={i !== index}>
                {/* 只掛目前和左右各一張，角色再多也不會一次解一堆大圖 */}
                {Math.abs(i - index) <= 1 && (
                  <button type="button" className="cs-portrait" onClick={() => onOpen(char)} aria-label={`打開${char.name || "未命名"}的角色檔案`}>
                    <Portrait char={char} large />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="cs-name">
            <h2 aria-live="polite">{current.name || "未命名"}</h2>
            <button type="button" aria-label={`編輯${current.name || "未命名"}`} onClick={() => onEdit(current)}><Pencil size={15} /></button>
          </div>
          <button type="button" className="cs-chat" onClick={() => onChat(current)}>
            <MessageCircle size={18} aria-hidden="true" />開始聊天
          </button>
          <div className="cs-gap" />
          <div className="cs-rail">
            <div ref={railRef} className="cs-rail-track" role="group" aria-label="切換角色">
              {characters.map((char, i) => (
                <button type="button" key={char.id} aria-pressed={i === index} onClick={() => onSelect(char.id)}>
                  <span className="cs-thumb"><Portrait char={char} /></span>
                  <span className="cs-thumb-name">{char.name || "未命名"}</span>
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        <div className="cs-empty">
          <h2>這裡還沒有人</h2>
          <p>建立一位角色，或匯入現成的角色卡。</p>
          <div>
            <button type="button" className="cs-chat" onClick={onCreate}>建立角色</button>
            <button type="button" className="cs-chat" onClick={onImport}>匯入角色卡</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** 找角色：名字或標籤，跨所有世界。 */
export function CharacterSearch({ characters, worldGroups, onPick, onClose }: {
  characters: Character[];
  worldGroups: CharacterWorldGroup[];
  onPick: (char: Character, worldId: string | undefined) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(40);
  const key = query.trim().toLowerCase();
  const found = key
    ? characters.filter(char => (char.name || "未命名").toLowerCase().includes(key) || (char.tags ?? []).some(tag => tag.toLowerCase().includes(key)))
    : characters;
  return (
    <SkySheet title="找角色" top onClose={onClose}>
      <input
        className="cs-input" type="search" value={query} autoFocus placeholder="名字或標籤" aria-label="搜尋角色"
        onChange={event => { setQuery(event.target.value); setLimit(40); }}
      />
      <div className="cs-found">
        {found.slice(0, limit).map(char => {
          const world = worldGroups.find(group => group.memberIds.includes(char.id));
          return (
            <button type="button" key={char.id} className="cs-row" onClick={() => onPick(char, world?.id)}>
              <span className="cs-thumb"><Portrait char={char} /></span>
              <span className="cs-row-label">{char.name || "未命名"}</span>
              {worldGroups.length > 1 && world && <span className="cs-row-hint">{world.name}</span>}
            </button>
          );
        })}
        {found.length > limit && <button type="button" className="cs-row cs-row-more" onClick={() => setLimit(limit + 40)}>再看 {Math.min(40, found.length - limit)} 位</button>}
        {found.length === 0 && <p className="cs-none">{characters.length === 0 ? "還沒有角色" : "找不到符合的角色"}</p>}
      </div>
    </SkySheet>
  );
}
