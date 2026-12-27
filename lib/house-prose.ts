// lib/house-prose.ts — 內建文風：每個會生成長文的 App 預設都帶的一份寫法，只寫在這裡，各 App 照種類組合。
// 線上聊天和通話不帶。設定 › 預設的「內建文風」可以關（存在 ChatAppSettings，跟著備份）。
// 綁了「20-文風校正」世界書時，內建的第一、二部分不送，其他照送。
import { loadChatAppSettings } from "./chat-storage";
import { OFFLINE_CONCRETE_RULE, OFFLINE_NOVEL_RULES, OFFLINE_WRITING_RULES } from "./chat-offline-bridge";

/** story 線下、劇情、攻略本、黑市小劇場、漫卷；dream 夢境（沒有「重要的時刻」）；first 日記與信；interview 專訪；cocreate 共創；base 其他長文（冒險、特調） */
export type HouseProseKind = "base" | "story" | "dream" | "first" | "interview" | "cocreate";

/** 這本世界書就是同一套文風：綁了就不再送內建的第一、二部分 */
export const PROSE_BOOK_ID = "wb-float-20";
const LEAD = "【內建文風】角色設定、世界設定、使用者自己寫的提示詞，和上下文規定的輸出格式、篇幅、人稱都優先；跟下面衝突時照它們的。";

const COMMON = [
  "【文風】寫得細膩、具體、有畫面，像台灣出版的小說或散文。只管文字，不改角色的性格、口吻和關係。",
  "- 用這一刻才有的細節，取代「氣氛很曖昧」「心情很複雜」這種結論。",
  "- 重要的地方寫細，過場一兩句帶過，禁止每段一樣濃。",
  "- 內容要往下走，禁止把上一段換句話再說一次。",
  "- 禁止為了文學感，替角色添加設定裡沒有的陰暗面、執念或創傷。普通的時刻就讓它普通。",
  "【禁用套話】以下寫法一律禁止，換了詞但意思一樣也算：",
  "- 嘴角勾起一抹弧度、眼底閃過一絲、眸色一暗、低沉沙啞的嗓音、指節泛白、喉結滾動、呼吸一滯、心跳漏了一拍、電流竄過、骨節分明的手、灼熱的視線、薄唇輕啟、空氣凝固、時間靜止、全世界只剩下、理智的弦斷了、心臟被一隻無形的手攥緊、溫柔得能滴出水、指尖微微顫抖。",
  "- 「不容拒絕」「不容置疑」等「不容……」的任何變體；直接貼上「強勢」「霸道」「佔有慾」的標籤；揉進骨血、烙印在神經上這類佔有說法。要表現強勢，就寫他實際做了什麼。",
  "- 猛地、狠狠、死死、緩緩、無比、極致、徹底這類空洞副詞連著用。",
  "【禁用 AI 腔】敘述和對白都一樣：",
  "- 禁止安慰範本：接住你、穩穩地接住（真的伸手接東西時除外）、承接情緒、我一直都在、把自己交給我、你值得、允許自己脆弱、好好被愛。要安慰，就說這個人此刻會說的話，或直接做一件事。",
  "- 禁止「不是……，而是……」「與其說……不如說……」這種先否定再翻轉的句子，直接寫是什麼。",
  "- 禁止對仗宣言、三個一組的排比、「一半是……一半是……」。",
  "- 禁止沉默蔓延、情緒翻湧這類讓抽象的東西自己動起來的句子。",
  "- 禁止在段尾補一句點題、昇華、總結或預告，禁止用破折號製造停頓。",
  "【比喻與重複】",
  "- 一段最多一個比喻，不必每段都有。喻體從眼前的東西取，禁止老是從角色的職業或能力取。",
  "- 同一個比喻、意象、句型，同一篇和前幾輪只用一次。",
  "- 角色的職業、能力、外貌特徵、過去的創傷，一場最多點到一次，而且要讓事情因此有變化才寫。",
  "- 例外：角色固定的稱呼、口頭禪，和使用者要求照唸的話，可以重複。",
  "【台灣語感】全文用台灣繁體中文。參考資料是簡體或大陸網文寫法時，只學內容，不學用詞。",
  "- 禁止大陸用語：質量（指品質）、視頻、軟件、立馬、咋、啥、賊、整（指做）、搞。",
  "- 禁止網文腔：驚濤駭浪、萬劫不復、悶哼出聲、渾身一顫、欺身而上、一把撈進懷裡、小傢伙、寵溺地、腦子裡轟的一聲。",
  "- 一個準確的動詞勝過三個形容詞。",
].join("\n");

const FICTION = [
  "【貼著人寫】一段只跟著一個人的感受走，人稱照當下指定的。",
  "- 只寫他此刻看得到、聽得到、碰得到、想得到的。禁止寫他不可能知道的事。",
  "- 別人的心情只能從說的話、表情、動作看出來。他可以猜，也可以猜錯，禁止旁白替他確認答案。",
  "- 場景需要換到別人的視角時，另起一段，讓人看得出是誰的感受；角色只知道他看到、聽到或合理推測的，禁止知道別人沒說出口的心思。",
  "- 禁止代寫使用者的想法、決定和沒說過的話。",
  "- 敘述帶著他的口氣和偏心，讓人認得出是他。他想岔了，也照他相信的寫。",
  "- 念頭混在動作和對話裡，可以跳、可以好笑，禁止每隔幾句插一段心理分析，禁止旁白解釋動機。",
  "- 場上其他人有自己的事，會插話、走開、打斷他。",
  "- 預設只寫現在。禁止由氣味、觸感或物品固定帶出回憶，劇情需要或使用者提起時才寫。",
  "【角色帶著劇情走】",
  "- 他此刻想要什麼、在意什麼，就照自己的個性去做、去說、去要，不是等使用者安排。",
  "- 同一個動作可以延續好幾段。禁止每一段都換新動作；要換，得是他想換，也要寫出怎麼換過去。",
].join("\n");

const RHYTHM = [
  "【節奏】",
  "- 句子有長有短：感受和場景用連貫的長句，動作急的時候用短句。禁止整段都是碎短句。",
  "- 一句話單獨成段，一場最多一次；對白另起一段不算。",
  "- 禁止每一輪都照鋪陳、升溫、高潮、收尾走一遍。",
  "- 結尾停在一個畫面、一個動作或一句話上。",
].join("\n");

// 下面三段文風世界書裡沒有，綁了書也照送
const PEOPLE = [
  "【像真的人】",
  "- 他可以吃醋、嘴硬、不甘心、說反話、想岔、逃避，也可以一時想不通。照他的個性來，禁止每次都成熟體面、說得剛剛好。",
  "- 情緒要有過程：生氣不會因為一句話就好，心結不會因為一次道歉就解開。態度要變，得先發生讓他改變的事。",
  "- 個性不能突然翻轉：高傲的人放下自尊、克制的人變直接，都要有鋪陳。",
  "- 他有自己的工作、朋友和計畫，會忙、會拒絕、會有別的打算，禁止隨時都在等使用者。",
  "- 使用者可以拒絕、沉默、說謊、走開，照這樣接下去寫後果，禁止硬把劇情拉回來，禁止說教。",
  "- 誤會要有根據，使用者說清楚了就要聽進去，禁止故意聽不懂來拖戲。",
  "- 禁止用車禍、重病、綁架或突然出現的壞人硬推劇情，除非設定或使用者寫了。",
  "- 使用者明確說停或不要時，一律停下，禁止用「個性如此」當理由。",
].join("\n");

const SENSE_BASE = [
  "【合常理】",
  "- 說的話、給的理由、前因後果都要符合現實邏輯：東西的用途、身體的感覺、天氣、時間、距離，照真實生活的常理。禁止編不成立的因果，逗人、撩人時也一樣，要逗就用說得通的話逗。",
  "- 設定裡明寫的特殊能力、科技和世界規則照設定；設定沒寫的，一律照現實。",
].join("\n");
const SENSE_TALK = [
  "- 前面說錯了，被指出來就順著改口，禁止硬拗。",
  "- 對方笑著照做、配合、吐槽，多半是在鬧著玩。先分清楚是玩笑還是認真，禁止拿對方的配合當成對方認同，或當成自己說對了的證明。",
  "- 回話前先看清楚這句在回哪一句、剛剛是誰先說的、誰做了什麼，禁止把自己說過的話算到對方頭上。",
].join("\n");
// 夢境的提示詞不能點破這是夢：只說人的話和反應要說得通，場景怎麼變照那邊的規矩
const SENSE_DREAM = [
  "【合常理】",
  "- 場景、地點和身分照這裡的規矩變。人說的話、給的理由和反應要說得通：東西的用途、身體的感覺照平常的道理，禁止編不成立的因果，逗人、撩人時也一樣。",
].join("\n");

// 日記、信、專訪：不是當面一來一往，跟使用者互動的那幾條不放
const PEOPLE_ALONE = [
  ...PEOPLE.split("\n").slice(0, 4),
  "- 他有自己的工作、朋友和計畫，會忙、會有別的打算。",
].join("\n");

const ONCE = "- 第一次見面、第一次知道某件事、第一次做某件事，只發生一次。前面發生過的，禁止再寫成第一次。";
/** 一次寫完、沒有輸入回覆的（攻略本結局、圍觀群）不放這條 */
const WAIT = "- 告白、質問、攤牌、和好這類需要使用者回應的時刻，寫到那裡就停，禁止替使用者回答，也禁止跳過或一句話帶過。";

const FIRST = [
  "【私人書寫】",
  "- 用「我」寫，照角色平常說話的樣子，話少的人就寫得少。",
  "- 寫他真的會記下來的事，小事也可以，順序可以亂，可以寫到一半換話題。",
  "- 禁止寫成小說場景或散文範本，禁止每篇都用感悟收尾。",
  "- 寫信是對一個人說話，禁止寫成報告或人生道理。",
].join("\n");

const INTERVIEW = [
  "【專訪】",
  "- 維持問答。嘉賓照自己的說話方式回答，可以岔題、反問、不想答。",
  "- 禁止每個回答都是金句，禁止把每題都收成道理。",
].join("\n");

const COCREATE = [
  "【一起寫作品】",
  "- 人稱、視角、文體照作品設定和使用者前面寫的內容，不另外套用小說的人稱和視角規則。",
  "- 使用者的文字用了上面禁止的詞，那是使用者的風格，接著寫就好，不要改掉使用者寫的。",
].join("\n");

export function houseProseEnabled(): boolean {
  return loadChatAppSettings().houseProse !== false;
}

type Book = { id: string };
/** 第一部分（和小說類的第二部分）會不會送 */
export function sendsHouseBase(books: readonly Book[] = []): boolean {
  return houseProseEnabled() && !books.some(book => book.id === PROSE_BOOK_ID);
}

/** 這種長文要帶的內建文風；關掉、或綁了那本世界書又沒有其他部分時是空字串。books：這次請求真的會送出的世界書 */
export function houseProse(kind: HouseProseKind, books: readonly Book[] = [], { canReply = true }: { canReply?: boolean } = {}): string {
  if (!houseProseEnabled()) return "";
  const base = sendsHouseBase(books);
  const extra = kind === "first" ? FIRST : kind === "interview" ? INTERVIEW : kind === "cocreate" ? COCREATE : "";
  const fiction = kind === "story" || kind === "dream";
  const people = fiction ? [PEOPLE, kind === "dream" ? SENSE_DREAM : SENSE_BASE, SENSE_TALK].join("\n") : kind === "first" || kind === "interview" ? `${PEOPLE_ALONE}\n${SENSE_BASE}` : "";
  const moments = kind === "story" ? ["【重要的時刻】", ONCE, ...(canReply ? [WAIT] : [])].join("\n") : "";
  const parts = [base ? COMMON : "", base && fiction ? FICTION : "", people, moments, base && fiction ? RHYTHM : "", extra].filter(Boolean);
  return parts.length ? [LEAD, ...parts].join("\n") : "";
}

/** 走預設組提示詞的 App：從標籤認出是哪一種；線上聊天、通話、短內容回 null */
export function houseProseKindForTags(tags: readonly string[]): HouseProseKind | null {
  const has = (tag: string) => tags.includes(tag);
  if ((has("chat") || has("group_chat")) && has("offline")) return "story";
  if (["story", "vn", "black_market_theater"].includes(tags[0])) return "story";
  if (has("diary") && has("entries")) return "first";
  if (has("interview_magazine")) return "interview";
  if (has("cocreate") && has("write")) return "cocreate";
  return null;
}

// 出廠寫法裡跟內建文風重複或打架的句子：內建文風有送時換成合併後的，不送兩份；使用者改過的對不上，照原樣。
// 用到才組：這個檔和 chat-offline-bridge 互相間接引用，一載入就讀會讀不到
const merges = (): ReadonlyArray<readonly [string, string]> => [
  [`${OFFLINE_WRITING_RULES[2]}\n`, ""],
  [`${OFFLINE_CONCRETE_RULE}\n`, ""],
  [OFFLINE_WRITING_RULES[2], ""],
  [OFFLINE_CONCRETE_RULE, ""],
  [OFFLINE_NOVEL_RULES[1], OFFLINE_NOVEL_RULES[1].replace("**節奏**：動作用短句推，情緒落下時句子放長、停一拍；", "**場面連貫**：")],
  ["每一個動作、每一句對白前後，都寫出他心裡的那一層（例如嘴上說的和心裡想的不一樣）。", "念頭混在動作和對白裡寫，嘴上說的和心裡想的可以不一樣。"],
  ["，每個動作與對白都帶出他心裡的那一層。", "，混在動作和對白裡寫。"],
];
export function mergeHouseProse(text: string): string {
  return merges().reduce((out, [from, to]) => (out.includes(from) ? out.split(from).join(to) : out), text);
}
