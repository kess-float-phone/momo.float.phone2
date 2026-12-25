"use client";

import { useMemo, useState, useRef, useLayoutEffect } from "react";
import { ChevronDown, ImagePlus } from "lucide-react";
import { BackIcon, MoreIcon } from "./vn-ui";
import { loadCharacters } from "@/lib/character-storage";
import { DEFAULT_VN_SUMMARY_PROMPT } from "@/lib/vn-engine";
import { DEFAULT_VN_BILINGUAL_PROMPT } from "@/lib/bilingual-prompt-defaults";
import { loadMemoryConfig, saveMemoryConfig } from "@/lib/memory-storage";
import { loadVnConfig, loadVnSessions, saveVnConfig } from "@/lib/vn-storage";
import { Toggle } from "@/components/ui/form";
import { APP_PLAIN_DESCRIPTIONS } from "@/lib/desktop-config";

interface VnSelectProps {
  onClose: () => void;
  onSelect: (characterId: string) => void;
  vnTheme?: string;
  onThemeChange?: (theme: string) => void;
  onOpenAssets?: () => void;
}

type VnPromptPanel = "summary" | "bilingual";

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
  const [editingPrompt, setEditingPrompt] = useState("");
  const [expandedPromptPanel, setExpandedPromptPanel] = useState<VnPromptPanel | null>(null);
  const [bilingualTranslationEnabled, setBilingualTranslationEnabled] = useState(() => loadVnConfig("bilingualTranslationEnabled") !== "0");
  const [collapseBilingualTranslation, setCollapseBilingualTranslation] = useState(() => loadVnConfig("collapseBilingualTranslation") !== "0");
  const [bilingualTranslationPrompt, setBilingualTranslationPrompt] = useState(() => loadVnConfig("bilingualTranslationPrompt") || DEFAULT_VN_BILINGUAL_PROMPT);

  const currentTheme = vnTheme || "default";
  const characters = useMemo(() => {
    return loadCharacters().map((c) => ({
      id: c.id,
      name: c.name,
      subtitle: c.personality?.slice(0, 20) || undefined,
      avatar: c.avatar || undefined,
    }));
  }, []);

  const chaptersByCharacter = useMemo(() => new Map(
    loadVnSessions().map(session => [session.characterId, session.chapters])
  ), []);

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

  const handleSelect = (id: string) => {
    if (activeId === id) {
      onSelect(id);
    } else {
      setActiveId(id);
    }
  };

  const openSettings = () => {
    setEditingPrompt(loadMemoryConfig().vnSummaryPrompt?.trim() || DEFAULT_VN_SUMMARY_PROMPT);
    setExpandedPromptPanel(null);
    setShowSettings(true);
  };

  const resetCurrentPrompt = () => {
    if (expandedPromptPanel === "bilingual" && bilingualTranslationEnabled) {
      setBilingualTranslationPrompt(DEFAULT_VN_BILINGUAL_PROMPT);
      saveVnConfig("bilingualTranslationPrompt", DEFAULT_VN_BILINGUAL_PROMPT);
      return;
    }
    setEditingPrompt(DEFAULT_VN_SUMMARY_PROMPT);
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
        <div className="vns-empty">請先建立角色</div>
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
                    {!char.avatar && <span className="vns-monogram" aria-hidden="true">{Array.from(char.name)[0]}</span>}
                  </span>
                  <span className="vns-strip-info">
                    <span className="vns-strip-name"><span>{char.name}</span><span className="vns-index" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span></span>
                    {char.subtitle && <span className="vns-strip-sub">{char.subtitle}</span>}
                    <span className="vns-chapter">
                      <strong>{latest ? `第 ${latest.index + 1} 章 · ${latest.archived ? "已歸檔" : "進行中"}` : "尚未開始"}</strong>
                      {latest?.title}
                      {active && latest?.subtitle && <span>{latest.subtitle}</span>}
                    </span>
                  </span>
                </button>
                {active && <button className="vns-enter" onClick={() => onSelect(char.id)}>開始</button>}
              </div>
            );
          })}
        </div>
      )}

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
                    <span className="vns-prompt-title">歸檔總結提示詞</span>
                    <ChevronDown className="vns-prompt-chevron" size={17} strokeWidth={1.2} />
                  </button>
                  {expandedPromptPanel === "summary" && (
                    <div className="vns-prompt-body">
                      <div className="vns-prompt-helper">
                        漫卷章節歸檔時使用。可用變數：{"{{char}}"} 角色名、{"{{user}}"} 使用者名稱。
                      </div>
                      <textarea aria-label="歸檔總結提示詞" value={editingPrompt} onChange={(e) => setEditingPrompt(e.target.value)} />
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
                      <span className="vns-prompt-title">雙語提示詞</span>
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
                          onChange={(e) => {
                            setBilingualTranslationPrompt(e.target.value);
                            saveVnConfig("bilingualTranslationPrompt", e.target.value);
                          }}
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
              <button type="button" className="vns-settings-action vns-settings-action-primary" onClick={() => {
                const config = loadMemoryConfig();
                saveMemoryConfig({ ...config, vnSummaryPrompt: editingPrompt.trim() });
                saveVnConfig("bilingualTranslationPrompt", bilingualTranslationPrompt.trim());
                setShowSettings(false);
              }}>儲存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
