import { clipText } from "./clip-text";
// lib/story-scripts.ts — 劇情 App 的十二本劇本：書名、開場欄位、步調，和寫給模型的開場設定。純資料與純函式。
// 欄位的「例如」只顯示在畫面上，不進提示詞（角色會照抄）。

export type StoryPace = "slow" | "normal" | "fast";
export type StoryScriptField = { id: string; label: string; hint: string; /** 角色不知道的事 */ secret?: boolean };
export type StoryScriptBook = {
  id: string;
  title: string;
  /** 書架上的兩行介紹 */
  blurb: [string, string];
  /** 寫給模型的：這本在寫什麼 */
  premise: string;
  fields: StoryScriptField[];
};
/** 存在劇情分線上的劇本：選了哪本、填了什麼 */
export type StoryScriptState = { bookId: string; answers: Record<string, string>; pace: StoryPace; /** 「隨機開始」抽到的季節、時段、地點 */ dice?: string[] };

const FEEL = (hint: string): StoryScriptField => ({ id: "feel", label: "我現在對他的感覺", hint });
const SECRET = (hint: string): StoryScriptField => ({ id: "secret", label: "他還不知道的事", hint, secret: true });

export const STORY_SCRIPT_BOOKS: readonly StoryScriptBook[] = [
  {
    id: "second-chance", title: "破鏡重圓", blurb: ["分開那幾年，", "誰都沒真的走遠。"],
    premise: "兩人在一起過，後來分開，現在又遇到。當年分開有說得通的原因，兩邊記得的版本不一樣。舊的習慣還在，信任要重新累積。",
    fields: [
      { id: "met", label: "以前怎麼認識", hint: "同一條巷子長大的鄰居" },
      { id: "parted", label: "怎麼分開", hint: "一封沒有回的信" },
      { id: "again", label: "這次怎麼重逢", hint: "下雨天，在巷口共撐一把傘" },
      FEEL("還在生氣，但會偷看他"), SECRET("我回來是為了找他"),
    ],
  },
  {
    id: "childhood-sweethearts", title: "青梅竹馬", blurb: ["太熟了，", "熟到不敢先開口。"],
    premise: "兩人從小一起長大，知道彼此很多小事。難的是從太熟走到不一樣，說破了怕連現在的都沒有。",
    fields: [
      { id: "since", label: "從什麼時候認識", hint: "幼稚園同一班" },
      { id: "habit", label: "一直有的習慣", hint: "他會幫我留最後一口" },
      { id: "shift", label: "最近哪裡不一樣了", hint: "他開始不敢看我" },
      FEEL("喜歡很久了，沒有說"), SECRET("我收到外地的工作邀請"),
    ],
  },
  {
    id: "contract", title: "契約關係", blurb: ["條款寫得很清楚，", "只漏了心動。"],
    premise: "兩人因為各自的需要簽了約，條件和期限都講明。相處超出條款以後，誰都不確定對方是照約定做，還是真心。",
    fields: [
      { id: "deal", label: "簽了什麼約", hint: "陪他出席半年的家族聚會" },
      { id: "why", label: "我為什麼答應", hint: "需要一間工作室" },
      { id: "rule", label: "最重要的一條規矩", hint: "不過問對方的私事" },
      FEEL("想把界線守好"), SECRET("我早就不需要這份錢了"),
    ],
  },
  {
    id: "enemies-to-lovers", title: "敵對變戀人", blurb: ["站在兩邊的人，", "偏偏最懂對方。"],
    premise: "兩人立場相反，各有道理，誰都不是壞人。交手久了反而最看得懂對方，立場和心意要拉扯，禁止突然就不計較。",
    fields: [
      { id: "sides", label: "我們各站在哪一邊", hint: "兩間搶同一個案子的事務所" },
      { id: "grudge", label: "結過什麼仇", hint: "他搶走我準備三個月的提案" },
      { id: "forced", label: "這次為什麼得一起", hint: "被派去同一個展覽" },
      FEEL("不服氣，又有點佩服"), SECRET("那次檢舉不是我寫的"),
    ],
  },
  {
    id: "reunion", title: "久別重逢", blurb: ["車進站的時候，", "一眼就認出來。"],
    premise: "兩人以前認識，沒有在一起過，後來斷了聯絡，很久以後又見到。空白的那幾年各自過了什麼，要一點一點補上。",
    fields: [
      { id: "before", label: "以前是什麼關係", hint: "坐隔壁的同學" },
      { id: "lost", label: "怎麼斷了聯絡", hint: "他搬家，沒有留地址" },
      { id: "again", label: "在哪裡遇到", hint: "月台的另一邊" },
      FEEL("很高興，裝得很鎮定"), SECRET("我一直留著他的東西"),
    ],
  },
  {
    id: "living-together", title: "同居日常", blurb: ["多一個杯子，", "多一盞等門的燈。"],
    premise: "兩人住在同一個屋簷下。事情都從生活裡來：家務、作息、錢、客人、誰先睡。靠近和摩擦都在小事裡。",
    fields: [
      { id: "how", label: "為什麼住在一起", hint: "合租，房東只剩這一間" },
      { id: "days", label: "住多久了", hint: "第三個星期" },
      { id: "clash", label: "最合不來的地方", hint: "他六點起床，我三點睡" },
      FEEL("有他在比較好睡"), SECRET("租約只剩一個月"),
    ],
  },
  {
    id: "mystery", title: "懸疑", blurb: ["鑰匙在他手上，", "他沒有說。"],
    premise: "有一件事沒有說清楚，兩人一起查，也各自瞞著一點。線索都要前後對得上，查到什麼就能用什麼，禁止最後才冒出前面沒出現過的關鍵。",
    fields: [
      { id: "case", label: "發生了什麼事", hint: "舊書店半夜亮過燈" },
      { id: "role", label: "我怎麼捲進來", hint: "書店是外婆留下的" },
      { id: "doubt", label: "他哪裡可疑", hint: "他有一把不該有的鑰匙" },
      FEEL("想相信他，又不敢"), SECRET("我看見他那天也在"),
    ],
  },
  {
    id: "historical", title: "古風", blurb: ["一把舊扇子，", "等一場花開。"],
    premise: "故事在古代，角色卡的個性和關係照舊，身分換成那個時代的。器物、稱呼、規矩都照那個時代，禁止出現現代的東西和說法。",
    fields: [
      { id: "era", label: "什麼樣的時代", hint: "太平年間的水鄉" },
      { id: "who", label: "我們各是什麼身分", hint: "他是畫師，我是茶行的女兒" },
      { id: "met", label: "怎麼遇上的", hint: "他來借一盞燈" },
      FEEL("覺得他有心事"), SECRET("家裡已經在替我說親"),
    ],
  },
  {
    id: "marriage-before-love", title: "先婚後愛", blurb: ["名字先寫在一起，", "心慢慢才到。"],
    premise: "兩人已經結婚，但還不熟。名分是真的，感情還沒到。要寫的是從客氣到把對方算進自己生活裡的過程。",
    fields: [
      { id: "why", label: "為什麼結婚", hint: "兩家的長輩早就說好" },
      { id: "days", label: "結婚多久了", hint: "第二天" },
      { id: "line", label: "說好的界線", hint: "各睡各的房間" },
      FEEL("客氣，有一點好奇"), SECRET("我小時候見過他"),
    ],
  },
  {
    id: "fake-dating", title: "假裝情侶", blurb: ["說好只演到月底，", "沒說演完怎麼辦。"],
    premise: "兩人在別人面前假裝在一起，說好何時結束。有人看著的時候要演，沒人的時候才是真的反應，兩邊會越來越分不清。",
    fields: [
      { id: "why", label: "為什麼要假裝", hint: "同學會不想一個人去" },
      { id: "until", label: "說好演到什麼時候", hint: "月底" },
      { id: "audience", label: "要瞞過誰", hint: "他的妹妹" },
      FEEL("演得太順了，有點慌"), SECRET("其實是我先提議的"),
    ],
  },
  {
    id: "amnesia-reunion", title: "失憶重逢", blurb: ["他忘了你，", "卻記得你愛喝什麼。"],
    premise: "他忘了和對方有關的一段事，其他記得好好的。忘掉的原因是故事開始前的事，禁止再發生一次。身體記得的習慣會先跑出來，記憶不會一下子全部回來。",
    fields: [
      { id: "were", label: "以前是什麼關係", hint: "在一起兩年" },
      { id: "forgot", label: "他忘了哪一段", hint: "認識我以後的事" },
      { id: "again", label: "這次怎麼遇到", hint: "他走進我打工的店" },
      FEEL("想靠近，又怕嚇到他"), SECRET("他忘掉之前，我們在吵架"),
    ],
  },
  {
    id: "custom", title: "自己寫", blurb: ["空白的一本，", "開頭由你決定。"],
    premise: "照使用者寫的開頭和關係走。",
    fields: [
      { id: "place", label: "在哪裡、什麼時候", hint: "冬天的海邊小鎮" },
      { id: "us", label: "我們是什麼關係", hint: "他是我的房東" },
      { id: "start", label: "從哪件事開始", hint: "停電的晚上" },
      FEEL("還說不上來"), SECRET("我只打算住到春天"),
    ],
  },
];

export const STORY_PACES: ReadonlyArray<{ id: StoryPace; label: string; /** 寫滿幾段以後才可能走到結局 */ minTurns: number; rule: string }> = [
  { id: "slow", label: "慢慢來", minTurns: 30, rule: "慢慢來：多寫日常和小事，感情一次只往前一點點。" },
  { id: "normal", label: "剛剛好", minTurns: 18, rule: "適中：日常和有事發生的段落交錯。" },
  { id: "fast", label: "快一點", minTurns: 10, rule: "快一點：每一段都要有新的事發生，但感情的轉變照樣要有原因。" },
];

export const storyScriptBook = (id: string | undefined): StoryScriptBook | undefined => STORY_SCRIPT_BOOKS.find(book => book.id === id);
export const storyPace = (id: string | undefined) => STORY_PACES.find(pace => pace.id === id) ?? STORY_PACES[1];
export const storyScriptCover = (id: string, dark = false): string => `/art/story-scripts/cover-${id}${dark ? "-dark" : ""}.webp`;

const DICE = [["春天", "夏天", "秋天", "冬天"], ["清晨", "中午", "傍晚", "深夜"], ["屋簷下", "路上", "水邊", "人很多的地方", "高處", "門口", "廚房", "院子裡"], ["晴天", "下雨", "起風", "陰天"]];
/** 「隨機開始」：在本機抽季節、時段、地點、天氣，不打 API；沒有這個，每次空白開場會很像 */
export const rollStoryDice = (rand: () => number = Math.random): string[] => DICE.map(list => list[Math.floor(rand() * list.length) % list.length]);

/** 使用者填的一格：收成一行、限長 */
export const cleanScriptAnswer = (value: string): string => clipText(oneLine(value), 120);
const oneLine = (value: string): string => value.replace(/\s+/g, " ").trim();

export function storyScriptPrompt(script: StoryScriptState, names: { char: string; user: string }): string {
  const book = storyScriptBook(script.bookId);
  if (!book) return "";
  const { char, user } = names;
  const filled = book.fields.map(field => ({ field, value: cleanScriptAnswer(script.answers?.[field.id] ?? "") }));
  // 欄位名在畫面上用「我／他」，給模型要寫清楚是誰
  const label = (field: StoryScriptField) => field.id === "feel" ? `${user}現在對${char}的感覺（${user}自己寫的，${char}不知道）`
    : field.secret ? `${char}還不知道的事（只有${user}知道）` : field.label.replace(/我們|我|他/g, word => word === "我們" ? "兩人" : word === "他" ? char : user); // 一次換完，名字裡的「我」「他」不會再被換掉
  const empty = filled.filter(item => !item.value && item.field.id !== "feel" && !item.field.secret).map(item => label(item.field));
  return [
    `# 劇本《${book.title}》`,
    book.premise,
    ...filled.filter(item => item.value).map(item => `- ${label(item.field)}：${item.value}`),
    filled.some(item => item.value) ? `- 上面填的是${user}自己寫的：「我」是${user}，「他」是${char}。` : "",
    empty.length ? `- 沒寫的由你依角色卡和上面寫好的補上：${empty.join("、")}。要說得通，開場後就固定，記進故事檔案，之後禁止改。` : "",
    script.dice?.length ? `- 開場的時候：${script.dice.join("、")}。跟上面寫好的衝突時照上面的。` : "",
    `- 步調${storyPace(script.pace).rule}`,
    `- 角色卡的個性、說話方式照舊；${char}和${user}的過去照這本劇本，跟角色卡或記憶不同時以劇本為準。`,
  ].filter(Boolean).join("\n");
}

export const storyScriptOpening = (script: StoryScriptState, name: string): string =>
  `照劇本《${storyScriptBook(script.bookId)?.title ?? ""}》寫開場第一段，由${name}這一邊帶起，寫到可以讓使用者接話的地方停下。`;
