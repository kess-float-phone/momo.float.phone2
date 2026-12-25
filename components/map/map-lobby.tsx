"use client";
import { useState, useMemo, useEffect } from "react";
import "./map-lobby.css";
import { ArrowLeft, Compass, MapPin, ChevronDown, MoreHorizontal, Plus, Play, Trash2 } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import {
  loadMapWorlds,
  loadSavesForWorld,
  getLatestSave,
  getMapWorld,
  deleteMapWorld,
  generateWorldId,
  saveMapWorld,
  createInitialSave,
  saveGame,
  addAgentToSave,
  loadDMPrompts,
  saveDMPrompts,
  loadDMTokenConfig,
  saveDMTokenConfig,
  type DMTokenConfig,
  loadAdventureSummaryConfig,
  saveAdventureSummaryConfig,
  type AdventureSummaryConfig,
  hydrateMapStorage,
  loadAdventureInteractionConfig,
  saveAdventureInteractionConfig,
  DEFAULT_ADVENTURE_INTERACTION_CONFIG,
  type AdventureInteractionConfig,
} from "@/lib/map-storage";
import { generateWorldSkeleton, DEFAULT_WORLD_GEN_PROMPT, DEFAULT_DM_SCENE_PROMPT, DEFAULT_DM_RESOLVE_PROMPT, DEFAULT_DM_ENDING_PROMPT, DEFAULT_ADVENTURE_SUMMARY_PROMPT } from "@/lib/map-rpg-engine";
import { generateMap, type GeoJSONData } from "@/lib/map-engine";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "@/lib/settings-storage";
import type { MapWorld, GameSave } from "@/lib/map-types";
import { Toggle } from "@/components/ui/form";
import { NO_API_MESSAGE } from "@/lib/provider-error-text";
import { claimAcrossTabs, isGenerationRunning, runGenerationOnce } from "@/lib/generation-runs";

type Props = {
  onClose: () => void;
  onStartGame: (world: MapWorld, save: GameSave) => void;
};

type Mode = "list" | "create" | "enter" | "prompts";
type DMPromptTab = "scene" | "resolve" | "worldGen" | "ending";
type PromptEditorKey = DMPromptTab | "summary" | "bilingual";

/** 用已生成的地形與存檔做縮圖，不重新生成世界，也不揭露未探索的小地點。 */
function WorldChart({ world, save }: { world: MapWorld; save?: GameSave }) {
  const map = world.renderedMap;
  const width = map.gridWidth * map.scale;
  const height = map.gridHeight * map.scale;
  const nodes = [
    ...map.l1Nodes.map(node => ({ ...node, name: node.nameCn })),
    ...map.l2Nodes.map((node, i) => ({ ...node, id: `l2_${i}` })),
    ...map.l3Nodes.map((node, i) => ({ ...node, id: `l3_${i}` })),
  ];
  const here = nodes.find(n => n.id === save?.currentNodeId);
  const discovered = new Set(save?.discoveredNodes);
  const known = nodes.filter(n => discovered.has(n.id));
  const quest = world.skeleton.mainQuest;

  return (
    <>
      {width > 0 && height > 0 && (
        <div className="adv-chart">
          <Compass aria-hidden="true" size={28} strokeWidth={1.4} />
          <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`}>
            {map.regionPaths.map((r, i) => (
              <path key={r.id} d={r.path} fill="currentColor" opacity={i % 2 ? .42 : .26} />
            ))}
            <path d={map.outerContourPath} fill="none" stroke="currentColor" strokeWidth={3} />
            {map.rivers.map((r, i) => <path key={i} d={r.path} fill="none" stroke="var(--c-panel)" strokeWidth={4} />)}
            {map.trunkRoutes.map((r, i) => <path key={i} d={r.path} fill="none" stroke="currentColor" strokeWidth={4} strokeDasharray="10 8" />)}
            {known.map(n => <circle key={n.id} cx={n.x} cy={n.y} r={width * .011} fill="var(--c-text-title)" />)}
            {here && <circle cx={here.x} cy={here.y} r={width * .021} fill="var(--ui-apricot)" stroke="var(--c-panel)" strokeWidth={5} />}
          </svg>
        </div>
      )}
      {save && (
        <div className="adv-expedition">
          <div className="adv-location">
            <strong><MapPin size={16} />{here && `${here.name} · `}第 {save.gameDay} 天</strong>
            <span>HP {save.hp} / {save.maxHp}</span>
          </div>
          {quest?.title && <span>主線 · {quest.title}</span>}
          {nodes.length > 0 && <>
            <span>已發現 {known.length} / {nodes.length}</span>
            <progress aria-label="已發現地點" value={known.length} max={nodes.length} />
          </>}
        </div>
      )}
    </>
  );
}

const worldRunKey = (id: string) => `map-world:${id}`;

export default function MapLobby({ onClose, onStartGame }: Props) {
  const [mode, setMode] = useState<Mode>("list");
  const [worlds, setWorlds] = useState<MapWorld[]>([]);

  // Ensure hydration completes before reading worlds
  useEffect(() => {
    let cancelled = false;
    void hydrateMapStorage().then(async () => {
      if (cancelled) return;
      setWorlds(loadMapWorlds());
      // 生成到一半 App 被關掉的：不會再有結果，別一直寫「生成中」（別的分頁還在寫的不碰）
      for (const world of loadMapWorlds().filter(w => w.status === "generating" && !isGenerationRunning(worldRunKey(w.id)))) {
        const release = await claimAcrossTabs(worldRunKey(world.id));
        if (!release) continue;
        release();
        saveMapWorld({ ...world, status: "failed", statusMessage: "生成到一半 App 被關掉或重新整理了，沒有收到結果。你寫的描述還在，可以再生成一次（會再算一次）。", updatedAt: new Date().toISOString() });
      }
      if (!cancelled) setWorlds(loadMapWorlds());
    });
    return () => { cancelled = true; };
  }, []);

  // Refresh worlds list when switching back to list mode (picks up background generation results)
  useEffect(() => {
    if (mode !== "list") return;
    const interval = setInterval(() => {
      const current = loadMapWorlds();
      // Only update if any world's status changed
      if (current.some((w, i) => w.status !== worlds[i]?.status || w.updatedAt !== worlds[i]?.updatedAt)) {
        setWorlds(current);
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [mode, worlds]);
  const [description, setDescription] = useState("");
  const [tone, setTone] = useState("");
  const [regionCount, setRegionCount] = useState(6);
  const [mainQuestType, setMainQuestType] = useState("");
  const [npcCount, setNpcCount] = useState(12);
  const [difficulty, setDifficulty] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [genError, setGenError] = useState<{ reason: string; raw: string } | null>(null);

  // DM prompt editor state
  const [dmPrompts, setDmPrompts] = useState(() => {
    const saved = loadDMPrompts();
    return {
      scene: saved.scene || DEFAULT_DM_SCENE_PROMPT,
      resolve: saved.resolve || DEFAULT_DM_RESOLVE_PROMPT,
      worldGen: saved.worldGen || DEFAULT_WORLD_GEN_PROMPT,
      ending: saved.ending || DEFAULT_DM_ENDING_PROMPT,
    };
  });
  const [editingPromptTab, setEditingPromptTab] = useState<PromptEditorKey>("scene");
  const [expandedPromptTab, setExpandedPromptTab] = useState<PromptEditorKey | null>(null);
  const [dmTokenConfig, setDmTokenConfig] = useState<DMTokenConfig>(() => loadDMTokenConfig());
  const [summaryConfig, setSummaryConfig] = useState<AdventureSummaryConfig>(() => loadAdventureSummaryConfig());
  const [adventureConfig, setAdventureConfig] = useState<AdventureInteractionConfig>(() => loadAdventureInteractionConfig());

  // Character selection (used during world creation)
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);

  const characters = useMemo(() => loadCharacters(), []);
  const promptSections: Array<{ key: PromptEditorKey; label: string; helper: string; placeholder: string; value: string; onChange: (value: string) => void; minHeight?: number }> = [
    {
      key: "scene",
      label: "場景生成",
      helper: "場景生成 System Prompt — DM 根據此指令生成場景、NPC 對話和選項。輸出格式必須包含: narration, npc_lines, situation, choices, journal, gained, lost, advance, move_to, world_events",
      placeholder: DEFAULT_DM_SCENE_PROMPT,
      value: dmPrompts.scene,
      onChange: value => setDmPrompts(prev => ({ ...prev, scene: value })),
    },
    {
      key: "resolve",
      label: "裁決",
      helper: "裁決 System Prompt — 收到所有角色宣言後，DM 根據此指令統一裁決結果。輸出格式同場景生成，本輪宣告會自動注入 User Prompt。",
      placeholder: DEFAULT_DM_RESOLVE_PROMPT,
      value: dmPrompts.resolve,
      onChange: value => setDmPrompts(prev => ({ ...prev, resolve: value })),
    },
    {
      key: "worldGen",
      label: "世界生成",
      helper: "世界生成 System Prompt — 使用者描述世界觀後，AI 根據此指令生成完整世界骨架。輸出為 world + regions + main_quest + dm_dossier 的 JSON。",
      placeholder: DEFAULT_WORLD_GEN_PROMPT,
      value: dmPrompts.worldGen,
      onChange: value => setDmPrompts(prev => ({ ...prev, worldGen: value })),
    },
    {
      key: "ending",
      label: "結局",
      helper: "結局 System Prompt — 主線通關後，DM 根據此指令生成結局。輸出 JSON: {paragraphs:[\"段落1\",...], closing:\"收束語\"}",
      placeholder: DEFAULT_DM_ENDING_PROMPT,
      value: dmPrompts.ending,
      onChange: value => setDmPrompts(prev => ({ ...prev, ending: value })),
    },
    {
      key: "summary",
      label: "總結提示詞",
      helper: "冒險自動總結 Prompt — 達到自動總結間隔後，DM 根據此指令壓縮近期日誌，生成可長期保留的冒險摘要。",
      placeholder: DEFAULT_ADVENTURE_SUMMARY_PROMPT,
      value: summaryConfig.prompt || DEFAULT_ADVENTURE_SUMMARY_PROMPT,
      onChange: value => setSummaryConfig(prev => ({ ...prev, prompt: value })),
      minHeight: 180,
    },
    {
      key: "bilingual",
      label: "雙語提示詞",
      helper: "角色雙語翻譯 Prompt — 角色發言需要翻譯時使用，只作用於角色發言的中文譯文。",
      placeholder: DEFAULT_ADVENTURE_INTERACTION_CONFIG.bilingualTranslationPrompt,
      value: adventureConfig.bilingualTranslationPrompt,
      onChange: value => setAdventureConfig(prev => ({ ...prev, bilingualTranslationPrompt: value })),
      minHeight: 180,
    },
  ];

  const resetCurrentPrompt = () => {
    if (editingPromptTab === "summary") {
      setSummaryConfig(prev => ({ ...prev, prompt: DEFAULT_ADVENTURE_SUMMARY_PROMPT }));
      return;
    }
    if (editingPromptTab === "bilingual") {
      setAdventureConfig(prev => ({
        ...prev,
        bilingualTranslationPrompt: DEFAULT_ADVENTURE_INTERACTION_CONFIG.bilingualTranslationPrompt,
      }));
      return;
    }
    const defaults: Record<DMPromptTab, string> = {
      scene: DEFAULT_DM_SCENE_PROMPT,
      resolve: DEFAULT_DM_RESOLVE_PROMPT,
      worldGen: DEFAULT_WORLD_GEN_PROMPT,
      ending: DEFAULT_DM_ENDING_PROMPT,
    };
    setDmPrompts(prev => ({ ...prev, [editingPromptTab]: defaults[editingPromptTab] }));
  };

  // ── Create World (background generation) ──
  const handleCreate = async () => {
    if (!description.trim() || isGenerating) return;
    setIsGenerating(true);
    setError(null);

    const apiConfigs = loadApiConfigs();
    const bindings = loadBindingConfig();
    const firstChar = characters[0];
    const slot = firstChar ? resolveBinding(bindings, firstChar.id, "chat") : null;
    const apiConfig = (slot?.apiConfigId ? apiConfigs.find(c => c.id === slot.apiConfigId) : null) || apiConfigs.find(c => c.apiKey) || apiConfigs[0];
    if (!apiConfig?.apiKey) { setError(NO_API_MESSAGE); setIsGenerating(false); return; }

    // 1. Create placeholder world immediately
    const now = new Date().toISOString();
    const worldId = generateWorldId();
    const placeholder: MapWorld = {
      id: worldId,
      // 描述整段留著：沒生成出來時可以直接拿來再試
      skeleton: { world: { name: description.slice(0, 20) + "...", lore: description }, mapInput: { map_settings: { header: "", title: "" }, regions: [] }, richRegions: [], mainQuest: { id: "", title: "", type: "main", synopsis: "", triggerRegion: "", stages: [] }, sideQuests: [], npcs: [], encounterPool: [], partyStats: {} },
      renderedMap: { l1Nodes: [], l2Nodes: [], l3Nodes: [], rivers: [], regionBoundaries: [], mapSettings: { header: "", title: "" } } as unknown as import("@/lib/map-engine").MapGenerationOutput,
      createdAt: now,
      updatedAt: now,
      status: "generating",
    };
    saveMapWorld(placeholder);
    setWorlds(loadMapWorlds());
    setMode("list");
    setIsGenerating(false);

    // 2. Capture selected chars for save creation later
    const charIdsSnapshot = [...selectedCharIds];

    // 3. Generate in background
    let receivedRaw = "";
    let cut = false;
    try {
      await runGenerationOnce(worldRunKey(worldId), async () => {
        // 先確定地圖資料拿得到再請模型寫，免得寫好了（算過錢）卻拼不出地圖
        const resp = await fetch("/countries.geo.json");
        if (!resp.ok) throw new Error("地圖資料下載失敗，還沒請模型寫（沒有算次數），連上網路後再試");
        const geoData: GeoJSONData = await resp.json();
        const vars = {
          world_desc: description,
          tone: tone || "自由發揮",
          region_count: String(regionCount),
          main_quest_type: mainQuestType || "自由發揮",
          npc_count: String(npcCount),
          difficulty: difficulty || "適中",
        };
        const skeleton = await generateWorldSkeleton(description, [], apiConfig, vars, (raw, wasCut) => { receivedRaw = raw; cut = wasCut; });
        const renderedMap = generateMap(skeleton.mapInput, geoData);
        if (!getMapWorld(worldId)) return; // 等的時候已經刪掉了

        // 4. Update world with real data (remove status = complete)
        const world: MapWorld = {
          id: worldId,
          skeleton,
          renderedMap,
          createdAt: now,
          updatedAt: new Date().toISOString(),
          ...(cut ? { statusMessage: "模型寫到長度上限就停了，後面的主線或密檔可能不完整。" } : {}),
        };
        saveMapWorld(world);

        // 5. Create initial save with selected characters
        const startNode = renderedMap.l1Nodes[0]?.id || "l1_0";
        let save = createInitialSave(world.id, startNode);
        for (const cid of charIdsSnapshot) {
          const ch = characters.find(c => c.id === cid);
          save = addAgentToSave(save, cid, ch?.personality || "");
        }
        const startRegionIdx = 0;
        const discovered: string[] = [startNode];
        renderedMap.l2Nodes.forEach((n, i) => { if (n.regionIdx === startRegionIdx) discovered.push(`l2_${i}`); });
        renderedMap.l3Nodes.forEach((n, i) => { if (n.regionIdx === startRegionIdx) discovered.push(`l3_${i}`); });
        renderedMap.l1Nodes.forEach((n) => { if (!discovered.includes(n.id)) discovered.push(n.id); });
        save.discoveredNodes = discovered;
        save.journal[0].locationName = renderedMap.l1Nodes[0]?.nameCn || "起點";
        saveGame(save);
      });

      setWorlds(loadMapWorlds());
    } catch (e) {
      if (!getMapWorld(worldId)) return;
      // Mark as failed + surface reason and raw LLM output in a dialog.
      const reason = e instanceof Error ? e.message : String(e);
      const raw = (e as { rawOutput?: string })?.rawOutput || receivedRaw;
      const failed: MapWorld = { ...placeholder, status: "failed", statusMessage: reason, failureRaw: raw, updatedAt: new Date().toISOString() };
      saveMapWorld(failed);
      setWorlds(loadMapWorlds());
      setGenError({ reason, raw });
    }
  };

  // ── Enter World (skip character selection, go straight in) ──
  const handleEnterWorld = (world: MapWorld) => {
    const save = getLatestSave(world.id) || createInitialSave(world.id, world.renderedMap.l1Nodes[0]?.id || "l1_0");
    onStartGame(world, save);
  };

  const toggleChar = (id: string) => {
    setSelectedCharIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const handleDelete = (id: string) => {
    deleteMapWorld(id);
    setWorlds(loadMapWorlds());
    setDeleteConfirmId(null);
  };

  const S: Record<string, React.CSSProperties> = {
    root: { position: "absolute", inset: 0,
      display: "flex", flexDirection: "column", fontFamily: "var(--app-font-family)", color: "var(--c-adv-text)", overflow: "hidden" },
    header: {
      height: "var(--page-header-content-height, 42px)",
      marginTop: "var(--page-header-safe-top, 48px)",
      padding: "1px 20px",
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      flexShrink: 0,
    },
    btn: { width: 44, height: 44, display: "flex", alignItems: "center", justifyContent: "center", background: "none", border: "none", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)", cursor: "pointer" },
    body: { flex: 1, overflow: "auto", padding: "0 20px 20px" },
    card: { padding: "14px 16px", borderRadius: "var(--ui-radius-card)",
      background: "color-mix(in srgb, var(--c-adv-text) 6%, var(--c-adv-bg))",
      boxShadow: "var(--ui-shadow-card)", border: "1px solid var(--c-adv-accent-dim)", marginBottom: 10 },
    label: { fontSize: "calc(12px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)", marginBottom: 6 },
    input: { width: "100%", minHeight: 100, padding: 12, borderRadius: 8, border: "1px solid color-mix(in srgb, var(--c-adv-text) 10%, transparent)", background: "color-mix(in srgb, var(--c-adv-text) 4%, transparent)", color: "var(--c-adv-text)", fontSize: "calc(14px*var(--app-text-scale,1))", fontFamily: "inherit", lineHeight: 1.6, resize: "vertical" as const, outline: "none", boxSizing: "border-box" as const },
    primaryBtn: { width: "100%", padding: "14px 0", borderRadius: 10, border: "none", background: "color-mix(in srgb, var(--c-adv-accent) 20%, transparent)", color: "var(--c-adv-accent)", fontSize: "calc(15px*var(--app-text-scale,1))", fontWeight: 500, letterSpacing: "0.1em", cursor: "pointer", fontFamily: "inherit" },
  };

  return (
    <div className="adv-lobby" style={S.root}>
      <div style={S.header}>
        <button type="button" aria-label="返回" onClick={mode === "list" ? onClose : () => setMode("list")} style={S.btn}>
          <ArrowLeft size={20} />
        </button>
        <span style={{ textAlign: "center", fontSize: "calc(13px*var(--app-text-scale,1))", letterSpacing: "0.08em", color: "var(--c-adv-accent)", fontFamily: "monospace" }}>
          {mode === "list" ? "MAP ADVENTURES" : mode === "create" ? "NEW WORLD" : "DM PROMPTS"}
        </span>
        {mode === "list" ? (
          <div style={{ display: "flex", gap: 2 }}>
            <button
              type="button"
              aria-label="冒險設定"
              onClick={() => { const s = loadDMPrompts(); setDmPrompts({ scene: s.scene || DEFAULT_DM_SCENE_PROMPT, resolve: s.resolve || DEFAULT_DM_RESOLVE_PROMPT, worldGen: s.worldGen || DEFAULT_WORLD_GEN_PROMPT, ending: s.ending || DEFAULT_DM_ENDING_PROMPT }); setMode("prompts"); }}
              style={S.btn}
            >
              <MoreHorizontal size={22} strokeWidth={1.7} />
            </button>
          </div>
        ) : <div style={{ width: 44 }} />}
      </div>

      <div style={mode === "list" ? { ...S.body, padding: "0 20px calc(108px + env(safe-area-inset-bottom, 0px))" } : S.body}>
        {/* ── World List ── */}
        {mode === "list" && (
          <>
            <div className="adv-atlas">
              <h2>冒險圖誌</h2>
              <span>{worlds.length} 個世界</span>
            </div>
            {worlds.length === 0 ? (
              <div className="adv-uncharted">
                <Compass size={72} strokeWidth={1} aria-hidden="true" />
                <strong>還沒有冒險世界</strong>
                <span>點選右下角 + 建立一個</span>
              </div>
            ) : worlds.map(w => {
              const save = !w.status ? loadSavesForWorld(w.id)[0] : undefined;
              return (
                <article key={w.id} className="adv-world-card">
                  <header>
                    <h3>{w.skeleton.world.name || "新世界"}</h3>
                    <span data-status={w.status}>
                      {w.status === "generating" ? "生成中..." : w.status === "failed" ? "生成失敗"
                        : save?.completed ? "主線完成" : save ? "冒險中" : "尚未出發"}
                    </span>
                  </header>
                  {!w.status && <WorldChart world={w} save={save} />}
                  {w.status !== "generating" && w.statusMessage && <p role="alert">{w.statusMessage}</p>}
                  {!w.status && <p>{w.skeleton.world.lore.slice(0, 60)}{w.skeleton.world.lore.length > 60 && "..."}</p>}
                  <div className="adv-chart-actions">
                    {!w.status && (
                      <button type="button" onClick={() => handleEnterWorld(w)}>
                        <Play size={15} /> 進入
                      </button>
                    )}
                    {w.status === "generating" && <span role="status">世界正在生成中...</span>}
                    {w.status === "failed" && (
                      <button type="button" onClick={() => setGenError({ reason: w.statusMessage || "生成失敗", raw: w.failureRaw || "" })}>
                        檢視失敗詳情
                      </button>
                    )}
                    {w.status === "failed" && w.skeleton.world.lore && (
                      <button type="button" onClick={() => { setDescription(w.skeleton.world.lore); setMode("create"); }}>
                        用原描述再試
                      </button>
                    )}
                    <button type="button" aria-label="刪除這個世界" onClick={() => setDeleteConfirmId(w.id)}>
                      <Trash2 size={16} />
                    </button>
                  </div>
                </article>
              );
            })}
          </>
        )}

        {/* ── Create World ── */}
        {mode === "create" && (<>
          <style>{`
            @keyframes tome-glow { 0%,100%{box-shadow:0 0 15px color-mix(in srgb, var(--c-adv-accent) 6%, transparent),inset 0 0 30px color-mix(in srgb, var(--c-adv-accent) 2%, transparent)} 50%{box-shadow:0 0 25px color-mix(in srgb, var(--c-adv-accent) 12%, transparent),inset 0 0 40px color-mix(in srgb, var(--c-adv-accent) 4%, transparent)} }
            @keyframes seal-press { 0%{transform:scale(1)} 50%{transform:scale(0.92)} 100%{transform:scale(1)} }
            @keyframes ritual-pulse { 0%,100%{box-shadow:0 0 20px color-mix(in srgb, var(--c-adv-accent) 10%, transparent),0 0 40px color-mix(in srgb, var(--c-adv-accent) 5%, transparent)} 50%{box-shadow:0 0 30px color-mix(in srgb, var(--c-adv-accent) 25%, transparent),0 0 60px color-mix(in srgb, var(--c-adv-accent) 10%, transparent)} }
            .tome-seal { min-height: 44px; }
            @media (prefers-reduced-motion: no-preference) {
              .tome-seal:active { animation: seal-press 0.2s ease; }
              .tome-ritual:not(:disabled):hover { animation: ritual-pulse 1.5s ease infinite; }
            }
            @media (prefers-reduced-motion: reduce) {
              .adv-lobby { --adv-tome-motion: none; }
            }
            .tome-slider { -webkit-appearance:none; appearance:none; height:4px; border-radius:2px; background:linear-gradient(90deg,color-mix(in srgb, var(--c-adv-accent) 83%, transparent),color-mix(in srgb, var(--c-adv-accent) 8%, transparent)); outline:none; }
            .tome-slider::-webkit-slider-thumb { -webkit-appearance:none; width:18px; height:18px; border-radius:50%; background:radial-gradient(circle at 40% 35%,var(--c-adv-accent),var(--c-adv-bg)); border:2px solid color-mix(in srgb, var(--c-adv-accent) 83%, transparent); box-shadow:0 2px 8px color-mix(in srgb, var(--ui-depth) 40%, transparent),inset 0 1px 2px color-mix(in srgb, var(--c-adv-text) 77%, transparent); cursor:pointer; }
          `}</style>
          <div style={{
            display: "flex", flexDirection: "column", gap: 0,
            background: "var(--ui-surface)",
            border: "1px solid color-mix(in srgb, var(--c-adv-accent) 10%, transparent)",
            borderRadius: 14,
            padding: "18px 16px",
            animation: "var(--adv-tome-motion, tome-glow 4s ease infinite)",
          }}>
            {/* ── Tome header ornament ── */}
            <div style={{ textAlign: "center", marginBottom: 16 }}>
              <div style={{ fontSize: "calc(9px*var(--app-text-scale,1))", letterSpacing: "0.4em", color: "color-mix(in srgb, var(--c-adv-accent) 83%, transparent)", fontFamily: "monospace" }}>
                ── 世界創造之書 ──
              </div>
            </div>

            {/* ── Sliders ── */}
            <div style={{ display: "flex", gap: 20, marginBottom: 18 }}>
              {([
                { label: "區域", value: regionCount, setter: setRegionCount, min: 3, max: 10 },
                { label: "NPC", value: npcCount, setter: setNpcCount, min: 5, max: 20 },
              ] as const).map(s => (
                <div key={s.label} style={{ flex: 1 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                    <span style={{ fontSize: "calc(11px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-accent) 83%, transparent)", letterSpacing: "0.08em" }}>{s.label}</span>
                    <span style={{ fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--c-adv-accent)", fontWeight: 600, fontFamily: "monospace" }}>{s.value}</span>
                  </div>
                  <input type="range" className="adv-slider" aria-label={s.label}
                    min={s.min} max={s.max} value={s.value}
                    onChange={e => s.setter(Number(e.target.value))}
                    style={{ width: "100%" }} />
                </div>
              ))}
            </div>

            {/* ── Divider ── */}
            <div style={{ height: 1, background: "linear-gradient(90deg, transparent, color-mix(in srgb, var(--c-adv-accent) 15%, transparent), transparent)", margin: "2px 0 14px" }} />

            {/* ── World description ── */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontSize: "calc(11px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-accent) 83%, transparent)", marginBottom: 6, letterSpacing: "0.08em" }}>
                世界描述
              </div>
              <textarea value={description} onChange={e => setDescription(e.target.value)}
                placeholder="在此書寫你所構想的世界...&#10;&#10;例如：吸血鬼的黑暗世界，人類在夾縫中求生，幾大血族家族爭奪王座..."
                style={{
                  width: "100%", minHeight: 90, padding: "12px 14px", borderRadius: 10,
                  border: "1px solid color-mix(in srgb, var(--c-adv-accent) 12%, transparent)",
                  background: "var(--c-card)",
                  color: "var(--c-adv-text)", fontSize: "calc(13px*var(--app-text-scale,1))", fontFamily: "inherit", lineHeight: 1.7,
                  resize: "vertical", outline: "none", boxSizing: "border-box",
                }} />
            </div>

            {/* ── Divider ── */}
            <div style={{ height: 1, background: "linear-gradient(90deg, transparent, color-mix(in srgb, var(--c-adv-accent) 15%, transparent), transparent)", margin: "2px 0 14px" }} />

            {/* ── Tag sections ── */}
            {([
              { label: "風格基調", value: tone, setter: setTone, tags: ["輕鬆", "黑暗", "恐怖", "浪漫", "史詩", "懸疑", "幽默", "治癒", "熱血", "荒誕"] },
              { label: "主線型別", value: mainQuestType, setter: setMainQuestType, tags: ["拯救世界", "解開謎團", "尋找寶藏", "復仇之路", "生存逃脫", "王位之爭", "陰謀揭露", "守護家園"] },
              { label: "難度", value: difficulty, setter: setDifficulty, tags: ["輕鬆冒險", "適中", "硬核生存", "地獄難度"] },
            ] as const).map(section => (
              <div key={section.label} style={{ marginBottom: 14 }}>
                <div style={{ fontSize: "calc(11px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-accent) 83%, transparent)", marginBottom: 7, letterSpacing: "0.08em" }}>
                  {section.label}
                </div>
                <div style={{
                  padding: "8px 10px", borderRadius: 7,
                  border: "1px solid color-mix(in srgb, var(--c-adv-accent) 8%, transparent)",
                  background: "var(--c-page-body-bg)",
                }}>
                  <div style={{ display: "grid", gridTemplateColumns: `repeat(${section.tags.length <= 4 ? section.tags.length : section.tags.length <= 6 ? 3 : 4}, 1fr)`, gap: 5, marginBottom: 7 }}>
                    {section.tags.map(t => {
                      const active = section.value === t;
                      return (
                        <button key={t} className="tome-seal" aria-pressed={active}
                          onClick={() => section.setter(active ? "" : t)}
                          style={{
                            padding: "6px 4px", borderRadius: 6,
                            border: `1px solid ${active ? "color-mix(in srgb, var(--c-adv-accent) 83%, transparent)" : "color-mix(in srgb, var(--c-adv-accent) 10%, transparent)"}`,
                            background: active
                              ? "linear-gradient(135deg, color-mix(in srgb, var(--c-adv-accent) 18%, transparent), color-mix(in srgb, var(--c-adv-accent) 8%, transparent))"
                              : "var(--c-card)",
                            color: active ? "var(--c-adv-accent)" : "color-mix(in srgb, var(--c-adv-text) 77%, transparent)",
                            fontSize: "calc(11px*var(--app-text-scale,1))", cursor: "pointer", fontFamily: "inherit",
                            boxShadow: active ? "0 0 8px color-mix(in srgb, var(--c-adv-accent) 10%, transparent), inset 0 1px 0 color-mix(in srgb, var(--c-adv-text) 5%, transparent)" : "none",
                            transition: "all 0.2s ease",
                            textAlign: "center",
                          }}>
                          {t}
                        </button>
                      );
                    })}
                  </div>
                  <input value={section.value} onChange={e => section.setter(e.target.value)}
                    placeholder="自訂..."
                    style={{
                      width: "100%", padding: "5px 0", borderRadius: 0,
                      border: "none", borderTop: "1px solid color-mix(in srgb, var(--c-adv-accent) 6%, transparent)",
                      background: "transparent",
                      color: "var(--c-adv-text)", fontSize: "calc(11px*var(--app-text-scale,1))", fontFamily: "inherit",
                      outline: "none", boxSizing: "border-box",
                    }} />
                </div>
              </div>
            ))}

            {/* ── Divider ── */}
            <div style={{ height: 1, background: "linear-gradient(90deg, transparent, color-mix(in srgb, var(--c-adv-accent) 15%, transparent), transparent)", margin: "2px 0 14px" }} />

            {/* ── Character selection ── */}
            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: "calc(11px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-accent) 83%, transparent)", marginBottom: 7, letterSpacing: "0.08em" }}>
                同行角色（可不選）
              </div>
              {characters.length === 0 ? (
                <div style={{ fontSize: "calc(11px*var(--app-text-scale,1))", color: "var(--c-text)", textAlign: "center", padding: "12px 0" }}>
                  還沒有角色，可以先建立
                </div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(52px, 1fr))", gap: 8 }}>
                  {characters.map(ch => {
                    const active = selectedCharIds.includes(ch.id);
                    return (
                      <button key={ch.id} className="tome-seal" aria-pressed={active} onClick={() => toggleChar(ch.id)} style={{
                        padding: "8px 4px 6px", borderRadius: 8, fontFamily: "inherit",
                        border: `1px solid ${active ? "color-mix(in srgb, var(--c-adv-accent) 83%, transparent)" : "color-mix(in srgb, var(--c-adv-accent) 8%, transparent)"}`,
                        background: active ? "color-mix(in srgb, var(--c-adv-accent) 10%, transparent)" : "var(--c-page-body-bg)",
                        cursor: "pointer", transition: "all 0.2s ease",
                        display: "flex", flexDirection: "column", alignItems: "center", gap: 5,
                      }}>
                        <div style={{ position: "relative" }}>
                          <div style={{
                            width: 36, height: 36, borderRadius: "50%",
                            background: ch.avatar ? `url(${ch.avatar}) center/cover` : "color-mix(in srgb, var(--c-adv-accent) 10%, transparent)",
                            border: `2px solid ${active ? "color-mix(in srgb, var(--c-adv-accent) 83%, transparent)" : "color-mix(in srgb, var(--c-adv-text) 6%, transparent)"}`,
                            display: "grid", placeItems: "center", fontSize: "calc(14px*var(--app-text-scale,1))", color: "var(--c-adv-text)",
                          }}>{ch.avatar ? null : ch.name.slice(0, 1)}</div>
                          {active && (
                            <div style={{
                              position: "absolute", bottom: -2, right: -2,
                              width: 14, height: 14, borderRadius: "50%",
                              background: "color-mix(in srgb, var(--c-adv-accent) 83%, transparent)",
                              display: "flex", alignItems: "center", justifyContent: "center",
                              fontSize: "calc(8px*var(--app-text-scale,1))", color: "var(--c-adv-bg)", fontWeight: 700,
                            }}>✓</div>
                          )}
                        </div>
                        <div style={{
                          fontSize: "calc(10px*var(--app-text-scale,1))", color: active ? "var(--c-adv-accent)" : "color-mix(in srgb, var(--c-adv-text) 77%, transparent)",
                          textAlign: "center", lineHeight: 1.2,
                          overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                          width: "100%",
                        }}>
                          {ch.name}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* ── Error ── */}
            {error && (
              <div style={{
                fontSize: "calc(11px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-danger) 60%, var(--c-adv-text))", padding: "8px 12px",
                borderRadius: 8, background: "color-mix(in srgb, var(--c-danger) 8%, transparent)",
                border: "1px solid color-mix(in srgb, var(--c-danger) 15%, transparent)", marginBottom: 12,
              }}>
                {error}
              </div>
            )}

            {/* ── Create button (ritual activation) ── */}
            <button className="tome-ritual"
              onClick={handleCreate}
              disabled={!description.trim() || isGenerating}
              style={{
                width: "100%", padding: "15px 0", borderRadius: 10,
                border: isGenerating ? "1px solid color-mix(in srgb, var(--c-adv-text) 5%, transparent)" : "1px solid color-mix(in srgb, var(--c-adv-accent) 83%, transparent)",
                background: isGenerating
                  ? "color-mix(in srgb, var(--c-adv-text) 3%, transparent)"
                  : "linear-gradient(135deg, color-mix(in srgb, var(--c-adv-accent) 20%, transparent), color-mix(in srgb, var(--c-adv-accent) 10%, transparent))",
                color: isGenerating ? "color-mix(in srgb, var(--c-adv-text) 77%, transparent)" : "var(--c-adv-accent)",
                fontSize: "calc(14px*var(--app-text-scale,1))", fontWeight: 600, letterSpacing: "0.2em",
                cursor: isGenerating ? "default" : "pointer",
                fontFamily: "inherit",
                transition: "all 0.3s ease",
              }}>
              {isGenerating ? "⏳ 世界生成中..." : selectedCharIds.length > 0 ? `✦ 攜 ${selectedCharIds.length} 位同伴創造世界 ✦` : "✦ 獨自創造世界 ✦"}
            </button>

            {/* ── Tome footer ornament ── */}
            <div style={{ textAlign: "center", marginTop: 12 }}>
              <div style={{ fontSize: "calc(8px*var(--app-text-scale,1))", letterSpacing: "0.5em", color: "color-mix(in srgb, var(--c-adv-accent) 15%, transparent)", fontFamily: "monospace" }}>
                ─ ✧ ─
              </div>
            </div>
          </div>
        </>)}

        {/* ── DM Prompt Editor ── */}
        {mode === "prompts" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ ...S.card, marginBottom: 0 }}>
              <div style={{ ...S.label }}>執行參數</div>

              <div style={{ padding: "2px 0 12px", borderBottom: "1px solid color-mix(in srgb, var(--c-adv-text) 6%, transparent)" }}>
                <div style={{ fontSize: "calc(10px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)", marginBottom: 8, letterSpacing: "0.1em" }}>DM 上下文截斷（Token）</div>
                <div style={{ display: "flex", gap: 16 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                      <span style={{ fontSize: "calc(10px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)" }}>日誌</span>
                      <span style={{ fontSize: "calc(11px*var(--app-text-scale,1))", color: "var(--c-adv-accent)", fontFamily: "monospace" }}>{dmTokenConfig.journalTokenBudget}</span>
                    </div>
                    <input type="range" className="adv-slider" min={1000} max={100000} step={500}
                      value={dmTokenConfig.journalTokenBudget}
                      onChange={e => setDmTokenConfig(prev => ({ ...prev, journalTokenBudget: Number(e.target.value) }))}
                      style={{ width: "100%" }} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                      <span style={{ fontSize: "calc(10px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)" }}>對話</span>
                      <span style={{ fontSize: "calc(11px*var(--app-text-scale,1))", color: "var(--c-adv-accent)", fontFamily: "monospace" }}>{dmTokenConfig.dialogueTokenBudget}</span>
                    </div>
                    <input type="range" className="adv-slider" min={1000} max={100000} step={500}
                      value={dmTokenConfig.dialogueTokenBudget}
                      onChange={e => setDmTokenConfig(prev => ({ ...prev, dialogueTokenBudget: Number(e.target.value) }))}
                      style={{ width: "100%" }} />
                  </div>
                </div>
              </div>

              <div style={{ padding: "12px 0", borderBottom: "1px solid color-mix(in srgb, var(--c-adv-text) 6%, transparent)" }}>
                <div style={{ ...S.label }}>冒險自動總結</div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 6 }}>
                  <span style={{ fontSize: "calc(10px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)", letterSpacing: "0.1em" }}>自動總結並傳入全域記憶間隔</span>
                  <span style={{ fontSize: "calc(11px*var(--app-text-scale,1))", color: "var(--c-adv-accent)", fontFamily: "monospace" }}>
                    {summaryConfig.interval === 0 ? "關閉" : `每 ${summaryConfig.interval} 條`}
                  </span>
                </div>
                <input
                  type="range"
                  className="adv-slider"
                  min={0}
                  max={100}
                  step={5}
                  value={summaryConfig.interval}
                  onChange={e => setSummaryConfig(prev => ({ ...prev, interval: Number(e.target.value) }))}
                  style={{ width: "100%" }}
                />
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
                  <span style={{ fontSize: "calc(10px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)" }}>關閉</span>
                  <span style={{ fontSize: "calc(10px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)" }}>100 條</span>
                </div>
              </div>

              <div style={{ paddingTop: 12 }}>
                <div style={{ ...S.label }}>雙語翻譯</div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: adventureConfig.bilingualTranslationEnabled ? 10 : 0 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: "calc(10px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)", letterSpacing: "0.1em" }}>角色雙語翻譯</div>
                    <div style={{ fontSize: "calc(10px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)", marginTop: 3 }}>只作用於角色發言，不影響 DM / NPC / 選項 / 日誌</div>
                  </div>
                  <Toggle
                    checked={adventureConfig.bilingualTranslationEnabled}
                    onChange={(checked) => setAdventureConfig(prev => ({ ...prev, bilingualTranslationEnabled: checked }))}
                  />
                </div>
                {adventureConfig.bilingualTranslationEnabled && (
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: "calc(10px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)", letterSpacing: "0.1em" }}>摺疊中文譯文</div>
                      <div style={{ fontSize: "calc(10px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)", marginTop: 3 }}>關閉後預設展開中文</div>
                    </div>
                    <Toggle
                      checked={adventureConfig.collapseBilingualTranslation === true}
                      onChange={(checked) => setAdventureConfig(prev => ({ ...prev, collapseBilingualTranslation: checked }))}
                    />
                  </div>
                )}
              </div>
            </div>

            <div style={{ ...S.label, marginBottom: -4 }}>提示詞</div>

            {/* Collapsible prompt editors */}
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {promptSections.map(section => {
                const isOpen = expandedPromptTab === section.key;
                return (
                  <div
                    key={section.key}
                    style={{
                      borderRadius: 10,
                      border: `1px solid ${isOpen ? "color-mix(in srgb, var(--c-adv-accent) 22%, transparent)" : "color-mix(in srgb, var(--c-adv-text) 8%, transparent)"}`,
                      background: isOpen ? "color-mix(in srgb, var(--c-adv-accent) 6%, transparent)" : "color-mix(in srgb, var(--c-adv-text) 2%, transparent)",
                      overflow: "hidden",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPromptTab(section.key);
                        setExpandedPromptTab(prev => prev === section.key ? null : section.key);
                      }}
                      aria-expanded={isOpen}
                      style={{
                        width: "100%",
                        minHeight: 44,
                        padding: "0 12px",
                        border: "none",
                        background: "transparent",
                        color: isOpen ? "var(--c-adv-accent)" : "color-mix(in srgb, var(--c-adv-text) 77%, transparent)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        cursor: "pointer",
                        fontFamily: "inherit",
                      }}
                    >
                      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: "calc(12px*var(--app-text-scale,1))" }}>
                        {section.label}
                      </span>
                      <ChevronDown
                        size={15}
                        strokeWidth={2}
                        style={{
                          flexShrink: 0,
                          color: isOpen ? "var(--c-adv-accent)" : "color-mix(in srgb, var(--c-adv-text) 77%, transparent)",
                          transform: isOpen ? "rotate(180deg)" : "rotate(0deg)",
                          transition: "transform 180ms ease, color 180ms ease",
                        }}
                      />
                    </button>
                    {isOpen && (
                      <div style={{ padding: "0 10px 10px" }}>
                        <div style={{ fontSize: "calc(10px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)", lineHeight: 1.6, padding: "8px 10px", borderRadius: 8, background: "color-mix(in srgb, var(--c-adv-text) 2.5%, transparent)", marginBottom: 8 }}>
                          {section.helper}
                        </div>
                        <textarea
                          value={section.value}
                          onChange={e => section.onChange(e.target.value)}
                          placeholder={section.placeholder}
                          style={{
                            ...S.input,
                            minHeight: section.minHeight ?? 220,
                            fontSize: "calc(12px*var(--app-text-scale,1))",
                            lineHeight: 1.5,
                            fontFamily: "monospace",
                          }}
                        />
                        <div style={{ fontSize: "calc(9px*var(--app-text-scale,1))", color: "var(--c-text)", textAlign: "center", marginTop: 6 }}>
                          目前顯示的即為實際使用的提示詞，可直接修改
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Save + Reset buttons */}
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => {
                saveDMPrompts(dmPrompts);
                saveDMTokenConfig(dmTokenConfig);
                saveAdventureSummaryConfig(summaryConfig);
                saveAdventureInteractionConfig(adventureConfig);
                setMode("list");
              }} style={{ ...S.primaryBtn, flex: 1 }}>
                儲存
              </button>
              <button onClick={resetCurrentPrompt} style={{
                flexShrink: 0, padding: "14px 20px", borderRadius: 10, border: "1px solid color-mix(in srgb, var(--c-adv-text) 10%, transparent)",
                background: "transparent", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)", fontSize: "calc(12px*var(--app-text-scale,1))",
                cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap",
              }}>
                重置目前提示詞
              </button>
            </div>
          </div>
        )}

      </div>

      {mode === "list" && (
        <button
          type="button"
          aria-label="建立冒險世界"
          onClick={() => setMode("create")}
          style={{
            position: "absolute",
            right: 22,
            bottom: "calc(28px + env(safe-area-inset-bottom, 0px))",
            zIndex: 30,
            width: 56,
            height: 56,
            borderRadius: "50%",
            border: "1px solid color-mix(in srgb, var(--c-adv-text) 77%, transparent)",
            background: "var(--c-adv-accent)",
            color: "var(--c-adv-bg)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: "0 16px 38px color-mix(in srgb, var(--ui-depth) 45%, transparent)",
            cursor: "pointer",
          }}
        >
          <Plus size={24} strokeWidth={1.6} />
        </button>
      )}

      {/* Delete confirm dialog */}
      {deleteConfirmId && (
        <div onClick={() => setDeleteConfirmId(null)} style={{ position: "absolute", inset: 0, zIndex: 50, background: "color-mix(in srgb, var(--ui-depth) 60%, transparent)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: "color-mix(in srgb, var(--c-adv-panel-bg) 98%, transparent)", borderRadius: 12, border: "1px solid color-mix(in srgb, var(--c-danger) 15%, transparent)", padding: 20, maxWidth: 280, width: "100%", textAlign: "center" }}>
            <div style={{ fontSize: "calc(14px*var(--app-text-scale,1))", fontWeight: 600, marginBottom: 8 }}>確認刪除？</div>
            <div style={{ fontSize: "calc(12px*var(--app-text-scale,1))", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)", marginBottom: 16 }}>這個世界的所有資料和存檔將被永久刪除</div>
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={() => setDeleteConfirmId(null)} style={{ flex: 1, padding: "10px 0", borderRadius: 8, border: "1px solid color-mix(in srgb, var(--c-adv-text) 10%, transparent)", background: "transparent", color: "color-mix(in srgb, var(--c-adv-text) 77%, transparent)", fontSize: "calc(13px*var(--app-text-scale,1))", cursor: "pointer", fontFamily: "inherit" }}>
                取消
              </button>
              <button onClick={() => handleDelete(deleteConfirmId)} style={{ flex: 1, padding: "10px 0", borderRadius: 8, border: "none", background: "color-mix(in srgb, var(--c-danger) 20%, transparent)", color: "color-mix(in srgb, var(--c-danger) 60%, var(--c-adv-text))", fontSize: "calc(13px*var(--app-text-scale,1))", cursor: "pointer", fontFamily: "inherit" }}>
                刪除
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── World-gen failure dialog (reason + raw LLM output, adventure-styled) ── */}
      {genError && (
        <div className="modal-overlay" data-ui="modal" style={{ padding: 20 }} onClick={() => setGenError(null)}>
          <div
            onClick={e => e.stopPropagation()}
            style={{
              width: "100%", maxWidth: 440, maxHeight: "78%", display: "flex", flexDirection: "column",
              background: "var(--c-adv-panel-bg)", border: "1px solid var(--c-adv-accent-dim)",
              borderRadius: 14, boxShadow: "0 16px 48px color-mix(in srgb, var(--ui-depth) 55%, transparent)", overflow: "hidden",
            }}
          >
            <div style={{ padding: "16px 18px 12px", borderBottom: "1px solid var(--c-adv-accent-dim)" }}>
              <div style={{ color: "var(--c-adv-accent)", fontSize: "calc(15px*var(--app-text-scale,1))", fontWeight: 600, letterSpacing: "0.04em" }}>⚠ 世界生成失敗</div>
              <div style={{ color: "var(--c-adv-text-dim)", fontSize: "calc(12px*var(--app-text-scale,1))", marginTop: 6, lineHeight: 1.6 }}>{genError.reason}</div>
            </div>
            {genError.raw ? (
              <div style={{ padding: "12px 18px", overflowY: "auto", flex: 1, minHeight: 0 }}>
                <div style={{ color: "var(--c-adv-text-muted)", fontSize: "calc(10px*var(--app-text-scale,1))", letterSpacing: "0.12em", textTransform: "uppercase", marginBottom: 6 }}>AI 原始輸出</div>
                <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", color: "var(--c-adv-text)", fontSize: "calc(11px*var(--app-text-scale,1))", lineHeight: 1.65, fontFamily: '"Courier New", monospace', background: "color-mix(in srgb, var(--c-adv-text) 6%, transparent)", border: "1px solid color-mix(in srgb, var(--c-adv-text) 6%, transparent)", borderRadius: 8, padding: "10px 12px" }}>{genError.raw}</pre>
              </div>
            ) : (
              <div style={{ padding: "14px 18px", color: "var(--c-adv-text-muted)", fontSize: "calc(11px*var(--app-text-scale,1))", flex: 1 }}>（模型沒有返回任何內容，可能是網路中斷或請求超時）</div>
            )}
            <div style={{ display: "flex", gap: 10, padding: "12px 18px 16px", borderTop: "1px solid var(--c-adv-accent-dim)" }}>
              {genError.raw && (
                <button
                  type="button"
                  onClick={() => { navigator.clipboard?.writeText(genError.raw).catch(() => {}); }}
                  style={{ flex: 1, padding: "10px 0", borderRadius: 8, border: "1px solid var(--c-adv-accent-dim)", background: "transparent", color: "var(--c-adv-accent)", fontSize: "calc(12.5px*var(--app-text-scale,1))", cursor: "pointer", fontFamily: "inherit" }}
                >
                  複製原始輸出
                </button>
              )}
              <button
                type="button"
                onClick={() => setGenError(null)}
                style={{ flex: 1, padding: "10px 0", borderRadius: 8, border: "none", background: "var(--c-adv-accent-dim)", color: "var(--c-adv-accent)", fontSize: "calc(12.5px*var(--app-text-scale,1))", cursor: "pointer", fontFamily: "inherit", fontWeight: 600 }}
              >
                知道了
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
