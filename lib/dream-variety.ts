// lib/dream-variety.ts — 夢境劇場的「每場夢都不一樣」：沒給主題時由程式抽一個方向，存在那場夢裡，整場照同一個。
// 最近的私聊只有兩種情形進得了夢：抽到「最近的回憶」，或這場有「白天的影子」（約三場一場、只有幾句）；這個決定也一起存。
// 偷看一場夢與寫一場夢共用：抽過的方向、最近夢過什麼互相都知道。只讀夢境劇場自己的兩個鍵，不打 API、不碰聊天與記憶。
import { kvGet } from "./kv-db";

export const DREAMS_KEY = "float_dreams_v1";
export const DREAM_STORIES_KEY = "float_dream_stories_v1";

export type DreamDirection = "world" | "identity" | "past" | "future" | "timeline" | "absurd" | "offkey" | "memory";

/** 方向只寫種類，不放例子（例子會被照抄，每場夢又變成同一個）。elsewhere：場景不能就是他平常的職業和世界。 */
const DIRECTIONS: Record<DreamDirection, { label: string; rule: string; elsewhere: boolean }> = {
  world: { label: "別的世界", elsewhere: true, rule: "整場發生在另一個世界，地方、規矩和生活方式都跟你們平常的不一樣，兩人本來就是那裡的人。" },
  identity: { label: "別的身分", elsewhere: true, rule: "兩人在夢裡各有別的身分，職業、處境、彼此的稱呼和怎麼認識都重新決定，兩人都當成本來就是這樣。" },
  past: { label: "過去", elsewhere: true, rule: "整場發生在過去，是早於你們現在的年代；生活、東西和規矩照那個年代。" },
  future: { label: "未來", elsewhere: true, rule: "整場發生在未來，比你們現在晚很多；兩人的生活、處境和周圍的東西都已經變了，寫他們在那時的樣子。" },
  timeline: { label: "另一條時間線", elsewhere: false, rule: "整場發生在另一條時間線：某個關鍵的地方走了不同的路，兩人的處境和認識的方式因此不一樣。直接寫那條線上的生活，禁止拿來跟原本的對比或解釋。" },
  absurd: { label: "稀奇古怪", elsewhere: false, rule: "整場稀奇古怪、不講道理：事情的因果、東西的用途、人和空間的樣子都可以亂來，裡面的人照樣認真對待。" },
  offkey: { label: "普通日常但有一處不對", elsewhere: false, rule: "整場是很普通的日常，但有一處不對，而且從頭到尾就是那一處；那一處要具體、開場就看得出來，兩人照常過下去，禁止再加別的怪事。" },
  memory: { label: "最近的回憶", elsewhere: false, rule: "整場圍著你們最近真的發生過的一件事，挑一件就好，好好夢到它，寫成一段完整的故事；地方、經過和細節可以跟原本不一樣。禁止照抄原句，禁止把聊天重演一遍。" },
};
export const DREAM_DIRECTIONS = Object.keys(DIRECTIONS) as DreamDirection[];

/** 舊的夢、她給主題的夢沒有方向；備份裡認不得的值也當沒有 */
export function normalizeDreamDirection(value: unknown): DreamDirection | undefined {
  return DREAM_DIRECTIONS.find(d => d === value);
}
export const dreamDirectionLabel = (direction: DreamDirection) => DIRECTIONS[direction].label;

/** 這場夢有多怪：plain 正常的故事、one 只有一處不對、wild 稀奇古怪。跟方向一起抽、一起存；舊的夢沒有。 */
export type DreamOddness = "plain" | "one" | "wild";
const ODDNESS: Record<DreamOddness, { label: string; rule: string; short: string }> = {
  plain: {
    label: "正常的故事",
    rule: "整場是一條看得懂的故事線：誰、在哪裡、發生什麼事、怎麼變化都寫清楚，前一件事帶出後一件事，有開頭、經過和收尾，讀的人不用猜。事情照那個世界自己的道理走。禁止不合邏輯的事，禁止無關的意象，禁止沒有交代就換場。",
    short: "這是正常的故事，前後有因果，禁止不合邏輯的事",
  },
  one: {
    label: "只有一處不對",
    rule: "整場照正常的故事寫：誰、在哪裡、發生什麼事、怎麼變化都看得懂，前後有因果。只有一處不對，從頭到尾就是那一處，夢裡的人照常過下去。禁止再加別的怪事，禁止無關的意象，禁止沒有交代就換場。",
    short: "只有一處不對，其他照正常的故事寫，禁止再加別的怪事",
  },
  wild: {
    label: "稀奇古怪",
    rule: "這場可以不合常理，畫面可以錯置、跳躍；但每一刻都要看得懂有誰在、正在做什麼。禁止只堆零碎的意象，讓人讀不出發生什麼。",
    short: "可以不合常理，但人和正在做的事要看得懂",
  },
};
export function normalizeDreamOddness(value: unknown): DreamOddness | undefined {
  return (Object.keys(ODDNESS) as DreamOddness[]).find(o => o === value);
}

/** 夢裡的另一個人：known 他認識的人（只有名字和關係）、friend 新編的熟朋友。沒有就是只有兩人。 */
export type DreamCast = { kind: "known"; name: string; relation: string } | { kind: "friend" };
export function normalizeDreamCast(value: unknown): DreamCast | undefined {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  if (v.kind === "friend") return { kind: "friend" };
  if (v.kind !== "known" || typeof v.name !== "string" || typeof v.relation !== "string" || !v.name.trim() || !v.relation.trim()) return undefined;
  return { kind: "known", name: v.name.trim().slice(0, 40), relation: v.relation.trim().slice(0, 120) };
}

type PastDream = { id: string; createdAt: number; direction?: DreamDirection; shadow: boolean; opening: string };
const OPENING_MAX = 80;
/** 最近幾場附開頭；最近幾次抽過的方向先不抽 */
export const DREAM_RECENT_COUNT = 4;

function readList(key: string): Array<Record<string, unknown>> {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(kvGet(key) || "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object") : [];
  } catch {
    return [];
  }
}

const list = (value: unknown) => (Array.isArray(value) ? (value as Array<Record<string, unknown>>) : []);

/** 這個角色做過的夢，偷看的和寫過的合在一起，新的在前；開頭直接截存好的內容，不另外呼叫。 */
function pastDreams(characterId: string): PastDream[] {
  const entry = (item: Record<string, unknown>, text: string): PastDream => {
    const opening = text.replace(/\s+/g, " ").trim();
    return {
      id: String(item.id ?? ""),
      createdAt: Number(item.createdAt) || 0,
      direction: normalizeDreamDirection(item.direction),
      shadow: item.shadow === true,
      opening: opening.length > OPENING_MAX ? `${opening.slice(0, OPENING_MAX)}…` : opening,
    };
  };
  const mine = (item: Record<string, unknown>) => item.characterId === characterId;
  const peeks = readList(DREAMS_KEY).filter(mine).map(d => entry(d, list(d.fragments).flatMap(f => (Array.isArray(f?.lines) ? f.lines : [])).join("／")));
  const stories = readList(DREAM_STORIES_KEY).filter(mine).map(s => entry(s, String(list(s.turns).find(t => t?.role === "char")?.text ?? "")));
  return [...peeks, ...stories].sort((a, b) => b.createdAt - a.createdAt);
}

/** 這場夢抽到什麼：跟夢一起存，後面每一輪都照它。shadow：有「白天的影子」 */
export type DreamPlan = { direction?: DreamDirection; shadow?: true; oddness?: DreamOddness; cast?: DreamCast };

const pick = <T>(items: readonly T[], random: () => number): T => items[Math.min(items.length - 1, Math.floor(random() * items.length))];

/**
 * 抽這場夢有多怪、方向、夢裡的其他人和白天的影子。
 * 多怪：六成正常、三成一處不對、一成稀奇古怪。先抽這個再抽方向，整體比例才準：「稀奇古怪」只配怪的，「有一處不對」只配一處不對。
 * 其他人：約兩成有新編的熟朋友、兩成五有他認識的人（known 是設定過的關係，沒有就不抽），其餘只有兩人。
 *同一個角色最近幾次抽過的方向先不抽（偷看和寫一場一起算）；她給了主題就不抽方向。
 * 影子：上一場帶過私聊（影子或最近的回憶）這場就沒有，否則一半機會，長期下來約三場一場。
 * hasChat：最近有沒有私聊；沒有就不抽「最近的回憶」，也沒有影子。
 */
export function drawDreamPlan(characterId: string, { theme = false, hasChat = true, known = [], random = Math.random }: { theme?: boolean; hasChat?: boolean; known?: ReadonlyArray<{ name: string; relation: string }>; random?: () => number } = {}): DreamPlan {
  const past = pastDreams(characterId);
  let direction: DreamDirection | undefined;
  let oddness: DreamOddness | undefined;
  let cast: DreamCast | undefined;
  if (!theme) {
    const used = past.flatMap(d => (d.direction ? [d.direction] : [])).slice(0, DREAM_RECENT_COUNT);
    const roll = random();
    oddness = roll < 0.6 ? "plain" : roll < 0.9 ? "one" : "wild";
    const own: DreamDirection | undefined = oddness === "wild" ? "absurd" : oddness === "one" ? "offkey" : undefined;
    const pool = DREAM_DIRECTIONS.filter(d => d !== "absurd" && d !== "offkey" && !used.includes(d) && (hasChat || d !== "memory"));
    direction = own && !used.includes(own) && random() < 0.5 ? own : pick(pool, random);
    const who = random();
    if (who < 0.2) cast = { kind: "friend" };
    else if (who < 0.45 && known.length) cast = { kind: "known", ...pick(known, random) };
  }
  const last = past[0];
  const chance = !hasChat || direction === "memory" || last?.shadow || last?.direction === "memory" ? 0 : last ? 1 / 2 : 1 / 3;
  return { ...(direction ? { direction } : {}), ...(oddness ? { oddness } : {}), ...(cast ? { cast } : {}), ...(random() < chance ? { shadow: true as const } : {}) };
}

export type DreamChatUse = "memory" | "shadow";
/** 這場夢怎麼用最近的私聊；沒有就不放 */
export function dreamChatUse(plan: { direction?: unknown; shadow?: unknown }): DreamChatUse | undefined {
  if (normalizeDreamDirection(plan.direction) === "memory") return "memory";
  return plan.shadow === true ? "shadow" : undefined;
}

/** 最近幾場夢的開頭；before：只算比這場早的（續寫舊的夢時，不把後來的夢算進去）。沒有回空陣列。 */
export function recentDreamLines(characterId: string, before?: { id: string; createdAt: number }): string[] {
  const dreams = pastDreams(characterId)
    .filter(d => d.opening && (!before || (d.id !== before.id && d.createdAt <= before.createdAt)))
    .slice(0, DREAM_RECENT_COUNT);
  if (!dreams.length) return [];
  return [
    "【最近做過的夢】只列開頭，用來避開：",
    ...dreams.map(d => `- ${d.direction ? `（${dreamDirectionLabel(d.direction)}）` : ""}${d.opening}`),
    "禁止重複上面這些夢的場景、身分和開場方式，換個說法也算重複。",
  ];
}

const WAKE_HEAD = 70, WAKE_TAIL = 40;
/** 上一次醒來寫的那段（節錄開頭和結尾）；before 同上。沒有回空字串 */
export function lastDreamWake(characterId: string, before?: { id: string; createdAt: number }): string {
  const mine = (item: Record<string, unknown>) => item.characterId === characterId && (!before || (item.id !== before.id && (Number(item.createdAt) || 0) <= before.createdAt));
  const wakes = [
    ...readList(DREAMS_KEY).filter(mine).map(d => ({ at: Number(d.createdAt) || 0, text: String(d.wakeStory ?? "") })),
    ...readList(DREAM_STORIES_KEY).filter(mine).map(s => ({ at: Number(s.createdAt) || 0, text: String(list(s.turns).find(t => t?.role === "wake")?.text ?? "") })),
  ].map(wake => ({ ...wake, text: wake.text.replace(/\s+/g, " ").trim() })).filter(wake => wake.text);
  const text = wakes.sort((a, b) => b.at - a.at)[0]?.text ?? "";
  return text.length > WAKE_HEAD + WAKE_TAIL ? `${text.slice(0, WAKE_HEAD)}…${text.slice(-WAKE_TAIL)}` : text;
}

type Names = { char: string; user: string };

/** 這場夢照誰的：抽到的方向、她寫的主題，或（舊的夢）前文 */
export type DreamBasis = { direction?: DreamDirection; seed?: string; oddness?: DreamOddness; cast?: DreamCast };

/** 這場夢的方向；給主題的夢只說照她寫的，舊的夢不加。 */
export function dreamDirectionLines(basis: DreamBasis, { user }: Names): string[] {
  if (basis.seed) return [`【這場夢的方向】以${user}寫的主題或開頭為準：世界、身分、年代、時間照${user}寫的，沒寫到的才由你補。`];
  if (!basis.direction) return [];
  const { label, rule, elsewhere } = DIRECTIONS[basis.direction];
  return [
    `【這場夢的方向】${label}`,
    rule,
    `具體是什麼樣子由你決定，要明確、寫得出細節，開場就看得出來；禁止選最先想到、最常見的那一種${elsewhere ? "，也禁止直接拿角色設定裡的職業和世界當場景" : ""}。整場照同一個方向，定下來的世界、身分、年代禁止中途換掉。`,
  ];
}

/** 這場夢有多怪。她給主題的照主題；舊的夢沒有，不加。 */
export function dreamOddnessLines(basis: DreamBasis, { user }: Names): string[] {
  if (basis.seed) return [`【這場夢有多怪】照${user}寫的主題：主題寫了怪事才怪；沒寫到，就當一段看得懂、前後有因果的故事寫，禁止硬加不合邏輯的事。`];
  if (!basis.oddness) return [];
  return [`【這場夢有多怪】${ODDNESS[basis.oddness].label}`, ODDNESS[basis.oddness].rule];
}
export const dreamOddnessShort = (oddness: DreamOddness) => ODDNESS[oddness].short;

/** 夢裡的其他人。給主題的照主題；舊的夢沒抽過，不加。 */
export function dreamCastLines(basis: DreamBasis, { char, user }: Names): string[] {
  if (basis.seed || !basis.oddness) return [];
  const lead = `主角還是${char}和${user}，這個人只在故事需要時出現，禁止搶掉兩人的戲。`;
  if (basis.cast?.kind === "known") {
    return [
      `【夢裡的其他人】${basis.cast.name}（${basis.cast.relation}）`,
      `${basis.cast.name}在這場夢裡可以是別的身分，不一定是原本的樣子。你只知道名字和這個關係，其他照這場夢新編；禁止寫出${basis.cast.name}的私事、秘密，或跟別人說過的話。${lead}`,
    ];
  }
  if (basis.cast?.kind === "friend") {
    return [
      "【夢裡的其他人】一個很熟的朋友",
      `這個人是為這場夢新編的，名字、樣子、怎麼熟起來的由你定；${char}在夢裡跟他很熟，覺得理所當然，不會去想他是誰。禁止用設定、世界設定或記憶裡已經有的人。${lead}`,
    ];
  }
  return [`【夢裡的其他人】沒有特別安排，故事放在${char}和${user}身上；路過的人一兩句帶過就好。`];
}

/** 醒來那段怎麼看待夢裡的其他人 */
export function dreamCastWakeRule(cast: DreamCast | undefined, { char }: Names): string[] {
  if (cast?.kind === "friend") return [`- 夢裡那個很熟的朋友，${char}其實不認識，也沒有這個人：醒來可以想不起那是誰，禁止說成真的認識的人。`];
  if (cast?.kind === "known") return [`- 夢裡的${cast.name}只是夢：醒來後兩人照原本的關係（${cast.relation}），禁止當成${cast.name}真的做過或說過夢裡的事。`];
  return [];
}

/** 夢裡哪些照設定、哪些可以換。只限夢裡。 */
export function dreamIdentityRule(basis: DreamBasis, { char, user }: Names): string {
  const by = basis.seed ? `${user}寫的主題` : basis.direction ? "這場夢的方向" : "這場夢的前文";
  return `- **夢裡的人**：${char}的性格、說話方式和對${user}的感情照上面的設定；身分、職業、世界、年代、兩人在夢裡怎麼認識，可以照${by}換，跟世界設定衝突時以${by}為準。${user}在夢裡是什麼人也可以由這場夢決定。這些只限這場夢，禁止當成你們真的發生過的事，也禁止說成${user}真的做過或說過。`;
}

/** 貼在最後的一句：方向離動筆的地方太遠，寫幾輪就會滑回平常的樣子。 */
export function dreamDirectionReminder(basis: DreamBasis, opened: boolean): string {
  if (basis.seed || !basis.direction) return "";
  return `（這場夢的方向：${dreamDirectionLabel(basis.direction)}。${opened ? "前文定下的世界、身分、年代照著寫下去，禁止中途換掉" : "開場就要看得出來"}；${basis.direction === "memory" ? "只圍著那一件事，細節可以變，禁止把聊天重演一遍" : "禁止拿你們聊過的事當主題或情節"}${basis.oddness ? `；${ODDNESS[basis.oddness].short}` : ""}。）`;
}
