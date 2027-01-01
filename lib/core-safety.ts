// lib/core-safety.ts — 認出一段字裡寫到的過敏、不能吃的、慢性病、長期用藥，和哪一樣後來說好了。
// 只用來決定哪些記憶一定要列出來（見 memory-safety），不改、不擋、不補任何句子。不打 API。
const ILLNESS: ReadonlyArray<readonly [name: string, said: RegExp]> = [
    ["氣喘", /氣喘|哮喘/], ["糖尿病", /糖尿病|血糖(?:過高|偏高|高)/], ["高血壓", /高血壓|血壓(?:過高|偏高|高)/], ["低血壓", /低血壓|血壓(?:過低|偏低|低)/], ["低血糖", /低血糖|血糖(?:過低|偏低|低)/],
    ["心臟病", /心臟病|心臟(?:不好|有問題)|心律不整/], ["癲癇", /癲癇/], ["蠶豆症", /蠶豆症/], ["乳糖不耐", /乳糖不耐/], ["貧血", /貧血/], ["甲狀腺", /甲狀腺/], ["痛風", /痛風/], ["血友病", /血友病|凝血/],
    ["腎臟病", /腎臟病|洗腎|腎(?:不好|衰竭)/], ["肝病", /[BC]型?肝炎|肝硬化/i], ["紅斑性狼瘡", /紅斑性?狼瘡/], ["類風濕", /類風濕/], ["慢性病", /慢性(?:病|疾病|胃炎|腎|肝|支氣管)/], ["癌", /癌/], ["憂鬱症", /憂鬱症|躁鬱症|焦慮症|恐慌症/],
];
/** 會好的：感冒、受傷、經期，和只說這陣子的（「對感冒藥過敏」是一直的） */
const PASSING = /感冒(?!藥)|發燒|受傷|扭傷|骨折|燙傷|傷口|經期|生理期|月經|拉肚子|腸胃炎|拔牙|智齒|手術|開刀|術後|宿醉|嘴破|喉嚨痛|咳嗽|暫時|這幾天|這陣子|這週|今天|昨天|明天|剛剛/;
const NOT_FOOD = /^(?:虧|醋|苦|驚|力|香|豆腐|完|飽|太|到|下|了|的|不)/;
const DENIES = /(?:沒有?|不是|不會|不再|並非|其實不)(?:在)?(?:對|會)?[^，。；！？\n]{0,10}過敏|不(?:會|再)[^，。；！？\n]{0,6}(?:腫|疹|癢|(?<![氣哮])喘)|(?:可以|能|敢)(?:再)?[吃喝碰]|(?:已經|都)?(?:好了|痊癒|康復)|停藥|不用(?:再)?吃藥/;
/** 「沒有氣喘」；「氣喘最近沒有發作」不是說沒有 */
const noIll = (clause: string, said: RegExp) => new RegExp(`(?:沒有?|不是)(?:得過?|罹患|什麼)?(?:${said.source})`, said.flags).test(clause);

const clean = (item: string) => item.replace(/(?:因為|所以|不然|否則|以免|免得|隔天|之後|會).*$/, "").replace(/^(?:所有的?|任何|各種|含有?|有|帶|到|的|很|非常|嚴重|重度|輕微|輕度)+|(?:類的?(?:東西|食物)?|製品|之類的?|等等?|的?(?:東西|食物))$/g, "").trim().replace(/(?:也|都|還)+$/, "").replace(/^(.)子$/, "$1");
const split = (text: string) => text.split(/[、和跟與及或]|還有|以及/).map(clean).filter(item => item.length >= 1 && item.length <= 10);

type Fact = { item: string; said: RegExp | null; allergy?: boolean };

/** 常見的過敏原：名字前面黏著人名、副詞也認得出來 */
const ALLERGEN = /海鮮|甲殼類?|蝦|螃蟹|蟹|貝類|魚|花生|堅果|核桃|腰果|杏仁|芝麻|牛奶|乳製品|奶類|雞蛋|蛋|小麥|麩質|麵粉|黃豆|大豆|芒果|奇異果|鳳梨|草莓|水蜜桃|酒精|花粉|塵蟎|灰塵|黴菌|貓毛|狗毛|動物毛|羽毛|乳膠|金屬|盤尼西林|青黴素|阿斯匹靈|止痛藥|抗生素|麻醉藥?|感冒藥|蜂毒|蜜蜂/g;
/** 不是在講某樣東西的過敏 */
const SPECIAL: ReadonlyArray<readonly [name: string, said: RegExp]> = [
    ["過敏性鼻炎", /過敏性鼻炎|鼻子?(?:容易|會|有點?|常常?)?過敏/], ["過敏性結膜炎", /過敏性結膜炎|眼睛(?:容易|會|有點?|常常?)?過敏/], ["過敏性皮膚炎", /(?:過敏|異位)性皮膚炎|皮膚(?:容易|會|有點?|常常?)?過敏/],
    ["過敏體質", /過敏(?:的|性)?體質|(?<![鼻子眼睛皮膚])容易過敏/],
];
const FILLER = /[她他我你妳]們?|自己|從小|天生|一直|其實|本來|原來|好像|也|就|都|還|說|有|是|的|很|非常|特別|嚴重|重度|輕微|輕度|會|對|吃|喝|碰到?/;
const SYMPTOM = /(?:吃|喝|碰|聞)到?([^，。；！？\n]{1,8}?)(?:喉嚨|嘴唇?|嘴巴|舌頭|臉|眼睛|皮膚|全身|身體)?(?:就|都)?會[^，。；！？\n]{0,4}?(?:過敏|腫|疹|休克|癢|喘|呼吸困難)/g;
const withoutNames = (text: string, people: readonly string[]) => [...people].filter(Boolean).sort((a, b) => b.length - a.length).reduce((rest, name) => rest.split(name).join("｜"), text);

/** 「海鮮過敏」「有嚴重的花生過敏」「對花生過敏」：過敏前面講的是哪些東西 */
function allergens(clause: string, people: readonly string[]): string[] {
    const parts = clause.split(/過敏(?!性|的?體質|藥|原|源|反應|科|針)/).slice(0, -1);
    return parts.flatMap(part => {
        const to = /對([^，。；！？\n]{1,14}?)(?:會|有|很|非常|嚴重|重度|輕微|的)*$/.exec(part);
        if (to) return split(to[1]);
        const known = part.match(ALLERGEN);
        if (known) return known;
        if (PASSING.test(clause)) return [];
        // 沒聽過的東西：拿掉人名和副詞，留最靠近「過敏」的那一段
        const last = withoutNames(part, people).split("｜").flatMap(text => text.split(FILLER)).map(text => text.trim()).filter(Boolean).at(-1) ?? "";
        return /沒|不|了|看|治|怕|又|最近|小時候|容易|鼻|眼睛|皮膚/.test(last) ? [] : split(last).filter(item => item.length <= 6);
    });
}

/** 這小句寫了哪些要一直記著的事 */
function factsIn(clause: string, sentence: string, people: readonly string[]): Fact[] {
    if (!clause || DENIES.test(clause) && !/不能|不可|不行/.test(clause)) return [];
    const allergy = allergens(clause, people), passing = PASSING.test(clause);
    if (passing && !allergy.length) return [];
    const eats = [...clause.matchAll(SYMPTOM)].filter(m => !NOT_FOOD.test(m[1])).flatMap(m => split(m[1]));
    const cannot = [...clause.matchAll(/(?<!不)不(?:能|可以|可|行)(?!不)(?:再|亂|隨便|多)?[吃喝碰]([^，。；！？\n]{1,14})/g)].filter(m => !NOT_FOOD.test(m[1]) && !PASSING.test(sentence)).flatMap(m => split(m[1]));
    const things: Fact[] = [
        ...Array.from(new Set([...(eats.length ? eats : allergy), ...(eats.length ? allergy.filter(item => !eats.some(food => item.includes(food) || food.includes(item))) : [])]), item => ({ item, said: null, allergy: true })),
        ...cannot.filter(item => !eats.includes(item) && (eats.length > 0 || !allergy.includes(item))).map(item => ({ item, said: null })),
        ...SPECIAL.filter(([, said]) => said.test(clause)).map(([item, said]) => ({ item, said, allergy: true })),
    ];
    const ill = ILLNESS.filter(([, said]) => said.test(clause) && !noIll(clause, said)).map(([item, said]) => ({ item, said }));
    const drug = ill.length || things.length ? null : /(?:長期|每天|天天|固定|一直|定期)[^，。；！？\n]{0,4}(?:吃|服用?|用|打)([^，。；！？\n]{0,8}(?:藥|胰島素|針))/.exec(clause);
    return [...things, ...ill, ...(drug ? [{ item: "長期用藥", said: /(?:長期|每天|天天|固定|一直|定期)[^，。；！？\n]{0,4}(?:吃|服用?|用|打)[^，。；！？\n]{0,8}(?:藥|胰島素|針)/ }] : [])];
}
/** 這幾個字前面講的是吃的、碰的或對什麼過敏，後面接的才當成東西的名稱 */
const NAMED_AFTER = "(?:對|有|[吃喝聞](?:到|了)?)(?:所有的?|任何|各種|很?嚴重的?|重度|輕微)*";
/** 看起來就是一樣東西：沒有人、沒有動作、沒有哪時候 */
const THING = /^[^她他它我你妳的把被在了著過時候前後邊會要想讓跟和\s]{1,6}$/;
const ALLERGY_WORD = /過敏(?!性|的?體質|藥|原|源|反應|科|針)/;
/** 一句話裡換講另一件事的地方：每講完一個「過敏」，或轉折、因果的字前面。每一段各自認東西、各自看在說誰 */
const NEXT_FACT = /(?<=過敏(?!性|的?體質|藥|原|源|反應|科|針))|(?=但|卻|可是|不過(?!敏)|然而|而(?!是)|所以|因為)/;
const SPEAKS_OF = /[她他我你妳]/g;
export type SafetyName = { name: string; allergy: boolean; /** 這一樣後來好了 */ better: boolean; /** 寫在第幾個字：前面最近的人就是在說誰 */ at: number };
/**
 * 一句裡混著不能給別人看的事時用：只拿得出名稱的東西、病名，不帶原句任何其他的字。
 * 一件事一段，位置、好了沒有各算各的，不會把別段的人和東西接在一起。
 * unnamed：寫到過敏，但那樣東西看不出來是什麼（可能是連著別的事一起抓到的）；uneaten：寫到不能吃、不能喝，一樣看不出來。
 */
export function safetyNames(clause: string): { names: SafetyName[]; unnamed: boolean; uneaten: boolean } {
    const names: SafetyName[] = []; let unnamed = false, uneaten = false, start = 0, before = "";
    const add = (one: SafetyName) => { if (!names.some(other => other.name === one.name)) names.push(one); };
    const read = (text: string, offset: number, knownOnly: boolean) => {
        const better = saysBetter(text), got = names.length;
        for (const { item: caught, said, allergy } of factsIn(text, text, [])) {
            if (said) { add({ name: caught, allergy: false, better, at: offset + text.search(said) }); continue; }
            const item = caught.replace(/[不沒]$/, ""), found = Math.max(0, text.indexOf(item)), word = allergy ? text.slice(found).search(ALLERGY_WORD) : -1;
            // 「對…過敏」兩頭都有字圈著，沒聽過的也可以寫；「不能吃…」後面沒有收尾，長一點的可能連著別的事，只認常見的
            const plain = !knownOnly && THING.test(item) && (allergy || item.length <= 2) && new RegExp(`${NAMED_AFTER}$`).test(text.slice(0, found));
            const known = plain ? [item] : item.match(ALLERGEN) ?? [];
            if (!known.length) { if (allergy) unnamed ||= ALLERGY_WORD.test(text); else uneaten ||= /[吃喝]$/.test(text.slice(0, found)); }
            for (const name of known) add({ name, allergy: Boolean(allergy) && ALLERGY_WORD.test(text), better, at: offset + (word >= 0 ? found + word : allergy && ALLERGY_WORD.test(text) ? text.search(ALLERGY_WORD) : text.indexOf(name)) });
        }
        return names.length > got;
    };
    for (const text of clause.split(NEXT_FACT)) {
        // 「她對花生過敏但現在不過敏了」：後半沒說是哪一樣、也沒換人，說的就是前面那些
        const who = text.match(SPEAKS_OF) ?? [];
        if (!read(text, start, false) && /不過敏/.test(text) && who.every(one => before.includes(one))) for (const one of names) one.better = true;
        start += text.length; before += text;
    }
    // 東西和「過敏」分在兩段（「吃了蝦所以過敏」）：只補認得出名稱的
    if (!names.length && start > 0) read(clause, 0, true);
    return { names, unnamed: unnamed && !names.length, uneaten: uneaten && !names.length };
}
/** 拿掉常見過敏原的名稱，剩下的才看得出在說誰 */
export const withoutAllergens = (text: string): string => text.replace(ALLERGEN, "");
/** 寫到後來好了、不會過敏 */
export const saysBetter = (text: string): boolean => /不過敏/.test(text) || (DENIES.test(text) && !/不能|不可|不行/.test(text));
/** 一整段裡寫到的那幾樣，一小句一小句認 */
export const safetyThings = (text: string): string[] => [...new Set(text.split(/[，。；！？\n]/).flatMap(clause => factsIn(clause, clause, []).map(fact => fact.item)))];
/** 這一小句記到了哪些東西的名稱 */
export const safetyItems = (clause: string, people: readonly string[]): string[] => factsIn(clause, clause, people).map(fact => fact.item);
