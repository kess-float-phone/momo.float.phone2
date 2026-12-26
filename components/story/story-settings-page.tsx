"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeftIcon, PhotoIcon, PlusIcon, TrashIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Maximize2, Play, Download, Upload } from "lucide-react";
import { TextExpandModal } from "@/components/ui/modal";
import { CustomStatusFrame } from "@/components/chat/custom-status-frame";
import { StoryPaginationManager, type StoryBranchCreateInput } from "@/components/story/story-pagination-manager";
import { downloadFile } from "@/lib/download-utils";
import type { Character } from "@/lib/character-types";
import type { PresetConfig } from "@/lib/settings-types";
import type { StoryCharacterSettings, StoryGroup, StoryProseStyleScheme, StoryQuickInputScheme, StorySchemeRepository, StorySession, StoryTailScheme, StoryUiPrefs } from "@/lib/story-storage";
import {
  STORY_DEFAULT_STATUS_RENDER,
  STORY_DEFAULT_THEATER_RENDER,
  STORY_DEFAULT_QUICK_INPUT_OPTIONS,
} from "@/lib/story-storage";

// 相容舊匯入（story-app-base 從這裡取渲染畫布常量）
export { STORY_DEFAULT_STATUS_RENDER, STORY_DEFAULT_THEATER_RENDER };

/** all＝完整設定；cast＝只選角色；catalog＝直接看目錄 */
export type StorySettingsView = "all" | "cast" | "catalog";

type StorySettingsPageProps = {
  view?: StorySettingsView;
  characters: Character[];
  activeCharacterId: string;
  activeGroupId: string;
  groups: StoryGroup[];
  ownerSessions: StorySession[];
  activeSessionId: string;
  userName: string;
  uiPrefs: StoryUiPrefs;
  settings: StoryCharacterSettings;
  /** 公用方案倉庫：文風/狀態列/小劇場/快捷輸入方案的定義（所有角色共享）。 */
  schemeRepo: StorySchemeRepository;
  boundPreset: PresetConfig | null;
  foldTags: string;
  contextExcludedTags: string;
  onClose: () => void;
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
  onUiPrefsChange: (prefs: StoryUiPrefs) => void;
  onSettingsChange: (settings: StoryCharacterSettings) => void;
  /** 編輯公用倉庫裡的方案定義（新增/刪除/改名/改內容都在這裡落盤）。 */
  onSchemeRepoChange: (repo: StorySchemeRepository) => void;
  onTagsChange: (foldTags: string, contextExcludedTags: string) => void;
  onOpenCss: () => void;
  onRebuildCache: () => void;
};

function normalizeSettings(value: StoryCharacterSettings, repo: StorySchemeRepository): StoryCharacterSettings {
  return {
    ...value,
    presetName: value.presetName || "預設劇情",
    minChars: value.minChars ?? 800,
    maxChars: value.maxChars ?? 1500,
    userPerspective: value.userPerspective || "second",
    // 啟用選擇超出倉庫範圍時回落：舊 id → 按舊文風名匹配 → 首個方案
    activeProseStyleSchemeId: repo.proseStyleSchemes.some((item) => item.id === value.activeProseStyleSchemeId)
      ? value.activeProseStyleSchemeId
      : repo.proseStyleSchemes.find((item) => item.name === value.proseStyle)?.id || repo.proseStyleSchemes[0].id,
    activeStatusSchemeId: repo.statusSchemes.some((item) => item.id === value.activeStatusSchemeId)
      ? value.activeStatusSchemeId
      : repo.statusSchemes[0].id,
    activeTheaterSchemeId: repo.theaterSchemes.some((item) => item.id === value.activeTheaterSchemeId)
      ? value.activeTheaterSchemeId
      : repo.theaterSchemes[0].id,
  };
}

function ProseStyleEditor({
  schemes,
  activeId,
  onChange,
}: {
  schemes: StoryProseStyleScheme[];
  activeId: string;
  onChange: (schemes: StoryProseStyleScheme[], activeId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 1500);
    return () => window.clearTimeout(timer);
  }, [saved]);
  const active = schemes.find((item) => item.id === activeId) || schemes[0];
  const updateActive = (updates: Partial<StoryProseStyleScheme>) => {
    onChange(schemes.map((item) => item.id === active.id ? { ...item, ...updates } : item), active.id);
  };

  return (
    <div className="story-scheme-editor story-prose-style-editor">
      <div className="story-settings-label-row"><label>文風方案</label><span>所有角色共用，目前角色選擇啟用哪一套</span></div>
      <div className="story-settings-inline story-settings-inline-with-save">
        <select value={active.id} onChange={(event) => onChange(schemes, event.target.value)}>
          {schemes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <button type="button" aria-label="新增文風方案" onClick={() => {
          const id = `story-style-${Date.now()}`;
          const next = [...schemes, { id, name: `文風方案 ${schemes.length + 1}`, prompt: "" }];
          onChange(next, id);
        }}><PlusIcon width={16} /></button>
        <button type="button" aria-label="刪除文風方案" disabled={schemes.length <= 1} onClick={() => {
          if (schemes.length <= 1) return;
          if (!window.confirm(`刪除文風方案「${active.name}」？所有角色都會少掉這套，無法復原。`)) return;
          const next = schemes.filter((item) => item.id !== active.id);
          onChange(next, next[0].id);
        }}><TrashIcon width={16} /></button>
        <button type="button" className="story-scheme-save" onClick={() => { onChange(schemes, active.id); setSaved(true); }}>{saved ? "已儲存" : "儲存"}</button>
      </div>
      <input value={active.name} onChange={(event) => updateActive({ name: event.target.value })} placeholder="文風方案名稱" />
      <div className="story-prompt-textarea-wrap">
        <textarea
          value={active.prompt}
          onChange={(event) => updateActive({ prompt: event.target.value })}
          placeholder="填寫寫給 AI 的文風要求，例如敘述節奏、用詞和描寫重點"
        />
        <button type="button" className="story-prompt-expand" onClick={() => setExpanded(true)} aria-label="放大編輯文風提示詞" title="放大編輯">
          <Maximize2 size={14} />
        </button>
      </div>
      <p className="story-settings-note">文風方案儲存在公用倉庫，所有角色共享同一套方案；修改會同步影響每個角色。</p>
      {expanded ? (
        <TextExpandModal
          title={`${active.name || "文風方案"} · 文風要求`}
          value={active.prompt}
          onChange={(prompt) => updateActive({ prompt })}
          placeholder="填寫寫給 AI 的正文文風要求。這裡不需要填寫狀態列、小劇場或其他尾部輸出格式。"
          onClose={() => setExpanded(false)}
        />
      ) : null}
    </div>
  );
}

// 劇情字數輸入：編輯期間允許清空、全選重輸，不做強制糾正；失焦或回車才落庫。
// 存成 0 或超過 10000 時原樣保留使用者數字，由生成引擎在提示詞裡收斂到 50–10000。
function CharLimitInput({ label, value, onCommit }: { label: string; value: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);
  const commitDraft = () => {
    const trimmed = draft.trim();
    const parsed = trimmed === "" ? NaN : Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    onCommit(Math.trunc(parsed));
    setDraft(String(Math.trunc(parsed)));
  };
  const outOfRange = value < 50 || value > 10000;
  return (
    <label>
      <span>{label}</span>
      <input
        type="number"
        min={50}
        max={10000}
        inputMode="numeric"
        value={draft}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); commitDraft(); }}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      />
      <small className="story-char-limit-hint" data-out={outOfRange ? "true" : undefined}>{outOfRange ? `已儲存 ${value}，生成時按 50–10000 生效` : "範圍 50–10000"}</small>
    </label>
  );
}

function SettingCard({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="story-settings-card">
      <div className="story-settings-card-head">
        <div>
          <h2>{title}</h2>
          {hint ? <p>{hint}</p> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

function ToggleRow({ title, detail, checked, onChange }: { title: string; detail?: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="story-settings-toggle-row">
      <span><strong>{title}</strong>{detail ? <small>{detail}</small> : null}</span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

function SchemeEditor({
  label,
  schemes,
  activeId,
  tag,
  contextNote,
  onChange,
}: {
  label: string;
  schemes: StoryTailScheme[];
  activeId: string;
  tag: string;
  contextNote: string;
  onChange: (schemes: StoryTailScheme[], activeId: string) => void;
}) {
  const active = schemes.find((item) => item.id === activeId) || schemes[0];
  const [editorOpen, setEditorOpen] = useState(false);
  const [draftSchemes, setDraftSchemes] = useState<StoryTailScheme[]>(schemes);
  const [draftId, setDraftId] = useState(active.id);
  const draft = draftSchemes.find((item) => item.id === draftId) || draftSchemes[0] || active;
  const [previewHtml, setPreviewHtml] = useState(draft.renderHtml || "");
  const [expandedField, setExpandedField] = useState<"prompt" | "render" | null>(null);
  useEffect(() => {
    if (editorOpen) return;
    setDraftSchemes(schemes);
    setDraftId(active.id);
    setPreviewHtml(active.renderHtml || "");
  }, [active.id, active.renderHtml, editorOpen, schemes]);

  const updateDraft = (updates: Partial<StoryTailScheme>) => {
    setDraftSchemes((items) => items.map((item) => item.id === draft.id ? { ...item, ...updates } : item));
  };
  const openEditor = () => {
    setDraftSchemes(schemes.map((item) => ({ ...item })));
    setDraftId(active.id);
    setPreviewHtml(active.renderHtml || "");
    setEditorOpen(true);
  };
  const closeEditor = () => {
    setEditorOpen(false);
    setExpandedField(null);
  };

  // ── 方案匯入匯出 ──────────────────────────────────────────
  // 匯出：當前型別的全部方案打包成一個 JSON 檔案（去掉本機 id，匯入時重新生成）；
  // 匯入：識別匯出檔案 / 方案陣列 / 單個方案物件，合併進編輯列表，重名自動加序號。
  const kind = tag === "story_theater" ? "theater" : "status";
  const kindLabel = tag === "story_theater" ? "小劇場" : "狀態列";
  const fileRef = useRef<HTMLInputElement | null>(null);

  const exportSchemes = async () => {
    try {
      const payload = {
        type: "ai-phone-story-scheme",
        version: 1,
        kind,
        schemes: draftSchemes.map((item) => ({ name: item.name, prompt: item.prompt, renderHtml: item.renderHtml || "", preview: item.preview || "" })),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      await downloadFile(blob, `劇情${kindLabel}方案.json`);
    } catch (err) {
      alert(err instanceof Error ? err.message : "匯出失敗，請重試");
    }
  };

  const importSchemes = async (file: File) => {
    try {
      let parsed: unknown;
      try { parsed = JSON.parse(await file.text()); } catch { throw new Error("檔案不是有效的 JSON，請確認是方案匯出檔案"); }
      let incoming: unknown[];
      if (Array.isArray(parsed)) incoming = parsed;
      else if (parsed && typeof parsed === "object") {
        const wrapper = parsed as { kind?: string; schemes?: unknown; name?: unknown; prompt?: unknown; renderHtml?: unknown };
        // 帶 kind 標記的檔案導錯了編輯器時直接攔下，避免狀態列/小劇場互串
        if (typeof wrapper.kind === "string" && wrapper.kind !== kind) {
          throw new Error(`這是「${wrapper.kind === "theater" ? "小劇場" : "狀態列"}」方案檔案，請在對應的方案編輯器裡匯入`);
        }
        if (Array.isArray(wrapper.schemes)) incoming = wrapper.schemes;
        else if (typeof wrapper.name === "string" || typeof wrapper.prompt === "string" || typeof wrapper.renderHtml === "string") incoming = [wrapper];
        else throw new Error("沒有找到有效的方案（方案需要包含名稱、輸出契約或渲染 HTML）");
      } else throw new Error("檔案內容不是有效的方案資料");

      const sanitize = (raw: unknown): StoryTailScheme | null => {
        if (!raw || typeof raw !== "object") return null;
        const item = raw as Record<string, unknown>;
        const name = typeof item.name === "string" ? item.name.trim().slice(0, 40) : "";
        const prompt = typeof item.prompt === "string" ? item.prompt : "";
        const renderHtml = typeof item.renderHtml === "string" ? item.renderHtml : "";
        const preview = typeof item.preview === "string" ? item.preview : "";
        if (!name && !prompt.trim() && !renderHtml.trim()) return null;
        return { id: `${tag}-import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: name || "匯入的方案", prompt, renderHtml, preview };
      };
      const imported = incoming.map(sanitize).filter((item): item is StoryTailScheme => item !== null);
      if (!imported.length) throw new Error("沒有找到有效的方案（方案需要包含名稱、輸出契約或渲染 HTML）");

      const existing = new Set(draftSchemes.map((item) => item.name));
      const renamed = imported.map((item) => {
        if (!existing.has(item.name)) { existing.add(item.name); return item; }
        let n = 2;
        while (existing.has(`${item.name} ${n}`)) n += 1;
        const name = `${item.name} ${n}`;
        existing.add(name);
        return { ...item, name };
      });
      setDraftSchemes((items) => [...items, ...renamed]);
      setDraftId(renamed[0].id);
      setPreviewHtml(renamed[0].renderHtml || "");
    } catch (err) {
      alert(err instanceof Error ? err.message : "匯入失敗，請重試");
    }
  };

  return (
    <div className="story-scheme-editor">
      <button type="button" className="story-tail-editor-entry" onClick={openEditor}>
        <span><strong>{label}</strong><small>{active.name} · {contextNote}</small></span>
        <ChevronLeftIcon width={17} style={{ transform: "rotate(180deg)" }} />
      </button>

      {editorOpen ? (
        <div className="story-tail-editor-overlay" onClick={closeEditor}>
          <section className="story-tail-editor-modal" role="dialog" aria-modal="true" aria-label={`自訂${label}`} onClick={(event) => event.stopPropagation()}>
            <header className="story-tail-editor-header">
              <strong>自訂{tag === "story_theater" ? "小劇場" : "狀態列"}</strong>
              <button type="button" onClick={closeEditor} aria-label="關閉"><XMarkIcon width={19} /></button>
            </header>

            <div className="story-tail-editor-scroll">
              <div className="story-tail-scheme-row">
                <select value={draft.id} onChange={(event) => {
                  const next = draftSchemes.find((item) => item.id === event.target.value);
                  setDraftId(event.target.value);
                  setPreviewHtml(next?.renderHtml || "");
                }}>
                  {draftSchemes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
                <button type="button" aria-label={`新增${label}`} onClick={() => {
                  const id = `${tag}-${Date.now()}`;
                  const next: StoryTailScheme = { id, name: `${label} ${draftSchemes.length + 1}`, prompt: `在正文末尾輸出 <${tag}>...</${tag}>。`, renderHtml: "", preview: "" };
                  setDraftSchemes((items) => [...items, next]);
                  setDraftId(id);
                  setPreviewHtml("");
                }}><PlusIcon width={16} /></button>
                <button type="button" aria-label={`刪除${label}`} disabled={draftSchemes.length <= 1} onClick={() => {
                  if (draftSchemes.length <= 1) return;
                  const next = draftSchemes.filter((item) => item.id !== draft.id);
                  setDraftSchemes(next);
                  setDraftId(next[0].id);
                  setPreviewHtml(next[0].renderHtml || "");
                }}><TrashIcon width={16} /></button>
                <button type="button" aria-label={`匯出${label}`} title={`匯出全部${label}為檔案`} onClick={() => void exportSchemes()}><Download size={15} /></button>
                <button type="button" aria-label={`匯入${label}`} title={`從檔案匯入${label}`} onClick={() => fileRef.current?.click()}><Upload size={15} /></button>
              </div>
              <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void importSchemes(file);
                event.target.value = "";
              }} />
              <p className="story-tail-io-note">匯出會把全部{kindLabel}方案存成一個 JSON 檔案；匯入會把檔案裡的方案追加進列表（重名自動加序號），點「儲存並啟用」生效。</p>
              <input className="story-tail-name-input" value={draft.name} onChange={(event) => updateDraft({ name: event.target.value })} placeholder="方案名稱" />

              <div className="story-tail-field-head"><strong>輸出契約</strong><small>整節寫進提示詞</small></div>
              <div className="story-prompt-textarea-wrap">
                <textarea value={draft.prompt} onChange={(event) => updateDraft({ prompt: event.target.value })} placeholder={`寫給 AI 的輸出契約，要求使用 <${tag}> 標籤`} />
                <button type="button" className="story-prompt-expand" onClick={() => setExpandedField("prompt")} aria-label="放大編輯輸出契約"><Maximize2 size={14} /></button>
              </div>

              <div className="story-tail-field-head"><strong>輸出渲染</strong><small>HTML · 沙盒執行</small></div>
              <div className="story-prompt-textarea-wrap">
                <textarea className="story-render-textarea" value={draft.renderHtml || ""} onChange={(event) => updateDraft({ renderHtml: event.target.value })} placeholder="填寫 HTML/CSS/JS；可用 {{RAW}} 或 window.STORY_RAW 讀取輸出原文" spellCheck={false} />
                <button type="button" className="story-prompt-expand" onClick={() => setExpandedField("render")} aria-label="放大編輯輸出渲染"><Maximize2 size={14} /></button>
              </div>

              <div className="story-settings-preview">
                <div className="story-tail-preview-head"><span><strong>預覽</strong><small>示例資料可改</small></span><button type="button" onClick={() => setPreviewHtml(draft.renderHtml || "")} aria-label="執行預覽" title="執行預覽"><Play size={15} /></button></div>
                <textarea value={draft.preview} onChange={(event) => updateDraft({ preview: event.target.value })} placeholder="在這裡編輯預覽內容" />
                {previewHtml.trim() ? <div className="story-tail-preview-frame"><CustomStatusFrame key={`${draft.id}:${previewHtml}:${draft.preview}`} html={previewHtml} raw={draft.preview} kind={tag === "story_theater" ? "theater" : "status"} title={`${label}預覽`} /></div> : <div className="story-tail-preview-empty">填寫輸出渲染後點擊播放預覽</div>}
              </div>
            </div>

            <footer className="story-tail-editor-footer">
              <button type="button" onClick={closeEditor}>取消</button>
              <button type="button" className="story-tail-editor-save" onClick={() => { onChange(draftSchemes, draft.id); closeEditor(); }}>儲存並啟用</button>
            </footer>

            {expandedField ? <TextExpandModal
              title={`${draft.name || label} · ${expandedField === "prompt" ? "輸出契約" : "輸出渲染"}`}
              value={expandedField === "prompt" ? draft.prompt : draft.renderHtml || ""}
              onChange={(value) => updateDraft(expandedField === "prompt" ? { prompt: value } : { renderHtml: value })}
              placeholder={expandedField === "prompt" ? `要求 AI 使用 <${tag}> 標籤輸出內容` : "填寫 HTML/CSS/JS；使用 window.STORY_RAW 讀取原文"}
              onClose={() => setExpandedField(null)}
            /> : null}
          </section>
        </div>
      ) : null}
    </div>
  );
}

function QuickOptionsEditor({
  options,
  onChange,
}: {
  options: string[];
  onChange: (options: string[]) => void;
}) {
  const updateOption = (index: number, value: string) => {
    onChange(options.map((item, i) => (i === index ? value : item)));
  };
  const removeOption = (index: number) => {
    onChange(options.filter((_, i) => i !== index));
  };

  return (
    <div className="story-quick-options-editor">
      <div className="story-settings-subhead">
        <strong>快捷選項</strong>
        <button className="story-settings-mini-add" type="button" onClick={() => onChange([...options, ""])}><PlusIcon width={16} />增加</button>
      </div>
      <div className="story-quick-options">
        {options.map((option, index) => (
          <div key={index} className="story-quick-option-item">
            <input
              value={option}
              maxLength={16}
              placeholder="符號或短語"
              onChange={(event) => updateOption(index, event.target.value)}
            />
            <button
              type="button"
              aria-label="刪除快捷選項"
              disabled={options.length <= 1}
              onClick={() => removeOption(index)}
            >
              <TrashIcon width={16} />
            </button>
          </div>
        ))}
        {!options.length ? <p className="story-settings-empty">沒有選項，點“增加”新增。</p> : null}
      </div>
      <p className="story-settings-note">留空的選項不會顯示在面板裡；刪除全部後劇情頁會使用預設選項 “” 「」 ，？ ……。</p>
    </div>
  );
}

/** 從設定點進桌布、頁面樣式時記住捲到哪，退回來停在原處；用過一次就清掉 */
let leftSettingsAt = 0;
const leaveSettings = () => { leftSettingsAt = document.querySelector(".story-settings-scroll")?.scrollTop ?? 0; };
const returnToSettings = (node: HTMLElement | null) => {
  if (!node || !leftSettingsAt) return;
  node.scrollTop = leftSettingsAt;
  leftSettingsAt = 0;
};

export function StorySettingsPage(props: StorySettingsPageProps) {
  const normalized = useMemo(() => normalizeSettings(props.settings, props.schemeRepo), [props.settings, props.schemeRepo]);
  const repo = props.schemeRepo;
  // 方案定義 → 公用倉庫；啟用選擇 → 當前角色設定
  const patchRepo = (updates: Partial<StorySchemeRepository>) => {
    props.onSchemeRepoChange({ ...repo, ...updates });
  };
  const quickInputActive = repo.quickInputSchemes.find((item) => item.id === props.uiPrefs.activeQuickInputSchemeId) || repo.quickInputSchemes[0];
  const updateQuickInputScheme = (updates: Partial<StoryQuickInputScheme>) => {
    if (!quickInputActive) return;
    patchRepo({ quickInputSchemes: repo.quickInputSchemes.map((item) => item.id === quickInputActive.id ? { ...item, ...updates } : item) });
  };
  const [wallpaperOpen, setWallpaperOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const fontFileRef = useRef<HTMLInputElement | null>(null);
  const [fontUrlDraft, setFontUrlDraft] = useState(props.uiPrefs.customFontUrl || "");
  useEffect(() => {
    setFontUrlDraft(props.uiPrefs.customFontUrl || "");
  }, [props.activeSessionId, props.uiPrefs.customFontUrl]);
  const availablePrompts = useMemo(
    () => (props.boundPreset?.prompts || []).filter((item) => !item.marker && item.content?.trim()),
    [props.boundPreset],
  );
  const selectedPromptIds = normalized.enabledPresetPromptIds ?? availablePrompts.filter((item) => item.enabled).map((item) => item.identifier);

  const patchSettings = (updates: Partial<StoryCharacterSettings>) => {
    props.onSettingsChange({ ...normalized, ...updates });
  };

  const readWallpaper = (file?: File) => {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => props.onUiPrefsChange({ ...props.uiPrefs, wallpaper: typeof reader.result === "string" ? reader.result : undefined });
    reader.readAsDataURL(file);
  };

  const readCustomFont = (file?: File) => {
    if (!file) return;
    const supported = /\.(?:ttf|otf|woff2?)$/i.test(file.name) || file.type.startsWith("font/") || file.type === "application/font-woff";
    if (!supported) {
      window.alert("請選擇 TTF、OTF、WOFF 或 WOFF2 字型檔案");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      window.alert("字型檔案不能超過 8MB，建議使用精簡後的 WOFF2 字型");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      setFontUrlDraft("");
      props.onUiPrefsChange({
        ...props.uiPrefs,
        customFontDataUrl: reader.result,
        customFontUrl: undefined,
        customFontName: file.name,
      });
    };
    reader.readAsDataURL(file);
  };

  const applyCustomFontUrl = () => {
    const value = fontUrlDraft.trim();
    if (value && !/^https?:\/\//i.test(value)) {
      window.alert("請填寫以 http:// 或 https:// 開頭的字型網址");
      return;
    }
    props.onUiPrefsChange({
      ...props.uiPrefs,
      customFontDataUrl: undefined,
      customFontUrl: value || undefined,
      customFontName: value ? "URL 字型" : undefined,
    });
  };

  if (wallpaperOpen) {
    return (
      <div className="story-settings-page story-wallpaper-page">
        <header className="story-settings-header">
          <button type="button" onClick={() => setWallpaperOpen(false)} aria-label="返回劇情設定"><ChevronLeftIcon width={21} /></button>
          <strong>背景桌布</strong><span />
        </header>
        <main className="story-wallpaper-main">
          <div className="story-wallpaper-preview" style={props.uiPrefs.wallpaper ? { backgroundImage: `url(${props.uiPrefs.wallpaper})` } : undefined}>
            {!props.uiPrefs.wallpaper ? <><PhotoIcon width={30} /><span>目前未設定劇情桌布</span></> : null}
          </div>
          <input ref={fileRef} hidden type="file" accept="image/*" onChange={(event) => readWallpaper(event.target.files?.[0])} />
          <button className="story-settings-primary" type="button" onClick={() => fileRef.current?.click()}>從手機相簿選擇</button>
          {props.uiPrefs.wallpaper ? <button className="story-settings-danger" type="button" onClick={() => props.onUiPrefsChange({ ...props.uiPrefs, wallpaper: undefined })}>清除目前桌布</button> : null}
          <p>桌布只用在目前見面對象的劇情頁面，不影響聊天、主頁和其他角色。</p>
        </main>
      </div>
    );
  }

  const view = props.view ?? "all";
  // 從書頁直接打開的那一頁：選完就回到書頁
  const thenClose = <A extends unknown[]>(run: (...args: A) => void) => (view === "all" ? run : (...args: A) => { run(...args); props.onClose(); });

  return (
    <div className="story-settings-page">
      <header className="story-settings-header">
        <button type="button" onClick={props.onClose} aria-label="返回劇情"><ChevronLeftIcon width={21} /></button>
        <strong>{view === "cast" ? "選擇角色" : "劇情設定"}</strong>
        <span />
      </header>
      <main className="story-settings-scroll" ref={returnToSettings}>
        <StoryPaginationManager
          view={view}
          onClose={props.onClose}
          characters={props.characters}
          activeCharacterId={props.activeCharacterId}
          activeGroupId={props.activeGroupId}
          groups={props.groups}
          sessions={props.ownerSessions}
          activeSessionId={props.activeSessionId}
          userName={props.userName}
          onCharacterChange={thenClose(props.onCharacterChange)}
          onGroupSelect={thenClose(props.onGroupSelect)}
          onGroupCreate={thenClose(props.onGroupCreate)}
          onGroupRename={props.onGroupRename}
          onGroupDelete={props.onGroupDelete}
          onSessionSelect={thenClose(props.onSessionSelect)}
          onBranchCreate={props.onBranchCreate}
          onBranchDelete={props.onBranchDelete}
          onSessionUpdate={props.onSessionUpdate}
          onExportSession={props.onExportSession}
          onExportAll={props.onExportAll}
        />

        {view === "all" ? <>
        <SettingCard title="劇情預設設定" hint="建議給劇情 APP 單獨製作專屬預設，避免影響其他應用">
          <label className="story-settings-field"><span>目前角色專屬預設名稱</span><input value={normalized.presetName} onChange={(event) => patchSettings({ presetName: event.target.value })} /></label>
          <label className="story-settings-field"><span>劇情額外要求</span><textarea value={normalized.extraPrompt || ""} onChange={(event) => patchSettings({ extraPrompt: event.target.value })} placeholder="僅在目前角色的劇情生成中使用" /></label>
          <div className="story-settings-subhead"><strong>專屬預設條目</strong><button className="story-settings-mini-add" type="button" onClick={() => patchSettings({ customPromptEntries: [...(normalized.customPromptEntries || []), { id: `story-entry-${Date.now()}`, name: `新條目 ${(normalized.customPromptEntries?.length || 0) + 1}`, content: "", enabled: true }] })}><PlusIcon width={16} />增加</button></div>
          <div className="story-custom-entry-list">
            {(normalized.customPromptEntries || []).map((entry) => (
              <div key={entry.id}>
                <label className="story-custom-entry-title"><input type="checkbox" checked={entry.enabled} onChange={(event) => patchSettings({ customPromptEntries: normalized.customPromptEntries!.map((item) => item.id === entry.id ? { ...item, enabled: event.target.checked } : item) })} /><input value={entry.name} onChange={(event) => patchSettings({ customPromptEntries: normalized.customPromptEntries!.map((item) => item.id === entry.id ? { ...item, name: event.target.value } : item) })} /><button type="button" onClick={() => patchSettings({ customPromptEntries: normalized.customPromptEntries!.filter((item) => item.id !== entry.id) })}><TrashIcon width={16} /></button></label>
                <textarea value={entry.content} onChange={(event) => patchSettings({ customPromptEntries: normalized.customPromptEntries!.map((item) => item.id === entry.id ? { ...item, content: event.target.value } : item) })} placeholder="填寫這一條劇情專屬提示詞" />
              </div>
            ))}
            {!normalized.customPromptEntries?.length ? <p className="story-settings-empty">還沒有專屬條目，可按需要增加；它們只影響目前角色的劇情。</p> : null}
          </div>
          <div className="story-settings-subhead"><strong>操作已綁定大預設條目</strong><small>{props.boundPreset?.name || "未綁定大預設"}</small></div>
          {availablePrompts.length ? (
            <div className="story-preset-prompt-list">
              {availablePrompts.map((prompt) => (
                <label key={prompt.identifier}>
                  <input type="checkbox" checked={selectedPromptIds.includes(prompt.identifier)} onChange={(event) => {
                    const next = event.target.checked ? [...selectedPromptIds, prompt.identifier] : selectedPromptIds.filter((id) => id !== prompt.identifier);
                    patchSettings({ enabledPresetPromptIds: Array.from(new Set(next)) });
                  }} />
                  <span><strong>{prompt.name || prompt.identifier}</strong><small>{prompt.content.slice(0, 70)}</small></span>
                </label>
              ))}
            </div>
          ) : <p className="story-settings-empty">先到「API 套用規則」給劇情選一組預設。</p>}
        </SettingCard>

        <SettingCard title="生成設定" hint="檢查預設條目與生成設定是否重複">
          <div className="story-number-grid">
            <CharLimitInput label="最少字數" value={normalized.minChars ?? 800} onCommit={(minChars) => patchSettings({ minChars })} />
            <CharLimitInput label="最多字數" value={normalized.maxChars ?? 1500} onCommit={(maxChars) => patchSettings({ maxChars })} />
          </div>
          <label className="story-settings-field"><span>使用者人稱</span><select value={normalized.userPerspective} onChange={(event) => patchSettings({ userPerspective: event.target.value as StoryCharacterSettings["userPerspective"] })}><option value="second">第二人稱“你”</option><option value="third">第三人稱“TA”</option><option value="username">使用使用者名稱“{props.userName}”</option></select></label>
          <ProseStyleEditor schemes={repo.proseStyleSchemes} activeId={normalized.activeProseStyleSchemeId!} onChange={(proseStyleSchemes, activeProseStyleSchemeId) => { patchRepo({ proseStyleSchemes }); patchSettings({ activeProseStyleSchemeId }); }} />
        </SettingCard>

        <SettingCard title="語音與播放">
          <ToggleRow title="開啟語音" detail="啟動目前角色綁定到劇情 APP 的語音；不會自動閱讀" checked={Boolean(props.uiPrefs.voiceEnabled)} onChange={(value) => props.onUiPrefsChange({ ...props.uiPrefs, voiceEnabled: value })} />
          {props.activeGroupId ? <p className="story-settings-note">多人劇情角色語音不統一，目前可能預設綁定第一個角色的語音。</p> : null}
          <p className="story-settings-note">總播放鍵按次播放下一句；每句對白末尾的小按鈕仍可單獨播放。</p>
        </SettingCard>

        <SettingCard title="自訂字型" hint="只用在目前這個劇情；可上傳字型檔案或填寫字型網址">
          <input
            ref={fontFileRef}
            hidden
            type="file"
            accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
            onChange={(event) => {
              readCustomFont(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <button className="story-font-upload-button" type="button" onClick={() => fontFileRef.current?.click()}>
            <span><strong>上傳字型檔案</strong><small>{props.uiPrefs.customFontDataUrl ? `${props.uiPrefs.customFontName || "已上傳字型"} · 已自動應用` : "支援 TTF / OTF / WOFF / WOFF2，最大 8MB"}</small></span>
            <Upload size={16} />
          </button>
          <label className="story-settings-field">
            <span>字型 URL</span>
            <input value={fontUrlDraft} onChange={(event) => setFontUrlDraft(event.target.value)} placeholder="https://example.com/font.woff2" />
          </label>
          <div className="story-font-actions">
            <button type="button" className="story-font-apply" onClick={applyCustomFontUrl} disabled={fontUrlDraft.trim() === (props.uiPrefs.customFontUrl || "")}>{fontUrlDraft.trim() && fontUrlDraft.trim() === props.uiPrefs.customFontUrl ? "已套用" : "套用字型網址"}</button>
            {(props.uiPrefs.customFontDataUrl || props.uiPrefs.customFontUrl) ? (
              <button type="button" className="story-font-reset" onClick={() => {
                setFontUrlDraft("");
                props.onUiPrefsChange({ ...props.uiPrefs, customFontDataUrl: undefined, customFontUrl: undefined, customFontName: undefined });
              }}>恢復預設字型</button>
            ) : null}
          </div>
          <p className="story-settings-note">遠端字型必須是可直接訪問的字型檔案，並允許跨域載入；否則瀏覽器會自動回退到預設劇情字型。</p>
        </SettingCard>

        <SettingCard title="自動閱讀" hint="開啟後可在“續寫”旁啟動自動滾動，解放雙手閱讀">
          <ToggleRow title="開啟自動閱讀" detail="可從最新角色訊息或目前頁面位置開始" checked={Boolean(props.uiPrefs.autoReadingEnabled)} onChange={(value) => props.onUiPrefsChange({ ...props.uiPrefs, autoReadingEnabled: value })} />
          {props.uiPrefs.autoReadingEnabled ? (
            <label className="story-auto-reading-speed">
              <span><strong>閱讀速度</strong><small>{props.uiPrefs.autoReadingSpeed ?? 36} 像素/秒</small></span>
              <input
                type="range"
                min={12}
                max={120}
                step={4}
                value={props.uiPrefs.autoReadingSpeed ?? 36}
                onChange={(event) => props.onUiPrefsChange({ ...props.uiPrefs, autoReadingSpeed: Number(event.target.value) })}
              />
              <div><small>慢</small><small>快</small></div>
            </label>
          ) : null}
        </SettingCard>

        <SettingCard title="快捷輸入面板" hint="開啟後“續寫”右側出現“輸入”按鈕；方案儲存在公用倉庫，所有角色共享">
          <ToggleRow
            title="開啟快捷輸入面板"
            detail="輸入框上方展開窄長橫幅，點按選項即插入輸入框，選項過多可左右滑動"
            checked={Boolean(props.uiPrefs.quickInputEnabled)}
            onChange={(value) => props.onUiPrefsChange({ ...props.uiPrefs, quickInputEnabled: value })}
          />
          {props.uiPrefs.quickInputEnabled && quickInputActive ? (
            <>
              <div className="story-settings-label-row"><label>輸入方案</label><span>所有角色共用，目前角色選擇啟用哪一套</span></div>
              <div className="story-settings-inline">
                <select value={quickInputActive.id} onChange={(event) => props.onUiPrefsChange({ ...props.uiPrefs, activeQuickInputSchemeId: event.target.value })}>
                  {repo.quickInputSchemes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
                <button type="button" aria-label="新增快捷輸入方案" onClick={() => {
                  const id = `quick-${Date.now()}`;
                  patchRepo({ quickInputSchemes: [...repo.quickInputSchemes, { id, name: `輸入方案 ${repo.quickInputSchemes.length + 1}`, options: [...STORY_DEFAULT_QUICK_INPUT_OPTIONS], cursor: "middle" as const }] });
                  props.onUiPrefsChange({ ...props.uiPrefs, activeQuickInputSchemeId: id });
                }}><PlusIcon width={16} /></button>
                <button type="button" aria-label="刪除快捷輸入方案" disabled={repo.quickInputSchemes.length <= 1} onClick={() => {
                  if (repo.quickInputSchemes.length <= 1) return;
                  if (!window.confirm(`刪除輸入方案「${quickInputActive.name}」？所有角色都會少掉這套，無法復原。`)) return;
                  const next = repo.quickInputSchemes.filter((item) => item.id !== quickInputActive.id);
                  patchRepo({ quickInputSchemes: next });
                  props.onUiPrefsChange({ ...props.uiPrefs, activeQuickInputSchemeId: next[0].id });
                }}><TrashIcon width={16} /></button>
              </div>
              <div className="story-quick-cursor-row">
                <span className="story-quick-cursor-label">插入後游標位置</span>
                <div className="story-quick-cursor-options" role="radiogroup" aria-label="插入後游標位置">
                  {([["left", "選項左邊"], ["middle", "選項中間"], ["right", "選項右邊"]] as const).map(([value, label]) => {
                    const active = (quickInputActive.cursor ?? "middle") === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        data-active={active ? "true" : undefined}
                        onClick={() => updateQuickInputScheme({ cursor: value })}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <QuickOptionsEditor
                options={quickInputActive.options}
                onChange={(options) => updateQuickInputScheme({ options })}
              />
              <p className="story-settings-note">點按面板選項時按上面設定的游標位置插入；“選項中間”適合成對引號，游標會落在引號正中。方案儲存在公用倉庫，修改會同步影響所有角色。</p>
            </>
          ) : null}
        </SettingCard>

        <SettingCard title="劇情尾部" hint="狀態列與小劇場方案儲存在公用倉庫，所有角色共享；每個角色單獨選擇啟用哪一套">
          <SchemeEditor label="狀態列方案" schemes={repo.statusSchemes} activeId={normalized.activeStatusSchemeId!} tag="story_status" contextNote="AI 會讀到" onChange={(schemes, activeStatusSchemeId) => { patchRepo({ statusSchemes: schemes }); patchSettings({ activeStatusSchemeId }); }} />
          <SchemeEditor label="小劇場方案" schemes={repo.theaterSchemes} activeId={normalized.activeTheaterSchemeId!} tag="story_theater" contextNote="預設不給 AI 讀" onChange={(schemes, activeTheaterSchemeId) => { patchRepo({ theaterSchemes: schemes }); patchSettings({ activeTheaterSchemeId }); }} />
        </SettingCard>

        <SettingCard title="懸浮小手機" hint="開啟後劇情正文右側出現手機懸浮球">
          <ToggleRow title="啟用懸浮小手機" detail="居中開啟窄版小手機，顯示與目前角色的線上聊天記錄" checked={Boolean(normalized.floatingPhoneEnabled)} onChange={(value) => patchSettings({ floatingPhoneEnabled: value })} />
          <ToggleRow title="聊天記錄接進劇情" detail="生成劇情時帶入小手機最近的線上訊息" checked={Boolean(normalized.floatingPhoneInContext)} onChange={(value) => patchSettings({ floatingPhoneInContext: value })} />
        </SettingCard>

        <SettingCard title="標籤與進階設定">
          <label className="story-settings-field"><span>摺疊標籤</span><input value={props.foldTags} onChange={(event) => props.onTagsChange(event.target.value, props.contextExcludedTags)} placeholder="think,thinking,story_status,story_theater" /></label>
          <label className="story-settings-field"><span>不進上下文標籤</span><input value={props.contextExcludedTags} onChange={(event) => props.onTagsChange(props.foldTags, event.target.value)} placeholder="think,thinking,story_theater" /></label>
          <button className="story-settings-row-button" type="button" onClick={() => { leaveSettings(); setWallpaperOpen(true); }}><span><strong>背景桌布</strong><small>{props.uiPrefs.wallpaper ? "已設定 · 僅目前角色" : "未設定"}</small></span><ChevronLeftIcon width={17} style={{ transform: "rotate(180deg)" }} /></button>
          <button className="story-settings-row-button" type="button" onClick={() => { leaveSettings(); props.onOpenCss(); }}><span><strong>頁面 CSS 樣式</strong><small>進入完整樣式編輯頁面</small></span><ChevronLeftIcon width={17} style={{ transform: "rotate(180deg)" }} /></button>
          <button className="story-settings-row-button" type="button" onClick={props.onRebuildCache}><span><strong>重新整理劇情顯示</strong><small>方案或標籤變化後使用</small></span><ChevronLeftIcon width={17} style={{ transform: "rotate(180deg)" }} /></button>
        </SettingCard>
        </> : null}
      </main>
    </div>
  );
}
