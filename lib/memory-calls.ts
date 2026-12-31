// lib/memory-calls.ts — 兩個人平常怎麼叫對方：核對記憶時，「哥哥昨天接我下班」的哥哥是他，不是第三個人。
// 從角色卡、使用者資料、最近的私聊看出來，每個角色各自算；不打 API，不存東西。
// 看不出是誰的換成記號：核對時當成「不確定」，不當成錯。「我哥哥、朋友的妹妹」還是別人，不動。
import { loadCharacters } from "./character-storage";
import { loadChatMessages, loadChatSessions } from "./chat-storage";
import { resolveUserIdentity } from "./settings-storage";
import { userPronouns } from "./user-pronouns";

/** him：她拿來叫他、他拿來叫自己的；her：反過來。femaleHer／femaleHim：知道性別才有 */
/** others：認得的別人（其他角色、舊記憶寫明是朋友同事的） */
export type Calls = { him: string[]; her: string[]; others?: string[]; femaleHer?: boolean; femaleHim?: boolean };
export type CallLine = { by: "user" | "me"; text: string };

/** 看不出是誰：都有可能、不會是她、不會是他、都不是 */
const EITHER = "\uE010", NOT_HER = "\uE011", NOT_HIM = "\uE012", NEITHER = "\uE013";
export const UNKNOWN_CALL = /[\uE010-\uE013]/g;
/** 這個記號有沒有可能是 who（U 她、C 他） */
export const couldBe = (mark: string, who: "U" | "C" | undefined): boolean => mark !== NEITHER && !(who === "U" && mark === NOT_HER) && !(who === "C" && mark === NOT_HIM);

const KIN = "哥哥|葛格|弟弟|底迪|姊姊|妹妹|妹子";
const SWEET = "寶貝|寶寶|老公|老婆|親愛的";
/** 平常多半是在說別人：角色卡寫了，或在聊天裡這樣叫過兩次以上才算 */
const TITLE = "老師|老闆|主人|叔叔|阿姨|學長|學姊|學弟|學妹|小朋友|[哥姊弟妹]";
const CALL = new RegExp(`${KIN}|${SWEET}|${TITLE}`, "g");
const MALE = /^(?:哥哥?|葛格|弟弟?|底迪|老公|叔叔|學長|學弟)$/, FEMALE = /^(?:姊姊?|妹妹?|妹子|老婆|阿姨|學姊|學妹)$/;
const isKin = (word: string) => new RegExp(`^(?:${KIN}|[哥姊弟妹])$`).test(word), isSweet = (word: string) => new RegExp(`^(?:${SWEET})$`).test(word);
const one = (text: string) => text.replace(/姐/g, "姊");
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const PAUSE = "，,。！!？?～~…\\s、；;：:「」『』";
/** 前面寫了是誰的：我哥哥、朋友的妹妹、表哥。「親愛的哥哥」「可愛的妹妹」不是 */
const OWNED = /(?:[我你妳您他她們家]|(?<![愛好乖笨帥美棒壞累憐苦香])的|[表堂乾大二三四帥])$/;

/** 把稱呼換成「我、你」；叫一聲的拿掉（「哥哥我喜歡草莓」）。speaker：這句的「我」是誰；quoted：記憶裡轉述的，不是當面說的 */
export function withCalls(text: string, speaker: "her" | "him", calls: Calls | undefined, quoted = false): string {
  if (!calls) return text;
  const source = one(text), words = [...new Set([...calls.him, ...calls.her, ...`${KIN}|${SWEET}`.split("|")])].sort((a, b) => b.length - a.length);
  const found = new RegExp(words.map(escape).join("|"), "g");
  let out = "", from = 0;
  for (const hit of source.matchAll(found)) {
    const word = hit[0], end = hit.index + word.length;
    let start = hit.index, before = source.slice(from, start);
    const him = calls.him.includes(word), her = calls.her.includes(word);
    // 一個字的（哥、妹）前後連著別的字就不是在叫人
    if (word.length === 1 && (/[\p{Script=Han}]$/u.test(before) || /^[哥姊弟妹]/.test(source.slice(end)))) continue;
    if (/^們/.test(source.slice(end))) continue;
    const mine = isSweet(word) ? /(?:我|你|妳)(?:家|的)?$/.exec(before)?.[0] : undefined;
    if (!mine && word.length <= 3 && OWNED.test(source.slice(0, start)) && !(him || her ? !isKin(word) && !/[他她們的]$/.test(before) : false)) continue;
    if (mine) { start -= mine.length; before = source.slice(from, start); }
    const opens = new RegExp(`(?:^|[${PAUSE}])$`).test(source.slice(0, start)), next = source.slice(end);
    // 叫一聲：後面馬上接我、你，或停頓
    if (opens && !mine && (/^[我你妳您]/.test(next) || (new RegExp(`^[${PAUSE}]`).test(next) && !/^\s*$/.test(next)))) { out += before; from = end; continue; }
    if (word === "親愛的" && !him && !her) continue;
    const who = him && her ? (quoted ? undefined : speaker === "her" ? "C" : "U") : him ? "C" : her ? "U" : undefined;
    const isMale = MALE.test(word), isFemale = FEMALE.test(word);
    const notHer = (isMale && calls.femaleHer === true) || (isFemale && calls.femaleHer === false) || (Boolean(mine) && speaker === "her");
    const notHim = (isMale && calls.femaleHim === true) || (isFemale && calls.femaleHim === false) || (Boolean(mine) && speaker === "him");
    out += before + (who ? ((who === "U") === (speaker === "her") ? "我" : "你") : notHer && notHim ? NEITHER : notHer ? NOT_HER : notHim ? NOT_HIM : EITHER);
    from = end;
  }
  return from ? out + source.slice(from) : text;
}

// ── 句子開頭是別的名字 ──

/** 名字後面會接的：在做什麼、什麼時候、怎麼樣，或「的、他們」 */
const AFTER_NAME = /^\s*(?:最近|昨[天晚]|今[天晚早年]|明[天晚年]|前[天陣]|去年|現在|以前|後來|已經|剛|才|又|也|都|還|就|超|很|好[愛怕想會]|最|真的?|其實|一直|常|每|老是|根本|在|住|養|喜歡|討厭|愛|怕|不|沒|說|講|覺得|以為|告訴|要|去|搬|對|有|是|會|想|買|換|吃|喝|考|當|做|懷孕|結婚|離婚|離職|辭職|失業|生病|感冒|過敏|跟|和|被|把|開始|打算|決定|的|他們?|她們?|家|那邊|[上下這]?(?:週|禮拜|星期|個月))/;
/** 單獨一個字就是一個詞的：前面兩個字都不在這裡、又不成詞，多半是名字 */
const WORDS_ALONE = new Set("我你妳他她它牠您咱的了著過得地不沒別未無有是在要想會能可敢肯應該讓使把被給跟和與同對向從到往為因所以但而且或如若就才都也還又再更最很太超好真挺蠻滿頗極非常每各某這那哪此其誰啥今昨明前後上中下左右內外早晚先剛正快慢多少大小長短高低新舊冷熱餓飽累睏困痛麻煩氣笑哭睡醒吃喝玩買賣看聽說講讀寫唱跳走跑坐站躺住搬換開關拿放帶送寄收找等接打做弄用穿脫戴洗煮炒烤切剪修養種生死病怕愛恨喜學教考念唸問答叫喊哄騙罵幫陪約見碰抱親牽推拉拖搭騎飛爬游泳去來回出進起轉停留離加減增一二兩三四五六七八九十百千萬半幾個隻件條張本次遍下點年月日週周天號時分秒人家書車票錢飯菜湯麵茶酒水奶糖酸甜鹽油肉魚蝦蟹蛋米豆瓜果花草樹貓狗鳥牛羊豬雞鴨鵝兔龜蛇蟲手腳頭眼耳鼻嘴牙臉腰背肩膝腿胃心肺肝腎皮毛髮房門窗床桌椅燈杯碗盤筷刀叉包鞋襪衣褲裙帽筆紙歌戲劇雨雪風雷雲太陽春夏秋冬東西南北".split(""));
const GIVEN = new Set("怡君雅婷淑芬惠美玲麗娟志明俊傑宏豪偉哲翰彥廷宇軒承恩宗佳穎欣瑜芳慧琪萱詩涵思妤品妍怡如靜宜雯珊琳瑩薇柔潔貞秀珍鳳英建銘智凱翔柏鈞睿冠霖家瑋育誠彬政信義仁德".split(""));
const DOUBLED = new Set("常剛天好慢明偷往漸默通統快早晚乖每處悄爸媽哥弟姊姐妹爺奶公婆叔舅姑伯寶拜謝哈嗚嗯喔哦對人緊暗星多少看想試聽一久深淡白單僅恰頻連紛隱稍微痛癢懶餓睏累熱冷怕抱飯吃睡洗笑呵嘻嘿欸啊吼呀哇嘖唉哎齁切重輕靜呆傻笨胖瘦小大高長短甜酸苦辣香臭紅黃藍綠黑滿剛鬧玩走跑等說講個條件句字張頁步".split(""));
const SURNAME = "陳林黃張李王吳劉蔡楊鄭洪郭邱曾廖賴徐葉蘇莊呂蕭羅潘朱鍾彭詹沈盧梁趙顏柯翁魏孫戴宋鄧";
const SHAPED = new RegExp(`^(?:阿(?!姨|公|嬤|婆|伯|們)[\\p{Script=Han}]|小(?![時心孩子吃事聲數腿腹說學型巧丑路睡氣偷])[\\p{Script=Han}]|老(?![是實早公婆家天覺師闆樣])[\\p{Script=Han}]|([\\p{Script=Han}])\\1)`, "u");
const TITLED = /^(?:哥哥?|姐姐?|姊姊?|姨|叔叔?|嬸|先生|小姐|同學|老師|醫生)/;
/** 「昨天阿凱…」「原來佩佩…」：名字前面的 */
const LEAD = /^(?:昨[天晚]|今[天晚早]|明天|前天|剛剛|剛才|最近|後來|現在|結果|原來|聽說|其實|然後|而且|因為|所以|但是?|不過|可是|話說|對了|[欸誒哦喔啊]|我(?:覺得|記得|聽說|發現|看到)|上(?:週|禮拜|個月)|早上|晚上|下午|\s)+/;
let segmenter: Intl.Segmenter | null | undefined;
const firstWords = (text: string): string[] => {
  if (segmenter === undefined) try { segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter("zh-Hant", { granularity: "word" }) : null; } catch { segmenter = null; }
  return segmenter ? [...segmenter.segment(text.slice(0, 8))].slice(0, 3).map(part => part.segment) : [];
};

/** 這一小句開頭是別人的名字就回那個名字（「佩佩超愛吃香菜」「昨天阿凱養了一隻狗」）；own：她自己的名字、自稱 */
export function otherName(clause: string, own: readonly string[] = [], known: readonly string[] = []): string {
  const text = clause.trim().replace(LEAD, "");
  const mine = (name: string) => own.some(word => word && (word.includes(name) || name.includes(word)));
  const fits = (name: string) => {
    if (!name || mine(name)) return "";
    const rest = text.slice(name.length), title = TITLED.exec(rest)?.[0] ?? "";
    return AFTER_NAME.test(rest.slice(title.length)) ? name : "";
  };
  const met = known.find(name => name.length > 1 && text.startsWith(name));
  if (met) { const name = fits(met); if (name) return name; }
  const latin = /^[A-Za-z][a-z]{2,11}(?![A-Za-z])/.exec(text)?.[0];
  if (latin) return /^(?:lol|omg|haha|hello|hey|sorry|yes|yeah|okay|app|wifi)$/i.test(latin) ? "" : fits(latin);
  const shaped = SHAPED.exec(text);
  if (shaped && !(shaped[1] && DOUBLED.has(shaped[1]))) { const name = fits(shaped[0]); if (name) return name; }
  if (GIVEN.has(text[0]) && GIVEN.has(text[1]) && text[0] !== text[1]) { const name = fits(text.slice(0, 2)); if (name) return name; }
  const [first = "", second = "", third = ""] = firstWords(text), han = (word: string) => /^\p{Script=Han}$/u.test(word);
  if (first.length !== 1 || !han(first)) return "";
  if (SURNAME.includes(first)) for (const size of [3, 2]) if (/^\p{Script=Han}+$/u.test(text.slice(0, size)) && !WORDS_ALONE.has(text[size - 1]) || (size === 3 && han(second) && han(third))) { const name = fits(text.slice(0, size)); if (name) return name; }
  return han(second) && !WORDS_ALONE.has(first) && !WORDS_ALONE.has(second) ? fits(first + second) : "";
}
/** 同一則裡一小句一小句在說誰：開頭講了別人，後面沒寫「我」的都還是那個人 */
export function othersIn(clauses: readonly string[], own: readonly string[] = [], known: readonly string[] = []): string[] {
  let who = "";
  return clauses.map(clause => {
    const name = otherName(clause, own, known), at = name ? clause.indexOf(name) : -1;
    if (/我/.test(at >= 0 ? clause.slice(at) : clause) || own.some(word => word && clause.includes(word))) who = "";
    else if (name) who = name;
    return who;
  });
}

const FRIEND = "朋友|同事|同學|室友|鄰居|閨蜜|姊妹淘|死黨|網友|客戶|主管|老闆|家教|表[哥弟姊姐妹]|堂[哥弟姊姐妹]|哥哥?|弟弟?|姊姊?|姐姐?|妹妹?";
/** 舊記憶寫明是誰的：「小滿的同事米亞離職了」「米亞是小滿的大學同學」。只出現過名字的不算，免得把吃的、寵物當成人 */
export function peopleIn(texts: readonly string[]): string[] {
  const out = new Set<string>(), after = new RegExp(`(?:${FRIEND})(?:叫做?|是)?[「『]?([\\p{Script=Han}]{2,3}|[A-Z][a-z]{2,11})`, "gu"), before = new RegExp(`(?:^|[，,。；;])([\\p{Script=Han}]{2,3}|[A-Z][a-z]{2,11})是[^，,。；;]{1,8}的[^，,。；;的]{0,3}(?:${FRIEND})(?=$|[，,。；;])`, "gu");
  for (const text of texts) {
    for (const [, word] of text.matchAll(before)) out.add(word);
    // 名字後面要接得上：「同事米亞離職了」是米亞，「同事一起吃飯」不是
    for (const hit of text.matchAll(after)) { const rest = text.slice(hit.index + hit[0].length - hit[1].length), size = AFTER_NAME.test(rest) || /^(?:突然|忽然|居然|竟然)/.test(rest) ? undefined : [2, 3].find(n => /^[A-Z]/.test(hit[1]) || ([...rest.slice(0, n)].filter(char => !WORDS_ALONE.has(char)).length * 2 >= n && (AFTER_NAME.test(rest.slice(n)) || /^(?:$|[，,。；;」』])/.test(rest.slice(n))))); if (size) out.add(/^[A-Z]/.test(hit[1]) ? hit[1] : rest.slice(0, size)); }
  }
  return [...out];
}

type Doc = { text: string; owner: "U" | "C" };
type Who = { user: string; char: string; she: string; he: string };
/** 角色卡、使用者資料裡寫的叫法：「小滿都叫他寶貝」「自稱姊姊」 */
function fromDoc({ text, owner }: Doc, who: Who, add: (named: "U" | "C", word: string) => void): void {
  const other = owner === "U" ? "C" as const : "U" as const;
  const refs: Array<[string, "U" | "C"]> = [[who.user, "U"], ["{{user}}", "U"], ["使用者", "U"], ["對方", other], [who.char, "C"], ["{{char}}", "C"], ["我", owner], ["你", "C"], ["妳", "C"]];
  if (who.she && who.she !== who.he) refs.push([who.she, "U"], [who.she === "她" ? "他" : "她", "C"]);
  const refIn = (part: string) => refs.filter(([word]) => word).map(([word, is]) => ({ at: part.lastIndexOf(word), end: part.lastIndexOf(word) + word.length, is })).filter(hit => hit.at >= 0).sort((a, b) => b.end - a.end)[0];
  for (const clause of one(text).split(/[，,。；;！!？?\n]/)) {
    const hit = /自稱|稱呼|叫做|叫|喊|稱/.exec(clause);
    if (!hit) continue;
    const before = clause.slice(0, hit.index), after = clause.slice(hit.index + hit[0].length);
    if (/不[^叫喊稱]{0,3}$|別$|禁止|大家|別人|朋友|同事|隊員|粉絲|其他/.test(before)) continue;
    // 「對小滿的稱呼：寶貝」
    const toward = /對(.+?)的$/.exec(before)?.[1], target = toward ? refIn(toward) : undefined;
    const agent = refIn(before), object = refs.find(([word]) => word && after.startsWith(word)), passive = /被$/.test(before);
    const named = target ? target.is : hit[0] === "自稱" ? agent?.is ?? owner
      : passive ? agent?.is ?? owner
      : agent ? (agent.is === "U" ? "C" : "U")
      : object ? object[1] : /^[她他]/.test(after) ? other : undefined;
    if (!named) continue;
    const quotes = [...after.matchAll(/[「『"“]([^」』"”]{1,6})[」』"”]/g)].map(match => match[1]);
    const plain = quotes.length ? quotes : [...after.matchAll(CALL)].filter(match => /^(?:$|[、或和跟與\s/（(的時]|就好)/.test(after.slice(match.index + match[0].length))).map(match => match[0]);
    for (const word of plain) if (word && !refs.some(([ref]) => ref === word)) add(named, word);
  }
}

/** lines：私聊，照時間排 */
export function learnCalls(docs: readonly Doc[], lines: readonly CallLine[], who: { user: string; char: string; gender?: string; persona?: string }): Calls {
  const she = userPronouns(who.gender).third;
  const sex = /性別[：:\s]*(男|女)|(?:^|[，,。、；;\s\d歲])(男|女)(?:性|生|人)?(?=[，,。、；;\s]|$)/.exec(who.persona ?? ""), femaleHim = sex ? (sex[1] ?? sex[2]) === "女" : undefined;
  const femaleHer = she ? she === "她" : undefined, found = { U: new Set<string>(), C: new Set<string>() };
  // 性別對不上的不算：她是女生，「哥哥」不會是她
  const add = (named: "U" | "C", word: string) => {
    const female = named === "U" ? femaleHer : femaleHim;
    if ((MALE.test(word) && female === true) || (FEMALE.test(word) && female === false)) return;
    found[named].add(word);
  };
  for (const doc of docs) fromDoc(doc, { user: who.user, char: who.char, she, he: femaleHim === undefined ? "" : femaleHim ? "她" : "他" }, add);
  const seen = new Map<string, number>(), vocative = new RegExp(`(?<=^|[${PAUSE}])(?:${CALL.source})(?=[你妳您]|[${PAUSE}]|$)`, "g");
  lines.forEach(({ by, text }, i) => {
    // 回答「誰」的不是在叫人
    if (/誰|哪個人|哪位/.test(lines[i - 1]?.text ?? "")) return;
    for (const [word] of one(text).matchAll(vocative)) {
      const named = by === "user" ? "C" as const : "U" as const, key = named + word, count = (seen.get(key) ?? 0) + 1;
      seen.set(key, count);
      if (isKin(word) || isSweet(word) || count >= 2) add(named, word);
    }
  });
  return { him: [...found.C], her: [...found.U], ...(femaleHer === undefined ? {} : { femaleHer }), ...(femaleHim === undefined ? {} : { femaleHim }) };
}

/** 只看最近這幾則：聊得再久也一樣快 */
const RECENT_LINES = 300;
/** 這個角色和使用者平常互相的稱呼；extra：這次在整理的那段聊天 */
export function callsFor(characterId: string, extra: readonly CallLine[] = []): Calls {
  const character = loadCharacters().find(item => item.id === characterId), identity = resolveUserIdentity(characterId, "chat");
  const session = loadChatSessions().find(item => item.contactId === characterId && !item.isGroup);
  const recent = (session ? loadChatMessages(session.id, RECENT_LINES) : []).filter(message => !message.isRetracted && (message.role === "user" || message.role === "assistant"))
    .map((message): CallLine => ({ by: message.role === "user" ? "user" : "me", text: message.content ?? "" }));
  const card = [character?.persona, character?.personality].filter(Boolean).join("\n");
  const others = loadCharacters().filter(item => item.id !== characterId && item.name?.trim()).map(item => item.name.trim());
  return { ...learnCalls([{ text: card, owner: "C" }, { text: [identity?.bio, identity?.customSettings].filter(Boolean).join("\n"), owner: "U" }], [...extra, ...recent],
    { user: identity?.name?.trim() ?? "", char: character?.name?.trim() ?? "", gender: identity?.gender, persona: card }), others };
}
