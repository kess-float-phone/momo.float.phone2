// 冒險的一輪：玩家說了什麼、做了什麼，裁決前給主持人看的最新狀態，裁決後怎麼寫進存檔。
// 一般選項和自由交流的「裁決」共用這一份。
import { formatGameTime, type DMContext, type resolveRound } from "./map-rpg-engine";
import { STAT_LABELS } from "./map-types";
import type { CharacterAgent, Declaration, GameSave, StatKey, StreamMessage } from "./map-types";

export type RoundResult = Awaited<ReturnType<typeof resolveRound>>;
export type MapNodeRef = { id: string; name: string; type: "l1" | "l2" | "l3"; regionIdx: number };

/** 「說：「…」／做：…」拆成兩份；只有一種就只有那一種。沒有這個格式的（點選項）是動作 */
export function splitPlayerAction(text: string): { speech: string; action: string } {
  const both = text.match(/^說：「([\s\S]+?)」\n做：([\s\S]+)$/);
  if (both) return { speech: both[1].trim(), action: both[2].trim() };
  const said = text.match(/^說：「([\s\S]+)」$/);
  if (said) return { speech: said[1].trim(), action: "" };
  return { speech: "", action: text.replace(/^做：/, "").trim() };
}

export function joinPlayerAction(speech: string, action: string): string {
  return [speech ? `說：「${speech}」` : "", action ? `做：${action}` : ""].filter(Boolean).join("\n");
}

export const FREE_MODE_STARTED_TEXT = "—— 自由交流模式 ——";

/** 自由交流：每個人最後連著說的、做的。只看這次自由交流裡的，前一個事件的話不算 */
export function freeModeDeclarations(stream: StreamMessage[], playerName: string, companions: string[]): Declaration[] {
  // 只認系統那一行；有人照著念出同樣的字不算起點
  const from = stream.map(m => m.type === "system" ? m.text : "").lastIndexOf(FREE_MODE_STARTED_TEXT);
  const talk = stream.slice(from + 1).filter(m => m.type !== "system");
  const lastRun = (name: string, said: StreamMessage["type"]) => {
    const kind = (m: StreamMessage) => m.type === said && m.speaker === name ? "speech"
      : m.type === "narration" && m.text.startsWith(`${name}：`) ? "action" : null;
    let end = talk.length - 1;
    while (end >= 0 && !kind(talk[end])) end--;
    let start = end;
    while (start > 0 && kind(talk[start - 1])) start--;
    const run = end < 0 ? [] : talk.slice(start, end + 1);
    return {
      speech: run.filter(m => kind(m) === "speech").map(m => m.text).join("\n"),
      action: run.filter(m => kind(m) === "action").map(m => m.text.slice(name.length + 1)).join("\n"),
    };
  };
  const player = lastRun(playerName, "player");
  return [
    { speaker: playerName, speech: player.speech, action: player.speech || player.action ? player.action : "（基於之前的討論行動）" },
    ...companions.map(name => {
      const said = lastRun(name, "character");
      return { speaker: name, speech: said.speech, action: said.speech || said.action ? said.action : "跟隨隊伍" };
    }),
  ];
}

/** 裁決前：事件開始時記下的狀態換成最新存檔，隊伍狀態、進展、日誌是同一份 */
export function refreshRoundContext(ctx: DMContext, save: GameSave, names: { nameOf: (id: string) => string; locationOf: (id: string) => string | undefined }): DMContext {
  const here = save.agents.filter(agent => agent.currentNodeId === save.currentNodeId);
  return {
    ...ctx,
    currentLocation: names.locationOf(save.currentNodeId) || ctx.currentLocation,
    gameTime: formatGameTime(save.gameDay, save.gameTime),
    companionNames: here.map(agent => names.nameOf(agent.characterId)),
    companionIds: here.map(agent => agent.characterId),
    recentJournal: save.journal.map(entry => entry.text),
    keyChoices: save.keyChoices,
    director: save.director,
    mainQuestStages: ctx.mainQuestStages?.map((stage, i) => ({ ...stage, result: save.director.mainArc.stageResults.find(done => done.stage === i)?.outcome })),
    partyStatus: {
      hp: save.hp,
      maxHp: save.maxHp,
      items: save.director.keyItems,
      playerStats: save.playerStats,
      companions: here.map(agent => ({ name: names.nameOf(agent.characterId), affinity: agent.affinity, stats: agent.stats, status: "" })),
    },
  };
}

const STAT_KEYS: Record<string, StatKey> = { 力量: "str", 體質: "con", 敏捷: "dex", 智力: "int", 感知: "per", 魅力: "cha", 運氣: "lck" };
const LOSS_RE = /^(?:(.+?)[：:])?(.+?)(-\d+)$/;

/** 裁決結果寫進存檔：主線、道具、生命、屬性、日誌、位置。notes 是要顯示的系統訊息 */
export function settleRound(save: GameSave, ev: RoundResult, opts: {
  actionText: string;
  mainQuestEvent: boolean;
  nodes: MapNodeRef[];
  nameOf: (characterId: string) => string;
  playerName: string;
  mainQuestStageCount: number;
  now?: Date;
}): { save: GameSave; notes: { type: "system" | "location"; text: string }[] } {
  const { nodes, nameOf } = opts;
  const now = opts.now ?? new Date();
  const notes: { type: "system" | "location"; text: string }[] = [];
  const director = { ...save.director };
  let agents: CharacterAgent[] = [...save.agents];
  // 用編號改，名字只拿來找人：兩個夥伴同名時只動第一個
  const idOf = (name: string) => agents.find(agent => nameOf(agent.characterId) === name)?.characterId;
  const updateAgent = (id: string | undefined, change: (agent: CharacterAgent) => CharacterAgent) => {
    if (id) agents = agents.map(agent => agent.characterId === id ? change(agent) : agent);
  };

  // 已經到最後一階段就不再往前，兩邊的進度才會一致
  if (ev.advanceMainQuest && opts.mainQuestEvent && director.mainArc.currentStage < opts.mainQuestStageCount) {
    director.mainArc = {
      ...director.mainArc,
      currentStage: director.mainArc.currentStage + 1,
      stageResults: [...director.mainArc.stageResults, {
        stage: director.mainArc.currentStage,
        outcome: ev.journalEntry || opts.actionText,
        itemsGained: ev.gained || [],
        npcsInvolved: ev.npcsInvolved || [],
      }],
    };
  }

  const gained = [...new Set(ev.gained || [])];
  if (gained.length) director.keyItems = [...new Set([...director.keyItems, ...gained])];

  // 失去：HP-15／小雪:HP-10、體質-5／小雪:力量-3，其餘是道具
  const playerStats = { ...save.playerStats };
  const lostNames = new Set<string>();
  // 同一筆傷害模型寫了兩次只算一次
  const counted = new Set<string>();
  let hpChange = 0;
  for (const item of ev.lost || []) {
    const m = item.replace(/[０-９－−]/g, ch => ch === "−" ? "-" : ch.normalize("NFKC")).match(LOSS_RE);
    const who = m?.[1] || "";
    // 寫了玩家自己名字的算玩家；同名的同伴優先
    const self = !who || (!idOf(who) && (who === "你" || who === opts.playerName));
    const delta = parseInt(m?.[3] || "0");
    const hpLoss = !!m && m[2].toLowerCase() === "hp";
    const stat = m ? STAT_KEYS[m[2]] : undefined;
    if (!m || (!hpLoss && !stat)) {
      lostNames.add(item.trim());
      continue;
    }
    const key = `${self ? "" : who}|${stat ?? "hp"}|${delta}`;
    if (counted.has(key)) continue;
    counted.add(key);
    if (hpLoss) {
      if (!self) updateAgent(idOf(who), agent => ({ ...agent, hp: Math.max(0, agent.hp + delta) }));
      else hpChange += delta;
    } else if (stat) {
      if (!self) {
        updateAgent(idOf(who), agent => ({ ...agent, stats: { ...agent.stats, [stat]: Math.max(1, (agent.stats[stat] || 50) + delta) } }));
      } else {
        const before = playerStats[stat] || 50;
        playerStats[stat] = Math.max(1, before + delta);
        if (playerStats[stat] !== before) notes.push({ type: "system", text: `${STAT_LABELS[stat]} ${playerStats[stat] - before}` });
      }
    }
  }
  const hp = hpChange ? Math.max(0, save.hp + hpChange) : save.hp;
  if (hpChange) notes.push({ type: "system", text: `HP ${hpChange}（${save.hp}→${hp}）` });
  // 只報身上真的有、這次拿掉的
  const lostItems = director.keyItems.filter(item => lostNames.has(item.trim()));
  if (lostItems.length) director.keyItems = director.keyItems.filter(item => !lostItems.includes(item));
  if (ev.npcsInvolved?.length) director.keyNpcsMet = [...new Set([...director.keyNpcsMet, ...ev.npcsInvolved])];
  if (gained.length) notes.push({ type: "system", text: `獲得：${gained.join("、")}` });
  if (lostItems.length) notes.push({ type: "system", text: `失去：${lostItems.join("、")}` });

  const journal = ev.journalEntry ? [...save.journal, {
    id: `j_${now.getTime()}`,
    timestamp: formatGameTime(save.gameDay, save.gameTime),
    realTime: now.toISOString(),
    locationName: nodes.find(node => node.id === save.currentNodeId)?.name || "",
    text: ev.journalEntry,
    type: opts.mainQuestEvent ? "main" as const : "side" as const,
  }] : save.journal;

  // 位置：字串＝全隊一起走；物件＝各走各的
  let place = { id: save.currentNodeId, type: save.currentNodeType };
  const discovered = new Set([...save.discoveredNodes, ...(ev.unlocks || [])]);
  const findNode = (name: string) => nodes.find(n => n.name === name)
    || nodes.find(n => n.name.includes(name))
    || nodes.find(n => name.includes(n.name));
  const discover = (node: MapNodeRef) => {
    discovered.add(node.id);
    for (const n of nodes) if (n.regionIdx === node.regionIdx) discovered.add(n.id);
  };
  const movePlayer = (node: MapNodeRef) => {
    place = { id: node.id, type: node.type };
    discover(node);
    notes.push({ type: "location", text: `你來到了 ${node.name}` });
  };
  const moveAgent = (id: string | undefined, node: MapNodeRef) => {
    // 隊裡沒有這個人：不移動，也不替她開地圖
    if (!id) return;
    updateAgent(id, agent => ({ ...agent, currentNodeId: node.id, currentNodeType: node.type, discoveredNodes: [...new Set([...agent.discoveredNodes, node.id])] }));
    discover(node);
  };
  if (ev.moveTo && typeof ev.moveTo === "string") {
    const node = findNode(ev.moveTo);
    if (node) {
      movePlayer(node);
      for (const agent of save.agents) moveAgent(agent.characterId, node);
    }
  } else if (ev.moveTo && typeof ev.moveTo === "object") {
    for (const [who, destination] of Object.entries(ev.moveTo)) {
      const node = findNode(destination);
      if (!node) continue;
      if (who === "你" || who === opts.playerName) movePlayer(node);
      else moveAgent(idOf(who), node);
    }
  }

  return {
    notes,
    save: {
      ...save,
      currentNodeId: place.id,
      currentNodeType: place.type,
      hp,
      playerStats,
      agents,
      director,
      journal,
      keyChoices: opts.actionText ? [...save.keyChoices, opts.actionText] : save.keyChoices,
      mainQuestStage: ev.advanceMainQuest && opts.mainQuestEvent ? Math.min(save.mainQuestStage + 1, opts.mainQuestStageCount) : save.mainQuestStage,
      discoveredNodes: [...discovered],
      visitedNodes: place.id !== save.currentNodeId ? [...new Set([...save.visitedNodes, place.id])] : save.visitedNodes,
      timestamp: now.toISOString(),
    },
  };
}
