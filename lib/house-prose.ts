// lib/house-prose.ts — 內建文風：每個會生成長文的 App 預設都帶的一份寫法，只寫在這裡，各 App 照種類組合。
// 送出的順序跟設定裡看到的不一樣：照 ORDER 重排、搬兩條，最後才加「### 」（titledProse）；出廠文字和存檔都不動。
// 線上聊天和通話不帶。設定 › 預設的「內建文風」可以關（存在 ChatAppSettings，跟著備份）。
// 綁了「文風校正」世界書時，書裡一字不差寫過的那幾條不再送一次，其他照送：書的內容會改，不假設書裡一定有哪一條。
import { swapWholeLines } from "./whole-line";
import type { WorldBookEntry, WorldBookScene } from "./settings-types";
import { entryInScenes } from "./worldbook-scenes";
import { withoutToneLines } from "./tone-rule-text";
import { BODY_NUMBERS_RULE } from "./plain-talk";
import { notYetRule, PLAIN_PERSON_LINES } from "./writing-habits";
import { HELPER_RULE, WHO_DOES_WHAT_RULE } from "./who-does-what";
import { loadChatAppSettings, saveChatAppSettings } from "./chat-storage";
import { OFFLINE_CONCRETE_RULE, OFFLINE_NOVEL_RULES, offlineProseRules, OFFLINE_WRITING_RULES, TURN_SMALL_WORDS_RULE } from "./chat-offline-bridge";

/** story 線下、劇情、攻略本、黑市小劇場、漫卷；dream 夢境（沒有「重要的時刻」）；first 時光信；diary 日記；interview 專訪；cocreate 共創；base 其他長文（冒險、特調） */
export type HouseProseKind = "base" | "story" | "dream" | "first" | "diary" | "interview" | "cocreate";

/** 這本世界書就是同一套文風（舊的固定 id，見 isProseBook） */
export const PROSE_BOOK_ID = "wb-float-20";
export const HOUSE_PROSE_LEAD = "【內建文風】角色設定、世界設定、使用者自己寫的提示詞，和上下文規定的輸出格式、篇幅、人稱都優先。使用者在 App 裡選的文風或寫法，在節奏、內心和動作的比重、對白多寡、輕重上優先。下面每一條「禁止」、禁用套話、禁用 AI 腔、不代寫使用者、不重複比喻，選了哪種寫法都照樣有效。使用者的世界書、角色卡明寫了不同做法，或使用者在對話中直接提出要求時，只有那一條照它們，其他的禁止照舊有效。";

const STYLE_NOVEL = "像台灣出版的小說";
/** 日記：正面的引導換成寫給自己，底下的禁止照舊 */
const STYLE_DIARY = "像他寫給自己看的日記，細節從他會注意的小事取，長短和口氣照他平常的習慣";
/** 信：同樣只換正面的引導 */
const STYLE_LETTER = "像他寫給收信那個人的信，細節從他會注意的小事取，長短和口氣照他平常的習慣";

/** 禁用套話照種類拆成小組：詞一個都不刪 */
const STOCK_GROUPS: readonly string[] = [
  "- 佔有、霸總：囚籠、牢籠、掠奪、上位者、拆吃入腹、不由分說、肆無忌憚、毫無保留、毫無防備、不給對方任何猶豫或退避的餘地、嚴絲合縫、危險地瞇起眼、最危險的地帶、溫柔的偽裝、照鏡子看見他留下的印記；拿「女人」代稱使用者。",
  "- 身體反應：指節泛白、喉結滾動、呼吸一滯、心跳漏了一拍、電流竄過、指尖微微顫抖、令人頭皮發麻、四肢百骸、呼吸交纏、酥麻、蹭了蹭、整個人都軟了、硬生生嚥了回去、布滿淚痕的臉。改寫這個人此刻才有的反應。",
  "- 眼神、聲音、外貌：嘴角勾起一抹弧度、眼底閃過一絲、眸色一暗、低沉沙啞的嗓音、骨節分明的手、灼熱的視線、薄唇輕啟、溫柔得能滴出水、獨有的冷冽氣息、一字一頓、聲音帶著蠱惑、像被砂紙打磨過的聲音、低啞到了極點、眼睛失焦、凌厲的線條、纖細的腰肢。改寫他看了哪裡、話怎麼說出口。",
  "- 氣氛、感嘆：空氣凝固、時間靜止、全世界只剩下、理智的弦斷了、心臟被一隻無形的手攥緊、像一張密不透風的網、要命（包括要命處）、沒有半分要……的意思、精準到令人髮指、那一刻、終於明白、這才意識到。改寫眼前真的發生的事。",
  "- 油膩樣板：壁咚、捏下巴、湊在耳邊低語（貼著耳朵說、氣息拂過耳邊都算）、邪魅一笑、禁慾系美感、霸道氣場。要親近，就寫兩個人當下實際的距離和動作，多親近都可以。",
  "- 極端的深情話：把命都給他、把命都給你、怎麼這麼招人，敘述和對白都算。情緒再重，也用這個人平常會說的話講。",
  "- 「不A不B」套話：敘述裡禁止用湊出來的四字詞形容動作、語氣、神情，不輕不重、不偏不倚、不急不慢、不慌不忙都算。直接寫他實際多快、多用力。正常的否定句不算。",
  "- 塑料詞：古井無波、深不見底、幾不可聞、毫不拖泥帶水；「無奈」禁止當套話用。寫看得到、聽得到的樣子。",
  "- 貼標籤：敘述禁止用初戀臉，或地域、群體的標籤代替描寫，角色自己說的話不算。寫這個人實際的樣子。",
  "- 旁白和對白都禁止一直強調自己或彼此是成年人，禁止拿「成年人」「成年男人」當標籤、當理由反覆講。直接說當下真正的理由。",
  "- 解剖詞：前臂肌腱、咬肌、骨骼橫截面、神經纖維；「神經」禁止當套話用，角色設定有寫的照寫。寫外表看得到的樣子。",
  "- 膽子、還敢：膽子大了、膽子肥了、膽子不小、膽子見長，或拿「還敢……」「看你還有沒有那個膽子」居高臨下逗人、半威脅。直接說他自己的反應。",
  "- 火的套話：點火、惹火、撩起火、玩火、滅火，拿來講情慾、逗弄都算，換成同類的說法也算；真的起火、滅火照寫。寫他實際的反應。",
];
/** 2027-01-01 補的兩組：膽子、火 */
const ADDED_STOCK = STOCK_GROUPS.slice(-2);
/** 拆成小組之前的那一整行：有它也算看過加了那幾行的版本 */
const STOCK_BEFORE_GROUPS = "- 嘴角勾起一抹弧度、眼底閃過一絲、眸色一暗、低沉沙啞的嗓音、指節泛白、喉結滾動、呼吸一滯、心跳漏了一拍、電流竄過、骨節分明的手、灼熱的視線、薄唇輕啟、空氣凝固、時間靜止、全世界只剩下、理智的弦斷了、心臟被一隻無形的手攥緊、溫柔得能滴出水、指尖微微顫抖、囚籠、牢籠、獨有的冷冽氣息、掠奪、令人頭皮發麻、像一張密不透風的網、四肢百骸、一字一頓、危險地瞇起眼、聲音帶著蠱惑、最危險的地帶、肆無忌憚、毫無保留、要命（包括要命處）、不偏不倚、沒有半分要……的意思、毫無防備、吞拆入腹、上位者、嚴絲合縫、不給對方任何猶豫或退避的餘地、像被砂紙打磨過的聲音、照鏡子看見他留下的印記、呼吸交纏、溫柔的偽裝、低啞到了極點、眼睛失焦、精準到令人髮指、布滿淚痕的臉、不輕不重、凌厲的線條、硬生生嚥了回去、纖細的腰肢、酥麻、不由分說、蹭了蹭、整個人都軟了、那一刻、終於明白、這才意識到；拿「女人」代稱使用者。";
const COMMON_LINES = {
  weight: "- 重要的地方寫細，過場一兩句帶過，禁止每段一樣濃。禁止連續三段寫同一種東西，禁止每句對話都配一句形容語氣的話，禁止把五感逐一列一遍。",
  stock: STOCK_GROUPS.join("\n"),
  comfort: "- 禁止安慰範本：接住你、穩穩地接住（真的伸手接東西時除外）、承接情緒、我一直都在、把自己交給我、你值得、允許自己脆弱、好好被愛、單獨一句「我在」（對方真的問在不在時才說）。要安慰，就說這個人此刻會說的話，或直接做一件事。",
  abstract: "- 禁止沉默蔓延、情緒翻湧這類讓抽象的東西自己動起來的句子，寫看得到的動作和東西。禁止替他解說心事或動機的旁白：只有他自己知道、他甚至……、無時無刻不在提醒他……、這份溫柔底下藏著……。禁止提醒讀者：他沒注意到、他不知道的是。",
  image: "- 一段最多一個比喻，不必每段都有。喻體從眼前的東西取，禁止老是從角色的職業或能力取。禁止拿網、火焰、潮水、電流當通用比喻。",
  repeat: "- 同一個比喻、意象、句型，同一篇和前幾輪只用一次。",
  mainland: "- 禁止大陸用語：質量（指品質）、視頻、軟件、立馬、咋、啥、賊、整（指做）、搞、倍兒、實打實、大概率。",
  detail: "- 用這一刻才有的細節，取代「氣氛很曖昧」「心情很複雜」這種結論。動作只留帶著情緒或看得出個性的那一筆，拿掉也不影響的景物不寫。禁止用說明書口吻交代力道和分寸，寫動作的結果，放慢寫特寫時也一樣。",
  forward: "- 內容要往下走，禁止把上一段換句話再說一次，也禁止為了拉長把同一層意思換句話講好幾遍。這一層說完就接著眼前的事往下寫，不是每一輪都要加新的事。",
  dark: "- 禁止為了文學感或顯得複雜，替角色添加設定裡沒有的陰暗面、執念或創傷。普通的時刻就讓它普通。",
  adverbs: "- 猛地、狠狠、死死、緩緩、無比、極致、徹底這類空洞副詞連著用；輕輕、微微、故意這類詞一輪用超過一次。",
  reaction: "- 禁止用現成的身體反應起筆或交代情緒：攥緊手、瞪大眼、瞳孔一縮、倒抽一口氣、身體一僵、眉頭一皺。改寫這個人此刻才有的反應。",
  reply: "- 禁止先肯定、打分數、捧場再回應：說得對、問得好、很棒。也禁止簽收式的話：收下了、記在心裡了。說這個人自己的感受、喜好或意見；真心欣賞照個性說。",
  flip: "- 禁止先否定再翻轉的句子：不是……，而是……、與其說……不如說……、這不叫……這叫……、你不是……你只是……。直接寫是什麼。",
  contrast: "- 禁止硬湊對比來評角色：嘴上……倒是……、剛才還……這會兒……、更／最／真正／令人……的是……、說不清是……還是……。只寫他說了什麼、做了什麼；嘴硬心軟這類反差，讓讀的人自己看出來。",
  turn: "- 禁止拿倒是、反倒、偏偏、居然硬做轉折；事情真的出乎意料才用。",
  opening: "- 禁止第一句先替整段下結論。開頭從他的新反應、動作或直接回話切進去，讓事情往前走一點。",
  ends: "- 禁止在段尾補一句點題、昇華、總結或預告。停在一個具體的動作、眼前的細節或順口的一句上，可以沒說完。",
  vows: "- 禁止習慣性用表態、承諾、宣誓收尾，禁止用好不好、行不行收尾。平常收尾禁止擺出等對方回話的樣子，寫完就停；真的有事要問照樣問，到了真的需要使用者回應的時刻，寫到那裡停下來等。",
  dash: "- 禁止用破折號製造停頓，要停就斷句。",
  parallel: "- 禁止對仗宣言、三個一組的排比、「一半是……一半是……」。照平常說話的句子寫。",
  explain: "- 對白禁止像說明書，把前因後果和自己的動機解釋一遍。對白帶著當下的顧慮、掩飾、試探或偏心，可以欲言又止。",
  accuse: "- 禁止用「是誰……」「到底是誰……」這種句型追究以前的事、逼人承認。有火氣或想追究，從眼前的東西、沉默或平實的一句話切入，照個性來。",
  mold: "- 禁止套霸總、高冷、深情的通用樣板，禁止把人設的形容詞直接念出來，禁止寫久了變成另一個人。設定裡的不同面都用得到，看當下這件事露出哪一面；禁止每次都是同一種反應。",
};
/** 送出時排在「重要的地方寫細」後面（moveLines） */
const PROSE_SPREAD = "- 段落長短要有變化，禁止每段一樣長，禁止每段都照總說、分點、總結寫。";
/** 後來加的整行：存過舊版的人送出時補上（見 withAddedLines） */
const ADDED_COMMON: readonly string[] = [
  PROSE_SPREAD,
  ...PLAIN_PERSON_LINES,
];
/** 再後來加的一批（句型、敘事）：存過更早版本的人一樣補上 */
const ADDED_PATTERNS: readonly string[] = [
  "- 禁止連著否定：沒有……沒有……、沒有……也沒有……、沒……沒……、沒……也沒……、不是……是……。直接寫有什麼、是什麼。",
  "- 禁止翻譯腔的連接詞：在於……而非在於……、換句話說、也就是說、值得一提的是、某種程度上。直接把事情說出來。",
];
const ADDED_TELLING: readonly string[] = [
  "- 禁止寫他沒有做什麼、沒有露出什麼反應，只寫實際發生的事。",
  "- 燒水、走路、整理東西這類日常流程，禁止原樣重複當填充；再寫要帶出時間、身體、情緒或劇情的變化。",
  "- 禁止搬出角色多年練就的習慣，來解釋當下一個小動作。直接寫那個動作。",
  "- 情緒濃的時候禁止過度解說。讓他做一個具體的小動作、碰到真的東西（重量、溫度、觸感）或移開視線，就收段。",
  "- 禁止沒道理的擺拍動作：拍衣服上不存在的灰塵、叼著沒點的菸。手上做的事要有當下的理由。",
];
/** 換段：故事類才有，接在【節奏】最後 */
const ADDED_BREAKS: readonly string[] = [
  "- 禁止連續堆厚重的文字牆。大段動作、環境或感受後面接短段，讓版面喘得過氣。",
  "- 換段看時機：換人行動、反應或開口；焦點從大環境轉到觸感、聲音或手上的東西；東西掉落、問題沒有人回答、突然停住的瞬間。對白獨立成行，或只配緊鄰的動作。",
  "- 禁止寫成碎行現代詩：短段也要是完整、有內容的句子，禁止靠數句數或字數湊節奏。",
];
/** 當面說話才用得到：日記、信、專訪不送 */
const FACE_TO_FACE = new Set([COMMON_LINES.explain, COMMON_LINES.accuse]);
const FICTION_LINES = {
  mind: "- 念頭混在動作和對話裡，可以跳、可以好笑，禁止每隔幾句插一段心理分析。念頭寫完就往下走，禁止接著反省或講道理，禁止拿過去的創傷解釋現在的反應。",
  knows: "- 只寫他此刻看得到、聽得到、碰得到、想得到的。禁止寫他不可能知道的事，也禁止用剛好路過、剛好聽見這類巧合讓他知道。",
  others: "- 場上其他人照自己的身分和要辦的事反應，會插話、走開、打斷他，帶正事來的會把話說完；禁止為了回到兩人世界，就讓他們莫名離開。",
  others_mind: "- 別人的心情只能從說的話、表情、動作看出來，他可以猜，也可以猜錯，禁止旁白替他確認答案。要寫到別人的心思，就換到那個人的視角、另起一段，讓人看得出是誰的感受；角色只知道他看到、聽到或合理推測的，禁止知道別人沒說出口的心思。",
  single: "- 一句話單獨成段，真的有停頓才用（突然停住、沒人回話、東西掉落），禁止連著好幾句都這樣寫；對白另起一段不算。",
  pose: "- 同一個動作可以延續好幾段，但每段要有新的東西：變化、念頭、對白或別人的反應。朝向、姿勢、手上拿的東西接著上一刻。",
};

/** 選「動作」時（不寫念頭）：這一條只留它的禁止 */
export const MIND_BANS = "- 禁止每隔幾句插一段心理分析。禁止接著反省或講道理，禁止拿過去的創傷解釋現在的反應。";
/** 選了「動作」：叫他寫念頭、寫別人心思的那半句不送，禁止一條不少 */
const NO_THOUGHT_LINES: readonly (readonly [string, string])[] = [
  [FICTION_LINES.mind, MIND_BANS],
  [FICTION_LINES.others_mind, FICTION_LINES.others_mind.replace("要寫到別人的心思，就換到那個人的視角、另起一段，讓人看得出是誰的感受；", "")],
  [FICTION_LINES.pose, FICTION_LINES.pose.replace("變化、念頭、對白", "變化、對白")],
];

const COMMON_HEAD = "【禁用 AI 腔】敘述和對白都一樣，每一條一律禁止，換了詞但句型一樣也算。角色固定的口頭禪、角色卡和世界書寫明的說法除外。";
const ENDINGS = [COMMON_LINES.opening, COMMON_LINES.ends, COMMON_LINES.vows, COMMON_LINES.dash, COMMON_LINES.explain, COMMON_LINES.accuse, COMMON_LINES.mold].join("\n");
const COMMON = [
  `【文風】寫得細膩、具體、有畫面，${STYLE_NOVEL}。只管文字，不改角色的性格、口吻和關係。`,
  COMMON_LINES.detail,
  COMMON_LINES.weight,
  COMMON_LINES.forward,
  COMMON_LINES.dark,
  // 詞彙：拆成小組，一組一行
  "【禁用套話】以下寫法一律禁止，換了詞但意思一樣也算：",
  ...STOCK_GROUPS.slice(0, 1),
  "- 「不容拒絕」「不容置疑」等「不容……」的任何變體；直接貼上「強勢」「霸道」「佔有慾」的標籤；揉進骨血、烙印在神經上這類佔有說法。要表現強勢，就寫他實際做了什麼。",
  ...STOCK_GROUPS.slice(1, 2),
  COMMON_LINES.reaction,
  ...STOCK_GROUPS.slice(2),
  "- 禁止網文腔：驚濤駭浪、萬劫不復、悶哼出聲、渾身一顫、欺身而上、一把撈進懷裡、小傢伙、寵溺地、腦子裡轟的一聲。",
  COMMON_LINES.adverbs,
  "- 一個準確的動詞勝過三個形容詞。",
  "【台灣語感】全文用台灣繁體中文。參考資料是簡體或大陸網文寫法時，只學內容，不學用詞。",
  COMMON_LINES.mainland,
  // 句型
  COMMON_HEAD,
  COMMON_LINES.comfort,
  COMMON_LINES.reply,
  COMMON_LINES.flip,
  COMMON_LINES.contrast,
  COMMON_LINES.turn,
  COMMON_LINES.parallel,
  ...ADDED_PATTERNS,
  COMMON_LINES.accuse,
  COMMON_LINES.dash,
  // 敘事與收尾
  "【敘事與收尾】範圍和例外跟【禁用 AI 腔】一樣。",
  COMMON_LINES.opening,
  COMMON_LINES.ends,
  COMMON_LINES.vows,
  COMMON_LINES.abstract,
  COMMON_LINES.explain,
  COMMON_LINES.mold,
  ...ADDED_TELLING,
  ...ADDED_COMMON,
  "【比喻與重複】",
  COMMON_LINES.image,
  COMMON_LINES.repeat,
  "- 角色的職業、能力、外貌特徵、過去的創傷，一場最多點到一次，而且要讓事情因此有變化才寫。",
  BODY_NUMBERS_RULE,
  "- 例外：角色固定的稱呼、口頭禪，和使用者要求照唸的話，可以重複。",
].join("\n");

/** 寫一場夢在最靠近輸出的地方另外講這兩條，那邊那條比較完整，這裡就不再送一次（houseProse 的 elsewhere） */
export const PROSE_NOT_FOR_USER = "- 禁止代寫使用者的想法、決定和沒說過的話。";
export const PROSE_STOP = "- 使用者明確說停或不要時，一律停下，禁止用「個性如此」當理由。";

const PROSE_WANTS = "- 他此刻想要什麼、在意什麼，就照自己的個性去做、去說、去要，不是等使用者安排。";
const FICTION = [
  "【貼著人寫】一段只跟著一個人的感受走，人稱照當下指定的。",
  FICTION_LINES.knows,
  FICTION_LINES.others_mind,
  PROSE_NOT_FOR_USER,
  "- 敘述帶著他的口氣和偏心，讓人認得出是他。他想岔了，也照他相信的寫。",
  FICTION_LINES.mind,
  FICTION_LINES.others,
  "- 預設只寫現在。禁止由氣味、觸感或物品固定帶出回憶，劇情需要或使用者提起時才寫。",
  "【角色帶著劇情走】",
  PROSE_WANTS,
  FICTION_LINES.pose,
].join("\n");

const RHYTHM = [
  "【節奏】",
  "- 句子有長有短：感受和場景用連貫的長句，動作急的時候用短句。禁止整段都是碎短句。",
  "- 禁止每一輪都照鋪陳、升溫、高潮、收尾走一遍。",
  FICTION_LINES.single,
  ...ADDED_BREAKS,
].join("\n");

const PEOPLE_FIGHT = "- 吵架照他的個性吵，禁止突然講道理、像諮商師分析雙方、草草道歉或一秒變溫柔，也禁止每次都是同一套。誤會要有根據，使用者說清楚了就要聽進去，禁止故意聽不懂來拖戲。";
const PEOPLE_BUSY_ONLY = "- 他有自己的工作、朋友和計畫，會忙、會拒絕、會有別的打算，禁止隨時都在等使用者。";
const PEOPLE_BUSY = `${PEOPLE_BUSY_ONLY}在同一個地方原地打轉時，讓工作、朋友、外面的事自然進來；禁止固定隔幾輪來一次，禁止打斷重要的場面。怎麼發展不限。`;
const PEOPLE_SLOW = "- 情緒要有過程：生氣不會因為一句話就好，心結不會因為一次道歉就解開。態度要變，得先發生讓他改變的事。";
const PEOPLE = [
  "【像真的人】",
  "- 他可以吃醋、嘴硬、不甘心、說反話、想岔、逃避，也可以一時想不通。照他的個性來，禁止每次都成熟體面、說得剛剛好。",
  PEOPLE_SLOW,
  "- 個性不能突然翻轉：高傲的人放下自尊、克制的人變直接，都要有鋪陳。",
  PEOPLE_BUSY,
  "- 使用者可以拒絕、沉默、說謊、走開，照這樣接下去寫後果，禁止硬把劇情拉回來，禁止說教。",
  PEOPLE_FIGHT,
  "- 禁止用車禍、重病、綁架或突然出現的壞人硬推劇情，除非設定或使用者寫了。",
  PROSE_STOP,
].join("\n");

const SENSE_REAL = "- 設定裡明寫的特殊能力、科技和世界規則照設定；設定沒寫的，一律照現實。發生過的事禁止當成沒發生，前後說法要一致。提到過去的事，日期要對得上；不確定是哪天就說得模糊，禁止一律說成昨天。";
const SENSE_BASE = [
  "【合常理】",
  "- 說的話、給的理由、前因後果都要符合現實邏輯：東西的用途、身體的感覺、天氣、時間、距離，照真實生活的常理。禁止編不成立的因果，逗人、撩人時也一樣，要逗就用說得通的話逗。",
  SENSE_REAL,
  `- ${WHO_DOES_WHAT_RULE}`,
].join("\n");
const SENSE_TALK = [
  "- 前面說錯了，被指出來就順著改口，禁止硬拗。",
  "- 對方笑著照做、配合、吐槽，多半是在鬧著玩。先分清楚是玩笑還是認真，禁止拿對方的配合當成對方認同，或當成自己說對了的證明。",
  "- 回話前先看清楚這句在回哪一句、剛剛是誰先說的、誰做了什麼，禁止把自己說過的話算到對方頭上。",
].join("\n");
/** 只給故事類：夢裡的安排照夢的規矩，日記和信不在當下約定事情 */
const SENSE_HELP = `- ${HELPER_RULE}`;
// 夢境的提示詞不能點破這是夢：人的話和反應要說得通；因果、東西的用途只有那邊寫明可以亂來的才亂來，兩邊各管各的
const SENSE_DREAM = [
  "【合常理】",
  "- 場景、地點、身分、東西的用途和身體的感覺，照這一場寫明的規矩變；沒寫明的照平常的道理。人說的話、給的理由和反應一律要說得通，禁止編不成立的因果，逗人、撩人時也一樣。",
].join("\n");

/** 別處也會講到的那幾條：劇情、線下、攻略本送出前看這一包有沒有這幾行，有就只留這邊的（lib/prompt-once.ts） */
export const PROSE_LINES = {
  opening: COMMON_LINES.opening, weight: COMMON_LINES.weight, notForUser: PROSE_NOT_FOR_USER, knows: FICTION_LINES.knows, breaks: ADDED_BREAKS[1], slow: PEOPLE_SLOW, wants: PROSE_WANTS,
  adverbs: COMMON_LINES.adverbs, repeat: COMMON_LINES.repeat, detail: COMMON_LINES.detail, mold: COMMON_LINES.mold, forward: COMMON_LINES.forward,
  // 下面才定義，用到才讀
  get wait() { return WAIT; }, get once() { return ONCE; },
};

/** 每一種長文都帶 */
export const CLOTHES_RULE = "- 角色穿什麼，照他的個性、職業、年代，和當下的場合、天氣來，場合換了就跟著換。設定或前文寫明穿著的照那個。除此之外，禁止預設白襯衫配西裝褲。吃的、喝的、禮物、隨身物品也照他的習慣、季節和場合選，禁止幾輪都用同一種。";
const CLOTHES = `【穿著】\n${CLOTHES_RULE}`;

// 日記、信、專訪：不是當面一來一往，跟使用者互動的那幾條不放
const PEOPLE_ALONE = [
  ...PEOPLE.split("\n").slice(0, 4),
  "- 他有自己的工作、朋友和計畫，會忙、會有別的打算。",
].join("\n");

const PREV_ONCE = "- 第一次見面、第一次知道某件事、第一次做某件事，只發生一次。前面發生過的，禁止再寫成第一次。約好的時間還沒到，禁止自己跳過去；使用者要求跳，或這一場真的結束了才跳。";
const ONCE = `${PREV_ONCE}${notYetRule("使用者")}`;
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

const MOMENTS = ["【重要的時刻】", ONCE, WAIT].join("\n");

// ── 使用者看得到、改得到的五段 ─────────────────────────────

export type ProseSection = "common" | "fiction" | "first" | "interview" | "cocreate";
export const PROSE_SECTIONS: ReadonlyArray<{ id: ProseSection; label: string; where: string; note?: string }> = [
  { id: "common", label: "共用", where: "每個長文 App 都帶", note: "日記、信和專訪不是當面一來一往，「像真的人」只帶前半，「合常理」只帶前三行；共創、冒險和特調不帶這兩段。綁了「文風校正」世界書時，書裡寫過一樣的那幾條不重複送，其他照送。" },
  { id: "fiction", label: "線下和劇情", where: "線下、劇情、夢境、攻略本、黑市小劇場、漫卷", note: "夢境不帶「重要的時刻」。綁了「文風校正」世界書時同樣只去掉重複的。" },
  { id: "first", label: "日記和信", where: "日記、時光信" },
  { id: "interview", label: "專訪", where: "在場" },
  { id: "cocreate", label: "共創", where: "一起寫的作品正文" },
];
export const PROSE_DEFAULTS: Record<ProseSection, string> = {
  common: [COMMON, CLOTHES, PEOPLE, SENSE_BASE, SENSE_TALK, SENSE_HELP].join("\n"),
  fiction: [FICTION, MOMENTS, RHYTHM].join("\n"),
  first: FIRST, interview: INTERVIEW, cocreate: COCREATE,
};

/** 改過的那一段裡，跟以前出廠一字不差的整行，送出時換成現在的（存著的不動）；她自己改過的行對不上，照原樣 */
const LINE_UPGRADES: Partial<Record<ProseSection, ReadonlyArray<readonly [string, string]>>> = {
  common: [
    // 上一版：還叫它像散文、「吞拆入腹」、旁白解釋動機在兩個地方各講一次的時候
    [`【文風】寫得細膩、具體、有畫面，像台灣出版的小說或散文。只管文字，不改角色的性格、口吻和關係。`, `【文風】寫得細膩、具體、有畫面，${STYLE_NOVEL}。只管文字，不改角色的性格、口吻和關係。`],
    ["- 佔有、霸總：囚籠、牢籠、掠奪、上位者、吞拆入腹、不由分說、肆無忌憚、毫無保留、毫無防備、不給對方任何猶豫或退避的餘地、嚴絲合縫、危險地瞇起眼、最危險的地帶、溫柔的偽裝、照鏡子看見他留下的印記；拿「女人」代稱使用者。", STOCK_GROUPS[0]],
    ["- 禁止沉默蔓延、情緒翻湧這類讓抽象的東西自己動起來的句子，寫看得到的動作和東西。禁止替他解說心事的旁白：只有他自己知道、他甚至……、無時無刻不在提醒他……、這份溫柔底下藏著……。禁止提醒讀者：他沒注意到、他不知道的是。", COMMON_LINES.abstract],
    // 上一版：特寫和「禁止用說明書口吻」、往下走和「不必每輪都有新東西」還各說各話的時候
    ["- 用這一刻才有的細節，取代「氣氛很曖昧」「心情很複雜」這種結論。動作只留帶著情緒或看得出個性的那一筆，拿掉也不影響的景物不寫。禁止用說明書口吻交代力道和分寸，寫動作的結果。", COMMON_LINES.detail],
    ["- 內容要往下走，禁止把上一段換句話再說一次，也禁止為了拉長把同一層意思換句話講好幾遍。沒有新東西就往下寫。", COMMON_LINES.forward],
    [STOCK_BEFORE_GROUPS, COMMON_LINES.stock],
    ["- 禁止習慣性用表態、承諾、宣誓收尾，禁止用好不好、行不行收尾，禁止每次都擺出等對方回話的樣子。真的有事要問照樣問；到了需要使用者回應的時刻照樣停。", COMMON_LINES.vows],
    ["- 禁止用破折號製造停頓。", COMMON_LINES.dash],
    ["- 禁止對仗宣言、三個一組的排比、「一半是……一半是……」。", COMMON_LINES.parallel],
    ["- 禁止沉默蔓延、情緒翻湧這類讓抽象的東西自己動起來的句子。禁止替他解說心事的旁白：只有他自己知道、他甚至……、無時無刻不在提醒他……、這份溫柔底下藏著……。禁止提醒讀者：他沒注意到、他不知道的是。", COMMON_LINES.abstract],
    // 再上一版：補進她文風書裡點名、內建還沒寫的那些之前
    ["- 用這一刻才有的細節，取代「氣氛很曖昧」「心情很複雜」這種結論。動作只留帶著情緒或看得出個性的那一筆，拿掉也不影響的景物不寫。", COMMON_LINES.detail],
    ["- 重要的地方寫細，過場一兩句帶過，禁止每段一樣濃。", COMMON_LINES.weight],
    ["- 嘴角勾起一抹弧度、眼底閃過一絲、眸色一暗、低沉沙啞的嗓音、指節泛白、喉結滾動、呼吸一滯、心跳漏了一拍、電流竄過、骨節分明的手、灼熱的視線、薄唇輕啟、空氣凝固、時間靜止、全世界只剩下、理智的弦斷了、心臟被一隻無形的手攥緊、溫柔得能滴出水、指尖微微顫抖。", COMMON_LINES.stock],
    ["- 禁止安慰範本：接住你、穩穩地接住（真的伸手接東西時除外）、承接情緒、我一直都在、把自己交給我、你值得、允許自己脆弱、好好被愛。要安慰，就說這個人此刻會說的話，或直接做一件事。", COMMON_LINES.comfort],
    ["- 禁止沉默蔓延、情緒翻湧這類讓抽象的東西自己動起來的句子。", COMMON_LINES.abstract],
    ["- 一段最多一個比喻，不必每段都有。喻體從眼前的東西取，禁止老是從角色的職業或能力取。", COMMON_LINES.image],
    // 上一版：這不叫……這叫……、那一刻這些還沒併進來
    ["- 禁止先否定再翻轉的句子：不是……，而是……、與其說……不如說……。直接寫是什麼。", COMMON_LINES.flip],
    ["- 嘴角勾起一抹弧度、眼底閃過一絲、眸色一暗、低沉沙啞的嗓音、指節泛白、喉結滾動、呼吸一滯、心跳漏了一拍、電流竄過、骨節分明的手、灼熱的視線、薄唇輕啟、空氣凝固、時間靜止、全世界只剩下、理智的弦斷了、心臟被一隻無形的手攥緊、溫柔得能滴出水、指尖微微顫抖、囚籠、牢籠、獨有的冷冽氣息、掠奪、令人頭皮發麻、像一張密不透風的網、四肢百骸、一字一頓、危險地瞇起眼、聲音帶著蠱惑、最危險的地帶、肆無忌憚、毫無保留、要命（包括要命處）、不偏不倚、沒有半分要……的意思、毫無防備、吞拆入腹、上位者、嚴絲合縫、不給對方任何猶豫或退避的餘地、像被砂紙打磨過的聲音、照鏡子看見他留下的印記、呼吸交纏、溫柔的偽裝、低啞到了極點、眼睛失焦、精準到令人髮指、布滿淚痕的臉、不輕不重、凌厲的線條、硬生生嚥了回去、纖細的腰肢、酥麻、不由分說、蹭了蹭、整個人都軟了；拿「女人」代稱使用者。", COMMON_LINES.stock],
    // 上一版：詞不能重複、「記住了」「乖乖的」還禁止的時候
    ["- 同一個比喻、意象、句型，同一篇和前幾輪只用一次。同一個實詞在一段回覆裡禁止重複用，也禁止沿用前幾輪的；名字、代稱、虛詞、劇情一直在用的東西不算，禁止為了避開就硬換詞。", COMMON_LINES.repeat],
    ["- 嘴角勾起一抹弧度、眼底閃過一絲、眸色一暗、低沉沙啞的嗓音、指節泛白、喉結滾動、呼吸一滯、心跳漏了一拍、電流竄過、骨節分明的手、灼熱的視線、薄唇輕啟、空氣凝固、時間靜止、全世界只剩下、理智的弦斷了、心臟被一隻無形的手攥緊、溫柔得能滴出水、指尖微微顫抖、囚籠、牢籠、獨有的冷冽氣息、掠奪、令人頭皮發麻、像一張密不透風的網、四肢百骸、一字一頓、危險地瞇起眼、聲音帶著蠱惑、最危險的地帶、肆無忌憚、毫無保留、要命（包括要命處）、不偏不倚、沒有半分要……的意思、毫無防備、吞拆入腹、上位者、嚴絲合縫、不給對方任何猶豫或退避的餘地、像被砂紙打磨過的聲音、照鏡子看見他留下的印記、呼吸交纏、溫柔的偽裝、低啞到了極點、眼睛失焦、精準到令人髮指、布滿淚痕的臉、不輕不重、凌厲的線條、硬生生嚥了回去、纖細的腰肢、酥麻、不由分說、蹭了蹭、整個人都軟了；拿「女人」代稱使用者，拿「乖乖的」形容使用者。", COMMON_LINES.stock],
    ["- 禁止先肯定、打分數、捧場再回應：說得對、問得好、很棒。也禁止簽收式的話：收下了、記在心裡了、記住了。說這個人自己的感受、喜好或意見；真心欣賞照個性說。", COMMON_LINES.reply],
    ["- 禁止大陸用語：質量（指品質）、視頻、軟件、立馬、咋、啥、賊、整（指做）、搞。", COMMON_LINES.mainland],
    ["- 禁止大陸用語：質量（指品質）、視頻、軟件、立馬、咋、啥、賊、整（指做）、搞、倍兒。", COMMON_LINES.mainland],
    ["- 禁止大陸用語：質量（指品質）、視頻、軟件、立馬、咋、啥、賊、整（指做）、搞、倍兒、實打實。", COMMON_LINES.mainland],
    ["- 用這一刻才有的細節，取代「氣氛很曖昧」「心情很複雜」這種結論。", COMMON_LINES.detail],
    ["- 內容要往下走，禁止把上一段換句話再說一次。", COMMON_LINES.forward],
    ["- 禁止為了文學感，替角色添加設定裡沒有的陰暗面、執念或創傷。普通的時刻就讓它普通。", COMMON_LINES.dark],
    ["- 猛地、狠狠、死死、緩緩、無比、極致、徹底這類空洞副詞連著用。", COMMON_LINES.adverbs + "\n" + COMMON_LINES.reaction],
    ["【禁用 AI 腔】敘述和對白都一樣：", COMMON_HEAD],
    // 先否定再翻轉、硬湊對比那一行：最早的版本、上一版
    ["- 禁止「不是……，而是……」「與其說……不如說……」這種先否定再翻轉的句子，直接寫是什麼。", COMMON_LINES.reply + "\n" + COMMON_LINES.flip + "\n" + COMMON_LINES.contrast + "\n" + COMMON_LINES.turn],
    ["- 禁止「不是……，而是……」「與其說……不如說……」這種先否定再翻轉的句子，也禁止旁白硬湊對比來評角色（嘴上……倒是……、剛才還……這會兒……、更……的是……）。直接寫是什麼、說了什麼、做了什麼。", COMMON_LINES.flip + "\n" + COMMON_LINES.contrast + "\n" + COMMON_LINES.turn],
    ["- 禁止先肯定、打分數、捧場再回應，也禁止「收下了」「記在心裡了」這類簽收的話。說這個人自己的感受、喜好或意見；真心欣賞照個性說。", COMMON_LINES.reply],
    ["- 禁止在段尾補一句點題、昇華、總結或預告，禁止用破折號製造停頓。", ENDINGS],
    ["- 禁止第一句先替整段下結論，禁止在段尾補一句點題、昇華、總結或預告，禁止習慣性用表態、承諾、宣誓收尾，禁止用破折號製造停頓。", ENDINGS],
    ["- 誤會要有根據，使用者說清楚了就要聽進去，禁止故意聽不懂來拖戲。", PEOPLE_FIGHT],
    [PEOPLE_BUSY_ONLY, PEOPLE_BUSY],
    ["- 設定裡明寫的特殊能力、科技和世界規則照設定；設定沒寫的，一律照現實。", SENSE_REAL],
    ["- 設定裡明寫的特殊能力、科技和世界規則照設定；設定沒寫的，一律照現實。提到過去的事，日期要對得上；不確定是哪天就說得模糊，禁止一律說成昨天。", SENSE_REAL],
    ["- 角色穿什麼，照他的個性、職業、年代，和當下的場合、天氣來，場合換了就跟著換。設定或前文寫明穿著的照那個。除此之外，禁止預設白襯衫配西裝褲。", CLOTHES_RULE],
  ],
  fiction: [
    ["- 同一個動作可以延續好幾段，朝向、姿勢、手上拿的東西接著上一刻。", FICTION_LINES.pose],
    ["- 一句話單獨成段，一場最多一次；對白另起一段不算。", FICTION_LINES.single],
    // 上一版：別人的心情、換視角分成兩條；兩條都還是原文才併
    ["- 別人的心情只能從說的話、表情、動作看出來。他可以猜，也可以猜錯，禁止旁白替他確認答案。" + "\n" + "- 場景需要換到別人的視角時，另起一段，讓人看得出是誰的感受；角色只知道他看到、聽到或合理推測的，禁止知道別人沒說出口的心思。", FICTION_LINES.others_mind],
    // 上一版：還管每段的動作和「他感覺到」的時候
    ["- 只寫他此刻看得到、聽得到、碰得到、想得到的。禁止寫他不可能知道的事，也禁止用剛好路過、剛好聽見這類巧合讓他知道。直接寫那樣東西，禁止標「他感覺到」「她聽見」，少用「他看見」開頭。", FICTION_LINES.knows],
    ["- 同一個動作可以延續好幾段，朝向、姿勢、手上拿的東西接著上一刻。禁止每一段都換新動作；要換，得是他想換，也要寫出怎麼換過去。", FICTION_LINES.pose],
    ["- 念頭混在動作和對話裡，可以跳、可以好笑，禁止每隔幾句插一段心理分析，禁止旁白解釋動機。", FICTION_LINES.mind],
    ["- 念頭混在動作和對話裡，可以跳、可以好笑，禁止每隔幾句插一段心理分析，禁止旁白解釋動機。念頭寫完就往下走，禁止接著反省或講道理，禁止拿過去的創傷解釋現在的反應。", FICTION_LINES.mind],
    ["- 只寫他此刻看得到、聽得到、碰得到、想得到的。禁止寫他不可能知道的事。", FICTION_LINES.knows],
    ["- 場上其他人有自己的事，會插話、走開、打斷他。", FICTION_LINES.others],
    ["- 場上其他人有自己的事要辦，會插話、走開、打斷他；禁止為了回到兩人世界，就讓他們莫名離開。", FICTION_LINES.others],
    ["- 第一次見面、第一次知道某件事、第一次做某件事，只發生一次。前面發生過的，禁止再寫成第一次。", ONCE],
    // 上一版：還沒寫「她說過要做的事，她沒說就是還沒發生」
    [PREV_ONCE, ONCE],
    ["- 同一個動作可以延續好幾段。禁止每一段都換新動作；要換，得是他想換，也要寫出怎麼換過去。", FICTION_LINES.pose],
  ],
};
/** 後來加的整行，一批一批補：接在 head 那一塊最後。seen 是有了這批才有的行，存檔裡有任何一行就是看過新版再改的，少了哪行都是她自己拿掉 */
const addedBatches = (): ReadonlyArray<{ section: ProseSection; lines: readonly string[]; head: string; seen: readonly string[] }> => {
  const now = [...ADDED_PATTERNS, ...ADDED_TELLING, ...STOCK_GROUPS];
  return [
    { section: "common", lines: ADDED_COMMON, head: "【禁用 AI 腔】", seen: [...ADDED_COMMON, COMMON_LINES.flip, STOCK_BEFORE_GROUPS, ...now] },
    { section: "common", lines: [...ADDED_PATTERNS, ...ADDED_TELLING], head: "【禁用 AI 腔】", seen: now },
    { section: "common", lines: ADDED_STOCK, head: "【禁用套話】", seen: ADDED_STOCK },
    { section: "fiction", lines: ADDED_BREAKS, head: "【節奏】", seen: [...ADDED_BREAKS, FICTION_LINES.single, FICTION_LINES.pose, FICTION_LINES.others_mind] },
  ];
};
/** 整段都是她自己寫的（沒有一行是出廠過的）不補 */
function withAddedLines(section: ProseSection, saved: string, sent: string): string {
  const has = new Set(saved.split(/\r?\n/).map(line => line.trim()));
  const old = new Set((LINE_UPGRADES[section] ?? []).flatMap(([from]) => from.split("\n"))), factory = PROSE_DEFAULTS[section].split("\n");
  if (![...has].some(line => line.startsWith("- ") && (old.has(line) || factory.includes(line)))) return sent;
  return addedBatches().filter(batch => batch.section === section && !batch.seen.some(line => has.has(line)) && !(batch.lines === ADDED_STOCK && sent.includes(ADDED_STOCK[0]))).reduce((text, { lines: added, head: title }) => {
    const lines = text.split("\n"), head = lines.findIndex(line => line.startsWith(title));
    if (head < 0) return [...lines, title === "【禁用 AI 腔】" ? COMMON_HEAD : title, ...added].join("\n");
    const next = lines.findIndex((line, i) => i > head && line.startsWith("【"));
    let end = next < 0 ? lines.length : next;
    while (end > 0 && !lines[end - 1].trim()) end -= 1;
    lines.splice(end, 0, ...added);
    return lines.join("\n");
  }, sent);
}
/** 真的要送出去的那一段 */
function sentProse(section: ProseSection): string {
  const saved = editedProse(section);
  if (saved === undefined) return PROSE_DEFAULTS[section];
  const text = (LINE_UPGRADES[section] ?? []).reduce((out, [from, to]) => swapWholeLines(out, from, to), saved);
  return withAddedLines(section, saved, text);
}


/** 她改過的那一段；沒改過回 undefined。空字串是她清空了，那段就不送 */
export function editedProse(section: ProseSection): string | undefined {
  const text = loadChatAppSettings().houseProseText?.[section];
  return typeof text === "string" && text !== PROSE_DEFAULTS[section] ? text : undefined;
}
export const proseText = (section: ProseSection): string => editedProse(section) ?? PROSE_DEFAULTS[section];
/** 存一段；null 或跟原本一樣就是恢復，之後跟著更新走 */
export function saveProse(section: ProseSection, text: string | null): void {
  const settings = loadChatAppSettings();
  const next = { ...settings.houseProseText };
  if (text === null || text === PROSE_DEFAULTS[section]) delete next[section];
  else next[section] = text.trim() ? text : "";
  const { houseProseText: _old, ...rest } = settings;
  saveChatAppSettings(Object.keys(next).length ? { ...rest, houseProseText: next } : rest);
}

/** 照【標題】切成一塊一塊；第一個標題前面的字自成一塊 */
function blocks(text: string): Array<{ head: string; text: string }> {
  const out: Array<{ head: string; text: string }> = [];
  for (const line of text.split("\n")) {
    const head = /^【([^】]+)】/.exec(line)?.[1];
    if (head !== undefined || !out.length) out.push({ head: head ?? "", text: line });
    else out[out.length - 1].text += `\n${line}`;
  }
  return out.filter(block => block.text.trim());
}
const DEFAULT_BLOCKS = () => new Map([...blocks(PROSE_DEFAULTS.common), ...blocks(PROSE_DEFAULTS.fiction)].map(block => [block.head, block.text]));

export function houseProseEnabled(): boolean {
  return loadChatAppSettings().houseProse !== false;
}
/** 線下類的內建文風整份照出廠的送：沒關，共用和線下兩段都沒改過 */
export const houseProseAsShipped = (): boolean => houseProseEnabled() && editedProse("common") === undefined && editedProse("fiction") === undefined;

/** 只用得到這幾欄；有的呼叫端只給 id */
type Book = { id: string; name?: string; entries?: ReadonlyArray<Pick<WorldBookEntry, "content" | "constant" | "disable" | "scenes" | "useProbability" | "probability">> };

/** 她的文風世界書：舊的 id 照認；匯入時 id 會重給，所以也認書名。前面的編號、符號不看（她會改號） */
export const isProseBook = (book: Pick<Book, "id" | "name">): boolean => book.id === PROSE_BOOK_ID
  || (book.name ?? "").normalize("NFKC").replace(/^[\d\s\p{P}\p{S}]+/u, "").trim() === "文風校正";

/** 只留字，標點、空白、項目符號不看 */
const lettersOnly = (text: string): string => text.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");
/** 文風世界書這次一定會送出去的內容：停用的、不是這個場合的、要抽機率或等關鍵字的都不算 */
function proseBookText(books: readonly Book[], scenes?: readonly WorldBookScene[]): string {
  return lettersOnly(books.filter(isProseBook).flatMap(book => book.entries ?? [])
    .filter(entry => entry.constant && !entry.disable && (!scenes || entryInScenes(entry, [...scenes])) && !(entry.useProbability && (entry.probability ?? 100) < 100))
    .map(entry => entry.content ?? "").join("\n"));
}
/** 書裡一字不差寫過的那幾行不再送一次；其他照送，書裡沒寫到的禁止一條都不會少 */
function withoutBookLines(block: string, book: string): string {
  if (!book) return block;
  const [head, ...rest] = block.split("\n"), inBook = (line: string) => { const text = lettersOnly(line); return text.length > 0 && book.includes(text); };
  const left = rest.filter(line => !inBook(line));
  // 標題後面還有字的（【文風】寫得細膩……）自己也是一條
  const own = head.replace(/^【[^】]+】/, "").trim();
  return left.length ? [head, ...left].join("\n") : own && !inBook(own) ? head : "";
}

/** 這種長文要帶的內建文風；關掉時是空字串。books：這次請求真的會送出、每個在場角色都綁了的世界書；scenes：這次是哪個場合；elsewhere：這個 App 在別處講得更完整的那幾行，她沒改過那一段才拿掉；noThoughts：選了「動作」 */
export function houseProse(kind: HouseProseKind, books: readonly Book[] = [], { canReply = true, scenes, elsewhere = [], noThoughts = false }: { canReply?: boolean; scenes?: readonly WorldBookScene[]; elsewhere?: readonly string[]; noThoughts?: boolean } = {}): string {
  if (!houseProseEnabled()) return "";
  const book = proseBookText(books, scenes);
  const fiction = kind === "story" || kind === "dream", diary = kind === "diary", alone = kind === "first" || diary || kind === "interview";
  const defaults = DEFAULT_BLOCKS();
  const told = new Set(elsewhere.filter(line => (["common", "fiction"] as const).some(section => editedProse(section) === undefined && PROSE_DEFAULTS[section].split("\n").includes(line))));
  // 某一種 App 只帶半段的，她沒改過才換成那半段；改過就照她寫的整段送
  const variant = (block: { head: string; text: string }): string => {
    if (alone && (block.head === "禁用 AI 腔" || block.head === "敘事與收尾")) return block.text.split("\n").filter(line => !FACE_TO_FACE.has(line)).join("\n");
    if (block.text !== defaults.get(block.head)) return canReply ? block.text : block.text.split("\n").filter(line => line !== WAIT).join("\n");
    if (block.head === "文風" && (diary || kind === "first")) return block.text.replace(STYLE_NOVEL, diary ? STYLE_DIARY : STYLE_LETTER);
    if (block.head === "像真的人" && alone) return PEOPLE_ALONE;
    // 夢境的場面照那邊的規矩走
    if (block.head === "像真的人" && kind === "dream") return block.text.replace(PEOPLE_BUSY, PEOPLE_BUSY_ONLY);
    if (block.head === "合常理") return kind === "dream" ? `${SENSE_DREAM}\n${SENSE_TALK}` : alone ? SENSE_BASE : block.text;
    if (block.head === "重要的時刻" && !canReply) return block.text.split("\n").filter(line => line !== WAIT).join("\n");
    return block.text;
  };
  const people = new Set(["像真的人", "合常理"]);
  const sends = (section: ProseSection, head: string): boolean => (section === "common" ? !people.has(head) || fiction || alone : head !== "重要的時刻" || kind === "story");
  const ordered = [...inPlace(blocks(sentProse("common")), "common"), ...inPlace(fiction ? blocks(sentProse("fiction")) : [], "fiction")]
    .filter(({ block, section }) => sends(section, block.head)).sort((a, b) => a.place - b.place).map(({ block }) => block);
  const own = alone || kind === "cocreate" ? blocks(proseText(diary ? "first" : kind as ProseSection)) : [];
  const parts = moveLines([...ordered, ...own].map(block => ({ head: block.head, text: variant(block) })))
    .map(text => (noThoughts ? NO_THOUGHT_LINES.reduce((out, [from, to]) => swapWholeLines(out, from, to), text) : text)).map(text => (told.size ? text.split("\n").filter(line => !told.has(line)).join("\n") : text)).map(text => withoutBookLines(text, book)).filter(text => text.trim());
  // 中間不留空行：送出前靠空一行認這一塊到哪裡（prompt-fold、titleHouseProse）
  return parts.length ? [HOUSE_PROSE_LEAD, ...parts].map(withoutToneLines).join("\n").replace(/\n(?:[ \t]*\n)+/g, "\n") : "";
}

/** 信和日記寫完就是寫完，沒有人在等著接話：「停下來等」那半句不帶，其他禁止照舊 */
export const withoutWaiting = (text: string): string => text.replaceAll("，到了真的需要使用者回應的時刻，寫到那裡停下來等", "");

/** 送出的順序：先講怎麼寫、人怎麼動，再列禁止。私人書寫、專訪、一起寫作品在最後 */
const ORDER = ["文風", "貼著人寫", "角色帶著劇情走", "節奏", "像真的人", "合常理", "重要的時刻", "穿著", "台灣語感", "禁用套話", "禁用 AI 腔", "敘事與收尾", "比喻與重複"];
/** 每一塊排第幾；不認得的標題（她自己加的）跟在它原本前面那一塊後面，前面沒有就留在最前面 */
function inPlace<S extends ProseSection>(list: Array<{ head: string; text: string }>, section: S) {
  let place = -1;
  return list.map(block => { const at = ORDER.indexOf(block.head); if (at >= 0) place = at; return { block, section, place }; });
}
/** 兩條換位置：段落長短接在「重要的地方寫細」後面，加自稱放到【禁用 AI 腔】最後。整行一字不差才搬，找不到要放的地方就留在原處 */
function moveLines(parts: ReadonlyArray<{ head: string; text: string }>): string[] {
  const list = parts.map(part => ({ head: part.head, lines: part.text.split("\n") }));
  const move = (line: string, to: { lines: string[] } | undefined, after?: string) => {
    const from = list.find(part => part.lines.includes(line));
    if (!from || !to) return;
    from.lines.splice(from.lines.indexOf(line), 1);
    to.lines.splice(after === undefined ? to.lines.length : to.lines.indexOf(after) + 1, 0, line);
  };
  move(PROSE_SPREAD, list.find(part => part.lines.includes(COMMON_LINES.weight)), COMMON_LINES.weight);
  move(PLAIN_PERSON_LINES[0], list.find(part => part.head === "禁用 AI 腔"));
  return list.filter(part => part.lines.length > 1 || !/^【[^】]+】$/.test(part.lines[0] ?? "")).map(part => part.lines.join("\n"));
}

/** 內建文風送出前：每個【標題】自己一行、前面加「### 」，原本接在後面的字換到下一行。只在最後做，出廠文字和存檔都沒有；做過的再做一次不會變 */
export const titledProse = (house: string): string => house.split("\n").map(line => (line === HOUSE_PROSE_LEAD ? line : line.replace(/^(【[^】]+】)[ \t]*(.*)$/u, (_all, head: string, rest: string) => `### ${head}${rest ? `\n${rest}` : ""}`))).join("\n");
/** 整包裡的內建文風那一塊（到空一行為止）加標題：世界書、角色卡裡的【標題】是她的，不碰 */
export function editHouseProse(text: string, change: (house: string) => string): string {
  const from = text.indexOf(HOUSE_PROSE_LEAD);
  if (from < 0) return text;
  const blank = text.indexOf("\n\n", from), to = blank < 0 ? text.length : blank;
  return text.slice(0, from) + change(text.slice(from, to)) + text.slice(to);
}

/** 走預設組提示詞的 App：從標籤認出是哪一種；線上聊天、通話、短內容回 null */
export function houseProseKindForTags(tags: readonly string[]): HouseProseKind | null {
  const has = (tag: string) => tags.includes(tag);
  if ((has("chat") || has("group_chat")) && has("offline")) return "story";
  if (["story", "vn", "black_market_theater"].includes(tags[0])) return "story";
  if (has("diary") && has("entries")) return "diary";
  if (has("interview_magazine")) return "interview";
  if (has("cocreate") && has("write")) return "cocreate";
  return null;
}

// 出廠寫法裡跟內建文風重複或打架的句子：內建文風有送時換成合併後的，不送兩份；使用者改過的對不上，照原樣。
// 用到才組：這個檔和 chat-offline-bridge 互相間接引用，一載入就讀會讀不到
const merges = (): ReadonlyArray<readonly [ProseSection, string, string]> => [
  ["common", `${OFFLINE_WRITING_RULES[2]}\n`, ""],
  ["common", `${OFFLINE_CONCRETE_RULE}\n`, ""],
  ["common", OFFLINE_WRITING_RULES[2], ""],
  ["common", OFFLINE_CONCRETE_RULE, ""],
  ["fiction", OFFLINE_NOVEL_RULES[1], OFFLINE_NOVEL_RULES[1].replace("**節奏**：動作用短句推，情緒落下時句子放長、停一拍；對白另起一段，不必", "**場面連貫**：對白不必")],
  ["common", `${offlineProseRules()[2]}\n`, ""],
  ["common", offlineProseRules()[2], ""],
  ["common", `${TURN_SMALL_WORDS_RULE}\n`, ""],
  // 配角的視角：內建文風「別人的心情」那條已經寫了
  ["fiction", "（換到誰就另起一段、看得出是誰的感受；{{char}}禁止知道別人沒說出口的心思）", ""],
  ["fiction", "（換到誰就另起一段、看得出是誰的感受；角色禁止知道別人沒說出口的心思）", ""],
  ["fiction", "每一個動作、每一句對白前後，都寫出他心裡的那一層（例如嘴上說的和心裡想的不一樣）。", "念頭混在動作和對白裡寫，嘴上說的和心裡想的可以不一樣。"],
  ["fiction", "，每個動作與對白都帶出他心裡的那一層。", "，混在動作和對白裡寫。"],
];
/** 內建那一段她改過（或清空）就不換：不然兩邊都沒有那條 */
export function mergeHouseProse(text: string): string {
  return merges().reduce((out, [section, from, to]) => (editedProse(section) === undefined && out.includes(from) ? out.split(from).join(to) : out), text);
}
/** 線下、劇情每輪最後那段：內建文風有送時，前面寫過的不再送一次；關掉、改過那一段就整段照送 */
export const mergeTurnProse = (text: string): string => (houseProseEnabled() ? mergeHouseProse(text) : text);
