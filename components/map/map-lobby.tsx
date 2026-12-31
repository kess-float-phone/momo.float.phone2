"use client";
import { firstChar } from "@/lib/first-char";
import { firstChatApi } from "@/lib/chat-api-configs";
import { useState, useMemo, useEffect } from "react";
import "./map.css";
import { ArrowRight, Check, ChevronDown, ChevronRight, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { useVisibleCharacters } from "@/components/ui/use-character-view";
import { NoOneHere } from "@/components/ui/no-one-here";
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
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import { Toggle } from "@/components/ui/form";
import { PageShell } from "@/components/ui/page-shell";
import { goalOf, MapStill } from "./map-renderer";
import { NO_API_MESSAGE } from "@/lib/provider-error-text";
import { claimAcrossTabs, isGenerationRunning, runGenerationOnce } from "@/lib/generation-runs";
import { isCharacterGone } from "@/lib/gone";
import { clipText } from "@/lib/clip-text";

type Props = {
  onClose: () => void;
  onStartGame: (world: MapWorld, save: GameSave) => void;
};

type Mode = "list" | "all" | "create" | "enter" | "prompts";
type DMPromptTab = "scene" | "resolve" | "worldGen" | "ending";
type PromptEditorKey = DMPromptTab | "summary" | "bilingual";

/** 所在地的名字；舊存檔對不上時寫未知 */
function placeName(world: MapWorld, nodeId: string): string {
  const map = world.renderedMap;
  return map.l1Nodes.find(n => n.id === nodeId)?.nameCn
    ?? (nodeId.startsWith("l2_") ? map.l2Nodes[+nodeId.slice(3)]?.name : nodeId.startsWith("l3_") ? map.l3Nodes[+nodeId.slice(3)]?.name : undefined)
    ?? "未知";
}

const worldRunKey = (id: string) => `map-world:${id}`;

/** 還在名單上的同行角色（照最新名單） */
function stillHere(ids: string[]) {
  const all = loadCharacters();
  return ids.filter(id => !isCharacterGone(id)).map(id => all.find(c => c.id === id)).filter(c => !!c);
}

/** 設了冒險專用的 API 就用它（只帶一位時先看他自己的）；沒設，或那份已經刪了、沒填金鑰，照原本的選法 */
function worldApi(companionIds: string[]) {
  const apiConfigs = loadApiConfigs();
  const bindings = loadBindingConfig();
  const usable = (id?: string) => id ? apiConfigs.find(c => c.id === id && c.apiKey) : undefined;
  const solo = companionIds.length === 1 ? bindings.characterBindings.find(b => b.characterId === companionIds[0]) : undefined;
  const own = usable(solo?.appOverrides.adventure?.apiConfigId) || usable(bindings.appDefaults?.adventure?.apiConfigId);
  if (own) return own;
  const firstChar = loadCharacters()[0];
  const slot = firstChar ? resolveBinding(bindings, firstChar.id, "chat") : null;
  return (slot?.apiConfigId ? apiConfigs.find(c => c.id === slot.apiConfigId) : null) || firstChatApi(apiConfigs, bindings);
}

/** 拼地圖要有夠細的陸地輪廓（跟 generateMap 挑的條件一樣） */
function hasTerrain(geo: GeoJSONData): boolean {
  return !!geo?.features?.some(({ geometry }) => geometry?.type === "Polygon" ? (geometry.coordinates as number[][][])[0]?.length > 20
    : geometry?.type === "MultiPolygon" && (geometry.coordinates as number[][][][]).some(poly => poly[0]?.length > 20));
}

/** 大廳清單看得出有沒有變 */
const worldsStamp = (list: MapWorld[]) => JSON.stringify(list.map(w => [w.id, w.status, w.updatedAt, !w.status && loadSavesForWorld(w.id)[0]?.timestamp]));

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
    if (mode !== "list" && mode !== "all") return;
    const shown = worldsStamp(worlds);
    const interval = setInterval(() => {
      const current = loadMapWorlds();
      // 世界增減、狀態、更新時間或最近遊玩有變才重畫
      if (worldsStamp(current) !== shown) setWorlds(current);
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
  const [expandedPromptTab, setExpandedPromptTab] = useState<PromptEditorKey | null>(null);
  const [dmTokenConfig, setDmTokenConfig] = useState<DMTokenConfig>(() => loadDMTokenConfig());
  const [summaryConfig, setSummaryConfig] = useState<AdventureSummaryConfig>(() => loadAdventureSummaryConfig());
  const [adventureConfig, setAdventureConfig] = useState<AdventureInteractionConfig>(() => loadAdventureInteractionConfig());
  // 動過總結提示詞之後，清空就讓它空著（存空的＝用預設）
  const [summaryEdited, setSummaryEdited] = useState(false);

  // Character selection (used during world creation)
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);

  const characters = useMemo(() => loadCharacters(), []);
  const pickable = useVisibleCharacters("mapmode", characters);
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
      helper: "世界生成 System Prompt — 使用者描述世界觀後，AI 根據此指令生成完整世界骨架。輸出是用「# 標題」分段、「[欄位]值」填寫的文字格式（世界、區域、主線、密檔），不是 JSON。",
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
      value: summaryEdited ? summaryConfig.prompt : summaryConfig.prompt || DEFAULT_ADVENTURE_SUMMARY_PROMPT,
      onChange: value => { setSummaryEdited(true); setSummaryConfig(prev => ({ ...prev, prompt: value })); },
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

  // 只重置展開看得到的那一個
  const resetCurrentPrompt = () => {
    if (!expandedPromptTab) return;
    if (expandedPromptTab === "summary") {
      setSummaryConfig(prev => ({ ...prev, prompt: DEFAULT_ADVENTURE_SUMMARY_PROMPT }));
      return;
    }
    if (expandedPromptTab === "bilingual") {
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
    setDmPrompts(prev => ({ ...prev, [expandedPromptTab]: defaults[expandedPromptTab] }));
  };

  // ── Create World (background generation) ──
  const handleCreate = async () => {
    if (!description.trim() || isGenerating) return;
    setIsGenerating(true);
    setError(null);

    // 選單上已經看不到的（隱藏、刪除）不帶
    const chosen = stillHere(selectedCharIds.filter(id => pickable.some(c => c.id === id))).map(c => c.id);
    if (!worldApi(chosen)?.apiKey) { setError(NO_API_MESSAGE); setIsGenerating(false); return; }

    // 1. Create placeholder world immediately
    const now = new Date().toISOString();
    const worldId = generateWorldId();
    const placeholder: MapWorld = {
      id: worldId,
      // 描述整段留著：沒生成出來時可以直接拿來再試
      skeleton: { world: { name: clipText(description, 20) + "...", lore: description }, mapInput: { map_settings: { header: "", title: "" }, regions: [] }, richRegions: [], mainQuest: { id: "", title: "", type: "main", synopsis: "", triggerRegion: "", stages: [] }, sideQuests: [], npcs: [], encounterPool: [], partyStats: {} },
      renderedMap: { l1Nodes: [], l2Nodes: [], l3Nodes: [], rivers: [], regionBoundaries: [], mapSettings: { header: "", title: "" } } as unknown as import("@/lib/map-engine").MapGenerationOutput,
      createdAt: now,
      updatedAt: now,
      status: "generating",
    };
    saveMapWorld(placeholder);
    setWorlds(loadMapWorlds());
    setMode("list");
    setIsGenerating(false);

    // 2. 下次建立是空白表單；沒生成出來再放回去（期間已經另外填了就不蓋）
    setDescription("");
    setTone("");
    setMainQuestType("");
    setDifficulty("");
    setSelectedCharIds([]);

    // 3. Generate in background
    let receivedRaw = "";
    let cut = false;
    try {
      await runGenerationOnce(worldRunKey(worldId), async () => {
        // 先確定地圖資料拿得到再請模型寫，免得寫好了（算過錢）卻拼不出地圖
        const resp = await fetch("/countries.geo.json");
        if (!resp.ok) throw new Error("地圖資料下載失敗，還沒請模型寫（沒有算次數），連上網路後再試");
        const geoData: GeoJSONData = await resp.json();
        if (!hasTerrain(geoData)) throw new Error("地圖資料裡沒有可用的地形，還沒請模型寫（沒有算次數），重新整理後再試");
        // 等下載的時候世界可能刪了、同行角色可能不在了
        if (!getMapWorld(worldId)) return;
        const companions = stillHere(chosen);
        const apiConfig = worldApi(companions.map(c => c.id));
        if (!apiConfig?.apiKey) throw new Error(NO_API_MESSAGE);
        const vars = {
          world_desc: description,
          tone: tone || "自由發揮",
          region_count: String(regionCount),
          main_quest_type: mainQuestType || "自由發揮",
          npc_count: String(npcCount),
          difficulty: difficulty || "適中",
        };
        const skeleton = await generateWorldSkeleton(description, companions.map(c => c.name), apiConfig, vars, (raw, wasCut) => { receivedRaw = raw; cut = wasCut; });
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
        for (const ch of stillHere(chosen)) save = addAgentToSave(save, ch.id, ch.personality || "");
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
      setDescription(now => now || description);
      setTone(now => now || tone);
      setMainQuestType(now => now || mainQuestType);
      setDifficulty(now => now || difficulty);
      setSelectedCharIds(now => now.length ? now : chosen);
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

  const openSettings = () => {
    const s = loadDMPrompts();
    setDmPrompts({ scene: s.scene || DEFAULT_DM_SCENE_PROMPT, resolve: s.resolve || DEFAULT_DM_RESOLVE_PROMPT, worldGen: s.worldGen || DEFAULT_WORLD_GEN_PROMPT, ending: s.ending || DEFAULT_DM_ENDING_PROMPT });
    // 每次打開都讀存著的：上次沒按儲存的改動丟掉
    setDmTokenConfig(loadDMTokenConfig());
    setSummaryConfig(loadAdventureSummaryConfig());
    setSummaryEdited(false);
    setAdventureConfig(loadAdventureInteractionConfig());
    setMode("prompts");
  };

  // 大廳放最近玩的那一個；生成中、失敗的在「所有旅程」裡看
  const featured = useMemo(() => worlds
    .filter(w => !w.status)
    .map(world => ({ world, save: loadSavesForWorld(world.id)[0] }))
    .sort((a, b) => (b.save?.timestamp ?? b.world.updatedAt).localeCompare(a.save?.timestamp ?? a.world.updatedAt))[0], [worlds]);
  const pending = worlds.filter(w => w.status === "generating").length;
  const failed = worlds.filter(w => w.status === "failed").length;

  return (
    <div className="adv-page adv-lobby" data-mode={mode}>
      <ArtBackdrop className={mode === "list" ? "adv-parch" : ""} src={mode === "list" ? "/art/map/parchment.webp" : "/art/map/wood.webp"} tone="#1d1815" />
      {mode === "list" && (
        <div className="adv-cover">
          <div className="adv-cover-map">
            {featured && (
              <MapStill world={featured.world} goalId={goalOf(featured.world, featured.save)} currentNodeId={featured.save?.currentNodeId} visited={featured.save?.visitedNodes}
                discovered={featured.save?.discoveredNodes} label={`${featured.world.skeleton.world.name}的地圖`} />
            )}
          </div>
        </div>
      )}
      <PageShell
        title={{ list: "冒險", all: "所有旅程", create: "建立世界", enter: "冒險", prompts: "冒險設定" }[mode]}
        onBack={mode === "list" ? onClose : () => setMode("list")}
        rightAction={mode === "list" || mode === "all" ? (
          <>
            <button type="button" className="adv-icon" aria-label="建立冒險世界" onClick={() => setMode("create")}><Plus size={24} strokeWidth={1.3} /></button>
            {mode === "list" && <button type="button" className="adv-icon" aria-label="冒險設定" onClick={openSettings}><MoreHorizontal size={24} strokeWidth={1.3} /></button>}
          </>
        ) : undefined}
      >
        {/* ── 大廳 ── */}
        {mode === "list" && (
          <div className="adv-hall">
            {featured ? (
              <div className="adv-now">
                <div>
                  <h2>{featured.world.skeleton.world.name || "新世界"}</h2>
                  <p>{featured.save ? <>第 {featured.save.gameDay} 天<i>·</i>{placeName(featured.world, featured.save.currentNodeId)}</> : "尚未出發"}</p>
                </div>
                <button type="button" className="adv-go" onClick={() => handleEnterWorld(featured.world)}>
                  {featured.save?.completed ? "回顧冒險" : featured.save ? "繼續冒險" : "開始冒險"}
                  <ArrowRight aria-hidden="true" size={16} strokeWidth={1.3} />
                </button>
              </div>
            ) : (
              <div className="adv-now">
                <div>
                  <h2>{pending ? "地圖還在畫" : "還沒有冒險世界"}</h2>
                  <p>{pending ? "寫好就會攤在這張紙上" : "寫下你想去的地方"}</p>
                </div>
                {!pending && <button type="button" className="adv-go" onClick={() => setMode("create")}>建立世界<ArrowRight aria-hidden="true" size={16} strokeWidth={1.3} /></button>}
              </div>
            )}
            {worlds.length > 0 && (
              <button type="button" className="adv-all" onClick={() => setMode("all")}>
                <span>所有旅程</span>
                {(pending > 0 || failed > 0) && <small role="status">{[pending > 0 && `${pending} 個生成中`, failed > 0 && `${failed} 個沒生成好`].filter(Boolean).join("・")}</small>}
                <b>{worlds.length}</b>
                <ChevronRight aria-hidden="true" size={20} strokeWidth={1.3} />
              </button>
            )}
          </div>
        )}

        {/* ── 所有旅程 ── */}
        {mode === "all" && (
          <div className="adv-sheet"><div className="adv-sheet-scroll">
            {worlds.length === 0 && <p className="adv-blank">還沒有冒險世界</p>}
            {worlds.map(w => {
              const save = !w.status ? loadSavesForWorld(w.id)[0] : undefined;
              const lore = w.skeleton.world.lore;
              const total = w.status ? 0 : w.renderedMap.l1Nodes.length + w.renderedMap.l2Nodes.length + w.renderedMap.l3Nodes.length;
              const known = Math.min(total, new Set(save?.discoveredNodes).size);
              return (
                <article key={w.id} className="adv-trip adv-world-card">
                  <header>
                    <h3>{w.skeleton.world.name || "新世界"}</h3>
                    <span data-status={w.status}>
                      {w.status === "generating" ? "生成中" : w.status === "failed" ? "生成失敗"
                        : save?.completed ? "主線完成" : save ? "冒險中" : "尚未出發"}
                    </span>
                  </header>
                  {save && <p>第 {save.gameDay} 天 · {placeName(w, save.currentNodeId)} · HP {save.hp}/{save.maxHp}</p>}
                  {!w.status && w.skeleton.mainQuest?.title && <p>主線 · {w.skeleton.mainQuest.title}</p>}
                  {save && total > 0 && (
                    <div className="adv-known"><progress aria-label="已發現地點" value={known} max={total} /><small>已發現 {known} / {total}</small></div>
                  )}
                  {!w.status && lore && <p>{lore.slice(0, 60)}{lore.length > 60 && "…"}</p>}
                  {w.status === "generating" && <p role="status">世界正在生成中…</p>}
                  {w.status !== "generating" && w.statusMessage && <p role="alert">{w.statusMessage}</p>}
                  <footer>
                    {!w.status && <button type="button" className="adv-pill" onClick={() => handleEnterWorld(w)}>進入<ArrowRight aria-hidden="true" size={16} strokeWidth={1.3} /></button>}
                    {w.status === "failed" && (
                      <button type="button" className="adv-pill" onClick={() => setGenError({ reason: w.statusMessage || "生成失敗", raw: w.failureRaw || "" })}>檢視失敗詳情</button>
                    )}
                    {w.status === "failed" && lore && (
                      <button type="button" className="adv-pill" onClick={() => { setDescription(lore); setMode("create"); }}>用原描述再試</button>
                    )}
                    <button type="button" className="adv-icon" aria-label="刪除這個世界" onClick={() => setDeleteConfirmId(w.id)}><Trash2 size={18} strokeWidth={1.3} /></button>
                  </footer>
                </article>
              );
            })}
          </div></div>
        )}

        {/* ── 建立世界 ── */}
        {mode === "create" && (
          <div className="adv-sheet"><div className="adv-sheet-scroll adv-form">
            <label className="adv-field">
              <span>世界描述</span>
              <textarea value={description} onChange={e => setDescription(e.target.value)}
                placeholder="在此書寫你所構想的世界...&#10;&#10;例如：吸血鬼的黑暗世界，人類在夾縫中求生，幾大血族家族爭奪王座..." />
            </label>

            <div className="adv-pair">
              {([
                { label: "區域", value: regionCount, setter: setRegionCount, min: 3, max: 10 },
                { label: "NPC", value: npcCount, setter: setNpcCount, min: 5, max: 20 },
              ] as const).map(s => (
                <div key={s.label} className="adv-field">
                  <span>{s.label}<b>{s.value}</b></span>
                  <input type="range" className="adv-slider" aria-label={s.label} min={s.min} max={s.max} value={s.value}
                    onChange={e => s.setter(Number(e.target.value))} />
                </div>
              ))}
            </div>

            {([
              { label: "風格基調", value: tone, setter: setTone, tags: ["輕鬆", "黑暗", "恐怖", "浪漫", "史詩", "懸疑", "幽默", "治癒", "熱血", "荒誕"] },
              { label: "主線類型", value: mainQuestType, setter: setMainQuestType, tags: ["拯救世界", "解開謎團", "尋找寶藏", "復仇之路", "生存逃脫", "王位之爭", "陰謀揭露", "守護家園"] },
              { label: "難度", value: difficulty, setter: setDifficulty, tags: ["輕鬆冒險", "適中", "硬核生存", "地獄難度"] },
            ] as const).map(section => (
              <div key={section.label} className="adv-field">
                <span>{section.label}</span>
                <div className="adv-tags">
                  {section.tags.map(t => {
                    const active = section.value === t;
                    return <button key={t} type="button" aria-pressed={active} onClick={() => section.setter(active ? "" : t)}>{t}</button>;
                  })}
                </div>
                <input className="adv-line" aria-label={`自訂${section.label}`} value={section.value} onChange={e => section.setter(e.target.value)} placeholder="自訂..." />
              </div>
            ))}

            <div className="adv-field">
              <span>同行角色（可不選）</span>
              {pickable.length === 0 ? <p className="adv-hint"><NoOneHere hidden={characters.length > 0}>還沒有角色，可以先建立</NoOneHere></p> : (
                <div className="adv-crew">
                  {pickable.map(ch => {
                    const active = selectedCharIds.includes(ch.id);
                    return (
                      <button key={ch.id} type="button" aria-pressed={active} onClick={() => toggleChar(ch.id)}>
                        <span className="adv-face" style={ch.avatar ? { backgroundImage: `url(${ch.avatar})` } : undefined}>
                          {ch.avatar ? null : firstChar(ch.name)}
                          {active && <Check aria-hidden="true" size={12} strokeWidth={2.4} />}
                        </span>
                        <small>{ch.name}</small>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {error && <p role="alert" className="adv-alert">{error}</p>}
            {!description.trim() && !isGenerating && <p className="adv-hint">先在最上面寫好世界描述，才能建立</p>}
            <button type="button" className="adv-main" onClick={handleCreate} disabled={!description.trim() || isGenerating}>
              {isGenerating ? "世界生成中…" : selectedCharIds.length > 0 ? `攜 ${selectedCharIds.length} 位同伴創造世界` : "獨自創造世界"}
            </button>
          </div></div>
        )}

        {/* ── 冒險設定 ── */}
        {mode === "prompts" && (
          <div className="adv-sheet"><div className="adv-sheet-scroll adv-form">
            <h3>DM 上下文截斷（Token）</h3>
            <div className="adv-pair">
              {([["日誌", "journalTokenBudget"], ["對話", "dialogueTokenBudget"]] as const).map(([label, key]) => (
                <div key={key} className="adv-field">
                  <span>{label}<b>{dmTokenConfig[key]}</b></span>
                  <input type="range" className="adv-slider" aria-label={`${label}上下文截斷`} min={1000} max={100000} step={500} value={dmTokenConfig[key]}
                    onChange={e => setDmTokenConfig(prev => ({ ...prev, [key]: Number(e.target.value) }))} />
                </div>
              ))}
            </div>

            <h3>冒險自動總結</h3>
            <div className="adv-field">
              <span>自動總結並傳入全域記憶間隔<b>{summaryConfig.interval === 0 ? "關閉" : `每 ${summaryConfig.interval} 條`}</b></span>
              <input type="range" className="adv-slider" aria-label="自動總結間隔" min={0} max={100} step={5} value={summaryConfig.interval}
                onChange={e => setSummaryConfig(prev => ({ ...prev, interval: Number(e.target.value) }))} />
              <div className="adv-ends"><small>關閉</small><small>100 條</small></div>
            </div>

            <h3>雙語翻譯</h3>
            <div className="adv-switch">
              <div><span className="menu-label">角色雙語翻譯</span><small>只作用於角色發言，不影響 DM / NPC / 選項 / 日誌</small></div>
              <Toggle checked={adventureConfig.bilingualTranslationEnabled}
                onChange={(checked) => setAdventureConfig(prev => ({ ...prev, bilingualTranslationEnabled: checked }))} />
            </div>
            {adventureConfig.bilingualTranslationEnabled && (
              <div className="adv-switch">
                <div><span className="menu-label">摺疊中文譯文</span><small>關閉後預設展開中文</small></div>
                <Toggle checked={adventureConfig.collapseBilingualTranslation === true}
                  onChange={(checked) => setAdventureConfig(prev => ({ ...prev, collapseBilingualTranslation: checked }))} />
              </div>
            )}

            <h3>提示詞</h3>
            {promptSections.map(section => {
              const isOpen = expandedPromptTab === section.key;
              return (
                <div key={section.key} className="adv-fold" data-open={isOpen}>
                  <button type="button" aria-expanded={isOpen} onClick={() => setExpandedPromptTab(prev => prev === section.key ? null : section.key)}>
                    <span>{section.label}</span>
                    <ChevronDown aria-hidden="true" size={18} strokeWidth={1.3} />
                  </button>
                  {isOpen && (
                    <div className="adv-field">
                      <small>{section.helper}</small>
                      <textarea aria-label={section.label} value={section.value} onChange={e => section.onChange(e.target.value)} placeholder={section.placeholder}
                        style={{ minHeight: section.minHeight ?? 220 }} data-prompt="true" />
                      <small>目前顯示的即為實際使用的提示詞，可直接修改</small>
                    </div>
                  )}
                </div>
              );
            })}

            <div className="adv-foot">
              <button type="button" className="adv-pill" onClick={resetCurrentPrompt} disabled={!expandedPromptTab}>重置目前提示詞</button>
              <button type="button" className="adv-pill" data-tone="main" onClick={() => {
                saveDMPrompts(dmPrompts);
                saveDMTokenConfig(dmTokenConfig);
                saveAdventureSummaryConfig(summaryConfig);
                saveAdventureInteractionConfig(adventureConfig);
                setMode("list");
              }}>儲存</button>
            </div>
          </div></div>
        )}
      </PageShell>

      {/* 刪除確認 */}
      {deleteConfirmId && (
        <div className="adv-scrim" onClick={() => setDeleteConfirmId(null)}>
          <div className="adv-paper" role="alertdialog" aria-label="確認刪除" onClick={e => e.stopPropagation()}>
            <h3>確認刪除？</h3>
            <p>這個世界的所有資料和存檔將被永久刪除</p>
            <div className="adv-foot">
              <button type="button" className="adv-pill" onClick={() => setDeleteConfirmId(null)}>取消</button>
              <button type="button" className="adv-pill" data-tone="danger" onClick={() => handleDelete(deleteConfirmId)}>刪除</button>
            </div>
          </div>
        </div>
      )}

      {/* 世界生成失敗：原因與模型原始輸出 */}
      {genError && (
        <div className="adv-scrim" data-ui="modal" onClick={() => setGenError(null)}>
          <div className="adv-paper" role="dialog" aria-label="世界生成失敗" onClick={e => e.stopPropagation()}>
            <h3>世界生成失敗</h3>
            <p>{genError.reason}</p>
            {genError.raw ? (
              <div className="adv-raw">
                <small>AI 原始輸出</small>
                <pre>{genError.raw}</pre>
              </div>
            ) : <p>（模型沒有返回任何內容，可能是網路中斷或請求逾時）</p>}
            <div className="adv-foot">
              {genError.raw && <button type="button" className="adv-pill" onClick={() => { navigator.clipboard?.writeText(genError.raw).catch(() => {}); }}>複製原始輸出</button>}
              <button type="button" className="adv-pill" onClick={() => setGenError(null)}>知道了</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
