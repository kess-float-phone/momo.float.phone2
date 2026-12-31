"use client";

// 角色首頁：黃昏天空上的一張大頭像＋下面一排角色，左右滑切換。
// 只負責看和選；新增、匯入、世界、搬移的實際動作都由 phone-character-app 傳進來。

import { firstChar } from "@/lib/first-char";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, ChevronRight } from "lucide-react";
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

/** 設計圖的對話圖示：扁一點的橢圓，尾巴在左下 */
function ChatBubble() {
  return (
    <svg width="15.4" height="14.4" viewBox="0 0 16 15" fill="none" stroke="currentColor" strokeWidth="0.98" strokeLinejoin="round" aria-hidden="true">
      <path d="M8.1.9c4 0 7 2.6 7 5.9s-3 5.9-7 5.9c-1 0-2-.15-2.9-.45L1.9 13.6l.75-3.1C1.6 9.5 1.1 8.2 1.1 6.8 1.1 3.5 4.1.9 8.1.9Z" />
    </svg>
  );
}

/** 設計圖的鉛筆：筆尾是方的，筆尖露一點芯 */
function NamePencil() {
  return (
    <svg width="14.2" height="14.2" viewBox="0 0 30 30" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d="M2 28 3.1 22.5 22 3.6Q23.3 2.3 24.6 3.6L26.4 5.4Q27.7 6.7 26.4 8L7.5 26.9Z" />
      <path d="M19.2 6.4 23.6 10.8M3.2 22.6 7.4 26.8" />
      <path d="M1.8 28.2 2.6 24.7 5.3 27.4Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** 設計圖的放大鏡：圓小一點、把手長一點 */
export function SearchGlass() {
  return (
    <svg className="cs-search-glass" width="18.5" height="18.5" viewBox="0 0 39 39" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
      <circle cx="16.5" cy="16.5" r="14.9" />
      <path d="M27.2 27.2 37.3 37.3" />
    </svg>
  );
}

function initialOf(name: string): string {
  return firstChar(name.trim()).toUpperCase() || "?";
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

let lastPortrait: { id: string; rect: DOMRect; at: number } | null = null;

/** 首頁大頭像和檔案頁照片是同一張：換頁時從原本的位置移過去。只動 transform，隨時可以按、可以返回。 */
export function usePortraitFly(id: string, page?: unknown) {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const from = lastPortrait;
    if (from && from.id === id && Date.now() - from.at < 500 && !motionOff(element)) {
      const to = element.getBoundingClientRect();
      const scale = from.rect.width / to.width;
      const x = from.rect.left - to.left;
      const y = from.rect.top - to.top;
      if (to.width && from.rect.width && Math.abs(x) + Math.abs(y) + Math.abs(scale - 1) * 100 > 2) {
        // 首頁的照片在橫向捲動區裡，直接移會被切掉上緣：改移外面那一層，以照片左上角為原點
        const mover = element.closest<HTMLElement>(".cs-stage-box") ?? element;
        const box = mover.getBoundingClientRect();
        const transformOrigin = `${to.left - box.left}px ${to.top - box.top}px`;
        mover.animate(
          [{ transformOrigin, transform: `translate(${x}px, ${y}px) scale(${scale})` }, { transformOrigin, transform: "none" }],
          { duration: 340, easing: "cubic-bezier(.22, .8, .24, 1)" },
        );
      }
    }
    return () => { lastPortrait = { id, rect: element.getBoundingClientRect(), at: Date.now() }; };
  }, [id, page]);
  return ref;
}

/** 這個 App 共用的底部面板（top＝貼上方，給要打字的搜尋用） */
export function SkySheet({ title, note, top = false, onClose, children }: {
  title: string;
  note?: ReactNode;
  top?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const scrimRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef(0);
  const [closing, setClosing] = useState(false);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);
  // 收起來時滑下去；這段時間後面的畫面已經可以按
  function close() {
    if (closing) return;
    if (motionOff(scrimRef.current)) { onClose(); return; }
    setClosing(true);
    timerRef.current = window.setTimeout(onClose, 170);
  }
  return (
    <div ref={scrimRef} className="cs-scrim" data-top={top || undefined} data-closing={closing || undefined} onClick={close}>
      <section className="cs-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={event => event.stopPropagation()}>
        <header>
          <div>
            <h2>{title}</h2>
            {note && <p>{note}</p>}
          </div>
          <button type="button" onClick={close}>關閉</button>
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
  const markRef = useRef<HTMLSpanElement>(null);
  const placedRef = useRef(false);
  /** 點下面換人時，前一位的大頭像疊在上面淡出 */
  const [leaving, setLeaving] = useState<Character | null>(null);
  const index = Math.max(0, characters.findIndex(char => char.id === selectedId));
  const current = characters[index];
  const indexRef = useRef(index);
  indexRef.current = index;
  const photoRef = usePortraitFly(current?.id ?? "");

  function pick(char: Character) {
    if (char.id === current?.id) return;
    setLeaving(motionOff(stageRef.current) ? null : current);
    onSelect(char.id);
  }

  /** 選中的白框移到目前這位 */
  function placeMark() {
    const item = railRef.current?.children[indexRef.current] as HTMLElement | undefined;
    const mark = markRef.current;
    if (!item || !mark) return;
    // 剛打開時直接在定位，換人才滑
    if (!placedRef.current) mark.style.transition = "none";
    mark.style.transform = `translateX(${item.offsetLeft + item.offsetWidth / 2}px)`;
    if (!placedRef.current) { void mark.offsetWidth; mark.style.transition = ""; }
  }

  /** 滑動時離中間越遠越淡，兩張交錯著淡出淡入 */
  function fadeSlides() {
    const stage = stageRef.current;
    if (!stage?.clientWidth) return;
    const at = stage.scrollLeft / stage.clientWidth;
    for (let i = Math.floor(at) - 1; i <= Math.floor(at) + 2; i++) {
      const slide = stage.children[i] as HTMLElement | undefined;
      if (slide) slide.style.opacity = String(Math.max(0, 1 - Math.abs(i - at) * 1.25));
    }
  }

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const width = stage.clientWidth;
    const at = width ? Math.round(stage.scrollLeft / width) : 0;
    // 自己滑到這一位的不用再捲；點選的直接換過去，用淡入淡出銜接
    if (at !== index) stage.scrollTo({ left: index * width, behavior: "instant" });
    fadeSlides();
    placeMark();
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
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === "undefined") return;
    let width = stage.clientWidth;
    const observer = new ResizeObserver(() => {
      if (stage.clientWidth === width) return;
      width = stage.clientWidth;
      stage.scrollTo({ left: indexRef.current * width, behavior: "instant" });
      placeMark();
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [characters.length === 0]);

  function handleScroll() {
    const stage = stageRef.current;
    if (!stage?.clientWidth) return;
    fadeSlides();
    const at = Math.min(characters.length - 1, Math.max(0, Math.round(stage.scrollLeft / stage.clientWidth)));
    if (at !== indexRef.current) { setLeaving(null); onSelect(characters[at].id); }
  }

  return (
    <div className="cs-home">
      <button type="button" className="cs-world" aria-haspopup="dialog" onClick={onOpenWorlds}>
        <span>{worldName}</span>
        <svg width="9" height="6" viewBox="0 0 9 6" aria-hidden="true"><path d="M.3.4h8.4L4.5 5.3z" fill="currentColor" /></svg>
      </button>

      {current ? (
        <>
          <div className="cs-stage-box">
          <div ref={stageRef} className="cs-stage" onScroll={handleScroll}>
            {characters.map((char, i) => (
              <div key={char.id} className="cs-slide" inert={i !== index}>
                {/* 只掛目前和左右各一張，角色再多也不會一次解一堆大圖 */}
                {Math.abs(i - index) <= 1 && (
                  <button ref={i === index ? photoRef : undefined} type="button" className="cs-portrait" onClick={() => onOpen(char)} aria-label={`打開${char.name || "未命名"}的角色檔案`}>
                    <Portrait char={char} large />
                  </button>
                )}
              </div>
            ))}
          </div>
          {leaving && (
            <div key={leaving.id} className="cs-slide cs-leaving" aria-hidden="true" onAnimationEnd={() => setLeaving(null)}>
              <span className="cs-portrait"><Portrait char={leaving} large /></span>
            </div>
          )}
          </div>
          <div className="cs-name" aria-live="polite">
            <h2 key={current.id}>{current.name || "未命名"}</h2>
            <button type="button" aria-label={`編輯${current.name || "未命名"}`} onClick={() => onEdit(current)}><NamePencil /></button>
          </div>
          <button type="button" className="cs-chat" onClick={() => onChat(current)}>
            <ChatBubble />開始聊天
          </button>
          <div className="cs-gap" />
          <div className="cs-rail">
            <div ref={railRef} className="cs-rail-track" role="group" aria-label="切換角色">
              {characters.map((char, i) => (
                <button type="button" key={char.id} aria-pressed={i === index} onClick={() => pick(char)}>
                  <span className="cs-thumb"><Portrait char={char} /></span>
                  <span className="cs-thumb-name">{char.name || "未命名"}</span>
                </button>
              ))}
              <span ref={markRef} className="cs-rail-mark" aria-hidden="true" />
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
