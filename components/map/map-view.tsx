"use client";
import { explainRequestFailure } from "@/lib/usage-log";
import { appStyle } from "@/lib/app-styles";
import { StyleChoice } from "@/components/ui/style-choice";
import React, { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { ArrowRight, BookOpen, Bug, Check, ChevronDown, ChevronLeft, Dices, Lock, LogOut, Map as MapIcon, MessageCircle, MoreHorizontal, Palette, RotateCcw, Save, Scroll, ScrollText, Search, Send, Store, Tent, X, Zap, type LucideIcon } from "lucide-react";
import { ArtBackdrop } from "@/components/ui/art-backdrop";
import "./map.css";
import type { MapWorld, GameSave, NodeInteraction, EventScene, EventChoice, StreamMessage, Declaration } from "@/lib/map-types";
import {
  saveGame,
  getMapWorld,
  loadWorldTheme,
  saveWorldTheme,
  type WorldTheme,
  loadAdventureInteractionConfig,
} from "@/lib/map-storage";
import { ADVENTURE_THEMES } from "./map-text-stream";
import { loadCharacters } from "@/lib/character-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity, resolveAuxiliaryApiConfig } from "@/lib/settings-storage";
import { type DMContext, expandEvent, companionDeclare, resolveRound, rollD100, ROLL_LABELS, formatGameTime, pickEncounter, shouldTriggerEncounter, setDMDebugCallback, shouldAutoSummarize, hasUnsummarizedJournal, generateAdventureSummary, generateEnding, rebuildEndingContext, type EndingResult, DEFAULT_DM_ENDING_PROMPT } from "@/lib/map-rpg-engine";
import { STAT_LABELS, ALL_STATS } from "@/lib/map-types";
import MapRenderer, { goalOf, MapStrip } from "./map-renderer";
import MapTextStream, { PLAYER_AVATAR } from "./map-text-stream";
import { FREE_MODE_STARTED_TEXT, freeModeDeclarations, joinPlayerAction, refreshRoundContext, settleRound, splitPlayerAction, type RoundResult } from "@/lib/map-round";
import { usePageDraft } from "@/lib/use-page-draft";
import { steadyTap } from "@/lib/steady-tap";
import { NO_API_MESSAGE } from "@/lib/provider-error-text";
import { beginGenerationRun, isGenerationRunning } from "@/lib/generation-runs";
import type { ApiConfig } from "@/lib/settings-types";

type Props = {
  world: MapWorld;
  save: GameSave;
  onSaveUpdate: (save: GameSave) => void;
  onBack: () => void;
  /** 有沒有還在寫的（寫完前離開，上層先不把這個畫面拆掉） */
  onBusyChange?: (busy: boolean) => void;
};

/** 結局的段落用這個開頭的編號存進紀錄：看完、離開後都還翻得到 */
const ENDING_ID_PREFIX = "ending_";
const RESOLVE_FAILED = "裁決失敗：";
const isResolveFailure = (message: StreamMessage | undefined): boolean => message?.type === "system" && message.text.startsWith(RESOLVE_FAILED);
const ENDING_STARTED_TEXT = "—— 主線完成，正在寫結局 ——";

const INTERACTION_ICONS: Record<NodeInteraction["type"], LucideIcon> = {
  quest: ScrollText, sidequest: Scroll, encounter: Zap, search: Search, rest: Tent, shop: Store, talk: MessageCircle,
};
/** 存檔裡多記的：這一輪已經回過的同伴說了什麼、事件外沒生成成功的那一次（舊存檔沒有） */
type FailedEvent = { type: string; brief: string; meta?: { questId?: string; npcName?: string; npcPersonality?: string; encounterId?: string } };
type RoundDecl = { id: string; decl: Declaration };
type PendingExtra = NonNullable<GameSave["pendingEvent"]> & { roundDecls?: RoundDecl[]; failedEvent?: FailedEvent };

const MOOD_LABELS: Record<string, string> = { tense: "緊張", warm: "溫暖", mysterious: "神秘", humorous: "幽默", romantic: "浪漫" };

export default function MapView({ world, save, onSaveUpdate, onBack, onBusyChange }: Props) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showJournal, setShowJournal] = useState(false);
  const [activeEvent, setActiveEvent] = useState<EventScene | null>(null);
  const [eventLoading, setEventLoading] = useState(false);
  const [activeEventMeta, setActiveEventMeta] = useState<{ type: string; questId?: string } | null>(save.pendingEvent?.eventMeta || null);
  const [eventContext, setEventContext] = useState(save.pendingEvent?.eventContext || "");
  const [eventContinueLoading, setEventContinueLoading] = useState(false);
  const [loadingPhase, setLoadingPhase_] = useState<"" | "companions" | "dm">("");
  const loadingPhaseRef = useRef(loadingPhase);
  const setLoadingPhase = useCallback((v: "" | "companions" | "dm") => { loadingPhaseRef.current = v; setLoadingPhase_(v); }, []);
  const [accumulatedEvent, setAccumulatedEvent] = useState<EventScene | null>(null);
  // showContacts removed — contacts now in tool panel
  const [showArchiveConfirm, setShowArchiveConfirm] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const [debugLog, setDebugLog] = useState<{ time: string; type: string; content: string }[]>([]);
  const [debugFilter, setDebugFilter] = useState<"current" | "dm" | "char" | "all">("current");
  const [worldEvents, setWorldEvents] = useState<string[]>([]);
  const [showWorldEvents, setShowWorldEvents] = useState(false);
  // 倒下了還沒處理就離開，回來要接著問
  const [showDeathDialog, setShowDeathDialog] = useState(() => save.hp <= 0 && !save.completed);
  const [endingData, setEndingData] = useState<EndingResult | null>(null);
  const [endingStep, setEndingStep] = useState(0);  // 0..paragraphs.length = paragraphs, +1 = closing, +2 = fireworks
  const [showFireworks, setShowFireworks] = useState(false);

  // New text-centric states
  const [streamMessages, setStreamMessages] = useState<StreamMessage[]>(save.streamLog || []);
  const [showToolPanel, setShowToolPanel] = useState(false);
  const [toolTab, setToolTab] = useState<"map" | "contacts" | "bag">("map");
  const [inEvent, setInEvent] = useState(save.pendingEvent?.inEvent || false);
  const [currentChoices, setCurrentChoices] = useState<EventChoice[] | null>(save.pendingEvent?.choices || null);
  // 儲存離開再回來，說、做兩格打到一半的字還在
  const [freeText, setFreeText] = usePageDraft<string>(`map:${world.id}:say`, "");
  const [freeAction, setFreeAction] = usePageDraft<string>(`map:${world.id}:do`, "");
  const [diceOverlay, setDiceOverlay] = useState<{ name: string; stat: string; statValue: number; context: string; label: string; isPlayer: boolean } | null>(null);
  const [diceRolling, setDiceRolling] = useState(false);
  const [diceNumber, setDiceNumber] = useState(0);
  const [diceWaitingClick, setDiceWaitingClick] = useState(false);
  const diceResolveRef = useRef<((r: { roll: number; level: string }) => void) | null>(null);
  const [pickerOverlay, setPickerOverlay] = useState<{ candidates: string[]; current: string; chosen: string; settled: boolean } | null>(null);
  const [lastFailedEvent, setLastFailedEvent] = useState<FailedEvent | null>((save.pendingEvent as PendingExtra | undefined)?.failedEvent || null);
  const [lastFailedAction, setLastFailedAction] = useState<string | null>(save.pendingEvent?.lastAction || null);
  const [completedCompanions, setCompletedCompanions] = useState<string[]>(save.pendingEvent?.completedCompanions || []);
  const completedCompanionsRef = useRef(completedCompanions);
  completedCompanionsRef.current = completedCompanions;
  const roundDeclsRef = useRef<RoundDecl[]>((save.pendingEvent as PendingExtra | undefined)?.roundDecls || []);
  /** 已回覆名單是針對哪一句話的：改口就要重新回 */
  const roundActionRef = useRef(save.pendingEvent?.lastAction || null);
  const [freeMode, setFreeMode] = useState(false);
  const [showSaveConfirm, setShowSaveConfirm] = useState(false);
  const [worldTheme, setWorldTheme] = useState<WorldTheme>(() => loadWorldTheme(world.id));
  const [adventureConfig, setAdventureConfig] = useState(() => loadAdventureInteractionConfig());
  const [showThemePanel, setShowThemePanel] = useState(false);
  const [showTopActionMenu, setShowTopActionMenu] = useState(false);
  const [showEventActionDrawer, setShowEventActionDrawer] = useState(false);
  const [customFontFamily, setCustomFontFamily] = useState<string | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  const endingScrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll ending overlay when step changes
  useEffect(() => {
    if (endingScrollRef.current) {
      endingScrollRef.current.scrollTop = endingScrollRef.current.scrollHeight;
    }
  }, [endingStep]);

  // Stream message helpers
  const nextMsgId = useRef(0);
  const mkId = () => `sm_${Date.now()}_${nextMsgId.current++}`;
  const streamRef = useRef(streamMessages);
  streamRef.current = streamMessages;
  const pushMessages = useCallback((...msgs: StreamMessage[]) => {
    // 同伴和主持人馬上要讀到，不等畫面重畫
    streamRef.current = [...streamRef.current, ...msgs];
    setStreamMessages(prev => [...prev, ...msgs]);
  }, []);

  const [endingLoading, setEndingLoading] = useState(false);
  const [freeModeReplying, setFreeModeReplying] = useState(false);
  const busy = eventLoading || eventContinueLoading || freeModeReplying || endingLoading;
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;
  React.useEffect(() => {
    onBusyChangeRef.current?.(busy);
    // 這時不會自動重新整理
    return busy ? beginGenerationRun(`adventure:${save.id}`) : undefined;
  }, [busy, save.id]);
  // 主線寫完了、結局卻沒寫成（失敗或中途關掉）：留一個可以補寫的按鈕
  const endingMissing = !!save.completed && !endingLoading && !endingData
    && streamMessages.some(m => m.text === ENDING_STARTED_TEXT)
    && !streamMessages.some(m => m.id.startsWith(ENDING_ID_PREFIX));

  // Refs for event state (used by persistSave to avoid stale closures)
  const inEventRef = useRef(inEvent);
  inEventRef.current = inEvent;
  const currentChoicesRef = useRef(currentChoices);
  currentChoicesRef.current = currentChoices;
  const eventContextRef = useRef(eventContext);
  eventContextRef.current = eventContext;
  const activeEventMetaRef = useRef(activeEventMeta);
  activeEventMetaRef.current = activeEventMeta;
  const lastFailedActionRef = useRef(lastFailedAction);
  lastFailedActionRef.current = lastFailedAction;
  const saveRef = useRef(save);
  React.useEffect(() => {
    saveRef.current = save;
  }, [save]);

  const lastFailedEventRef = useRef(lastFailedEvent);
  lastFailedEventRef.current = lastFailedEvent;
  /** 回到存檔點就加一：之前送出去的，回來也不寫 */
  const epochRef = useRef(0);
  const isStale = useCallback((epoch: number) => epoch !== epochRef.current || getMapWorld(world.id) === null, [world.id]);

  const pendingSnapshot = useCallback((): PendingExtra | undefined => inEventRef.current ? {
    inEvent: true,
    choices: currentChoicesRef.current || undefined,
    eventContext: eventContextRef.current || undefined,
    eventMeta: activeEventMetaRef.current || undefined,
    lastAction: lastFailedActionRef.current || undefined,
    interruptedPhase: loadingPhaseRef.current || undefined,
    completedCompanions: completedCompanionsRef.current.length > 0 ? completedCompanionsRef.current : undefined,
    roundDecls: roundDeclsRef.current.length > 0 ? roundDeclsRef.current : undefined,
  } : lastFailedEventRef.current ? { inEvent: false, failedEvent: lastFailedEventRef.current } : undefined, []);

  // Unified save: always injects streamLog + pendingEvent from refs
  const persistSave = useCallback((newSave: GameSave) => {
    // 世界已經刪掉：晚到的結果不能把存檔寫回來
    if (getMapWorld(world.id) === null) return;
    const withExtra: GameSave = {
      ...newSave,
      streamLog: streamRef.current.slice(-200),
      pendingEvent: pendingSnapshot(),
    };
    saveRef.current = withExtra;
    saveGame(withExtra);
    onSaveUpdate(withExtra);
  }, [onSaveUpdate, world.id, pendingSnapshot]);

  const setFailedEvent = useCallback((failed: FailedEvent | null) => {
    lastFailedEventRef.current = failed;
    setLastFailedEvent(failed);
  }, []);

  // 讀字型要一點時間，存的時候要接在最新的設定上
  const themeRef = useRef(worldTheme);
  themeRef.current = worldTheme;
  const fontPickRef = useRef(0);
  const updateTheme = (patch: Partial<WorldTheme>) => {
    themeRef.current = { ...themeRef.current, ...patch };
    setWorldTheme(themeRef.current);
    saveWorldTheme(world.id, themeRef.current);
  };

  // Inject custom font via FontFace API (avoids CSS string length / quoting issues with data URLs)
  React.useEffect(() => {
    if (!worldTheme.customFont) { setCustomFontFamily(undefined); return; }
    const fontName = `CustomAdv_${world.id.slice(0, 8)}`;
    let cancelled = false;
    const face = new FontFace(fontName, `url("${worldTheme.customFont}")`);
    face.load().then(loaded => {
      if (cancelled) return;
      document.fonts.add(loaded);
      setCustomFontFamily(`'${fontName}', 'PingFang SC', system-ui, sans-serif`);
    }).catch(err => {
      console.warn("Custom font load failed:", err);
      if (!cancelled) setCustomFontFamily(undefined);
    });
    return () => { cancelled = true; try { document.fonts.delete(face); } catch { } };
  }, [worldTheme.customFont, world.id]);

  // Persist immediately on every stream change
  React.useEffect(() => {
    if (streamMessages.length === 0) return;
    persistSave(saveRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamMessages]);

  // 可能同時開著兩局：送出前先說「這次記在這一局」，記錄才不會跑到別局
  const debugAliveRef = useRef(true);
  const debugSink = useCallback((type: string, content: string) => {
    if (!debugAliveRef.current) return;
    const time = new Date().toLocaleTimeString();
    setDebugLog(prev => [...prev.slice(-50), { time, type, content }]);
  }, []);
  const logHere = useCallback(() => setDMDebugCallback(debugSink), [debugSink]);
  React.useEffect(() => {
    debugAliveRef.current = true;
    logHere();
    // 不清成空的：收掉別一局時，不能連現在這一局的記錄一起關掉
    return () => { debugAliveRef.current = false; };
  }, [logHere]);

  const { renderedMap, skeleton } = world;
  const characters = useMemo(() => loadCharacters(), []);
  const userIdentity = useMemo(() => {
    if (save.agents.length === 1) {
      // Single agent: use that character's binding
      return resolveUserIdentity(save.agents[0].characterId, "adventure");
    }
    // Multiple agents or no agents: use global default
    return resolveUserIdentity(undefined, "adventure");
  }, [save.agents]);
  const charName = useCallback((id: string) => characters.find(c => c.id === id)?.name || id, [characters]);

  const avatarMap = useMemo(() => {
    const map: Record<string, string> = {};
    // Player avatar
    if (userIdentity?.avatarUrl) map[PLAYER_AVATAR] = userIdentity.avatarUrl;
    // Companion avatars
    for (const a of save.agents) {
      const ch = characters.find(c => c.id === a.characterId);
      if (ch?.avatar) map[ch.name] = ch.avatar;
    }
    return map;
  }, [userIdentity, save.agents, characters]);
  const bilingualTranslationEnabled = adventureConfig.bilingualTranslationEnabled === true;
  const defaultTranslationExpanded = adventureConfig.collapseBilingualTranslation !== true;

  const agentsAtNode = useCallback((nodeId: string) =>
    save.agents.filter(a => a.characterId && a.currentNodeId === nodeId),
    [save.agents]);

  // Build a lookup of all nodes
  const allNodes = useMemo(() => {
    const nodes: { id: string; x: number; y: number; name: string; type: "l1" | "l2" | "l3"; regionIdx: number }[] = [];
    renderedMap.l1Nodes.forEach((n, i) => nodes.push({ id: n.id, x: n.x, y: n.y, name: n.nameCn, type: "l1", regionIdx: i }));
    renderedMap.l2Nodes.forEach((n, i) => nodes.push({ id: `l2_${i}`, x: n.x, y: n.y, name: n.name, type: "l2", regionIdx: n.regionIdx }));
    renderedMap.l3Nodes.forEach((n, i) => nodes.push({ id: `l3_${i}`, x: n.x, y: n.y, name: n.name, type: "l3", regionIdx: n.regionIdx }));
    return nodes;
  }, [renderedMap]);

  const nodeMap = useMemo(() => new Map(allNodes.map(n => [n.id, n])), [allNodes]);
  const currentNode = nodeMap.get(save.currentNodeId);
  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) : null;

  const discoveredRegions = useMemo(() => {
    const regions = new Set<number>();
    for (const nodeId of save.discoveredNodes) {
      const node = allNodes.find(n => n.id === nodeId);
      if (node) regions.add(node.regionIdx);
    }
    return regions;
  }, [save.discoveredNodes, allNodes]);

  const isVisible = useCallback((nodeId: string) => {
    if (save.discoveredNodes.includes(nodeId)) return true;
    const node = allNodes.find(n => n.id === nodeId);
    return node ? discoveredRegions.has(node.regionIdx) : false;
  }, [save.discoveredNodes, allNodes, discoveredRegions]);

  const isVisited = useCallback((nodeId: string) => {
    return save.visitedNodes.includes(nodeId);
  }, [save.visitedNodes]);



  // Nearby nodes for exploration action bar
  const nearbyNodes = useMemo(() => {
    if (!currentNode) return [];
    // Use edge graph: find all nodes directly connected by routes
    const connectedIds = new Set<string>();
    for (const [a, b] of renderedMap.edges || []) {
      if (a === save.currentNodeId) connectedIds.add(b);
      if (b === save.currentNodeId) connectedIds.add(a);
    }
    return allNodes
      .filter(n => connectedIds.has(n.id) && isVisible(n.id));
  }, [allNodes, save.currentNodeId, currentNode, isVisible, renderedMap.edges]);

  const npcsAt = useCallback((nodeId: string) => {
    const node = nodeMap.get(nodeId);
    if (!node) return [];
    const regions = skeleton.mapInput.regions;
    const regionId = regions[node.regionIdx]?.id;
    return skeleton.npcs.filter(n => {
      // 別區同名的地點不算
      if (n.locationRegion !== regionId && regions.some(r => r.id === n.locationRegion)) return false;
      if (n.locationNode === node.name) return true;
      // L1 NPC: show at the L1 node of that region
      return !n.locationNode && n.locationRegion === regionId && node.type === "l1";
    });
  }, [nodeMap, skeleton]);

  // Get interactions available at current node
  const getInteractions = useCallback((nodeId: string): NodeInteraction[] => {
    const node = nodeMap.get(nodeId);
    if (!node || nodeId !== save.currentNodeId) return [];

    const interactions: NodeInteraction[] = [];

    const nodeName = node.name;
    const regionId = skeleton.mapInput.regions[node.regionIdx]?.id;

    // Main quest: match by node name
    const stage = skeleton.mainQuest.stages[save.mainQuestStage];
    if (stage) {
      // 地圖上有同名地點就只認它；沒有才用部分相符
      const exact = allNodes.some(n => n.name === stage.locationHint);
      if (stage.locationHint === nodeName || (!exact && (stage.locationHint.includes(nodeName) || nodeName.includes(stage.locationHint)))) {
        interactions.push({ type: "quest", label: `主線：${skeleton.mainQuest.title}`, questId: skeleton.mainQuest.id, available: true, icon: "📋" });
      }
    }

    // Side quests: match by region (trigger region) or active
    const allCompleted = save.agents.flatMap(a => a.completedSideQuests);
    const allActive = save.agents.flatMap(a => a.activeSideQuests);
    for (const sq of skeleton.sideQuests) {
      if (allCompleted.includes(sq.id)) continue;
      // 有寫明在哪個地點、地圖上也有，就到了那裡才開始
      const spot = sq.stages[0]?.locationHint;
      const here = regionId === sq.triggerRegion && (!spot || spot === nodeName || !allNodes.some(n => n.name === spot && n.regionIdx === node.regionIdx));
      if (allActive.includes(sq.id) || here) {
        interactions.push({ type: "sidequest", label: `支線：${sq.title}`, questId: sq.id, available: true, icon: "📋" });
      }
    }

    // NPCs: match by specific node name, fallback to region L1 name for L1 NPCs
    const nodeNpcs = npcsAt(nodeId);
    for (const npc of nodeNpcs) {
      interactions.push({ type: "talk", label: `和${npc.name}交談`, available: true, icon: "💬" });
    }

    const searchCount = save.searchedNodes[nodeId] || 0;
    if (searchCount < 3) {
      interactions.push({ type: "search", label: "搜尋周圍", available: true, icon: "🔍" });
    }

    if (node.type === "l1") {
      interactions.push({ type: "rest", label: "休息", available: true, icon: "🏕" });
    } else {
      interactions.push({ type: "rest", label: "紮營", available: true, icon: "⛺" });
    }

    return interactions;
  }, [save, skeleton, nodeMap, allNodes, npcsAt]);

  // Push scene dialogues to stream
  const pushSceneToStream = useCallback((scene: EventScene) => {
    const msgs: StreamMessage[] = scene.dialogues.map(d => ({
      id: mkId(),
      type: d.speaker === "narrator" ? "narration" as const : "npc" as const,
      speaker: d.speaker === "narrator" ? undefined : d.speaker,
      text: d.text,
      emotion: d.emotion,
    }));
    pushMessages(...msgs);
  }, [pushMessages]);

  // Initial location message
  const initialPushed = useRef(streamMessages.length > 0);
  React.useEffect(() => {
    if (currentNode && !initialPushed.current) {
      initialPushed.current = true;
      pushMessages({
        id: mkId(), type: "location",
        text: `你正在 ${currentNode.name}`,
      });
    }
  }, [currentNode, pushMessages]);

  // Handle move
  const handleMove = useCallback((targetNodeId: string) => {
    const target = nodeMap.get(targetNodeId);
    if (!target) return;

    const newDiscovered = [...save.discoveredNodes];
    for (const n of allNodes) {
      if (!newDiscovered.includes(n.id)) {
        if (n.regionIdx === target.regionIdx || n.type === "l1") {
          newDiscovered.push(n.id);
        }
      }
    }

    // All agents follow the player on manual move
    const movedAgents = save.agents.map(a => ({
      ...a,
      currentNodeId: targetNodeId,
      currentNodeType: target.type,
      discoveredNodes: [...new Set([...a.discoveredNodes, targetNodeId])],
    }));

    const newSave: GameSave = {
      ...save,
      currentNodeId: targetNodeId,
      currentNodeType: target.type,
      agents: movedAgents,
      discoveredNodes: newDiscovered,
      visitedNodes: save.visitedNodes.includes(targetNodeId) ? save.visitedNodes : [...save.visitedNodes, targetNodeId],
      timestamp: new Date().toISOString(),
    };

    // 搜尋、交談、主線這些重試是綁在原地的；事件外打的話還留著
    const failed = lastFailedEventRef.current;
    if (failed && (failed.type !== "talk" || failed.meta?.npcName)) setFailedEvent(null);

    persistSave(newSave);
    setSelectedNodeId(null);

    // Push location message to stream
    pushMessages({
      id: mkId(), type: "location",
      text: `你來到了 ${target.name}`,
    });
  }, [save, nodeMap, allNodes, persistSave, pushMessages, setFailedEvent]);

  // Handle rest
  const handleRest = useCallback(() => {
    const isCity = save.currentNodeType === "l1";
    const recoveredHp = isCity ? save.maxHp : Math.min(save.maxHp, save.hp + 30);
    const restText = isCity ? "在城中休息了一晚，恢復了全部生命值。" : "在野外紮營過夜，恢復了少許生命值。";
    const newSave: GameSave = {
      ...save,
      hp: recoveredHp,
      gameTime: "morning",
      gameDay: save.gameDay + 1,
      journal: [...save.journal, {
        id: `j_${Date.now()}`,
        timestamp: formatGameTime(save.gameDay + 1, "morning"),
        realTime: new Date().toISOString(),
        locationName: currentNode?.name || "",
        text: restText,
        type: "discovery",
      }],
      timestamp: new Date().toISOString(),
    };
    persistSave(newSave);

    pushMessages({ id: mkId(), type: "system", text: restText });
  }, [save, currentNode, persistSave, pushMessages]);

  const finishRoundRef = useRef<(continuation: RoundResult, declarations: Declaration[], actionText: string, dmCtx: DMContext, apiConfig: ApiConfig) => void>(() => undefined);
  /** 開場正在寫（或偶遇就要開始）：不再另外開一份 */
  const openingRef = useRef(false);

  // ── Trigger an event (calls LLM → pushes to stream) ──
  const triggerEvent = useCallback(async (
    eventType: "main_quest" | "side_quest" | "encounter" | "search" | "talk",
    brief: string,
    meta?: FailedEvent["meta"],
  ) => {
    if (inEventRef.current || openingRef.current) return;
    openingRef.current = true;
    const epoch = epochRef.current;
    // 移動後才開場：位置照最新存檔
    const save = saveRef.current;
    const currentNode = nodeMap.get(save.currentNodeId);
    setEventLoading(true);
    setActiveEventMeta({ type: eventType, questId: meta?.questId });
    try {
      const apiConfigs = loadApiConfigs();
      const bindings = loadBindingConfig();
      // DM API: multi-agent → global binding; single-agent → that agent's adventure binding
      const dmSlot = save.agents.length === 1
        ? resolveBinding(bindings, save.agents[0].characterId, "adventure")
        : resolveBinding(bindings, undefined, "adventure");
      const apiConfig = (dmSlot?.apiConfigId ? apiConfigs.find(c => c.id === dmSlot.apiConfigId) : null) || apiConfigs.find(c => c.apiKey) || apiConfigs[0];
      if (!apiConfig?.apiKey) throw new Error(NO_API_MESSAGE);

      const companionIds = save.agents
        .filter(a => a.currentNodeId === save.currentNodeId)
        .map(a => a.characterId);
      const companionNames = companionIds.map(id => charName(id));

      const stagesWithResults = skeleton.mainQuest.stages.map((s, i) => ({
        brief: s.brief,
        result: save.director.mainArc.stageResults.find(r => r.stage === i)?.outcome,
      }));

      const npcSecret = meta?.npcName
        ? skeleton.dmDossier?.npcSecrets[skeleton.npcs.find(n => n.name === meta.npcName)?.id || ""] || skeleton.dmDossier?.npcSecrets[meta.npcName] || undefined
        : undefined;

      const allCompleted = save.agents.flatMap(a => a.completedSideQuests);
      const sqStatus: Record<string, string> = {};
      for (const sq of skeleton.sideQuests) {
        sqStatus[sq.id] = allCompleted.includes(sq.id) ? "已完成" : "未觸發";
      }
      const mqNodeMap: Record<number, string> = {};
      skeleton.mainQuest.stages.forEach((s, i) => { mqNodeMap[i] = s.locationHint; });

      const dmCtx = {
        worldLore: skeleton.world.lore,
        currentLocation: currentNode?.name || "",
        eventType,
        eventBrief: brief,
        npcName: meta?.npcName,
        npcPersonality: meta?.npcPersonality,
        npcSecret,
        companionNames,
        companionIds,
        playerName: userIdentity?.name || "玩家",
        recentJournal: save.journal.map(j => j.text),
        keyChoices: save.keyChoices,
        gameTime: formatGameTime(save.gameDay, save.gameTime),
        dmDossier: skeleton.dmDossier,
        director: save.director,
        mainQuestSynopsis: skeleton.mainQuest.synopsis,
        mainQuestStages: stagesWithResults,
        richRegions: skeleton.richRegions,
        sideQuestStatus: sqStatus,
        mainQuestNodeMap: mqNodeMap,
        partyStatus: {
          hp: save.hp,
          maxHp: save.maxHp,
          items: save.director.keyItems,
          playerStats: save.playerStats,
          companions: save.agents
            .filter(a => a.currentNodeId === save.currentNodeId)
            .map(a => {
              const ch = characters.find(c => c.id === a.characterId);
              return { name: ch?.name || a.characterId, affinity: a.affinity, stats: a.stats, status: "" };
            }),
        },
        pacing: save.pacing,
        style: save.style,
      };

      // 事件開場也帶上到目前為止的對話（之後每一輪本來就帶），不然開場那段會忘記剛剛發生什麼；不存進事件內容
      const previousDialogue = streamRef.current
        .filter(m => m.type !== "system")
        .map(m => m.speaker ? `${m.speaker}: ${m.text}` : m.text)
        .join("\n");
      logHere();
      const scene = await expandEvent({ ...dmCtx, previousDialogue }, companionIds, apiConfig);
      if (isStale(epoch)) return;

      setFailedEvent(null); // success — clear any previous failure
      // 搜尋次數、偶遇用過：寫成了才算
      const latest = saveRef.current;
      const nodeId = save.currentNodeId;
      if (eventType === "search") {
        persistSave({ ...latest, searchedNodes: { ...latest.searchedNodes, [nodeId]: (latest.searchedNodes[nodeId] || 0) + 1 } });
      } else if (meta?.encounterId) {
        persistSave({ ...latest, usedEncounterIds: [...latest.usedEncounterIds, meta.encounterId] });
      }

      // 開場和裁決走同一份結算
      inEventRef.current = true;
      activeEventMetaRef.current = { type: eventType, questId: meta?.questId };
      eventContextRef.current = JSON.stringify(dmCtx);
      setEventContext(eventContextRef.current);
      setInEvent(true);
      setAccumulatedEvent(null);
      finishRoundRef.current(scene as RoundResult, [], "", dmCtx, apiConfig);
    } catch (e) {
      if (isStale(epoch)) return;
      console.warn("[MapView] Event trigger error:", e);
      setFailedEvent({ type: eventType, brief, meta });
      pushMessages({ id: mkId(), type: "system", text: `事件觸發失敗：${e instanceof Error ? e.message : String(e)}` });
      setActiveEvent(null);
      setActiveEventMeta(null);
      setInEvent(false);
    } finally {
      if (epoch === epochRef.current) {
        openingRef.current = false;
        setEventLoading(false);
      }
    }
  }, [skeleton, nodeMap, characters, userIdentity, pushMessages, persistSave, isStale, setFailedEvent]);
  const triggerEventRef = useRef(triggerEvent);
  triggerEventRef.current = triggerEvent;

  /** 這一輪結束：下一輪、下一個事件每個人都要重新回應 */
  const clearPendingRound = useCallback(() => {
    roundDeclsRef.current = [];
    roundActionRef.current = null;
    completedCompanionsRef.current = [];
    setCompletedCompanions([]);
    lastFailedActionRef.current = null;
    setLastFailedAction(null);
  }, []);

  // ── 結局 ──
  const writeEnding = useCallback(async (endedSave: GameSave, apiConfig: ApiConfig) => {
    const epoch = epochRef.current;
    setEndingLoading(true);
    try {
      let ctx: import("@/lib/map-rpg-engine").DMContext | null = null;
      try { ctx = JSON.parse(eventContextRef.current); } catch { /* 重開後沒有這一輪的資料：從存檔重建 */ }
      ctx ??= rebuildEndingContext(endedSave, skeleton, {
        nameOf: charName,
        playerName: userIdentity?.name || "玩家",
        currentLocation: currentNode?.name || "",
      });
      // 事件裡記的是上一輪送出前的對話，剛演完的最後一幕要另外帶
      const previousDialogue = streamRef.current
        .filter(m => m.type !== "system" && !m.id.startsWith(ENDING_ID_PREFIX))
        .map(m => m.speaker ? `${m.speaker}: ${m.text}` : m.text)
        .join("\n");
      ctx = { ...ctx, previousDialogue };
      ctx = refreshRoundContext(ctx, endedSave, { nameOf: charName, locationOf: id => allNodes.find(n => n.id === id)?.name });
      logHere();
      const ending = await generateEnding(ctx, apiConfig);
      if (isStale(epoch)) return;
      // 先存進紀錄：動畫看到一半離開，結局也還在
      pushMessages(...[...ending.paragraphs, ending.closing].map((text, i): StreamMessage => ({ id: `${ENDING_ID_PREFIX}${Date.now()}_${i}`, type: "narration", text })));
      setEndingData(ending);
      setEndingStep(0);
      // Final summary on game completion — use auxiliary API
      const endSummaryApi = resolveAuxiliaryApiConfig("memorySummaryApiConfigId") || apiConfig;
      generateAdventureSummary(endedSave, skeleton.world.name, endSummaryApi).catch(() => undefined);
    } catch (e) {
      if (isStale(epoch)) return;
      pushMessages({ id: mkId(), type: "system", text: e instanceof Error ? e.message : `結局沒寫成：${String(e)}` });
    } finally {
      if (epoch === epochRef.current) setEndingLoading(false);
    }
  }, [skeleton, currentNode, pushMessages, charName, userIdentity, allNodes, isStale]);

  const handleRetryEnding = useCallback(() => {
    const apiConfigs = loadApiConfigs();
    const slot = resolveBinding(loadBindingConfig(), save.agents.length === 1 ? save.agents[0].characterId : undefined, "adventure");
    const apiConfig = (slot?.apiConfigId ? apiConfigs.find(c => c.id === slot.apiConfigId) : null) || apiConfigs.find(c => c.apiKey) || apiConfigs[0];
    if (!apiConfig?.apiKey) {
      pushMessages({ id: mkId(), type: "system", text: NO_API_MESSAGE });
      return;
    }
    void writeEnding(saveRef.current, apiConfig);
  }, [save.agents, pushMessages, writeEnding]);

  // ── Growth roll ref (defined below, used by finishRound) ──
  const runGrowthRollRef = useRef<(s: GameSave) => GameSave>((s) => s);

  // ── 裁決前後：一般選項和自由交流的「裁決」共用 ──
  /** 這一輪要給主持人看的資料，狀態都照最新存檔 */
  const roundContext = useCallback((previousDialogue: string): DMContext => {
    let ctx: DMContext;
    try { ctx = JSON.parse(eventContextRef.current); } catch { ctx = { worldLore: "", currentLocation: "", eventType: "", eventBrief: "", companionNames: [], recentJournal: [], keyChoices: [], gameTime: "" }; }
    const latest = saveRef.current;
    return { ...refreshRoundContext(ctx, latest, { nameOf: charName, locationOf: id => allNodes.find(n => n.id === id)?.name }), pacing: latest.pacing, style: latest.style, previousDialogue };
  }, [charName, allNodes]);

  /** 裁決回來：先寫進存檔，再顯示敘事和下一步的選項 */
  const finishRound = useCallback((continuation: RoundResult, declarations: Declaration[], actionText: string, dmCtx: DMContext, apiConfig: ApiConfig) => {
    if (continuation.worldEvents?.length) setWorldEvents(continuation.worldEvents);
    const settled = settleRound(saveRef.current, continuation, {
      actionText,
      mainQuestEvent: activeEventMetaRef.current?.type === "main_quest",
      nodes: allNodes,
      nameOf: charName,
      playerName: userIdentity?.name || "玩家",
      mainQuestStageCount: skeleton.mainQuest.stages.length,
    });
    if (settled.notes.length) pushMessages(...settled.notes.map((note): StreamMessage => ({ id: mkId(), ...note })));
    const newSave = settled.save;
    persistSave(newSave);

    const closeEvent = () => {
      clearPendingRound();
      inEventRef.current = false;
      currentChoicesRef.current = null;
      setInEvent(false);
      setCurrentChoices(null);
      setActiveEvent(null);
      setActiveEventMeta(null);
      setAccumulatedEvent(null);
    };

    // ── Death check: HP=0 → show death dialog ──
    if (newSave.hp <= 0) {
      pushMessages({ id: mkId(), type: "system", text: "你倒下了..." });
      setShowDeathDialog(true);
      closeEvent();
      return;
    }

    // ── Ending check: DM decides ending ──
    if (continuation.ending) {
      pushSceneToStream(continuation);
      pushMessages({ id: mkId(), type: "system", text: ENDING_STARTED_TEXT });
      persistSave({ ...newSave, completed: true });
      closeEvent();
      void writeEnding(newSave, apiConfig);
      return;
    }

    if (continuation.dialogues.length > 0 || continuation.choices?.length) {
      pushSceneToStream(continuation);
      setActiveEvent(continuation);
      const declared = declarations.map(d => ({ speaker: d.speaker, text: d.speech && d.action ? `${d.speech}（${d.action}）` : d.speech || d.action, emotion: d.emotion || "neutral" }));
      setAccumulatedEvent(prev => prev ? {
        ...prev,
        dialogues: [...prev.dialogues, ...declared, ...continuation.dialogues],
        choices: continuation.choices,
      } : continuation);
      setEventContext(JSON.stringify(dmCtx));
      if (continuation.choices && continuation.choices.length > 0) {
        setCurrentChoices(continuation.choices);
        clearPendingRound(); // success — clear pending action
        setTimeout(() => inputRef.current?.focus(), 200);
        return;
      }
    }
    // Event finished — run growth roll
    pushMessages({ id: mkId(), type: "system", text: "—— 事件結束 ——" });
    const grownSave = runGrowthRollRef.current(newSave);
    if (grownSave !== newSave) persistSave(grownSave);
    closeEvent();
  }, [allNodes, charName, userIdentity, skeleton, pushMessages, persistSave, clearPendingRound, pushSceneToStream, writeEnding]);
  finishRoundRef.current = finishRound;

  const applyAffinity = useCallback((characterId: string, delta?: number) => {
    if (!delta) return;
    const latest = saveRef.current;
    persistSave({ ...latest, agents: latest.agents.map(a => a.characterId === characterId ? { ...a, affinity: Math.max(0, Math.min(100, a.affinity + delta)) } : a) });
  }, [persistSave]);

  /** 裁決成功之後才看要不要自動總結 */
  const autoSummarize = useCallback(() => {
    const latestSave = saveRef.current;
    if (!shouldAutoSummarize(latestSave)) return;
    const summaryApi = resolveAuxiliaryApiConfig("memorySummaryApiConfigId") || loadApiConfigs().find(c => c.apiKey);
    if (summaryApi?.apiKey) generateAdventureSummary(latestSave, skeleton.world.name, summaryApi).catch(() => undefined);
  }, [skeleton]);

  const freeReplyRef = useRef(false);

  // ── Handle player action — Collect-Resolve-Narrate loop ──
  const actionRunningRef = useRef(false);
  const handlePlayerAction = useCallback(async (actionText: string, skipDisplay?: boolean) => {
    // 畫面還沒換掉選項前連點兩下，不會多送一次
    if (actionRunningRef.current || freeReplyRef.current) return;
    actionRunningRef.current = true;
    const epoch = epochRef.current;
    const save = saveRef.current;
    if (roundActionRef.current !== actionText) clearPendingRound();
    roundActionRef.current = actionText;
    // ── Phase 2: Player declares ──
    const playerName = userIdentity?.name || "你";
    if (!skipDisplay) {
      // sync streamRef so companions see it
      const said = splitPlayerAction(actionText);
      const structured = /^(?:說：「|做：)/.test(actionText);
      if (said.speech) {
        const msg: StreamMessage = { id: mkId(), type: "player", speaker: playerName, text: said.speech };
        pushMessages(msg);
      }
      if (said.action) {
        const msg: StreamMessage = { id: mkId(), type: "narration", by: "player", text: structured ? `${playerName}${said.action}` : `${playerName}：${said.action}` };
        pushMessages(msg);
      }
    }
    setCurrentChoices(null);
    setEventContinueLoading(true);
    lastFailedActionRef.current = actionText;
    setLastFailedAction(actionText);  // save immediately so it persists if interrupted

    try {
      const apiConfigs = loadApiConfigs();
      const bindings = loadBindingConfig();
      // DM API: multi-agent → global binding; single-agent → that agent's adventure binding
      const dmSlot = save.agents.length === 1
        ? resolveBinding(bindings, save.agents[0].characterId, "adventure")
        : resolveBinding(bindings, undefined, "adventure");
      const apiConfig = (dmSlot?.apiConfigId ? apiConfigs.find(c => c.id === dmSlot.apiConfigId) : null) || apiConfigs.find(c => c.apiKey) || apiConfigs[0];
      if (!apiConfig?.apiKey) throw new Error(NO_API_MESSAGE);

      // ── Phase 3: Companions declare — detect already-replied from stream ──
      // 只有在場的同伴聽得到這裡的話
      const companionIds = save.agents.filter(a => a.currentNodeId === save.currentNodeId).map(a => a.characterId);

      // Include full stream log (narration + NPC + player + character + rolls) so DM sees free-chat context too
      const prevDialogue = streamRef.current
        .filter(m => m.type !== "system")
        .map(m => m.speaker ? `${m.speaker}: ${m.text}` : m.text)
        .join("\n");


      // Check which companions already completed (persisted in pendingEvent.completedCompanions)
      const alreadyDone = new Set(completedCompanionsRef.current);
      const pendingIds = companionIds.filter(cid => !alreadyDone.has(cid));

      if (pendingIds.length > 0) {
        setLoadingPhase("companions");
        for (const cid of pendingIds) {
          logHere();
          const decl = await companionDeclare(cid, apiConfig, streamRef.current, save.agents.length > 1 ? userIdentity : undefined, save.agents.find(a => a.characterId === cid)?.affinity);
          if (isStale(epoch)) return;

          // 角色卡已經刪掉：這個人不算在這一輪裡
          if (decl.gone) continue;

          if (decl.failed) {
            throw new Error(`${decl.speaker}沒回成：${decl.failReason || "請再試一次"}（已經回過的不會重算）`);
          }

          // Mark as completed and persist immediately
          completedCompanionsRef.current = [...completedCompanionsRef.current, cid];
          setCompletedCompanions(completedCompanionsRef.current);
          roundDeclsRef.current = [...roundDeclsRef.current, { id: cid, decl }];

          if (decl.speech && decl.speech !== "……") {
            pushMessages({ id: mkId(), type: "character", speaker: decl.speaker, text: decl.speech, emotion: decl.emotion });
          }
          if (decl.action && decl.action !== "跟隨隊伍" && decl.action !== "沉默不動") {
            pushMessages({ id: mkId(), type: "narration", text: `${decl.speaker}：${decl.action}` });
          }
          // 好感跟著回覆一起記，之後裁決失敗也不漏
          applyAffinity(cid, decl.affinityDelta);
        }
      }
      // 上一次試的時候就回過的，這次裁決一樣要帶
      const companionDecls = companionIds.flatMap(cid => roundDeclsRef.current.filter(r => r.id === cid).map(r => r.decl));

      // ── Phase 4: DM resolves all declarations ──
      setLoadingPhase("dm");
      const allDeclarations: Declaration[] = [
        { speaker: playerName, ...splitPlayerAction(actionText) },
        ...companionDecls,
      ];

      const dmCtx = roundContext(prevDialogue);
      logHere();
      const continuation = await resolveRound(dmCtx, allDeclarations, apiConfig);
      if (isStale(epoch)) return;
      finishRound(continuation, allDeclarations, actionText, dmCtx, apiConfig);
      autoSummarize();
    } catch (e) {
      if (isStale(epoch)) return;
      console.warn("[MapView] Event action error:", e);
      pushMessages({ id: mkId(), type: "system", text: `發生錯誤：${e instanceof Error ? e.message : String(e)}` });
      setLastFailedAction(actionText);
    } finally {
      if (epoch === epochRef.current) {
        actionRunningRef.current = false;
        setEventContinueLoading(false);
        setLoadingPhase("");
      }
    }
  }, [characters, pushMessages, userIdentity, roundContext, finishRound, clearPendingRound, applyAffinity, autoSummarize, isStale]);

  // ── Growth roll — called when event ends, for each checked stat ──
  const runGrowthRoll = useCallback((currentSave: GameSave): GameSave => {
    const checked = currentSave.checkedStats || [];
    if (checked.length === 0) return currentSave;

    const newStats = { ...currentSave.playerStats };
    const growthMessages: string[] = [];

    for (const stat of checked) {
      const current = newStats[stat] || 50;
      const roll = Math.floor(Math.random() * 100) + 1;
      if (roll > current) {
        // Growth! +1d10
        const gain = Math.floor(Math.random() * 10) + 1;
        const newVal = Math.min(99, current + gain);
        (newStats as Record<string, number>)[stat] = newVal;
        growthMessages.push(`${STAT_LABELS[stat]} ${current}→${newVal} (+${gain})`);
      }
    }

    if (growthMessages.length > 0) {
      pushMessages({
        id: mkId(), type: "system",
        text: `📈 屬性成長：${growthMessages.join("、")}`,
      });
    } else if (checked.length > 0) {
      pushMessages({
        id: mkId(), type: "system",
        text: `屬性成長 roll 失敗，本次無成長`,
      });
    }

    return { ...currentSave, playerStats: newStats, checkedStats: [] };
  }, [pushMessages]);
  runGrowthRollRef.current = runGrowthRoll;

  // ── Handle event exit — send as player action so DM knows ──
  const handleEventExit = useCallback(async () => {
    const playerName = userIdentity?.name || "你";
    const epoch = epochRef.current;
    pushMessages({ id: mkId(), type: "narration", text: `${playerName}：決定離開，不再繼續目前事件。` });
    setCurrentChoices(null);

    // Let companions react to the exit decision
    try {
      const apiConfigs = loadApiConfigs();
      const bindings = loadBindingConfig();
      const firstCharId = save.agents[0]?.characterId || characters[0]?.id || "";
      const slot = firstCharId ? resolveBinding(bindings, firstCharId, "adventure") : null;
      const apiConfig = (slot?.apiConfigId ? apiConfigs.find(c => c.id === slot.apiConfigId) : null) || apiConfigs.find(c => c.apiKey) || apiConfigs[0];

      if (apiConfig?.apiKey) {
        const companionIds = save.agents.filter(a => a.currentNodeId === save.currentNodeId).map(a => a.characterId);
        if (companionIds.length > 0) {
          setEventContinueLoading(true);
          setLoadingPhase("companions");
          const exitReactionInstruction = "{{user}}剛才決定離開當前事件，不再繼續。請以你的身份回應{{user}}的離開：你會說什麼、有什麼反應、接下來是否跟隨/挽留/沉默旁觀。";
          const decls = await Promise.all(
            companionIds.map(cid => (logHere(), companionDeclare)(
              cid,
              apiConfig,
              streamRef.current,
              save.agents.length > 1 ? userIdentity : undefined,
              save.agents.find(a => a.characterId === cid)?.affinity,
              { instruction: exitReactionInstruction },
            ))
          );
          if (isStale(epoch)) return;
          for (const decl of decls) {
            if (!decl.gone && decl.speech && decl.speech !== "……") {
              pushMessages({ id: mkId(), type: "character", speaker: decl.speaker, text: decl.speech, emotion: decl.emotion });
            }
          }
          setEventContinueLoading(false);
          setLoadingPhase("");
        }
      }
    } catch { /* ignore errors on exit */ }
    if (isStale(epoch)) return;

    // Exit event
    pushMessages({ id: mkId(), type: "system", text: "—— 事件結束 ——" });
    setInEvent(false);
    setActiveEvent(null);
    setActiveEventMeta(null);
    setAccumulatedEvent(null);
    clearPendingRound();
  }, [save, characters, userIdentity, pushMessages, clearPendingRound, isStale]);

  // ── Handle choice click — if statCheck, everyone rolls, then proceed ──
  const handleChoiceClick = useCallback(async (choice: EventChoice) => {
    if (!choice.statCheck) {
      handlePlayerAction(choice.label);
      return;
    }

    const statKey = choice.statCheck.stat;
    const label = STAT_LABELS[statKey] || statKey;
    const rollResults: string[] = [];

    // Helper: run dice overlay for one person
    const rollFor = async (name: string, statValue: number, isPlayer: boolean): Promise<{ roll: number; level: string }> => {
      setDiceOverlay({ name, stat: statKey, statValue, context: choice.label, label, isPlayer });
      setDiceNumber(0);
      setDiceRolling(false);

      if (isPlayer) {
        setDiceWaitingClick(true);
        await new Promise<void>(resolve => {
          diceResolveRef.current = (() => { setDiceWaitingClick(false); resolve(); }) as unknown as (r: { roll: number; level: string }) => void;
        });
      } else {
        await new Promise<void>(resolve => setTimeout(resolve, 800));
      }

      setDiceRolling(true);
      return new Promise<{ roll: number; level: string }>(resolve => {
        const interval = setInterval(() => setDiceNumber(Math.floor(Math.random() * 100) + 1), 80);
        setTimeout(() => {
          clearInterval(interval);
          const r = rollD100(statValue);
          setDiceNumber(r.roll);
          setDiceRolling(false);
          setTimeout(() => { setDiceOverlay(null); setDiceNumber(0); resolve(r); }, 1200);
        }, 1000);
      });
    };

    // Determine who rolls
    const playerName = userIdentity?.name || "你";
    const candidates: { name: string; statValue: number; isPlayer: boolean }[] = [
      { name: playerName, statValue: save.playerStats[statKey] || 50, isPlayer: true },
    ];
    for (const a of save.agents) {
      const ch = characters.find(c => c.id === a.characterId);
      if (ch) candidates.push({ name: ch.name, statValue: a.stats[statKey] || 50, isPlayer: false });
    }

    let chosen: typeof candidates[0];
    const specifiedWho = choice.statCheck!.who;

    if (specifiedWho) {
      // DM specified who rolls
      chosen = candidates.find(c =>
        specifiedWho === "你" ? c.isPlayer : c.name === specifiedWho
      ) || candidates[0];
      const pickerMsg: StreamMessage = { id: mkId(), type: "system", text: `🎲 ${chosen.name} 擲骰` };
      pushMessages(pickerMsg);
    } else if (candidates.length === 1) {
      // Only one person, no need to pick
      chosen = candidates[0];
    } else {
      // Random pick with animated picker
      chosen = candidates[Math.floor(Math.random() * candidates.length)];
      const names = candidates.map(c => c.name);
      await new Promise<void>(resolve => {
        let idx = 0;
        setPickerOverlay({ candidates: names, current: names[0], chosen: chosen.name, settled: false });
        const interval = setInterval(() => {
          idx = (idx + 1) % names.length;
          setPickerOverlay(prev => prev ? { ...prev, current: names[idx] } : null);
        }, 120);
        setTimeout(() => {
          clearInterval(interval);
          setPickerOverlay(prev => prev ? { ...prev, current: chosen.name, settled: true } : null);
          const rpMsg: StreamMessage = { id: mkId(), type: "system", text: `🎲 本輪由 ${chosen.name} 擲骰` };
          pushMessages(rpMsg);
          setTimeout(() => { setPickerOverlay(null); resolve(); }, 1000);
        }, 1200);
      });
    }

    // Roll
    const result = await rollFor(chosen.name, chosen.statValue, chosen.isPlayer);
    const success = result.level !== "fail" && result.level !== "fumble";
    const levelLabel = result.level === "crit" ? "大成功！" : result.level === "hard" ? "困難成功" : result.level === "success" ? "成功" : result.level === "fumble" ? "大失敗！" : "失敗";
    const rollMsg: StreamMessage = { id: mkId(), type: "roll", speaker: `${chosen.name} · ${choice.label}（${label} ${chosen.statValue}）`, text: `D100 = ${result.roll} → ${levelLabel}`, emotion: success ? "success" : "fail" };
    pushMessages(rollMsg);
    // 玩家檢定成功的屬性，事件結束時擲成長
    if (chosen.isPlayer && success) {
      const latest = saveRef.current;
      persistSave({ ...latest, checkedStats: [...new Set([...(latest.checkedStats || []), statKey])] });
    }
    rollResults.push(`${chosen.name}擲骰：D100=${result.roll}（${label}${chosen.statValue}）→${levelLabel}`);

    // Proceed — skip display since roll messages already shown
    handlePlayerAction(choice.label, true);
  }, [handlePlayerAction, save, characters, userIdentity, pushMessages, persistSave]);

  // ── Handle free text input ──
  const handleFreeInput = useCallback(() => {
    if ((!freeText.trim() && !freeAction.trim()) || eventContinueLoading || eventLoading || openingRef.current || freeReplyRef.current) return;
    const speech = freeText.trim();
    const action = freeAction.trim();
    setFreeText("");
    setFreeAction("");
    const combined = joinPlayerAction(speech, action);
    if (inEvent) {
      handlePlayerAction(combined);
    } else {
      triggerEvent("talk", combined);
    }
  }, [freeText, freeAction, eventContinueLoading, eventLoading, inEvent, handlePlayerAction, triggerEvent]);

  const submitFreeInput = useCallback(() => {
    if (freeMode) {
      // Free mode: just push player message to stream, don't trigger DM
      const speech = freeText.trim();
      const action = freeAction.trim();
      if (!speech && !action) return;
      const playerName = userIdentity?.name || "你";
      if (speech) pushMessages({ id: mkId(), type: "player", speaker: playerName, text: speech });
      if (action) pushMessages({ id: mkId(), type: "narration", text: `${playerName}：${action}` });
      setFreeText("");
      setFreeAction("");
    } else {
      handleFreeInput();
    }
  }, [freeMode, freeText, freeAction, userIdentity, pushMessages, handleFreeInput]);

  const handleToggleFreeMode = useCallback(() => {
    if (freeMode) {
      setFreeMode(false);
      pushMessages({ id: mkId(), type: "system", text: "—— 自由交流結束 ——" });
    } else {
      setFreeMode(true);
      pushMessages({ id: mkId(), type: "system", text: FREE_MODE_STARTED_TEXT });
    }
    setShowEventActionDrawer(false);
  }, [freeMode, pushMessages]);

  // ── Free mode: send message to a specific companion ──
  const handleFreeModeChat = useCallback(async (characterId: string) => {
    if (freeReplyRef.current || actionRunningRef.current) return;
    freeReplyRef.current = true;
    const epoch = epochRef.current;

    setFreeModeReplying(true);
    try {
      const apiConfigs = loadApiConfigs();
      const bindings = loadBindingConfig();
      const slot = resolveBinding(bindings, characterId, "adventure");
      const apiConfig = (slot?.apiConfigId ? apiConfigs.find(c => c.id === slot.apiConfigId) : null) || apiConfigs.find(c => c.apiKey) || apiConfigs[0];
      if (!apiConfig?.apiKey) throw new Error(NO_API_MESSAGE);

      logHere();
      const decl = await companionDeclare(characterId, apiConfig, streamRef.current, save.agents.length > 1 ? userIdentity : undefined, save.agents.find(a => a.characterId === characterId)?.affinity);

      if (isStale(epoch)) return;
      if (decl.failed || decl.gone) throw new Error(decl.failReason || "請再試一次");
      if (decl.speech && decl.speech !== "……") {
        pushMessages({ id: mkId(), type: "character", speaker: decl.speaker, text: decl.speech, emotion: decl.emotion });
      }
      if (decl.action && decl.action !== "跟隨隊伍" && decl.action !== "沉默不動") {
        pushMessages({ id: mkId(), type: "narration", text: `${decl.speaker}：${decl.action}` });
      }
      applyAffinity(characterId, decl.affinityDelta);
    } catch (e) {
      if (isStale(epoch)) return;
      pushMessages({ id: mkId(), type: "system", text: `回覆失敗：${e instanceof Error ? e.message : String(e)}` });
    } finally {
      if (epoch === epochRef.current) {
        freeReplyRef.current = false;
        setFreeModeReplying(false);
      }
    }
  }, [save, userIdentity, pushMessages, applyAffinity, isStale]);

  // ── Direct DM resolve (skip companion LLM, use free-mode chat as declarations) ──
  const handleDirectResolve = useCallback(async () => {
    // 同伴還在回的時候裁決，那句話會漏掉
    if (!inEvent || eventContinueLoading || actionRunningRef.current || freeReplyRef.current) return;
    actionRunningRef.current = true;
    const epoch = epochRef.current;
    setEventContinueLoading(true);
    setFreeMode(false);
    // 上次裁決沒成再按一次：沿用那一輪，失敗那行收掉，不再多一行「裁決中」
    if (isResolveFailure(streamRef.current[streamRef.current.length - 1])) {
      streamRef.current = streamRef.current.slice(0, -1);
      setStreamMessages(prev => isResolveFailure(prev[prev.length - 1]) ? prev.slice(0, -1) : prev);
    } else pushMessages({ id: mkId(), type: "system", text: "—— DM 裁決中 ——" });

    try {
      const apiConfigs = loadApiConfigs();
      const bindings = loadBindingConfig();
      const dmSlot = save.agents.length === 1
        ? resolveBinding(bindings, save.agents[0].characterId, "adventure")
        : resolveBinding(bindings, undefined, "adventure");
      const apiConfig = (dmSlot?.apiConfigId ? apiConfigs.find(c => c.id === dmSlot.apiConfigId) : null) || apiConfigs.find(c => c.apiKey) || apiConfigs[0];
      if (!apiConfig?.apiKey) throw new Error(NO_API_MESSAGE);

      const playerName = userIdentity?.name || "你";

      const recentStream = streamRef.current;
      const allDeclarations = freeModeDeclarations(recentStream, playerName, save.agents.filter(a => a.currentNodeId === save.currentNodeId).map(a => charName(a.characterId)));

      // Build DM context
      const prevDialogue = recentStream
        .filter(m => m.type !== "system")
        .map(m => m.speaker ? `${m.speaker}: ${m.text}` : m.text)
        .join("\n");

      const dmCtx = roundContext(prevDialogue);
      setLoadingPhase("dm");
      logHere();
      const continuation = await resolveRound(dmCtx, allDeclarations, apiConfig);
      if (isStale(epoch)) return;
      finishRound(continuation, allDeclarations, joinPlayerAction(allDeclarations[0].speech, allDeclarations[0].action), dmCtx, apiConfig);
      autoSummarize();
    } catch (e) {
      if (isStale(epoch)) return;
      // 留在自由交流，原本那些話還在，可以再按一次裁決
      setFreeMode(true);
      pushMessages({ id: mkId(), type: "system", text: `${RESOLVE_FAILED}${explainRequestFailure(e)}` });
    } finally {
      if (epoch === epochRef.current) {
        actionRunningRef.current = false;
        setEventContinueLoading(false);
        setLoadingPhase("");
      }
    }
  }, [inEvent, eventContinueLoading, save, charName, userIdentity, pushMessages, roundContext, finishRound, autoSummarize, isStale]);

  // ── Handle interaction button click ──
  const handleInteraction = useCallback((ia: NodeInteraction) => {
    if (ia.type === "rest") {
      handleRest();
      return;
    }
    if (ia.type === "quest") {
      const stage = skeleton.mainQuest.stages[save.mainQuestStage];
      if (stage) triggerEvent("main_quest", `${skeleton.mainQuest.title}：${stage.brief}`);
      return;
    }
    if (ia.type === "sidequest") {
      const sq = skeleton.sideQuests.find(s => s.id === ia.questId);
      if (sq) triggerEvent("side_quest", `${sq.title}：${sq.synopsis}`, { questId: sq.id });
      return;
    }
    if (ia.type === "talk") {
      const npc = npcsAt(save.currentNodeId).find(n => ia.label === `和${n.name}交談`);
      if (npc) triggerEvent("talk", `和${npc.name}交談`, { npcName: npc.name, npcPersonality: npc.personality });
      return;
    }
    if (ia.type === "search") {
      triggerEvent("search", `在${currentNode?.name}搜尋周圍`);
      return;
    }
  }, [save, skeleton, currentNode, handleRest, triggerEvent, npcsAt]);

  // Handle save

  // ── Archive adventure ──
  const handleArchive = useCallback(() => {
    const summaryApi = resolveAuxiliaryApiConfig("memorySummaryApiConfigId") || loadApiConfigs().find(c => c.apiKey);
    if (summaryApi?.apiKey && hasUnsummarizedJournal(save)) {
      generateAdventureSummary(save, skeleton.world.name, summaryApi).catch(() => undefined);
    }
    persistSave({ ...save, timestamp: new Date().toISOString() });
    // 還在寫的話這個畫面會先留著，回來時不要停在「暫離」視窗
    setShowArchiveConfirm(false);
    onBack();
  }, [save, skeleton, onBack]);

  const encounterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelEncounter = useCallback(() => {
    if (encounterTimerRef.current === null) return;
    clearTimeout(encounterTimerRef.current);
    encounterTimerRef.current = null;
    openingRef.current = false;
  }, []);
  React.useEffect(() => cancelEncounter, [cancelEncounter]);

  // Trigger encounters after user moves
  const handleMoveWithAgents = useCallback((targetNodeId: string) => {
    if (inEvent || eventLoading || openingRef.current || save.completed) return;
    handleMove(targetNodeId);

    if (shouldTriggerEncounter(true)) {
      const node = nodeMap.get(targetNodeId);
      const regionIdx = node?.regionIdx ?? 0;
      const geography = skeleton.mapInput.regions[regionIdx]?.geography;
      const encounter = pickEncounter(skeleton.encounterPool, save.usedEncounterIds, geography, node?.name);
      if (encounter) {
        openingRef.current = true;
        encounterTimerRef.current = setTimeout(() => {
          encounterTimerRef.current = null;
          openingRef.current = false;
          triggerEventRef.current("encounter", encounter.brief, { encounterId: encounter.id });
        }, 300);
      }
    }
  }, [handleMove, save, nodeMap, skeleton, inEvent, eventLoading]);

  // ── 回到存檔點 ──
  const restoreCheckpoint = (afterDeath: boolean): boolean => {
    let cp: GameSave;
    try {
      cp = JSON.parse(save.checkpoint!) as GameSave;
    } catch {
      pushMessages({ id: mkId(), type: "system", text: "存檔點損壞" });
      return false;
    }
    // 還在路上的結果都作廢
    epochRef.current++;
    cancelEncounter();
    actionRunningRef.current = false;
    freeReplyRef.current = false;
    openingRef.current = false;
    setEventLoading(false);
    setEventContinueLoading(false);
    setFreeModeReplying(false);
    setEndingLoading(false);
    setEndingData(null);
    setLoadingPhase("");

    const pending = cp.pendingEvent as PendingExtra | undefined;
    const stream = afterDeath
      ? [...(cp.streamLog || []), { id: mkId(), type: "system" as const, text: "—— 回到存檔點 ——" }]
      : cp.streamLog || [];
    streamRef.current = stream;
    setStreamMessages(stream);
    inEventRef.current = pending?.inEvent || false;
    setInEvent(inEventRef.current);
    currentChoicesRef.current = pending?.choices || null;
    setCurrentChoices(currentChoicesRef.current);
    eventContextRef.current = pending?.eventContext || "";
    setEventContext(eventContextRef.current);
    activeEventMetaRef.current = pending?.eventMeta || null;
    setActiveEventMeta(activeEventMetaRef.current);
    setActiveEvent(null);
    setAccumulatedEvent(null);
    lastFailedActionRef.current = pending?.lastAction || null;
    setLastFailedAction(lastFailedActionRef.current);
    roundActionRef.current = lastFailedActionRef.current;
    roundDeclsRef.current = pending?.roundDecls || [];
    completedCompanionsRef.current = pending?.completedCompanions || [];
    setCompletedCompanions(completedCompanionsRef.current);
    setFailedEvent(pending?.failedEvent || null);
    // Clear transient UI state
    setFreeMode(false);
    setWorldEvents([]);
    setFreeText("");
    setFreeAction("");

    // Save directly (bypass persistSave which would inject current refs)
    const restored: GameSave = { ...cp, ...(afterDeath ? { streamLog: stream.slice(-200) } : {}), checkpoint: save.checkpoint };
    saveRef.current = restored;
    saveGame(restored);
    onSaveUpdate(restored);
    return true;
  };

  // ── Current interactions ──
  const currentInteractions = useMemo(() => getInteractions(save.currentNodeId), [getInteractions, save.currentNodeId]);
  const canToggleFreeMode = !save.completed && save.agents.length > 0;
  const canExitCurrentEvent = !eventLoading && !eventContinueLoading && inEvent && !freeMode;
  const showEventActionHandle = canToggleFreeMode || canExitCurrentEvent;

  const mapPeople = useMemo(() => [
    { nodeId: save.currentNodeId, name: userIdentity?.name || "我", avatar: userIdentity?.avatarUrl || undefined },
    ...save.agents.map(a => ({ nodeId: a.currentNodeId, name: charName(a.characterId), avatar: characters.find(c => c.id === a.characterId)?.avatar || undefined })),
  ], [save.currentNodeId, save.agents, userIdentity, charName, characters]);
  const lastMessage = streamMessages[streamMessages.length - 1];
  const lastSystemNote = lastMessage?.type === "system" && /總結|API/.test(lastMessage.text) ? lastMessage.text : null;

  // ══════════════════════════════════════════════
  // ██ RENDER
  // ══════════════════════════════════════════════

  return (
    <div className="adventure-shell adv-page" data-adventure-theme={String(worldTheme.colorScheme || 0)}>
      <ArtBackdrop src="/art/map/wood.webp" tone="#1d1815" />
      <div className="motion-fog" aria-hidden="true" />
      {/* ═══ Top Bar ═══ */}
      <header className="page-header" data-ui="header">
        <div className="page-header-safe-area" />
        <div className="page-header-content">
          <button className="page-back-btn" type="button" aria-label="返回" onClick={() => setShowArchiveConfirm(true)}>
            <ChevronLeft size={24} strokeWidth={1.3} />
          </button>
          <div className="adv-where">
            <span className="page-title">{skeleton.world.name}</span>
            <small>{formatGameTime(save.gameDay, save.gameTime)} · {currentNode?.name} · HP {save.hp}/{save.maxHp}</small>
          </div>
          <div className="page-header-right">
            <button type="button" className="adv-icon" aria-label="開啟冒險工具欄" onClick={() => { setShowEventActionDrawer(false); setShowToolPanel(true); }}>
              <MapIcon size={21} strokeWidth={1.3} />
            </button>
            <button type="button" className="adv-icon" aria-label="更多冒險操作" aria-expanded={showTopActionMenu}
              onClick={() => {
                const next = !showTopActionMenu;
                setShowTopActionMenu(next);
                if (next) setShowThemePanel(false);
              }}>
              <MoreHorizontal size={23} strokeWidth={1.3} />
            </button>
          </div>
        </div>
      </header>

      {showTopActionMenu && (
        <>
          <div className="adv-clear" onClick={() => setShowTopActionMenu(false)} />
          <div className="adv-menu" role="menu">
            <button type="button" role="menuitem" onClick={() => { setShowTopActionMenu(false); setShowThemePanel(true); }}>
              <Palette size={18} strokeWidth={1.3} />主題設定
            </button>
            <button type="button" role="menuitem" onClick={() => { setShowTopActionMenu(false); setShowSaveConfirm(true); }}>
              <Save size={18} strokeWidth={1.3} />存檔管理
            </button>
            <button type="button" role="menuitem" onClick={() => { setShowTopActionMenu(false); setShowJournal(!showJournal); }}>
              <BookOpen size={18} strokeWidth={1.3} />冒險日誌
            </button>
            <button type="button" role="menuitem" onClick={() => { setShowTopActionMenu(false); setShowDebug(!showDebug); }}>
              <Bug size={18} strokeWidth={1.3} />除錯記錄
            </button>
          </div>
        </>
      )}

      {/* World events collapsible */}
      {worldEvents.length > 0 && (
        <div className="adv-news">
          <button type="button" aria-expanded={showWorldEvents} onClick={() => setShowWorldEvents(!showWorldEvents)}>
            世界動態<ChevronDown aria-hidden="true" size={16} strokeWidth={1.3} />
          </button>
          {showWorldEvents && <ul>{worldEvents.map((evt, i) => <li key={i}>{evt}</li>)}</ul>}
        </div>
      )}

      {/* ═══ 故事紙：上緣是附近的地圖，下面是文字 ═══ */}
      <div className="adv-sheet adv-story">
        <button type="button" className="adv-strip" aria-label="打開地圖" onClick={() => { setShowEventActionDrawer(false); setToolTab("map"); setShowToolPanel(true); }}>
          <MapStrip world={world} currentNodeId={save.currentNodeId} goalId={goalOf(world, save)} visited={save.visitedNodes} discovered={save.discoveredNodes} people={mapPeople.slice(0, 1)} label={`${currentNode?.name ?? ""}附近的地圖`} />
        </button>
        <MapTextStream
          messages={streamMessages}
          avatarMap={avatarMap}
          fontFamily={customFontFamily}
          fontScale={worldTheme.fontScale}
          lineHeightScale={worldTheme.lineHeightScale}
          bilingualTranslationEnabled={bilingualTranslationEnabled}
          defaultTranslationExpanded={defaultTranslationExpanded}
          loading={eventLoading || eventContinueLoading}
          loadingText={eventLoading ? "DM 正在書寫命運..." : loadingPhase === "companions" ? "同伴思考中..." : loadingPhase === "dm" ? "DM 裁決中..." : undefined}
        />
      </div>

      {/* ═══ Bottom Action Bar ═══ */}
      {save.completed ? (
        <div className="adv-bar" data-done="true">
          <p>{endingLoading ? "正在寫結局" : "冒險已完結"}</p>
          {endingMissing && <button type="button" className="adv-pill" onClick={handleRetryEnding}>再寫一次結局</button>}
        </div>
      ) : (
        <div className="adv-bar">
          {/* 狀態與事件操作 */}
          {(showEventActionHandle || freeMode || inEvent) && (
            <div className="adv-state">
              <span data-free={freeMode}>
                {eventLoading || eventContinueLoading ? "" : freeMode ? "自由交流中，先傳送，再點同伴頭像請對方回覆" : inEvent ? "事件進行中" : ""}
              </span>
              {/* Direct resolve button (free mode + in event) */}
              {save.agents.length > 0 && freeMode && inEvent && (
                <button type="button" onClick={handleDirectResolve} disabled={freeModeReplying}>裁決</button>
              )}
              {showEventActionHandle && (
                <button type="button" aria-label="開啟事件操作" aria-expanded={showEventActionDrawer} onClick={() => setShowEventActionDrawer(prev => !prev)}>
                  事件操作<ChevronDown aria-hidden="true" size={15} strokeWidth={1.3} />
                </button>
              )}
            </div>
          )}

          {/* Retry button after API error (shows above choices) */}
          {inEvent && !freeMode && lastFailedAction && currentChoices && currentChoices.length > 0 && !eventContinueLoading && (
            <button type="button" className="adv-retry" onClick={() => {
              const action = lastFailedAction;
              setLastFailedAction(null);
              handlePlayerAction(action, true);
            }}>
              <RotateCcw aria-hidden="true" size={16} strokeWidth={1.3} />重新生成（原操作）
            </button>
          )}
          {/* 裁決沒成：照同一輪的討論再要一次（沒成時人還留在自由交流） */}
          {inEvent && !eventLoading && !eventContinueLoading && !freeModeReplying && isResolveFailure(lastMessage) && (
            <button type="button" className="adv-retry" onClick={handleDirectResolve}>
              <RotateCcw aria-hidden="true" size={16} strokeWidth={1.3} />重新生成
            </button>
          )}
          {/* Event choices (only during event with choices) */}
          {inEvent && !freeMode && currentChoices && currentChoices.length > 0 && (
            <div className="adv-choices">
              {currentChoices.map((choice, i) => {
                const missingItem = choice.requires && !save.director.keyItems.includes(choice.requires);
                return (
                  <button key={i} type="button" data-missing={!!missingItem}
                    onClick={() => {
                      if (missingItem) {
                        pushMessages({ id: mkId(), type: "system", text: `缺少物品「${choice.requires}」，無法執行該行動` });
                        return;
                      }
                      handleChoiceClick(choice);
                    }}
                    disabled={eventContinueLoading || freeModeReplying}>
                    <span>{choice.label}</span>
                    {(choice.statCheck || choice.requires) && (
                      <small>
                        {choice.statCheck && <i><Dices aria-hidden="true" size={13} strokeWidth={1.3} />{STAT_LABELS[choice.statCheck.stat] || choice.statCheck.stat}{choice.statCheck.who ? ` · ${choice.statCheck.who}` : ""}</i>}
                        {choice.requires && <i data-lack={!!missingItem}>{missingItem ? <Lock aria-hidden="true" size={12} strokeWidth={1.3} /> : <Check aria-hidden="true" size={13} strokeWidth={1.8} />}{choice.requires}</i>}
                      </small>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Exploration buttons (only when NOT in event and NOT free mode) */}
          {!inEvent && !freeMode && currentInteractions.length > 0 && (
            <div className="adv-acts">
              {currentInteractions.map((ia, i) => {
                const Icon = INTERACTION_ICONS[ia.type];
                return (
                  <button key={i} type="button" disabled={!ia.available || eventLoading} onClick={() => handleInteraction(ia)}>
                    <Icon aria-hidden="true" size={16} strokeWidth={1.3} />{ia.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Retry button on failure */}
          {lastFailedEvent && !eventLoading && !inEvent && (
            <button type="button" className="adv-retry" onClick={() => {
              const { type, brief, meta } = lastFailedEvent;
              setFailedEvent(null);
              triggerEvent(type as "main_quest" | "side_quest" | "encounter" | "search" | "talk", brief, meta);
            }}>
              <RotateCcw aria-hidden="true" size={16} strokeWidth={1.3} />重新生成
            </button>
          )}

          {/* Stuck state recovery: in event, not loading, no choices */}
          {inEvent && !eventLoading && !eventContinueLoading
            && (!currentChoices || currentChoices.length === 0) && (
              lastFailedAction && eventContext ? (
                <button type="button" className="adv-retry" onClick={() => {
                  const action = lastFailedAction;
                  setLastFailedAction(null);
                  handlePlayerAction(action, true);
                }}>
                  <RotateCcw aria-hidden="true" size={16} strokeWidth={1.3} />繼續生成
                </button>
              ) : (
                <button type="button" className="adv-retry" onClick={() => {
                  pushMessages({ id: mkId(), type: "system", text: "—— 連線中斷，已恢復探索 ——" });
                  setInEvent(false);
                  setCurrentChoices(null);
                  setActiveEvent(null);
                  setActiveEventMeta(null);
                  setAccumulatedEvent(null);
                  setLastFailedAction(null);
                }}>
                  生成中斷了，點選恢復探索
                </button>
              )
            )}

          {/* Free mode: companion avatar row */}
          {freeMode && !eventLoading && !eventContinueLoading && (
            <div className="adv-crew">
              {save.agents.map(a => {
                const ch = characters.find(c => c.id === a.characterId);
                if (!ch || a.currentNodeId !== save.currentNodeId) return null;
                return (
                  <button key={a.characterId} type="button" onClick={() => handleFreeModeChat(a.characterId)} disabled={freeModeReplying}>
                    <span className="adv-face" style={ch.avatar ? { backgroundImage: `url(${ch.avatar})` } : undefined}>{ch.avatar ? null : ch.name.slice(0, 1)}</span>
                    <small>{ch.name}</small>
                  </button>
                );
              })}
              {freeModeReplying && <small role="status">思考中...</small>}
            </div>
          )}

          {/* ── Input area (hidden during loading) ── */}
          {!eventLoading && !eventContinueLoading && <div className="adv-write" {...steadyTap}>
            <div>
              {/* Speech input */}
              <input
                ref={inputRef}
                value={freeText}
                onChange={e => setFreeText(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && !freeMode && !e.nativeEvent.isComposing) handleFreeInput();
                }}
                placeholder="說..."
                aria-label="說"
                disabled={eventContinueLoading || eventLoading || freeModeReplying}
              />
              {/* Action input */}
              <input
                value={freeAction}
                onChange={e => setFreeAction(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && !freeMode && !e.nativeEvent.isComposing) handleFreeInput();
                }}
                placeholder="做..."
                aria-label="做"
                disabled={eventContinueLoading || eventLoading || freeModeReplying}
              />
            </div>
            <button
              type="button"
              aria-label="傳送行動"
              onClick={submitFreeInput}
              disabled={(!freeText.trim() && !freeAction.trim()) || eventContinueLoading || eventLoading || freeModeReplying}
            >
              <Send size={19} strokeWidth={1.3} />
            </button>
          </div>}
        </div>
      )}

      {/* ═══ Overlays ═══ */}

      {/* Picker Overlay — who rolls this round */}
      {pickerOverlay && (
        <div className="adv-scrim">
          <div className="adv-paper adv-roll">
            <div style={{ fontSize: "calc(12px*var(--app-text-scale,1))", color: "var(--c-adv-text-muted)", letterSpacing: "0.2em" }}>
              誰來擲骰子？
            </div>
            <div style={{
              fontSize: "calc(26px*var(--app-text-scale,1))", fontWeight: 400, color: pickerOverlay.settled ? "var(--c-adv-accent)" : "var(--c-adv-text)",
              letterSpacing: "0.1em",
              transition: pickerOverlay.settled ? "color 0.3s, transform 0.3s" : "none",
              transform: pickerOverlay.settled ? "scale(1.2)" : "scale(1)",
            }}>
              {pickerOverlay.current}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {pickerOverlay.candidates.map(name => (
                <div key={name} style={{
                  width: 8, height: 8, borderRadius: "50%",
                  background: name === pickerOverlay.current
                    ? (pickerOverlay.settled ? "var(--c-adv-accent)" : "var(--c-adv-text-dim)")
                    : "var(--c-adv-text-muted)",
                  transition: "background 0.1s",
                }} />
              ))}
            </div>
            {pickerOverlay.settled && (
              <div style={{ fontSize: "calc(12px*var(--app-text-scale,1))", color: "var(--c-adv-accent)", letterSpacing: "0.15em" }}>
                就是你了！
              </div>
            )}
          </div>
        </div>
      )}

      {/* Unified Dice Roll Overlay — 3D Cube (player manual / character auto) */}
      {diceOverlay && (
        <div className="adv-scrim">
          <div className="adv-paper adv-roll">
            <style>{`
              .dice-scene { perspective: 600px; width: 72px; height: 72px; }
              .dice-cube { width: 100%; height: 100%; position: relative; transform-style: preserve-3d; transform: rotateX(-20deg) rotateY(30deg); transition: transform 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.275); }
              .dice-cube.rolling { animation: dice-toss 1.4s linear forwards; }
              .dice-cube.landed { animation: none; transform: rotateX(15deg) rotateY(15deg); }
              /* 落定：碰到桌面壓一下再站穩，影子跟著收緊 */
              .dice-scene[data-landed="true"] { animation: dice-settle 0.5s cubic-bezier(0.3, 0, 0.3, 1); transform-origin: 50% 100%; }
              @keyframes dice-settle { 0% { transform: scale(1.06, 0.92); } 38% { transform: scale(0.98, 1.04) translateY(-5px); } 70% { transform: scale(1.015, 0.985); } 100% { transform: none; } }
              .dice-shade { width: 74px; height: 12px; margin: 10px auto 0; border-radius: 50%; background: radial-gradient(rgb(40 26 14 / 46%), transparent 70%); }
              .dice-shade[data-rolling="true"] { animation: dice-shade 1.4s linear both; }
              @keyframes dice-shade { 0%, 65%, 100% { opacity: 1; transform: none; } 35% { opacity: 0.3; transform: scale(1.5); } 85% { opacity: 0.75; transform: scale(1.12); } }
              @media (prefers-reduced-motion: reduce) { .dice-scene, .dice-cube, .dice-shade { animation: none !important; } }
              [data-ui-motion="off"] :is(.dice-scene, .dice-cube, .dice-shade) { animation: none !important; }
              .dice-face { position: absolute; width: 72px; height: 72px; display: flex; align-items: center; justify-content: center; border-radius: 12px; background: var(--adv-dice); border: 1px solid var(--c-adv-accent-dim); font-size: calc(24px*var(--app-text-scale,1)); font-weight: 400; font-family: var(--float-art-serif-large, Georgia), serif; color: var(--c-adv-accent); backface-visibility: hidden; }
              .dice-face::before { content: ''; position: absolute; inset: 2px; border-radius: 10px; border: 1px solid var(--c-adv-accent-dim); pointer-events: none; }
              .dice-face.front  { transform: translateZ(36px); }
              .dice-face.back   { transform: rotateY(180deg) translateZ(36px); }
              .dice-face.right  { transform: rotateY(90deg) translateZ(36px); }
              .dice-face.left   { transform: rotateY(-90deg) translateZ(36px); }
              .dice-face.top    { transform: rotateX(90deg) translateZ(36px); }
              .dice-face.bottom { transform: rotateX(-90deg) translateZ(36px); }
              @keyframes dice-toss {
                0%   { transform: translateY(0) scale(1) rotateX(0deg) rotateY(0deg); }
                35%  { transform: translateY(-130px) scale(1.15) rotateX(360deg) rotateY(120deg); }
                65%  { transform: translateY(10px) scale(0.9) rotateX(720deg) rotateY(240deg); }
                85%  { transform: translateY(-20px) scale(1.05) rotateX(940deg) rotateY(320deg); }
                100% { transform: translateY(0) scale(1) rotateX(1095deg) rotateY(375deg); }
              }
              @keyframes result-pop { 0% { transform: scale(0.8) translateY(15px); opacity: 0; } 50% { transform: scale(1.1) translateY(-5px); } 100% { transform: scale(1) translateY(0); opacity: 1; } }
              @keyframes text-glow { 0%, 100% { opacity: 0.85; } 50% { opacity: 1; } }
              .roll-btn { min-height: 46px; padding: 8px 40px; border-radius: 100px; background: var(--adv-moss); border: 1px solid var(--adv-moss-line); color: var(--adv-roll-fg, var(--c-adv-text)); font-size: calc(15px*var(--app-text-scale,1)); font-weight: 400; letter-spacing: 0.2em; cursor: pointer; font-family: inherit; transition: all 0.2s; position: relative; overflow: hidden; width: 100%; box-sizing: border-box; }
              .roll-btn:hover { transform: translateY(-2px); opacity: 0.9; }
              .roll-btn:active { transform: translateY(1px); opacity: 0.8; }
            `}</style>

            {/* Who is rolling */}
            <div style={{ fontSize: "calc(13px*var(--app-text-scale,1))", color: "var(--c-adv-text-dim)", letterSpacing: "0.15em" }}>
              {diceOverlay.name}
            </div>

            {/* Stat info */}
            <div style={{
              fontSize: "calc(12px*var(--app-text-scale,1))", color: "var(--c-adv-text-dim)", letterSpacing: "0.15em",
              background: "var(--c-adv-input-bg)", padding: "6px 16px", borderRadius: 20,
              border: "1px solid var(--c-adv-input-border)",
            }}>
              <span style={{ color: "var(--c-adv-accent)" }}>{diceOverlay.label}</span> 判定 · 屬性 <span style={{ color: "var(--c-adv-accent)" }}>{diceOverlay.statValue}</span>
            </div>

            {/* 3D Dice Cube */}
            {(diceRolling || diceNumber > 0) && (
              <div style={{ position: "relative", margin: "8px 0" }}>
                <div className="dice-scene" data-landed={!diceRolling && diceNumber > 0}>
                  <div className={`dice-cube ${diceRolling ? "rolling" : diceNumber ? "landed" : ""}`}>
                    {["front", "back", "right", "left", "top", "bottom"].map(face => (
                      <div key={face} className={`dice-face ${face}`}>
                        {diceNumber || "?"}
                      </div>
                    ))}
                  </div>
                </div>
                <div className="dice-shade" data-rolling={diceRolling} />
              </div>
            )}

            {/* Big result number after landing */}
            {!diceRolling && diceNumber > 0 ? (
              <div style={{
                fontSize: "calc(48px*var(--app-text-scale,1))", fontWeight: 400, lineHeight: 1.1, fontFamily: "var(--float-art-serif-large, Georgia), serif",
                color: "var(--c-adv-accent)", letterSpacing: "-1px",
                animation: "result-pop 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards, text-glow 2.5s ease-in-out infinite alternate",
              }}>
                {diceNumber}
              </div>
            ) : !diceRolling && diceNumber === 0 ? (
              <div style={{ fontSize: "calc(12px*var(--app-text-scale,1))", color: "var(--c-adv-text-muted)", letterSpacing: "0.25em" }}>
                D100
              </div>
            ) : null}

            {/* Controls */}
            <div style={{ width: "100%", marginTop: 4 }}>
              {/* Player: manual roll button */}
              {diceOverlay.isPlayer && diceWaitingClick && (
                <button className="roll-btn" onClick={() => { if (diceResolveRef.current) diceResolveRef.current({ roll: 0, level: "" }); }}>
                  擲骰子
                </button>
              )}

              {/* Character: auto-roll indicator */}
              {!diceOverlay.isPlayer && !diceRolling && diceNumber === 0 && (
                <div style={{
                  fontSize: "calc(12px*var(--app-text-scale,1))", color: "var(--c-adv-accent)",
                  letterSpacing: "0.1em", textAlign: "center", padding: "10px 0",
                }}>
                  {diceOverlay.name} 投擲中...
                </div>
              )}

              {/* Rolling status */}
              {diceRolling && (
                <div style={{
                  fontSize: "calc(12px*var(--app-text-scale,1))", color: "var(--c-adv-text-dim)", letterSpacing: "0.15em",
                  padding: "10px 0", textAlign: "center",
                  background: "var(--c-adv-input-bg)", borderRadius: 100,
                  border: "1px solid var(--c-adv-input-border)", width: "100%",
                }}>
                  命運判定中...
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ═══ Theme Panel ═══ */}
      {showThemePanel && (<>
        {/* Backdrop to close on outside click */}
        <div className="adv-clear" onClick={() => setShowThemePanel(false)} />
        <div className="adv-paper adv-form adv-look" role="dialog" aria-label="主題設定">
          <h3>主題設定</h3>
          <div className="adv-field">
            <span>配色</span>
            <div className="adv-tags">
              {ADVENTURE_THEMES.map((s, i) => (
                <button key={i} type="button" aria-pressed={(worldTheme.colorScheme ?? 0) === i}
                  onClick={() => updateTheme({ colorScheme: i })}>
                  <i style={{ background: s.preview }} />{s.name}
                </button>
              ))}
            </div>
          </div>

          <div className="adv-field">
            <span>字型{worldTheme.customFontName && <b>{worldTheme.customFontName}</b>}</span>
            <div className="adv-tags">
              <label>
                上傳字型
                <input type="file" accept=".ttf,.otf,.woff,.woff2" hidden onChange={e => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const pick = ++fontPickRef.current;
                  const reader = new FileReader();
                  reader.onload = () => { if (pick === fontPickRef.current) updateTheme({ customFont: reader.result as string, customFontName: file.name }); };
                  reader.readAsDataURL(file);
                }} />
              </label>
              {worldTheme.customFont && (
                <button type="button" onClick={() => { fontPickRef.current++; updateTheme({ customFont: undefined, customFontName: undefined }); }}>清除</button>
              )}
            </div>
          </div>

          <div className="adv-field">
            <span>文字大小<b>{Math.round((worldTheme.fontScale || 1) * 100)}%</b></span>
            <input type="range" className="adv-slider" aria-label="文字大小" min="0.7" max="1.5" step="any" value={worldTheme.fontScale || 1}
              onChange={e => updateTheme({ fontScale: parseFloat(e.target.value) })} />
          </div>
          <div className="adv-field">
            <span>行間距<b>{Math.round((worldTheme.lineHeightScale || 1) * 100)}%</b></span>
            <input type="range" className="adv-slider" aria-label="行間距" min="0.8" max="2.0" step="any" value={worldTheme.lineHeightScale || 1}
              onChange={e => updateTheme({ lineHeightScale: parseFloat(e.target.value) })} />
          </div>
        </div>
      </>)}

      {/* ═══ 事件操作 ═══ */}
      {!showToolPanel && showEventActionDrawer && showEventActionHandle && (
        <div className="adv-scrim" data-at="bottom" onClick={() => setShowEventActionDrawer(false)}>
          <div className="adv-paper" role="dialog" aria-label="事件操作" onClick={e => e.stopPropagation()}>
            {canToggleFreeMode && (
              <button type="button" className="adv-option" onClick={handleToggleFreeMode}>
                <MessageCircle aria-hidden="true" size={20} strokeWidth={1.3} />
                <span>{freeMode ? "結束自由交流" : "自由交流"}
                  <small>{freeMode ? "回到正常事件行動與 DM 裁決流程。" : "先和同伴對話，暫不推進 DM 裁決。"}</small></span>
              </button>
            )}
            {canExitCurrentEvent && (
              <button type="button" className="adv-option" data-tone="danger" onClick={() => {
                setShowEventActionDrawer(false);
                handleEventExit();
              }}>
                <LogOut aria-hidden="true" size={20} strokeWidth={1.3} />
                <span>退出事件<small>離開目前事件，回到探索狀態。</small></span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* ═══ 地圖・狀態・同伴 ═══ */}
      {showToolPanel && (
        <div className="adv-tools" role="dialog" aria-label="冒險工具">
          <ArtBackdrop className={toolTab === "map" ? "adv-parch" : ""} src={toolTab === "map" ? "/art/map/parchment.webp" : "/art/map/wood.webp"} tone="#1d1815" />
          <header className="page-header">
            <div className="page-header-safe-area" />
            <div className="page-header-content">
              <button className="page-back-btn" type="button" aria-label="回到故事" onClick={() => setShowToolPanel(false)}><ChevronLeft size={24} strokeWidth={1.3} /></button>
              <div className="adv-tabs" role="tablist">
                {([["map", "地圖"], ["bag", "狀態"], ["contacts", "同伴"]] as const).map(([tab, name]) => (
                  <button key={tab} type="button" role="tab" aria-selected={toolTab === tab} onClick={() => setToolTab(tab)}>{name}</button>
                ))}
              </div>
              <span />
            </div>
          </header>

          {toolTab === "map" ? (<>
            <div className="adv-cover">
              <div className="adv-cover-map">
                <MapRenderer
                  world={world}
                  currentNodeId={save.currentNodeId}
                  goalId={goalOf(world, save)}
                  selectedNodeId={selectedNodeId}
                  discoveredNodes={save.discoveredNodes}
                  visitedNodes={save.visitedNodes}
                  people={mapPeople}
                  onNodeClick={(id) => {
                    if (!inEvent && !eventLoading) {
                      setSelectedNodeId(id === selectedNodeId ? null : id);
                    }
                  }}
                />
              </div>
            </div>
            {(() => {
              const picked = !inEvent && !eventLoading ? selectedNode : null;
              const node = picked ?? currentNode;
              if (!node) return null;
              // Find node content from richRegions
              const region = skeleton.richRegions[node.regionIdx];
              let nodeContent: import("@/lib/map-types").NodeContent | undefined;
              if (node.type === "l2") {
                nodeContent = region?.l2_nodes.find(n => n.name === node.name);
              } else if (node.type === "l3") {
                nodeContent = region?.l3_nodes.find(n => n.name === node.name);
              }
              const npc = nodeContent?.npc || (node.type === "l1" ? region?.l1_npc : undefined);
              const quest = nodeContent?.quest || (node.type === "l1" ? region?.l1_quest : undefined);
              const encounter = nodeContent?.encounter;
              const canGo = !save.completed && picked && picked.id !== save.currentNodeId && isVisible(picked.id) && nearbyNodes.some(n => n.id === picked.id);
              return (
                <div className="adv-hall adv-place">
                  <div className="adv-now">
                    <div>
                      <h2>{node.name}</h2>
                      <p>{node.id === save.currentNodeId ? "你在這裡" : node.type === "l1" ? "主要地點" : node.type === "l2" ? "地點" : "小地點"}{inEvent ? "・先結束眼前的事件，才能去別的地方" : ""}</p>
                    </div>
                    {canGo && (
                      <button type="button" className="adv-go" onClick={() => { handleMoveWithAgents(node.id); setShowToolPanel(false); }}>
                        前往<ArrowRight aria-hidden="true" size={18} strokeWidth={1.3} />
                      </button>
                    )}
                    {picked && <button type="button" className="adv-icon" aria-label="取消選取" onClick={() => setSelectedNodeId(null)}><X size={20} strokeWidth={1.3} /></button>}
                  </div>
                  {picked && (
                    <div className="adv-notes">
                      {npc && <p><MessageCircle aria-hidden="true" size={15} strokeWidth={1.3} /><b>{npc.name}</b>{npc.personality.length > 40 ? npc.personality.slice(0, 40) + "..." : npc.personality}</p>}
                      {quest && <p><ScrollText aria-hidden="true" size={15} strokeWidth={1.3} /><b>{quest.title}</b>{quest.brief}</p>}
                      {encounter && <p><Zap aria-hidden="true" size={15} strokeWidth={1.3} /><b>{MOOD_LABELS[encounter.mood] ?? encounter.mood}</b>{encounter.brief}</p>}
                      {!npc && !quest && !encounter && <p>暫無特殊內容</p>}
                    </div>
                  )}
                </div>
              );
            })()}
          </>) : toolTab === "bag" ? (
            /* Bag tab */
            <div className="adv-sheet"><div className="adv-sheet-scroll adv-form">
              <p className="adv-line-info">HP {save.hp}/{save.maxHp} · {formatGameTime(save.gameDay, save.gameTime)} · {currentNode?.name}</p>
              <progress aria-label="生命值" value={save.hp} max={save.maxHp} />
              <p className="adv-line-info">主線 第{Math.min(save.mainQuestStage + 1, skeleton.mainQuest.stages.length)}/{skeleton.mainQuest.stages.length}階段</p>

              <h3>屬性</h3>
              <dl className="adv-stats">
                {ALL_STATS.map(k => <div key={k}><dt>{STAT_LABELS[k]}</dt><dd>{save.playerStats?.[k] ?? "?"}</dd></div>)}
              </dl>

              <h3>物品欄</h3>
              {save.director.keyItems.length === 0 ? <p className="adv-hint">空空如也</p>
                : <ul className="adv-items">{save.director.keyItems.map((item, i) => <li key={i}>{item}</li>)}</ul>}

              <h3>劇情節奏</h3>
              <div className="adv-tags" data-even="true">
                {([["relaxed", "悠閒"], ["normal", "適中"], ["fast", "緊湊"]] as const).map(([val, label]) => (
                  <button key={val} type="button" aria-pressed={(save.pacing || "normal") === val} onClick={() => persistSave({ ...save, pacing: val })}>{label}</button>
                ))}
              </div>

              <h3>寫法</h3>
              <StyleChoice app="adventure" className="adv-tags" even value={appStyle("adventure", save.style).id} onChange={style => persistSave({ ...save, style })} />

              {/* Manual summary button (for this world) */}
              <h3>冒險總結</h3>
              <button type="button" className="adv-main" onClick={async () => {
                const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId") || loadApiConfigs().find(c => c.apiKey);
                if (!apiConfig?.apiKey) {
                  pushMessages({ id: mkId(), type: "system", text: NO_API_MESSAGE });
                  return;
                }
                if (isGenerationRunning(`adventure-summary:${save.worldId}`)) {
                  pushMessages({ id: mkId(), type: "system", text: "已經在總結了，等它寫完就好" });
                  return;
                }
                pushMessages({ id: mkId(), type: "system", text: "正在總結冒險經歷..." });
                try {
                  await generateAdventureSummary(save, skeleton.world.name, apiConfig, undefined, { ask: true });
                  pushMessages({ id: mkId(), type: "system", text: "冒險總結已更新" });
                } catch (e) {
                  pushMessages({ id: mkId(), type: "system", text: `總結失敗：${e instanceof Error ? e.message : String(e)}` });
                }
              }}>
                立即總結本次冒險
              </button>
              {/* 這一頁蓋住了故事，總結的進度在這裡也看得到 */}
              {lastSystemNote && <p role="status" className="adv-hint">{lastSystemNote}</p>}
            </div></div>
          ) : (
            /* Contacts tab */
            <div className="adv-sheet"><div className="adv-sheet-scroll">
              {save.agents.length === 0 ? <p className="adv-blank">沒有同伴</p> : save.agents.map(a => {
                const name = charName(a.characterId);
                const avatar = characters.find(c => c.id === a.characterId)?.avatar;
                const nodeName = allNodes.find(n => n.id === a.currentNodeId)?.name || "未知";
                return (
                  <article key={a.characterId} className="adv-mate">
                    <span className="adv-face" style={avatar ? { backgroundImage: `url(${avatar})` } : undefined}>{avatar ? null : name.slice(0, 1)}</span>
                    <div>
                      <h3>{name}</h3>
                      <p>{nodeName} · HP {a.hp}/{a.maxHp} · 好感 {a.affinity}</p>
                      <dl className="adv-stats">
                        {ALL_STATS.map(k => <div key={k}><dt>{STAT_LABELS[k]}</dt><dd>{a.stats?.[k] ?? "?"}</dd></div>)}
                      </dl>
                    </div>
                  </article>
                );
              })}
            </div></div>
          )}
        </div>
      )}

      {/* Debug panel */}
      {showDebug && (() => {
        const isChar = (type: string) => type.includes("角色");
        const isRoundStart = (type: string) =>
          type === "傳送·system" ||
          type === "DM裁決·system" ||
          type === "DM場景·傳送" ||
          type === "DM裁決·傳送" ||
          type === "DM結局·傳送";

        // Find start of current round. Companion declarations happen before DM resolve,
        // so include the contiguous character calls immediately before the latest DM裁決.
        const roundStartIdx = (() => {
          let dmStartIdx = 0;
          for (let i = debugLog.length - 1; i >= 0; i--) {
            if (isRoundStart(debugLog[i].type)) {
              dmStartIdx = i;
              break;
            }
          }
          if (debugLog[dmStartIdx]?.type === "DM裁決·傳送") {
            let start = dmStartIdx;
            while (start > 0 && isChar(debugLog[start - 1].type)) start--;
            return start;
          }
          return dmStartIdx;
        })();

        const filteredLog = (() => {
          if (debugFilter === "current") return debugLog.slice(roundStartIdx);
          if (debugFilter === "dm") return debugLog.filter(log => !isChar(log.type));
          if (debugFilter === "char") return debugLog.filter(log => isChar(log.type));
          return debugLog;
        })();

        const filterCounts: Record<"current" | "dm" | "char" | "all", number> = {
          current: debugLog.slice(roundStartIdx).length,
          dm: debugLog.filter(log => !isChar(log.type)).length,
          char: debugLog.filter(log => isChar(log.type)).length,
          all: debugLog.length,
        };

        const debugFilterTabs = [
          { label: "目前輪", val: "current" },
          { label: "DM", val: "dm" },
          { label: "角色", val: "char" },
          { label: "全部", val: "all" },
        ] as const;

        const tabBtn = (label: string, val: "current" | "dm" | "char" | "all") => {
          const active = debugFilter === val;
          return (
            <button
              key={val}
              type="button"
              onClick={() => setDebugFilter(val)}
              style={{
                minHeight: 44,
                padding: "8px 10px",
                borderRadius: 12,
                border: `1px solid ${active ? "var(--c-adv-accent)" : "var(--c-adv-input-border)"}`,
                background: active ? "var(--c-adv-choice-bg)" : "var(--c-adv-input-bg)",
                color: active ? "var(--c-adv-text)" : "var(--c-adv-text-muted)",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 2,
                cursor: "pointer",
                fontFamily: "inherit",
              }}
            >
              <span style={{ fontSize: "calc(12px*var(--app-text-scale,1))", fontWeight: "var(--adv-debug-weight, 700)" as "bold", lineHeight: 1.2 }}>{label}</span>
              <span style={{ fontSize: "calc(12px*var(--app-text-scale,1))", color: active ? "var(--c-adv-accent)" : "var(--c-adv-text-muted)", lineHeight: 1.2 }}>
                {filterCounts[val]} 條
              </span>
            </button>
          );
        };

        return (
          <div
            className="adv-debug"
            role="dialog"
            aria-modal="true"
            aria-label="除錯記錄"
            style={{
              position: "absolute",
              inset: 0,
              zIndex: 55,
              background: "var(--c-adv-debug-overlay)",
                            display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "max(16px, env(safe-area-inset-top, 0px)) 12px max(16px, var(--adv-bar, 0px))",
            }}
          >
            <div
              style={{
                width: "min(680px, 100%)",
                height: "min(760px, 88dvh)",
                borderRadius: "var(--c-adv-debug-radius)",
                border: "1px solid var(--c-adv-input-border)",
                background: "var(--c-adv-debug-panel-bg)",
                boxShadow: "var(--c-adv-debug-shadow)",
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
                fontFamily: "inherit",
              }}
            >
              <div style={{ padding: "var(--adv-debug-pad, 16px 16px 12px)", borderBottom: "1px solid var(--c-adv-input-border)", background: "var(--c-adv-debug-header-bg)", flexShrink: 0 }}>
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: "calc(18px*var(--app-text-scale,1))", fontWeight: "var(--adv-debug-weight, 800)" as "bold", color: "var(--c-adv-text)", lineHeight: 1.2 }}>除錯記錄</div>
                    <div style={{ fontSize: "calc(12px*var(--app-text-scale,1))", color: "var(--c-adv-text-muted)", marginTop: 5, lineHeight: 1.4 }}>
                      {debugLog.length > 0 ? `${debugLog.length} 條互動記錄` : "觸發事件後會顯示 AI 互動記錄"}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                    <button
                      type="button"
                      onClick={() => setDebugLog([])}
                      disabled={debugLog.length === 0}
                      style={{
                        minWidth: 56,
                        minHeight: 44,
                        padding: "0 14px",
                        borderRadius: 14,
                        border: "1px solid var(--c-adv-input-border)",
                        background: "var(--c-adv-input-bg)",
                        color: debugLog.length === 0 ? "var(--c-adv-text-muted)" : "var(--c-adv-text)",
                        fontSize: "calc(13px*var(--app-text-scale,1))",
                        fontWeight: "var(--adv-debug-weight, 700)" as "bold",
                        cursor: debugLog.length === 0 ? "default" : "pointer",
                        fontFamily: "inherit",
                      }}
                    >
                      清空
                    </button>
                    <button
                      type="button"
                      aria-label="關閉除錯記錄"
                      onClick={() => setShowDebug(false)}
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 14,
                        border: "1px solid var(--c-adv-input-border)",
                        background: "var(--c-adv-input-bg)",
                        color: "var(--c-adv-text)",
                        display: "grid",
                        placeItems: "center",
                        cursor: "pointer",
                      }}
                    >
                      <X size={19} />
                    </button>
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8, marginTop: 14 }}>
                  {debugFilterTabs.map(tab => tabBtn(tab.label, tab.val))}
                </div>
              </div>

              <div style={{ flex: 1, overflow: "auto", padding: "14px 14px 18px" }}>
                {filteredLog.length === 0 ? (
                  <div style={{ color: "var(--c-adv-text-muted)", fontSize: "calc(13px*var(--app-text-scale,1))", textAlign: "center", padding: "64px 18px" }}>
                    {debugLog.length === 0 ? "目前頁面暫無 AI 互動記錄；觸發事件或繼續行動後會顯示。" : "此分類暫無記錄"}
                  </div>
                ) : filteredLog.map((log, i) => {
                  const char = isChar(log.type);
                  const isRecv = log.type.includes("返回");
                  const isSystem = log.type.includes("system") || log.type === "配置";
                  const color = char
                    ? "var(--c-adv-debug-char)"
                    : isRecv
                      ? "var(--c-adv-debug-recv)"
                      : isSystem
                        ? "var(--c-adv-debug-system)"
                        : "var(--c-adv-debug-dm)";
                  const bg = char
                    ? "var(--c-adv-debug-char-bg)"
                    : isRecv
                      ? "var(--c-adv-debug-recv-bg)"
                      : isSystem
                        ? "var(--c-adv-debug-system-bg)"
                        : "var(--c-adv-debug-dm-bg)";

                  return (
                    <div
                      key={i}
                      style={{
                        marginBottom: 12,
                        borderRadius: 14,
                        overflow: "hidden",
                        border: "1px solid var(--c-adv-input-border)",
                        background: "var(--c-adv-debug-card-bg)",
                      }}
                    >
                      <div style={{ padding: "10px 12px", background: bg, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, borderBottom: "1px solid var(--c-adv-input-border)" }}>
                        <span style={{ fontSize: "calc(12px*var(--app-text-scale,1))", fontWeight: "var(--adv-debug-weight, 800)" as "bold", color, lineHeight: 1.25, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {log.type}
                        </span>
                        <span style={{ fontSize: "calc(12px*var(--app-text-scale,1))", color: "var(--c-adv-text-muted)", flexShrink: 0 }}>{log.time}</span>
                      </div>
                      <pre style={{
                        fontSize: "calc(12px*var(--app-text-scale,1))",
                        color: "var(--c-adv-text)",
                        margin: 0,
                        padding: "12px",
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        overflowWrap: "anywhere",
                        lineHeight: 1.65,
                        maxHeight: debugFilter === "current" ? undefined : 460,
                        overflow: debugFilter === "current" ? "visible" : "auto",
                        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
                        background: "var(--c-adv-debug-pre-bg)",
                      }}>
                        {log.content}
                      </pre>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ═══ Ending Overlay ═══ */}
      {endingData && (
        <div
          onClick={() => {
            if (showFireworks) return;
            const total = endingData.paragraphs.length;
            if (endingStep < total) {
              setEndingStep(endingStep + 1);
            } else if (endingStep === total) {
              // Show closing → fireworks
              setEndingStep(total + 1);
              setShowFireworks(true);
            }
          }}
          className="adv-scrim" data-top="true" style={{ cursor: showFireworks ? "default" : "pointer" }}
        >
          {/* Card popup */}
          <div ref={endingScrollRef} className="adv-paper adv-ending">
            {endingData.paragraphs.slice(0, endingStep + 1).map((p, i) => (
              <p key={i} data-past={i !== endingStep}>
                {p}
              </p>
            ))}

            {/* Closing */}
            {endingStep > endingData.paragraphs.length - 1 && (
              <h3>{endingData.closing}</h3>
            )}

            {/* Tap hint */}
            {!showFireworks && endingStep <= endingData.paragraphs.length && (
              <small>點一下繼續</small>
            )}

            {/* Return button (after fireworks, inside card) */}
            {!showFireworks && endingStep > endingData.paragraphs.length && (
              <button type="button" className="adv-main" onClick={(e) => {
                e.stopPropagation();
                handleArchive();
              }}>
                完結
              </button>
            )}
          </div>

          {/* Fireworks Canvas — full screen in front of card */}
          {showFireworks && (
            <canvas
              ref={(canvas) => {
                if (!canvas || canvas.dataset.initialized) return;
                canvas.dataset.initialized = "1";

                const dpr = window.devicePixelRatio || 2;
                const parent = canvas.parentElement!;
                const W = parent.clientWidth;
                const H = parent.clientHeight;
                canvas.width = W * dpr;
                canvas.height = H * dpr;
                canvas.style.width = W + "px";
                canvas.style.height = H + "px";
                const ctx = canvas.getContext("2d")!;
                ctx.scale(dpr, dpr);

                type Particle = {
                  x: number; y: number; vx: number; vy: number;
                  life: number; maxLife: number; color: string; size: number;
                  type: "trail" | "spark" | "glitter";
                  prevX: number; prevY: number;
                };
                const particles: Particle[] = [];
                // Each firework picks ONE main color — like real pyrotechnics
                const mainColors = ["#ff4040", "#ffd26e", "#50ccff", "#50ee90", "#ff7eb3", "#a0b4ff", "#ff9055"];
                const pickMain = () => mainColors[Math.floor(Math.random() * mainColors.length)];

                const launch = () => {
                  const x = W * (0.15 + Math.random() * 0.7);
                  const targetY = H * (0.15 + Math.random() * 0.45);
                  const frames = 22 + Math.floor(Math.random() * 8);
                  const trailColor = "#ffd080";
                  // Launch trail
                  particles.push({
                    x, y: H + 10, vx: (Math.random() - 0.5) * 0.2, vy: -(H - targetY) / frames,
                    life: frames, maxLife: frames, color: trailColor, size: 1.5,
                    type: "trail", prevX: x, prevY: H + 10,
                  });
                  // Explosion
                  setTimeout(() => {
                    const color = pickMain();
                    const count = 70 + Math.floor(Math.random() * 40);
                    const shape = Math.random();
                    for (let i = 0; i < count; i++) {
                      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.15;
                      let speed: number;
                      if (shape < 0.4) speed = 3 + Math.random() * 3.5;          // peony (round)
                      else if (shape < 0.7) speed = 4.5 + Math.random() * 1.5;   // chrysanthemum (uniform)
                      else speed = 1.5 + Math.random() * 5;                       // willow (spread)
                      const life = shape < 0.7 ? 50 + Math.floor(Math.random() * 35) : 65 + Math.floor(Math.random() * 40);
                      // Mostly main color, ~15% white sparks
                      const c = Math.random() < 0.85 ? color : "#ffe8cc";
                      particles.push({
                        x, y: targetY,
                        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 0.8,
                        life, maxLife: life,
                        color: c, size: 1.2 + Math.random() * 1.2,
                        type: "spark", prevX: x, prevY: targetY,
                      });
                    }
                    // Center flash
                    particles.push({
                      x, y: targetY, vx: 0, vy: 0,
                      life: 8, maxLife: 8, color: "#fff", size: 8,
                      type: "glitter", prevX: x, prevY: targetY,
                    });
                  }, frames * 16);
                };

                // Fewer launches, more spaced out
                let launchCount = 0;
                const intervals: ReturnType<typeof setInterval>[] = [];
                // Wave 1: opening (0-1.5s)
                intervals.push(setInterval(() => {
                  launch();
                  launchCount++;
                  if (launchCount > 3) clearInterval(intervals[0]);
                }, 500));
                // Wave 2: mid climax (1.5-4.5s) — more frequent
                setTimeout(() => {
                  intervals.push(setInterval(() => {
                    launch();
                    launch();
                    if (Math.random() > 0.5) launch();
                    launchCount++;
                    if (launchCount > 12) clearInterval(intervals[1]);
                  }, 600));
                }, 1500);
                // Wave 3: finale burst (4.5-6s)
                setTimeout(() => {
                  intervals.push(setInterval(() => {
                    launch(); launch();
                    launchCount++;
                    if (launchCount > 18) clearInterval(intervals[2]);
                  }, 350));
                }, 4500);

                let animId = 0;
                const animate = () => {
                  // Fade trail (creates afterglow)
                  ctx.globalCompositeOperation = "destination-out";
                  ctx.fillStyle = "rgba(0,0,0,0.08)";
                  ctx.fillRect(0, 0, W, H);
                  ctx.globalCompositeOperation = "lighter"; // additive blending for glow

                  for (let i = particles.length - 1; i >= 0; i--) {
                    const p = particles[i];
                    p.prevX = p.x; p.prevY = p.y;
                    p.x += p.vx;
                    p.y += p.vy;
                    if (p.type !== "trail") p.vy += 0.035;
                    if (p.type === "spark") { p.vx *= 0.985; p.vy *= 0.985; } // air resistance
                    p.life--;
                    // Secondary burst: ~10% of sparks explode again at 40% life remaining
                    if (p.type === "spark" && p.life === Math.floor(p.maxLife * 0.4) && Math.random() < 0.1) {
                      const remaining = p.life;
                      const subCount = 6 + Math.floor(Math.random() * 6);
                      for (let s = 0; s < subCount; s++) {
                        const a = Math.random() * Math.PI * 2;
                        const sp = 1 + Math.random() * 1.5;
                        const subLife = Math.floor(remaining * (0.5 + Math.random() * 0.4));
                        particles.push({
                          x: p.x, y: p.y,
                          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
                          life: subLife, maxLife: subLife,
                          color: p.color, size: 0.6 + Math.random() * 0.4,
                          type: "spark", prevX: p.x, prevY: p.y,
                        });
                      }
                    }
                    if (p.life <= 0) { particles.splice(i, 1); continue; }
                    const alpha = p.life / p.maxLife;

                    if (p.type === "trail") {
                      // Rising trail line
                      ctx.globalAlpha = alpha * 0.8;
                      ctx.strokeStyle = p.color;
                      ctx.lineWidth = p.size;
                      ctx.beginPath();
                      ctx.moveTo(p.prevX, p.prevY);
                      ctx.lineTo(p.x, p.y);
                      ctx.stroke();
                    } else if (p.type === "glitter") {
                      // Center flash — fast bright fade
                      ctx.globalAlpha = alpha;
                      ctx.fillStyle = p.color;
                      ctx.beginPath();
                      ctx.arc(p.x, p.y, p.size * alpha, 0, Math.PI * 2);
                      ctx.fill();
                    } else {
                      // Spark — draw as short line (motion trail) for realistic streaks
                      const trailLen = Math.sqrt(p.vx * p.vx + p.vy * p.vy) * 2;
                      ctx.globalAlpha = alpha * 0.85;
                      ctx.strokeStyle = p.color;
                      ctx.lineWidth = p.size * alpha;
                      ctx.lineCap = "round";
                      ctx.beginPath();
                      ctx.moveTo(p.x - p.vx * 1.5, p.y - p.vy * 1.5);
                      ctx.lineTo(p.x, p.y);
                      ctx.stroke();
                      // Soft glow at tip
                      ctx.globalAlpha = alpha * 0.12;
                      ctx.fillStyle = p.color;
                      ctx.beginPath();
                      ctx.arc(p.x, p.y, trailLen * 0.6, 0, Math.PI * 2);
                      ctx.fill();
                    }
                  }
                  ctx.globalAlpha = 1;
                  ctx.globalCompositeOperation = "source-over";
                  animId = requestAnimationFrame(animate);
                };
                animate();

                // Stop launching at 6s
                setTimeout(() => {
                  intervals.forEach(clearInterval);
                }, 6000);

                // Wait for particles to die out, then close
                setTimeout(() => {
                  const waitForEmpty = setInterval(() => {
                    if (particles.length === 0) {
                      clearInterval(waitForEmpty);
                      cancelAnimationFrame(animId);
                      setShowFireworks(false);
                    }
                  }, 200);
                  // Safety: force close after 4s
                  setTimeout(() => { cancelAnimationFrame(animId); setShowFireworks(false); }, 4000);
                }, 8000);
              }}
              style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 2 }}
            />
          )}

        </div>
      )}

      {/* Death dialog */}
      {showDeathDialog && (
        <div className="adv-scrim" data-top="true">
          <div className="adv-paper">
            <h3>你倒下了</h3>
            <p>
              {save.checkpoint ? "黑暗籠罩了你的意識..." : "沒有存檔點，冒險到此為止了..."}
            </p>
            <div className="adv-foot" data-stack="true">
              {save.checkpoint && (
                <button onClick={() => {
                  // 存檔點讀不出來就留在這個視窗
                  if (restoreCheckpoint(true)) setShowDeathDialog(false);
                }} className="adv-pill">
                  回到存檔點
                </button>
              )}
              <button onClick={() => {
                cancelEncounter();
                onBack();
              }} className="adv-pill">
                放棄冒險
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Save checkpoint confirm */}
      {showSaveConfirm && (
        <div className="adv-scrim" data-top="true"
          onClick={() => setShowSaveConfirm(false)}>
          <div className="adv-paper"
            onClick={e => e.stopPropagation()}>
            <h3>儲存存檔點</h3>
            <p>
              {currentNode?.name} · HP {save.hp}/{save.maxHp}
            </p>
            <p>
              {formatGameTime(save.gameDay, save.gameTime)} · {save.director.keyItems.length}件物品
            </p>
            {save.checkpoint && (
              <p role="alert">
                已有存檔點，儲存將覆蓋
              </p>
            )}
            <div className="adv-foot" data-stack="true">
              <div className="adv-foot">
                <button onClick={() => setShowSaveConfirm(false)} className="adv-pill">
                  取消
                </button>
                <button onClick={() => {
                  // Inject current refs so checkpoint captures live state (save prop may be stale)
                  const { checkpoint: _, ...saveWithoutCheckpoint } = save;
                  const cpData = {
                    ...saveWithoutCheckpoint,
                    streamLog: streamRef.current.slice(-200),
                    pendingEvent: pendingSnapshot(),
                  };
                  const cp = JSON.stringify(cpData);
                  persistSave({ ...save, checkpoint: cp });
                  pushMessages({ id: mkId(), type: "system", text: "存檔點已儲存" });
                  setShowSaveConfirm(false);
                }} className="adv-pill">
                  儲存
                </button>
              </div>
              {save.checkpoint && (
                <button onClick={() => {
                  restoreCheckpoint(false);
                  setShowSaveConfirm(false);
                }} className="adv-pill">
                  回到存檔點
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Archive confirm */}
      {showArchiveConfirm && (
        <div className="adv-scrim" data-top="true"
          onClick={() => setShowArchiveConfirm(false)}>
          <div className="adv-paper" onClick={e => e.stopPropagation()}>
            <h3>暫離冒險</h3>
            <p>{skeleton.world.name} · {formatGameTime(save.gameDay, save.gameTime)}</p>

            <div className="adv-foot" data-stack="true">
              <button onClick={() => {
                cancelEncounter();
                persistSave({ ...save, timestamp: new Date().toISOString() });
                // 還在寫的話這個畫面會先留著，回來時不要停在這個視窗
                setShowArchiveConfirm(false);
                onBack();
              }} className="adv-pill">
                儲存並離開
              </button>
              <button onClick={() => setShowArchiveConfirm(false)} className="adv-pill">
                繼續冒險
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Journal overlay */}
      {showJournal && (
        <div className="adv-scrim" onClick={() => setShowJournal(false)}>
          <div className="adv-paper adv-journal" role="dialog" aria-label="冒險日誌" onClick={e => e.stopPropagation()}>
            <h3>冒險日誌</h3>
            {save.journal.slice().reverse().map(j => (
              <article key={j.id}>
                <small>
                  {j.timestamp} · {j.locationName}
                </small>
                <p>{j.text}</p>
              </article>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
