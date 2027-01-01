// 照片裡是誰、誰拍的：只在本機看描述文字判斷，不呼叫任何 API。生圖時用它決定帶誰的參考圖和特徵。
//
// 判斷順序：
// 1. 寫明沒有人入鏡 → 誰都不帶。
// 2. 「某某拍…」「幫某某拍」「某某的視角」分出拍攝者；拍攝者不算入鏡（自拍、合照、寫明入鏡的除外）。
// 3. 其他寫到名字的人算入鏡；「某某的書桌」「某某送的花」「等某某」只是提到，不算。
// 4. 只知道是別人拍的、沒寫拍到誰：描述像在拍人才當成發圖者入鏡。
// 5. 看不出是誰 → unnamed，照舊用發圖者的。
// 全名優先，長的名字先比（不會把長名字裡面的短名字當成另一個人）；
// 只寫名沒寫姓時，前後文像在講一個人、而且沒有別人同名才算。

export type PhotoPerson = { id: string; name: string };

export type PhotoCast = {
  /** named：知道誰入鏡；none：沒有認得的人入鏡；unnamed：描述看不出是誰 */
  kind: "named" | "none" | "unnamed";
  /** 入鏡的人，照描述提到的順序 */
  subjects: string[];
  /** 拍照的人（自己也入鏡時不填） */
  photographerId?: string;
};

type Alias = { text: string; id: string; weak: boolean };
type Mark = "in" | "strong" | "shooter" | "maybe" | "aside" | "out";

/** 也是日常用詞的名字：要前後文像在講一個人才算 */
const COMMON_WORDS = new Set(["天空", "星空", "晚風", "微風", "清風", "春風", "星辰", "星星", "晨光", "陽光", "月光", "月亮", "太陽", "夜色", "晚霞", "朝陽", "夕陽", "小雨", "大雨", "雨水", "雪花", "大海", "海洋", "白雲", "流星", "晴天", "黃昏", "清晨", "午後", "春天", "夏天", "秋天", "冬天"]);
const BODY = "自拍|獨照|合照|合影|照片|側臉|側顏|臉|背影|身影|剪影|影子|倒影|輪廓|樣子|模樣|表情|笑|睡顏|特寫|半身|全身|上身|下巴|嘴|唇|鼻|眼|眉|睫毛|頭(?!像|盔|條)|髮|耳(?!機|環)|頸|脖|肩|背(?!包|景|後)|胸|腰|腿|腳(?!步|踏)|手(?!機|錶|表|套|提|冊|作|工|環|鍊|寫|繪)";
const PERSON_AFTER = new RegExp(`^\\s*(?:的?(?:${BODY})|正|在|站|坐|躺|靠|趴|蹲|倚|低頭|抬頭|回頭|轉身|看|望|盯|穿|戴|拿|抱|牽|側|舉|比|撐|閉|伸|歪|走|跑|睡|窩|蜷|單手|雙手|對鏡|自拍|入鏡|拍(?!打)|幫|替|被|和|跟|與|、|的視角)`);
const PERSON_BEFORE = /(?:拍|拍下|拍到|拍了|拍攝|幫|替|幫忙|由|被|請|和|跟|與|、)\s*$/;
const OWNED_BY_PERSON = new RegExp(`^(?:本人)?的[^，。；、,;\\n\uE000-\uF8FF貓狗]{0,6}?(?:${BODY})`);
/** 名字後面接東西或地方：只是提到這個人 */
const ASIDE_AFTER = /^(?:的|(?:家|房間|房|辦公室|公司|店|桌|座位|書桌|床)(?:裡|內|上|外|門口|的|$)|(?:剛|昨天|之前|親手)?(?:送|給|買|寄|做|寫|畫|煮|留|選|挑|推薦|借)(?:給)?(?:我|你|妳|他|她|[\uE000-\uF8FF])?的)/;
const ASIDE_BEFORE = /(?:送給|寄給|留給|寫給|傳給|買給|準備給|等著?|想著?|想念|沒有|沒拍到|除了|送)$/;
const NOBODY = /(?:沒有|沒|無)(?:任何|半個)?人(?:物)?(?:入鏡|出鏡|出現)|(?:畫面|鏡頭|照片|構圖)(?:裡|中|內|上)?(?:面)?(?:完全)?(?:沒有|無|不含|不出現|沒出現)(?:任何)?(?:人(?!群|潮|影|行)|角色)|不含人物|空無一人|無人(?:入鏡|出鏡|的)|(?:只|僅|純)(?:有|拍|是)?(?:景物|風景|物品|物件|食物|靜物|景色)|拍的是[^，。]{0,14}景物|\bno (?:humans?|people|person)\b/i;
/** 拍的是紙上的字；「拿著字條」「他舉著卡片」這類寫到人的不算 */
const NOTE = /字條|紙條|便條|便利貼|便箋|手寫(?:的)?(?:卡|信)|信紙/;
const SOMEONE = new RegExp(`${BODY}|[他她人拿握舉捧抱穿戴坐站躺靠看望低]`);
const HELPERS = /(?:路人|朋友|同事|店員|別人|旁人|同學|家人|助理|攝影師|有人)[^，。；,;\n]{0,6}$/;
const K = "[\uE000-\uF8FF]";
const GAP = "[^\uE000-\uF8FF，。；,;！？\\n]";
const FIRST_TOKEN = 0xe000;

function buildAliases(people: PhotoPerson[], senderId?: string): Alias[] {
  const byName = new Map<string, PhotoPerson>();
  // 同名的角色：發圖者優先，其他照原本順序
  for (const person of [...people.filter(item => item.id === senderId), ...people.filter(item => item.id !== senderId)]) {
    const name = person.name.trim();
    if (name && !/^[我你妳他她]$/.test(name) && !byName.has(name)) byName.set(name, person);
  }
  const aliases: Alias[] = [...byName].map(([text, person]) => ({ text, id: person.id, weak: text.length === 1 || COMMON_WORDS.has(text) }));
  const short = new Map<string, Set<string>>();
  const addShort = (text: string, id: string) => {
    if (text.length < 2 || byName.has(text) || COMMON_WORDS.has(text)) return;
    short.set(text, (short.get(text) ?? new Set()).add(id));
  };
  for (const [name, person] of byName) {
    if (/^[\u3400-\u9fff]{3,4}$/.test(name)) addShort(name.slice(name.length - 2), person.id);
    const parts = name.split(/[\s·・.]+/).filter(Boolean);
    if (parts.length > 1) parts.forEach(part => addShort(part, person.id));
  }
  for (const [text, ids] of short) if (ids.size === 1) aliases.push({ text, id: [...ids][0], weak: true });
  return aliases.sort((a, b) => b.text.length - a.text.length);
}

type Token = { id: string; pronoun?: "me" | "you" };

/** 把名字換成單一代號，後面的句型才不會被名字長短影響 */
function tokenize(raw: string, aliases: Alias[], senderId?: string, userId?: string): { text: string; tokens: Token[] } {
  // 引號裡是畫面上的字（招牌、衣服、紙條），不是人；引號裡剛好是名字的留著
  const names = new Set(aliases.map(alias => alias.text));
  const source = raw.replace(/[\uE000-\uF8FF]/g, "")
    .replace(/[「『“]([^「」『』“”]*)[」』”]/g, (_, inner: string, offset: number, all: string) =>
      names.has(inner.trim()) && !/(?:寫|印|刻|繡|標|簽)[著了有]?$/.test(all.slice(0, offset)) ? inner.trim() : "□");
  const tokens: Token[] = [];
  let text = "";
  const push = (token: Token) => { text += String.fromCharCode(FIRST_TOKEN + tokens.length); tokens.push(token); };
  for (let index = 0; index < source.length;) {
    const rest = source.slice(index);
    const hit = aliases.find(alias => {
      if (!rest.startsWith(alias.text)) return false;
      const after = source.slice(index + alias.text.length);
      if (/^[A-Za-z0-9]/.test(alias.text) && /[A-Za-z0-9]$/.test(source.slice(0, index))) return false;
      if (/[A-Za-z0-9]$/.test(alias.text) && /^[A-Za-z0-9]/.test(after)) return false;
      if (!alias.weak) return true;
      return PERSON_AFTER.test(after) || PERSON_BEFORE.test(source.slice(0, index)) || new RegExp(`${K}$`).test(text);
    });
    if (hit && tokens.length < 6000) {
      push({ id: hit.id });
      index += hit.text.length;
      continue;
    }
    if (senderId && rest[0] === "我") {
      push({ id: senderId, pronoun: "me" });
      index += rest[1] === "們" ? 2 : 1;
      continue;
    }
    if (userId && /^[你妳](?!們)/.test(rest)) {
      push({ id: userId, pronoun: "you" });
      index += 1;
      continue;
    }
    text += rest[0];
    index += 1;
  }
  return { text, tokens };
}

export function resolvePhotoCast(params: {
  description: string;
  people: PhotoPerson[];
  senderId?: string;
  userId?: string;
  /** 照片標了要用參考圖＝寫描述的人說畫面裡有人 */
  useReferenceImage?: boolean;
}): PhotoCast {
  const { senderId, userId } = params;
  const { text, tokens } = tokenize(params.description, buildAliases(params.people, senderId), senderId, userId);
  const marks: Array<Mark | undefined> = tokens.map(() => undefined);
  const at = (char: string) => char.charCodeAt(0) - FIRST_TOKEN;
  const isToken = (char: string | undefined) => Boolean(char && char >= "\uE000" && char <= "\uF8FF");
  const mark = (char: string, value: Mark) => { marks[at(char)] = value; };
  /** 沒寫名字但知道入鏡或拍照的人（發圖者） */
  const implied: Array<{ id: string; pos: number }> = [];
  let photographer: string | undefined;

  // 寫明入鏡、沒入鏡（「某某和某某都沒入鏡」一起算）
  const list = `${K}(?:(?:和|跟|與|、|及)${K})*`;
  for (const match of text.matchAll(new RegExp(`(${list})(?:兩人|兩個人|倆)?(?:本人)?(?:也|都|並|皆|全|均|同樣)*(?:沒有|沒|未|不)(?:入鏡|出鏡|出現|在畫面|在鏡頭)`, "g"))) {
    for (const char of match[1]) if (isToken(char)) mark(char, "out");
  }
  for (const match of text.matchAll(new RegExp(`(${K})(?:本人)?(?:也|一起|都|同時)*(?:入鏡|出鏡)`, "g"))) mark(match[1], "strong");

  // 「畫面裡只有某某」「只有某某入鏡」「只有某某一個人」：就只有這些人
  const only = new Set<string>();
  const END = "(?=$|[，。；,;！？!?\\n])";
  const onlyShot = new RegExp([
    `(?:畫面|鏡頭|照片|構圖)(?:裡|中|內|上)?面?(?:只有|只剩下?|僅有)(${list})(?:一個?人)?(?=$|[，。；,;！？!?\\n]|入鏡|出鏡)`,
    `(?:只有|只剩下?|僅有)(${list})(?:一個?人)?(?:入鏡|出鏡|在(?:畫面|鏡頭)(?:裡|中|內|上))`,
    `(?:只有|只剩下?|僅有)(${list})一個?人${END}`,
  ].join("|"), "g");
  for (const match of text.matchAll(onlyShot)) {
    if (/(?:不是|不|並非)$/.test(text.slice(0, match.index))) continue;
    for (const char of match[1] || match[2] || match[3]) {
      if (!isToken(char) || marks[at(char)] === "out") continue;
      mark(char, "strong");
      only.add(tokens[at(char)].id);
    }
  }

  // 自拍：同一句有名字就是那個人，沒有就是發圖者
  for (const match of text.matchAll(/自拍(?![棒桿架])|對(?:著)?鏡(?:子)?拍/g)) {
    const before = text.slice(0, match.index);
    // 「沒有自拍」「不是在自拍」不算（「要不自拍一張」是提議，算）
    if (/(?:不是在?|並非|非|不像|沒有?在?|(?<!要)不(?:想|要|肯|在)?|未曾?)$/.test(before)) continue;
    const clause = /[^，。；,;！？\n]*$/.exec(before)?.[0] ?? "";
    const owners = [...clause].filter(char => isToken(char) && marks[at(char)] !== "out");
    const next = text[match.index + match[0].length];
    if (/鏡(?:子)?拍$/.test(match[0]) && isToken(next)) continue;
    // 「周遠拍林澄自拍」：林澄在自拍
    if (owners.length > 0) mark(owners[owners.length - 1], "strong");
    else if (senderId && !(isToken(next) && !clause)) implied.push({ id: senderId, pos: match.index });
    else if (isToken(next)) mark(next, "strong");
  }

  // 幫某某拍
  const help = new RegExp(`(?:(${K})(${GAP}{0,8}?))?(?:幫忙|幫|替|為|給)(${K}(?:(?:和|跟|與|、|及)${K})*|他|她)(?:們)?${GAP}{0,6}?拍(?!手|打|拍|了拍)`, "g");
  for (const match of text.matchAll(help)) {
    const [, shooter, , helped] = match;
    if (shooter && marks[at(shooter)] !== undefined) continue;
    for (const char of helped) if (isToken(char)) mark(char, "strong");
    if (shooter) {
      mark(shooter, "shooter");
      if (!isToken(helped[0]) && senderId && tokens[at(shooter)].id !== senderId) implied.push({ id: senderId, pos: match.index });
      continue;
    }
    const helpedIds = [...helped].filter(isToken).map(char => tokens[at(char)].id);
    if (helpedIds.length > 0 && senderId && !helpedIds.includes(senderId) && !HELPERS.test(text.slice(0, match.index))) photographer = senderId;
  }

  // 某某的視角、拍攝者是某某
  const view = new RegExp(`(${K})(?:的)?(?:手機|相機)?(?:第一人稱|主觀|拍攝)?(?:視角|鏡頭|角度看|眼中|眼裡)|(${K})(?:負責|來)?(?:掌鏡|按下?快門)|(?:拍攝者|攝影師|攝影者|攝影|掌鏡(?:的人)?|拍照的人)(?:是|為|：|:)?\\s*(${K})`, "g");
  for (const match of text.matchAll(view)) {
    const who = match[1] || match[2] || match[3];
    if (marks[at(who)] === undefined) mark(who, "shooter");
  }

  // 某某拍……
  const shoot = new RegExp(`(由|請|讓|叫|被)?(${K})(${GAP}{0,10}?)拍`, "g");
  for (const match of text.matchAll(shoot)) {
    const [whole, before, who, gap] = match;
    const rest = text.slice(match.index + whole.length);
    if (marks[at(who)] !== undefined) continue;
    if (/自$/.test(gap) || /被|讓|請|叫/.test(gap) || /的(?!手機|相機|鏡頭)/.test(gap)) continue;
    if (/^(?:手(?![機錶裡上])|打|拍|了拍|著|肩|桌(?![上面子])|球|掉|門|背(?!影)|胸|灰|戲|電影|影片|掌)/.test(rest)) continue;
    const target = rest.replace(/^(?:攝|下|到|了|起|出)+/, "");
    if (/鏡/.test(gap) && !isToken(target[0])) continue;
    if (/^自己/.test(target) || /定時$/.test(gap)) { mark(who, "strong"); continue; }
    if (before || /幫/.test(gap)) { mark(who, "shooter"); continue; }
    const end = /^(?:\s*$|[，。；,;！？\n\s])/;
    const shotName = /(?:近|俯|仰|遠|側|抓|偷|街|擺|跟|連|實|隨手|隨)$/.test(gap) && /^(?:照|鏡頭|角度|視角|特寫|風格|構圖)/.test(rest);
    const nothingSaid = end.test(target) || /^(?:[一兩幾三]?[張組]?(?:照片|相片|美照|照))/.test(target);
    mark(who, shotName || nothingSaid ? "maybe" : "shooter");
  }
  for (const match of text.matchAll(new RegExp(`(${K})${GAP}{0,12}，(?:正|偷|隨手|順手)?拍(?:下|攝|到|了)*(${K})`, "g"))) {
    if (marks[at(match[1])] === undefined && match[1] !== match[2]) mark(match[1], "shooter");
  }

  // 剩下提到名字的
  [...text].forEach((char, pos, chars) => {
    if (!isToken(char) || marks[at(char)] !== undefined) return;
    const after = chars.slice(pos + 1).join("");
    const before = chars.slice(0, pos).join("");
    const shown = OWNED_BY_PERSON.test(after);
    if (!shown && (ASIDE_AFTER.test(after) || ASIDE_BEFORE.test(before))) { mark(char, "aside"); return; }
    // 「你」在描述裡多半只是順口提到，句型寫明在畫面裡才算
    if (tokens[at(char)].pronoun === "you") {
      const together = /(?:拍(?:下|到|了|攝)*|和|跟|與)$/.test(before) || new RegExp(`^(?:和|跟|與|、)${K}`).test(after);
      if (!shown && (!together || /^[^，。]{0,8}過的/.test(after))) { mark(char, "aside"); return; }
    }
    mark(char, "in");
  });

  const position = new Map<string, number>();
  const strong = new Set<string>();
  const shooters = new Set<string>(photographer ? [photographer] : []);
  const maybe: Array<{ id: string; pos: number }> = [];
  const out = new Set<string>();
  const appear = (id: string, pos: number) => { if (!position.has(id) || position.get(id)! > pos) position.set(id, pos); };
  [...text].forEach((char, pos) => {
    if (!isToken(char)) return;
    const { id } = tokens[at(char)];
    const value = marks[at(char)];
    if (value === "in" || value === "strong") appear(id, pos);
    if (value === "strong") strong.add(id);
    if (value === "shooter") shooters.add(id);
    if (value === "maybe") maybe.push({ id, pos });
    if (value === "out") out.add(id);
  });
  for (const item of implied) { appear(item.id, item.pos); strong.add(item.id); }

  // 「林澄抓拍」只有他一個人就是拍他；旁邊還有別人入鏡就是他拍的
  for (const item of maybe) {
    if ([...position.keys()].some(id => id !== item.id)) shooters.add(item.id);
    else appear(item.id, item.pos);
  }

  // 句子省略了發圖者：「和林澄在海邊」「和林澄的合照」
  const others = () => [...position.keys()].filter(id => !shooters.has(id) || strong.has(id));
  // 「不是合照」「沒有同框」不算
  const groupShot = [...text.matchAll(/合照|合影|同框/g)].find(match => !/(?:不是|並非|非|不算|不像|沒有?|未)$/.test(text.slice(0, match.index)));
  if (groupShot && others().length === 1 && !/(?:路人|朋友|同事|家人|同學|粉絲|[貓狗])[^，。]{0,4}$/.test(text.slice(0, groupShot.index))) {
    const partner = [...shooters].find(id => !strong.has(id)) ?? senderId;
    if (partner && !out.has(partner)) { appear(partner, text.length); strong.add(partner); }
  }
  const withMark = new RegExp(`(?:^|[，。；\\s：:])(?:正|一起)?(?:和|跟|與)(${K})`).exec(text);
  if (withMark && senderId && !shooters.has(senderId) && !out.has(senderId) && marks[at(withMark[1])] !== "aside") {
    appear(senderId, withMark.index);
  }

  const subjects = [...position].filter(([id]) => !out.has(id) && (only.size === 0 || only.has(id)) && (strong.has(id) || !shooters.has(id))).sort((a, b) => a[1] - b[1]).map(([id]) => id);
  const photographerId = [...shooters].find(id => !subjects.includes(id));

  if (NOBODY.test(text) && strong.size === 0) return { kind: "none", subjects: [], photographerId };
  if (subjects.length > 0) return { kind: "named", subjects, photographerId };
  if (photographerId && photographerId !== senderId && senderId && !out.has(senderId)
    && (params.useReferenceImage || new RegExp(BODY).test(text))) {
    return { kind: "named", subjects: [senderId], photographerId };
  }
  if (photographerId || (senderId && out.has(senderId))) return { kind: "none", subjects: [], photographerId };
  if (!params.useReferenceImage && NOTE.test(text) && !SOMEONE.test(text)) return { kind: "none", subjects: [] };
  return { kind: "unnamed", subjects: senderId ? [senderId] : [] };
}

// ── 怎麼拍的 ──────────

/** 對鏡自拍、前置自拍、手機架著定時拍、別人幫忙拍、拍別人；看不出來是 null */
export type PhotoShot = "mirror" | "selfie" | "timer" | "helper" | "other" | null;

/** 「不是自拍」「沒有用腳架」不算 */
const says = (text: string, pattern: RegExp): boolean =>
  [...text.matchAll(pattern)].some(match => !/(?:不是在?|並非|沒有?|不用|不像|(?<!要)不|未)(?:用|在)?$/.test(text.slice(0, match.index)));
const SELFIE = /自拍(?![棒桿架])|前置(?:鏡頭|相機)|拍(?:下|攝)?(?:他|她)?自己(?!的(?!臉|側臉|樣子|影子|倒影))/g;
/** 「對著鏡頭」不算；背景裡剛好有一面鏡子也不算 */
const MIRROR = /(?<!(?:身後|背後|後面|牆上|旁邊|角落|桌上)[^，。；,;\n]{0,8})(?:鏡子|鏡前(?!頭)|鏡中|鏡面|穿衣鏡|全身鏡)|對(?:著)?鏡(?!頭)/g;
const MIRROR_SHOT = /對(?:著)?(?:[^，。；,;\n]{0,4})鏡(?:子)?(?:自)?拍|鏡(?:子)?(?:裡|中|前)?[^，。；,;\n]{0,4}自拍/g;
const TIMER = /定時(?:自)?拍|(?:設定?時|倒數)[^，。；,;\n]{0,4}拍|(?:手機|相機)[^，。；,;\n]{0,10}架(?:在|著|好|起|到)|架(?:著|好|起|了)?(?:手機|相機)|(?:手機|相機)[^，。；,;\n]{0,6}(?:立|靠|擺|放|固定|撐|夾)(?:在|著|好)[^，。；,;\n]{0,10}(?<!自)拍|(?:三腳架|腳架)/g;
const HELPER = /(?:路人|朋友|同事|店員|別人|旁人|同學|家人|隊友|助理|攝影師|有人)[^，。；,;\n]{0,6}拍(?!了拍|手|打|肩)|(?:幫忙|抓|偷)拍|[幫替](?:我|他|她|他們|她們)拍|被[^，。；,;\n]{0,6}拍(?!了拍|手|打|肩)/g;

export function detectPhotoShot(description: string, cast: PhotoCast, senderId?: string): PhotoShot {
  // 寫得出拍攝者就照拍攝者：被拍的人剛好在照鏡子、在自拍，也還是別人拍的
  if (cast.photographerId && !cast.subjects.includes(cast.photographerId)) {
    return cast.photographerId !== senderId && senderId && cast.subjects.includes(senderId) ? "helper" : "other";
  }
  if (says(description, MIRROR_SHOT)) return "mirror";
  if (says(description, TIMER)) return "timer";
  if (says(description, MIRROR) && !says(description, HELPER)) return "mirror";
  if (says(description, SELFIE)) return "selfie";
  return says(description, HELPER) ? "helper" : null;
}

const SHOT_RULE: Record<Exclude<PhotoShot, null>, string> = {
  mirror: "對鏡自拍：拍下鏡子裡的樣子，手機在鏡子裡、拿在手上。",
  selfie: "前置自拍：手機鏡頭的視角，握手機的手在畫面外，畫面裡不出現手機。",
  timer: "手機架著定時拍：手機固定在遠處拍下的畫面，人正在做描述裡的事，雙手自然空出來，畫面裡不出現手機。",
  helper: "別人幫忙拍：像朋友隨手抓拍，人正在做描述裡的事，視線落在正在做的事上，取景可以稍微歪、偏一邊。",
  other: "拍別人：眼前看到的畫面，畫面裡只有被拍的人。",
};
const PEOPLE_STYLE = "自然放鬆的神情，真實皮膚紋理，手機原相機質感，現場光，背景大致清晰，手和物品比例正常。描述有指定表情、姿勢、打光的，照描述。畫面乾淨，沒有浮水印和相機介面。";
const OBJECT_STYLE = "手機隨手實拍：現場光、自然色彩、手機原相機質感。";

// ── 送給生圖模型的文字 ──────────

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 這些人的叫法（全名和不會跟別人撞的名字），長的先比 */
const namesPattern = (people: PhotoPerson[], ids?: ReadonlySet<string>): string =>
  buildAliases(people).filter(alias => !ids || ids.has(alias.id)).map(alias => escapeRegExp(alias.text)).join("|");

/**
 * 送生圖用的描述：拿掉「某某拍」和「畫面裡沒有人」，生圖模型才不會把提到名字的拍攝者畫進去。
 * 只認固定句型，認不出就照原文。存著的、顯示的、給角色看的都不是這份。
 */
export function describeForImage(description: string, cast: PhotoCast, people: PhotoPerson[]): string {
  const nobody = cast.kind === "none";
  const nameOf = (id: string) => people.find(person => person.id === id)?.name.trim() || "";
  const shooterId = cast.photographerId && !cast.subjects.includes(cast.photographerId) ? cast.photographerId : undefined;
  let text = description.trim();
  if (nobody) {
    const cut = text
      .replace(/[（(]?(?:畫面|鏡頭|照片)(?:裡面?|中|內|上)?(?:完全)?沒有(?:任何)?人物?(?:入鏡|出鏡|出現)?(?=$|[，。；、,;！!）)\s])[）)]?/g, "\u0000")
      .replace(/[，、；,;\s]*\u0000[，、；,;\s]*/g, "\u0000")
      .replace(/^\u0000+[。]?|\u0000+$/g, "").replace(/([。！!])\u0000+[。]?/g, "$1").replace(/\u0000+(?=[。！!])/g, "").replace(/\u0000+/g, "，");
    if (/[^\s，。；：:,;]/.test(cut)) text = cut;
  }
  // 沒有人入鏡時，開頭寫「某某拍」的不管是誰都只是拍攝者
  const who = [namesPattern(people, nobody ? undefined : new Set(shooterId ? [shooterId] : [])), "我"].filter(Boolean).join("|");
  if (nobody || shooterId) {
    const END = "[，。：:；,;\\s]";
    const helped = new RegExp(`^(?:${who})(?:幫忙|幫|替)([^，。；,;]{0,12}?)拍(?:的照片|的)?${END}+`).exec(text);
    if (helped && !nobody && text.length > helped[0].length) {
      // 「林澄幫周遠拍，靠著欄杆」：後面沒再寫到被拍的人，就把他留在開頭
      const rest = text.slice(helped[0].length);
      const names = cast.subjects.map(nameOf).filter(Boolean);
      text = names.some(name => rest.includes(name)) ? rest : [names.join("和"), rest].filter(Boolean).join("，");
    } else {
      const next = text
        .replace(new RegExp(`^(?:${who})(?:本人)?(?:正在?|剛剛?|偷偷)?(?:用手機|拿著?手機|舉著?手機)?(?:隨手|順手|偷|抓|近|遠)?拍(?!了拍|手(?![機錶裡上])|桌(?![上面子])|背(?!影|包)|[打肩球掉])(?:攝|下|到|了)*(?:給[^，。；,;]{1,8}看)?(?:的(?:是|照片)?)?[：:，,、\\s]*`), "")
        .replace(new RegExp(`^(?:${who})的(?:手機|第一人稱|主觀|拍攝)?(?:視角|鏡頭)${END}+`), "")
        .replace(new RegExp(`(?:拍攝者|攝影師|攝影者|攝影|掌鏡)(?:是|為|：|:)\\s*(?:${who})(?:${END}+|$)`, "g"), "")
        .replace(new RegExp(`^(?:${who})[^，。；,;]{0,6}(?:手機|相機)，(?:正|隨手|順手|偷)?拍(?:下|攝|到|了)*(?=[^，。；,;])`), "")
        .replace(new RegExp(`被(?:${who})(?:隨手|順手|偷|抓)?拍(?:下|到|了)*`, "g"), "")
        .replace(new RegExp(`[，、]\\s*(?:${who})(?:隨手|順手|偷|抓)?拍(?:的|下)?(?=$|[，。；,;])`, "g"), "");
      if (/[^\s，。；：:,;]/.test(next)) text = next;
    }
  }
  // 「某某拍林澄，林澄坐在窗邊」拿掉開頭後名字連著兩次
  for (const id of cast.subjects) { const name = nameOf(id); if (name && text.startsWith(`${name}，${name}`)) text = text.slice(name.length + 1); }
  return text;
}

/** 標題裡的人名拿掉：「和林澄的河堤」剩「河堤」。拿完沒剩什麼就回空字串 */
export function dropPeopleNames(text: string, people: PhotoPerson[]): string {
  const names = buildAliases(people).filter(alias => alias.text.length > 1 && !COMMON_WORDS.has(alias.text)).map(alias => escapeRegExp(alias.text)).join("|");
  if (!names) return text.trim();
  const out = text.replace(new RegExp(`(?:寫給|送給|給|想念|想|等|陪|和|跟|與|、)*(?:${names})(?:(?:和|跟|與|、)(?:${names}|我))*(?:和|跟|與|、)?的?`, "g"), "").trim();
  return out === text.trim() || out.replace(/[\p{P}\p{S}\s]/gu, "").length > 1 ? out : "";
}

/** 使用者沒填額外提示詞、也沒帶參考圖時，就是描述本身 */
export function buildPhotoPrompt(params: {
  description: string;
  extraPrompt: string;
  /** 照實際送出的順序；第一張是畫面主角（主角沒有參考圖時是下一位） */
  referenceNames: string[];
  /** 入鏡但這次沒有送參考圖的人 */
  withoutReference: string[];
  features: Array<{ name?: string; text: string }>;
  /** 描述寫明有認得的人入鏡（沒帶到參考圖時，靠這個決定要不要附拍法） */
  peopleInFrame?: boolean;
  /** 只送認出來的那一種拍法；null 就只送共用的 */
  shot?: PhotoShot;
  /** people：照片、有人；objects：聊天、朋友圈、日記裡沒有人的照片也加手機實拍；none：不是照片（素材） */
  style?: "people" | "objects" | "none";
}): string {
  const { referenceNames, features, style = "people" } = params;
  const blocks = [params.description.trim()];
  for (const feature of features) blocks.push(`【角色固定外觀】${feature.name ? `${feature.name}：` : ""}${feature.text}`);
  if (referenceNames.length > 0) {
    const many = referenceNames.length > 1;
    blocks.push([
      "【參考圖】",
      ...referenceNames.map((name, index) => `第 ${index + 1} 張：${name}`),
      "- 參考圖只用來認五官和髮型。禁止照抄參考圖的姿勢、表情、視線、構圖、背景和打光；動作、表情、場景以描述為準。",
      ...(many ? ["- 每張參考圖只對應上面寫的那個人，禁止把五官或髮型混在一起、互換。"] : []),
      params.withoutReference.length > 0
        ? `- ${params.withoutReference.join("、")}也在畫面裡，但沒有參考圖：照描述${features.length > 0 ? "和固定外觀" : ""}畫，禁止套用參考圖的臉。其他路人也一樣。`
        : "- 描述裡有其他人時照描述畫，禁止套用參考圖的臉。",
    ].join("\n"));
  }
  // 畫面裡有人就帶：沒有參考圖、只有文字特徵的也一樣
  const people = style !== "none" && (referenceNames.length > 0 || params.peopleInFrame === true);
  if (people) {
    blocks.push(["【拍法】", ...(params.shot ? [`- ${SHOT_RULE[params.shot]}`] : []), `- ${PEOPLE_STYLE}`].join("\n"));
    const together = referenceNames.length + params.withoutReference.length > 1;
    blocks.push(`【畫風】像真人被手機拍到的照片。${referenceNames.length > 0 ? `參考圖是插畫也一樣：${together ? "每個人" : ""}五官、髮型仍要認得出是參考圖裡的人。` : ""}${together ? "整張只用一套打光，禁止像拼貼。" : ""}`);
  } else if (style === "objects") blocks.push(OBJECT_STYLE);
  const extra = params.extraPrompt.trim();
  if (extra) blocks.push(people || style === "objects" ? `【優先要求】跟上面衝突時以這段為準，包括畫風：\n${extra}` : extra);
  return blocks.join("\n\n");
}

/** 這個服務一次收幾張參考圖。只收一張的送主角，其他人用文字特徵補 */
export function maxReferenceImages(model: string, google: boolean): number {
  if (google) return /gemini-2\.5/i.test(model) ? 3 : 14;
  return /dall-?e/i.test(model) ? 1 : 16;
}
