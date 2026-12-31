"use client";

import { firstChar } from "@/lib/first-char";
import { useMemo, useState, useRef, useLayoutEffect, useSyncExternalStore } from "react";
import { ChevronDown, ImagePlus } from "lucide-react";
import { BackIcon, MoreIcon } from "./vn-ui";
import { VnDeleteDialog } from "./vn-delete-dialog";
import { loadCharacters } from "@/lib/character-storage";
import { visibleCharacters } from "@/lib/character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
import { DEFAULT_VN_SUMMARY_PROMPT } from "@/lib/vn-engine";
import { DEFAULT_VN_BILINGUAL_PROMPT } from "@/lib/bilingual-prompt-defaults";
import { usePageDraft } from "@/lib/use-page-draft";
import { loadMemoryConfig, saveMemoryConfig } from "@/lib/memory-storage";
import { getVnStorageVersion, loadVnConfig, loadVnSessions, saveVnConfig, subscribeVnStorage } from "@/lib/vn-storage";
import { Toggle } from "@/components/ui/form";
import { StyleChoice } from "@/components/ui/style-choice";
import { saveAppStyle, savedAppStyle } from "@/lib/app-styles";
import { APP_PLAIN_DESCRIPTIONS } from "@/lib/desktop-config";

interface VnSelectProps {
  onClose: () => void;
  onSelect: (characterId: string) => void;
  vnTheme?: string;
  onThemeChange?: (theme: string) => void;
  onOpenAssets?: () => void;
}

type VnPromptPanel = "summary" | "bilingual";

/** 提示詞改到一半的內容：空陣列＝沒改過（改成空白也算改過） */
const NO_DRAFT: string[] = [];

const loadPickable = () => visibleCharacters("vnmode", loadCharacters()).map((c) => ({
  id: c.id,
  name: c.name,
  // 照整個字截，表情不會切成一半
  subtitle: Array.from(c.personality ?? "").slice(0, 20).join("") || undefined,
  avatar: c.avatar || undefined,
}));

/** 主題：代號不變（舊設定照用），名稱和小圓點照現在的玻璃色 */
const VN_THEMES = [
  { id: "default", name: "原色", color: "linear-gradient(135deg, #f3f6f7 50%, #37434d 50%)" },
  { id: "noir", name: "黑白", color: "#3a3a3c" },
  { id: "azure", name: "深藍", color: "#405463" },
  { id: "ivory", name: "象牙", color: "#efe6d2" },
  { id: "sakura", name: "櫻", color: "#eed9de" },
  { id: "moss", name: "青苔", color: "#d3e0d3" },
] as const;

export function VnSelect({ onClose, onSelect, vnTheme, onThemeChange, onOpenAssets }: VnSelectProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [, refreshStyle] = useState(0);
  const [savedSummary, setSavedSummary] = useState("");
  const [summaryDraft, setSummaryDraft] = usePageDraft("vn-summary-prompt", NO_DRAFT);
  const [expandedPromptPanel, setExpandedPromptPanel] = useState<VnPromptPanel | null>(null);
  const [bilingualTranslationEnabled, setBilingualTranslationEnabled] = useState(() => loadVnConfig("bilingualTranslationEnabled") !== "0");
  const [collapseBilingualTranslation, setCollapseBilingualTranslation] = useState(() => loadVnConfig("collapseBilingualTranslation") !== "0");
  const [savedBilingual, setSavedBilingual] = useState("");
  const [bilingualDraft, setBilingualDraft] = usePageDraft("vn-bilingual-prompt", NO_DRAFT);
  const editingPrompt = summaryDraft[0] ?? savedSummary;
  const bilingualTranslationPrompt = bilingualDraft[0] ?? savedBilingual;
  const editSummary = (value: string) => setSummaryDraft(value === savedSummary ? NO_DRAFT : [value]);
  const editBilingual = (value: string) => setBilingualDraft(value === savedBilingual ? NO_DRAFT : [value]);

  const currentTheme = vnTheme || "default";
  const [characters, setCharacters] = useState(loadPickable);

  const storageVersion = useSyncExternalStore(subscribeVnStorage, getVnStorageVersion, getVnStorageVersion);
  const chaptersByCharacter = useMemo(() => new Map(
    loadVnSessions().map(session => [session.characterId, session.chapters])
  // 展開卡片時也重讀：別處新開的章不會改版本號
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [storageVersion, activeId]);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);

  useLayoutEffect(() => {
    if (!activeId) return;
    // 只捲這排卡片；scrollIntoView 會連外層一起捲，整頁跟著歪
    const list = scrollRef.current;
    const card = list?.querySelector('[data-active="true"]');
    if (!list || !card) return;
    const listRect = list.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    list.scrollLeft += cardRect.left + cardRect.width / 2 - (listRect.left + listRect.width / 2);
  }, [activeId]);

  /** 進去之前再看一次：畫面開著的期間角色可能已經刪掉或隱藏 */
  const enter = (id: string) => {
    const now = loadPickable();
    if (now.some((c) => c.id === id)) onSelect(id);
    else setCharacters(now);
  };

  const handleSelect = (id: string) => {
    if (activeId === id) {
      enter(id);
    } else {
      setActiveId(id);
    }
  };

  const openSettings = () => {
    setSavedSummary(loadMemoryConfig().vnSummaryPrompt?.trim() || DEFAULT_VN_SUMMARY_PROMPT);
    setSavedBilingual(loadVnConfig("bilingualTranslationPrompt") || DEFAULT_VN_BILINGUAL_PROMPT);
    setExpandedPromptPanel(null);
    setShowSettings(true);
  };

  const resetCurrentPrompt = () => {
    if (expandedPromptPanel === "bilingual" && bilingualTranslationEnabled) editBilingual(DEFAULT_VN_BILINGUAL_PROMPT);
    else if (expandedPromptPanel === "summary") editSummary(DEFAULT_VN_SUMMARY_PROMPT);
    // 兩個都收著：先打開讓她看到會改哪一個，不直接動
    else setExpandedPromptPanel("summary");
  };

  // 只寫這次改過的，不把別處剛改的蓋回去
  const savePrompts = () => {
    if (summaryDraft.length) saveMemoryConfig({ ...loadMemoryConfig(), vnSummaryPrompt: summaryDraft[0].trim() });
    if (bilingualDraft.length) saveVnConfig("bilingualTranslationPrompt", bilingualDraft[0].trim());
    setSummaryDraft(NO_DRAFT);
    setBilingualDraft(NO_DRAFT);
    setShowSettings(false);
  };

  const openAssetsPage = () => {
    setShowSettings(false);
    onOpenAssets?.();
  };

  return (
    <div className="vns-shell" data-vn-theme={vnTheme || "default"}>
      {/* ── Top Bar ── */}
      <div className="vns-topbar">
        <button className="vns-back" onClick={onClose} aria-label="返回">
          <BackIcon />
        </button>
        <div className="vns-title">選擇角色</div>
        <button className="vns-back" onClick={openSettings} title="設定" aria-label="設定">
          <MoreIcon />
        </button>
      </div>

      <div className="vns-intro">
        <h2>漫卷<span>｜{APP_PLAIN_DESCRIPTIONS.vnmode}</span></h2>
        {characters.length > 0 && <p>{characters.length} 位角色 · 點選分鏡展開章節資訊</p>}
      </div>
      {characters.length === 0 ? (
        <div className="vns-empty"><p><NoOneHere hidden={loadCharacters().length > 0}>請先建立角色</NoOneHere></p></div>
      ) : (
        <div className="vns-strips" ref={scrollRef}>
          {characters.map((char, index) => {
            const chapters = chaptersByCharacter.get(char.id);
            const latest = chapters?.at(-1);
            const active = activeId === char.id;
            return (
              <div key={char.id} className="vns-strip" data-active={active || undefined}>
                <button type="button" className="vns-frame" aria-pressed={active}
                  onClick={() => handleSelect(char.id)}>
                  <span className="vns-strip-bg" data-sky={!char.avatar || undefined}
                    style={char.avatar ? { backgroundImage: `url("${char.avatar}")` } : undefined}>
                    {!char.avatar && <span className="vns-monogram" aria-hidden="true">{firstChar(char.name)}</span>}
                  </span>
                  <span className="vns-strip-info">
                    <span className="vns-strip-name"><span>{char.name}</span><span className="vns-index" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span></span>
                    {char.subtitle && <span className="vns-strip-sub">{char.subtitle}</span>}
                    <span className="vns-chapter">
                      <strong>{latest ? `第 ${chapters?.length} 章 · ${latest.archived ? "已歸檔" : "進行中"}` : "尚未開始"}</strong>
                      {latest?.title}
                      {active && latest?.subtitle && <span>{latest.subtitle}</span>}
                    </span>
                  </span>
                </button>
                {active && <StyleChoice app="vn" className="vns-styles" value={savedAppStyle("vn", char.id).id} onChange={id => { saveAppStyle("vn", char.id, id); refreshStyle(n => n + 1); }} />}
                {active && <button className="vns-enter" onClick={() => enter(char.id)}>開始</button>}
                {active && latest && <button type="button" className="vns-delete" onClick={() => setDeleting({ id: char.id, name: char.name })}>刪除這篇</button>}
              </div>
            );
          })}
        </div>
      )}

      {deleting && <VnDeleteDialog characterId={deleting.id} characterName={deleting.name} onClose={() => setDeleting(null)} />}

      {/* ── Settings Modal ── */}
      {showSettings && (
        <div className="vns-settings-overlay" onClick={() => setShowSettings(false)}>
          <div className="vns-settings" role="dialog" aria-label="漫卷設定" onClick={(e) => e.stopPropagation()}>
            <section className="vns-asset-entry">
              <h3>立繪與場景</h3>
              <div className="vns-asset-entry-desc">管理漫卷中可呼叫的角色立繪、場景圖和顯示位置。</div>
              <button type="button" className="vns-asset-entry-btn" onClick={openAssetsPage}>
                <ImagePlus size={16} strokeWidth={1.2} />
                前往漫卷資源
              </button>
            </section>

            {/* ── 主題 ── */}
            <section>
              <h3>主題</h3>
              <div className="vns-themes">
                {VN_THEMES.map((t) => (
                  <button key={t.id} type="button" aria-pressed={currentTheme === t.id} onClick={() => onThemeChange?.(t.id)}>
                    <i style={{ background: t.color }} />{t.name}
                  </button>
                ))}
              </div>
            </section>

            <section>
              <h3>雙語翻譯</h3>
              <div className="vns-setting-row">
                <div>對白雙語翻譯<small>外語對白自動附中文譯文，旁白不翻譯</small></div>
                <Toggle label="對白雙語翻譯" checked={bilingualTranslationEnabled} onChange={(checked) => {
                  setBilingualTranslationEnabled(checked);
                  saveVnConfig("bilingualTranslationEnabled", checked ? "1" : "0");
                }} />
              </div>
              {bilingualTranslationEnabled && (
                <div className="vns-setting-row">
                  <div>摺疊中文譯文<small>關閉後預設直接展開中文</small></div>
                  <Toggle label="摺疊中文譯文" checked={collapseBilingualTranslation} onChange={(checked) => {
                    setCollapseBilingualTranslation(checked);
                    saveVnConfig("collapseBilingualTranslation", checked ? "1" : "0");
                  }} />
                </div>
              )}
            </section>

            <section>
              <h3>提示詞</h3>
              <div className="vns-prompt-stack">
                <div className="vns-prompt-card" data-open={expandedPromptPanel === "summary" ? "true" : undefined}>
                  <button
                    type="button"
                    className="vns-prompt-toggle"
                    aria-expanded={expandedPromptPanel === "summary"}
                    onClick={() => setExpandedPromptPanel(prev => prev === "summary" ? null : "summary")}
                  >
                    <span className="vns-prompt-title">歸檔總結提示詞{summaryDraft.length ? "（未儲存）" : ""}</span>
                    <ChevronDown className="vns-prompt-chevron" size={17} strokeWidth={1.2} />
                  </button>
                  {expandedPromptPanel === "summary" && (
                    <div className="vns-prompt-body">
                      <div className="vns-prompt-helper">
                        漫卷章節歸檔時使用。可用變數：{"{{char}}"} 角色名、{"{{user}}"} 使用者名稱。
                      </div>
                      <textarea aria-label="歸檔總結提示詞" value={editingPrompt} onChange={(e) => editSummary(e.target.value)} />
                    </div>
                  )}
                </div>

                {bilingualTranslationEnabled && (
                  <div className="vns-prompt-card" data-open={expandedPromptPanel === "bilingual" ? "true" : undefined}>
                    <button
                      type="button"
                      className="vns-prompt-toggle"
                      aria-expanded={expandedPromptPanel === "bilingual"}
                      onClick={() => setExpandedPromptPanel(prev => prev === "bilingual" ? null : "bilingual")}
                    >
                      <span className="vns-prompt-title">雙語提示詞{bilingualDraft.length ? "（未儲存）" : ""}</span>
                      <ChevronDown className="vns-prompt-chevron" size={17} strokeWidth={1.2} />
                    </button>
                    {expandedPromptPanel === "bilingual" && (
                      <div className="vns-prompt-body">
                        <div className="vns-prompt-helper">
                          對白需要雙語翻譯時使用，只影響對白譯文，不影響旁白。
                        </div>
                        <textarea
                          rows={7}
                          aria-label="雙語提示詞"
                          value={bilingualTranslationPrompt}
                          onChange={(e) => editBilingual(e.target.value)}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>

            <div className="vns-settings-actions">
              <button
                type="button"
                className="vns-settings-action vns-settings-action-secondary"
                onClick={resetCurrentPrompt}
              >
                恢復預設提示詞
              </button>
              <button type="button" className="vns-settings-action vns-settings-action-primary" onClick={savePrompts}>儲存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
