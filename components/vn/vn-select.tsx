"use client";

import { useMemo, useState, useRef, useLayoutEffect } from "react";
import { ArrowLeft, ChevronDown, ImagePlus, MoreHorizontal } from "lucide-react";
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

// Per-theme gradient params: [saturation1, lightness1, saturation2, lightness2]
const THEME_GRADIENT: Record<string, [number, number, number, number]> = {
  default: [30, 18, 25, 8],   // 紫夜：深沉
  noir:    [5, 12, 5, 5],     // 黑白：近乎灰階
  azure:   [35, 20, 30, 10],  // 深藍：冷調深色
  ivory:   [20, 82, 15, 75],  // 象牙：暖淡彩
  sakura:  [25, 80, 20, 72],  // 櫻：粉淡彩
  moss:    [20, 78, 18, 70],  // 青苔：綠淡彩
};

type VnPromptPanel = "summary" | "bilingual";

function hashGradient(id: string, theme: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = ((hash << 5) - hash + id.charCodeAt(i)) | 0;
  }
  const h1 = theme === "default" || theme === "azure" ? 205 + (hash >>> 0) % 20 : (hash >>> 0) % 360;
  const h2 = (h1 + 40) % 360;
  const [s1, l1, s2, l2] = THEME_GRADIENT[theme] || THEME_GRADIENT.default;
  return `linear-gradient(180deg, hsl(${h1}, ${s1}%, ${l1}%) 0%, hsl(${h2}, ${s2}%, ${l2}%) 100%)`;
}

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
      gradient: hashGradient(c.id, currentTheme),
    }));
  }, [currentTheme]);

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
      <style>{`
        .vns-shell {
          position: absolute;
          inset: 0;
          background: var(--vn-bg, #08060e);
          display: flex;
          flex-direction: column;
          overflow: hidden;
          font-family: "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", system-ui, sans-serif;
          -webkit-user-select: none;
          user-select: none;
        }

        /* ── Top Bar ── */
        .vns-topbar {
          position: relative;
          flex: none;
          z-index: 10;
          display: flex;
          justify-content: space-between;
          align-items: center;
          height: var(--page-header-content-height, 42px);
          margin-top: var(--page-header-safe-top, 48px);
          padding: 1px 20px;
        }
        .vns-back {
          width: 44px;
          height: 44px;
          border: none;
          background: transparent;
          color: var(--vn-control-color);
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: all 0.2s;
        }
        .vns-back:active {
          transform: scale(0.9);
          color: var(--vn-ui-text-bright);
        }
        .vns-title {
          font-size: calc(15px*var(--app-text-scale,1));
          font-weight: 500;
          letter-spacing: 0.12em;
          color: var(--vn-ui-text);
          font-weight: 400;
        }
        .vns-spacer { width: 40px; }

        .vns-strips {
          display: flex; align-items: flex-start; justify-content: safe center;
          gap: 12px; padding: 12px 16px calc(env(safe-area-inset-bottom, 0px) + 20px);
          overflow: auto; scroll-snap-type: x proximity;
          -webkit-overflow-scrolling: touch; scrollbar-width: none;
        }
        .vns-strips::-webkit-scrollbar { display: none; }
        .vns-strip {
          position: relative; flex: none; overflow: hidden;
          width: max(148px, min(43vw, 210px));
          scroll-snap-align: center; border: 1px solid var(--vn-ui-border);
          background: var(--vn-sheet);
        }
        .vns-strip[data-active="true"] { width: min(69vw, 300px); }
        .vns-strip-bg {
          position: relative; height: clamp(150px, 43vh, 420px);
          background-position: center; background-size: cover;
        }
        .vns-strip-info {
          display: flex; flex-direction: column; gap: 4px;
          padding: 12px; overflow-wrap: anywhere;
        }
        .vns-strip-name { font-weight: 700; font-size: calc(18px * var(--app-text-scale, 1)); }
        .vns-strip-sub, .vns-chapter {
          color: var(--vn-caption); font-size: calc(12px * var(--app-text-scale, 1));
        }
        .vns-chapter {
          border-top: 1px dashed var(--vn-ui-border); padding-top: 10px; margin-top: 6px;
          display: grid; gap: 3px;
        }
        .vns-chapter strong { color: var(--vn-spot); }
        .vns-enter {
          position: relative; display: block; width: calc(100% - 24px);
          min-height: 44px; margin: 0 12px 12px; font-size: calc(14px * var(--app-text-scale, 1));
          border: none; border-radius: var(--ui-radius); cursor: pointer;
        }

        /* ── Ambient particles ── */
        .vns-shell::before {
          content: "";
          position: absolute;
          top: -10%;
          left: -10%;
          width: 50%;
          height: 40%;
          background: radial-gradient(circle, rgba(100,80,160,0.08) 0%, transparent 70%);
          pointer-events: none;
          z-index: 0;
        }
        .vns-shell::after {
          content: "";
          position: absolute;
          bottom: -10%;
          right: -10%;
          width: 60%;
          height: 50%;
          background: radial-gradient(circle, rgba(60,80,160,0.06) 0%, transparent 70%);
          pointer-events: none;
          z-index: 0;
        }

        /* ── Empty state ── */
        .vns-empty {
          flex: 1;
          display: flex;
          align-items: center;
          justify-content: center;
          color: var(--vn-ui-text-dim);
          font-size: calc(14px*var(--app-text-scale,1));
          letter-spacing: 0.1em;
        }

        /* ── Settings prompt accordions ── */
        .vns-prompt-stack {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .vns-prompt-card {
          border-radius: 10px;
          border: 1px solid var(--vn-ui-border);
          background: rgba(255,255,255,0.025);
          overflow: hidden;
        }
        .vns-prompt-card[data-open="true"] {
          border-color: var(--vn-ui-accent-dim);
          background: var(--vn-ui-accent-bg);
        }
        .vns-prompt-toggle {
          width: 100%;
          min-height: 44px;
          padding: 0 12px;
          border: none;
          background: transparent;
          color: var(--vn-ui-text);
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          cursor: pointer;
          font-family: inherit;
        }
        .vns-prompt-title {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          font-size: calc(12px*var(--app-text-scale,1));
          font-weight: 600;
          letter-spacing: 0.04em;
        }
        .vns-prompt-chevron {
          flex-shrink: 0;
          color: var(--vn-ui-text-dim);
          transition: transform 180ms ease, color 180ms ease;
        }
        .vns-prompt-card[data-open="true"] .vns-prompt-toggle {
          color: var(--vn-ui-text-bright);
        }
        .vns-prompt-card[data-open="true"] .vns-prompt-chevron {
          color: var(--vn-ui-accent);
          transform: rotate(180deg);
        }
        .vns-prompt-body {
          padding: 0 10px 10px;
        }
        .vns-prompt-helper {
          padding: 8px 10px;
          border-radius: 8px;
          background: rgba(255,255,255,0.03);
          color: var(--vn-ui-text-dim);
          font-size: calc(10px*var(--app-text-scale,1));
          line-height: 1.6;
          margin-bottom: 8px;
        }
        .vns-settings-actions {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 8px;
          margin-top: 10px;
          width: 100%;
        }
        .vns-settings-action {
          width: 100%;
          min-height: 36px;
          padding: 6px 10px;
          border-radius: 6px;
          font-size: calc(12px*var(--app-text-scale,1));
          font-family: inherit;
          font-weight: 500;
          cursor: pointer;
          box-sizing: border-box;
        }
        .vns-settings-action-secondary {
          border: 1px solid var(--vn-ui-border);
          background: rgba(255,255,255,0.025);
          color: var(--vn-ui-text);
        }
        .vns-settings-action-primary {
          border: 1px solid var(--vn-ui-accent);
          background: var(--vn-ui-accent);
          color: #fff;
        }
        .vns-asset-entry {
          padding: 12px;
          border-radius: 10px;
          border: 1px solid var(--vn-ui-border);
          background: rgba(255,255,255,0.025);
          margin-bottom: 16px;
        }
        .vns-asset-entry-title {
          font-size: calc(14px*var(--app-text-scale,1));
          font-weight: 500;
          color: var(--vn-ui-text);
          letter-spacing: 0.05em;
          margin-bottom: 8px;
        }
        .vns-asset-entry-desc {
          font-size: calc(11px*var(--app-text-scale,1));
          color: var(--vn-ui-text-dim);
          line-height: 1.55;
          margin-bottom: 10px;
        }
        .vns-asset-entry-btn {
          width: 100%;
          min-height: 40px;
          border-radius: 8px;
          border: 1px solid var(--vn-ui-accent-dim);
          background: var(--vn-ui-accent-bg);
          color: var(--vn-ui-text-bright);
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          font-size: calc(12px*var(--app-text-scale,1));
          font-family: inherit;
          font-weight: 500;
          cursor: pointer;
        }
      `}</style>

      {/* ── Top Bar ── */}
      <div className="vns-topbar">
        <button className="vns-back" onClick={onClose} aria-label="返回">
          <ArrowLeft size={20} />
        </button>
        <div className="vns-title">選擇角色</div>
        <div style={{ width: 44, display: "flex", justifyContent: "flex-end" }}>
          <button className="vns-back" onClick={openSettings} title="設定" aria-label="設定">
            <MoreHorizontal size={22} strokeWidth={1.7} />
          </button>
        </div>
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
                  <span className="vns-strip-bg" data-sky={!char.avatar || undefined} style={{
                    background: char.avatar ? `url(${char.avatar}) center/cover` : char.gradient,
                  }}>
                    {!char.avatar && <span className="vns-monogram" aria-hidden="true">{Array.from(char.name)[0]}</span>}
                    <span className="vns-index">{String(index + 1).padStart(2, "0")}</span>
                  </span>
                  <span className="vns-strip-info">
                    <span className="vns-strip-name">{char.name}</span>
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
        <div style={{ position: "absolute", inset: 0, zIndex: 9999, background: "rgba(0,0,0,0.35)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={() => setShowSettings(false)}>
          <div style={{ width: "100%", maxWidth: 320, maxHeight: "80vh", overflow: "auto", padding: 16, background: "var(--vn-ui-panel)", border: "1px solid var(--vn-ui-border)", borderRadius: 12 }} onClick={(e) => e.stopPropagation()}>

            <div className="vns-asset-entry">
              <div className="vns-asset-entry-title">立繪與場景</div>
              <div className="vns-asset-entry-desc">管理漫卷中可呼叫的角色立繪、場景圖和顯示位置。</div>
              <button type="button" className="vns-asset-entry-btn" onClick={openAssetsPage}>
                <ImagePlus size={15} strokeWidth={1.8} />
                前往漫卷資源
              </button>
            </div>

            {/* ── 主題 ── */}
            <div style={{ fontSize: "calc(14px*var(--app-text-scale,1))", fontWeight: 500, color: "var(--vn-ui-text)", marginBottom: 10, letterSpacing: "0.05em" }}>主題</div>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 16 }}>
              {([
                { id: "default", color: "#8878b0", name: "紫夜" },
                { id: "noir", color: "#606060", name: "黑白" },
                { id: "azure", color: "#6888b8", name: "深藍" },
                { id: "ivory", color: "#c8b898", name: "象牙" },
                { id: "sakura", color: "#c89aaa", name: "櫻" },
                { id: "moss", color: "#7aa878", name: "青苔" },
              ] as const).map(t => (
                <button
                  key={t.id}
                  onClick={() => onThemeChange?.(t.id)}
                  style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, background: "none", border: "none", padding: 0, cursor: "pointer" }}
                >
                  <div style={{
                    width: 30, height: 30, borderRadius: "50%",
                    background: t.color,
                    border: (vnTheme || "default") === t.id ? "2.5px solid var(--vn-ui-text-bright)" : "2.5px solid transparent",
                    boxShadow: "0 1px 4px rgba(0,0,0,0.15)",
                    transition: "all 0.2s",
                  }} />
                  <span style={{ fontSize: "calc(9px*var(--app-text-scale,1))", color: "var(--vn-ui-text-dim)" }}>{t.name}</span>
                </button>
              ))}
            </div>

            <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--vn-ui-border)" }}>
              <div style={{ fontSize: "calc(14px*var(--app-text-scale,1))", fontWeight: 500, color: "var(--vn-ui-text)", marginBottom: 8, letterSpacing: "0.05em" }}>雙語翻譯</div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10 }}>
                <div>
                  <div style={{ fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--vn-ui-text)" }}>對白雙語翻譯</div>
                  <div style={{ fontSize: "calc(11px*var(--app-text-scale,1))", color: "var(--vn-ui-text-dim)", lineHeight: 1.5 }}>外語對白自動附中文譯文，旁白不翻譯</div>
                </div>
                <Toggle checked={bilingualTranslationEnabled} onChange={(checked) => {
                  setBilingualTranslationEnabled(checked);
                  saveVnConfig("bilingualTranslationEnabled", checked ? "1" : "0");
                }} />
              </div>
              {bilingualTranslationEnabled && (
                <>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                    <div>
                      <div style={{ fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--vn-ui-text)" }}>摺疊中文譯文</div>
                      <div style={{ fontSize: "calc(11px*var(--app-text-scale,1))", color: "var(--vn-ui-text-dim)", lineHeight: 1.5 }}>關閉後預設直接展開中文</div>
                    </div>
                    <Toggle checked={collapseBilingualTranslation} onChange={(checked) => {
                      setCollapseBilingualTranslation(checked);
                      saveVnConfig("collapseBilingualTranslation", checked ? "1" : "0");
                    }} />
                  </div>
                </>
              )}
            </div>

            <div style={{ marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--vn-ui-border)" }}>
              <div style={{ fontSize: "calc(14px*var(--app-text-scale,1))", fontWeight: 500, color: "var(--vn-ui-text)", marginBottom: 8, letterSpacing: "0.05em" }}>提示詞</div>
              <div className="vns-prompt-stack">
                <div className="vns-prompt-card" data-open={expandedPromptPanel === "summary" ? "true" : undefined}>
                  <button
                    type="button"
                    className="vns-prompt-toggle"
                    aria-expanded={expandedPromptPanel === "summary"}
                    onClick={() => setExpandedPromptPanel(prev => prev === "summary" ? null : "summary")}
                  >
                    <span className="vns-prompt-title">歸檔總結提示詞</span>
                    <ChevronDown className="vns-prompt-chevron" size={15} strokeWidth={2} />
                  </button>
                  {expandedPromptPanel === "summary" && (
                    <div className="vns-prompt-body">
                      <div className="vns-prompt-helper">
                        漫卷章節歸檔時使用。可用變數：{"{{char}}"} 角色名、{"{{user}}"} 使用者名稱。
                      </div>
                      <textarea
                        style={{
                          width: "100%", minHeight: 120, padding: 10, borderRadius: 6,
                          border: "1px solid var(--vn-ui-border)",
                          background: "var(--vn-ui-input)",
                          color: "var(--vn-ui-input-text)",
                          fontSize: "calc(13px*var(--app-text-scale,1))", fontFamily: "inherit", lineHeight: 1.6,
                          resize: "vertical", outline: "none", boxSizing: "border-box",
                        }}
                        value={editingPrompt}
                        onChange={(e) => setEditingPrompt(e.target.value)}
                      />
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
                      <ChevronDown className="vns-prompt-chevron" size={15} strokeWidth={2} />
                    </button>
                    {expandedPromptPanel === "bilingual" && (
                      <div className="vns-prompt-body">
                        <div className="vns-prompt-helper">
                          對白需要雙語翻譯時使用，只影響對白譯文，不影響旁白。
                        </div>
                        <textarea
                          rows={7}
                          style={{
                            width: "100%", minHeight: 112, padding: 10, borderRadius: 6,
                            border: "1px solid var(--vn-ui-border)",
                            background: "var(--vn-ui-input)",
                            color: "var(--vn-ui-input-text)",
                            fontSize: "calc(12px*var(--app-text-scale,1))", fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: 1.5,
                            resize: "vertical", outline: "none", boxSizing: "border-box",
                          }}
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
            </div>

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
