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
const ALLERGY_WORD = /過敏(?!性|的?體質|藥|原|源|反應|科|針)/;
/** 除了上面那些，整個詞一字不差才認的名稱：食物、藥、接觸的東西 */
const KNOWN_THINGS = new Set(("奇亞籽 亞麻籽 亞麻仁 葵瓜子 葵花籽 南瓜子 芥末 芥菜 山葵 松子 開心果 夏威夷豆 榛果 胡桃 栗 栗子 燕麥 大麥 裸麥 黑麥 蕎麥 藜麥 玉米 米 糯米 豌豆 扁豆 鷹嘴豆 豆漿 豆腐 豆類 優格 起司 乳酪 奶油 鮮奶油 羊奶 乳糖 麩質 "
    + "鮑魚 牡蠣 蚵仔 蛤蜊 干貝 乾貝 扇貝 淡菜 花枝 魷魚 章魚 透抽 烏賊 海膽 海參 龍蝦 鮭魚 鮪魚 鯖魚 鱈魚 生魚片 香蕉 蘋果 桃 梨 水梨 李 西瓜 哈密瓜 荔枝 龍眼 櫻桃 葡萄 柳橙 橘 柚 葡萄柚 檸檬 番茄 茄 酪梨 木瓜 榴槤 蓮霧 百香果 無花果 藍莓 覆盆子 蔓越莓 水果 "
    + "芹菜 香菜 九層塔 大蒜 蒜 洋蔥 蔥 薑 韭菜 辣椒 辣 胡椒 肉桂 咖哩 山藥 芋頭 竹筍 香菇 蘑菇 菇 菇類 木耳 牛肉 豬肉 羊肉 雞肉 鴨肉 紅肉 內臟 蜂蜜 蜂膠 巧克力 可可 咖啡 咖啡因 茶 酒 啤酒 紅酒 白酒 味精 防腐劑 亞硫酸鹽 色素 阿斯巴甜 糖 甜 鹽 生食 冰 酵母 明膠 吉利丁 "
    + "磺胺 磺胺類 頭孢 布洛芬 普拿疼 可待因 類固醇 顯影劑 碘 優碘 疫苗 膠布 膠帶 鎳 鈷 鉻 銀 染髮劑 指甲油 防曬乳 香水 香精 洗衣精 洗碗精 漂白水 尼龍 羊毛 羽絨 棉絮 柳絮 草 蟑螂 蚊 跳蚤 陽光 紫外線 冷空氣 油漆 甲醛 殺蟲劑 樟腦 精油 線香 菸 菸味").split(" "));
/** 這樣東西說得出口的名稱；認不出來就是空的，不管前後怎麼圍，原字都不帶（可能就是私下的事） */
const nameOf = (item: string): string[] => KNOWN_THINGS.has(item) ? [item] : item.match(ALLERGEN) ?? [];
/** 接在「過敏」前面、不是一樣東西的字 */
const JOINING = /^(?:結果|於是|然後|後來|竟然|居然|突然|馬上|立刻|真的|已經|以前|現在|最近|又|才)+$/;
/** 一句話裡換講另一件事的地方：每講完一個「過敏」，或轉折、因果的字前面 */
const NEXT_FACT = /(?<=過敏(?!性|的?體質|藥|原|源|反應|科|針))|(?=但|卻|可是|不過(?!敏)|然而|而(?!是|且)|所以|因為)/;
export type SafetyMention = {
    /** 說得出口的名稱；空的＝寫到了，但那樣東西認不出來 */ name: string;
    kind: "allergy" | "eat" | "body";
    /** 這一小段就寫著後來好了 */ better: boolean;
    /** 寫在這一段的第幾個字：前面最近的人就是在說誰 */ at: number;
    /** 只寫了「過敏」兩個字，要往前找是什麼 */ bare?: true;
    /** 認不出來的那幾個字：只拿來看是在說誰，禁止寫出去 */ raw?: string;
};
/** 一句拆成一段一件事。people：後面接「也」的人（「他也是」另外算一段） */
export const factSegments = (clause: string, people: RegExp): string[] => clause.split(NEXT_FACT).flatMap(text => text.split(people)).filter(Boolean);
/**
 * 一句裡混著不能給別人看的事時用：這一段寫到哪幾樣，只拿得出名稱，不帶原句任何其他的字。
 * 同一段寫了兩次的（兩個人各一次）兩個都列；是誰的由叫的那邊看位置配。
 */
export function safetyMentions(text: string): SafetyMention[] {
    const out: SafetyMention[] = [], better = saysBetter(text), word = text.search(ALLERGY_WORD);
    for (const { item: caught, said, allergy } of factsIn(text, text, [])) {
        if (said) { for (const one of text.matchAll(new RegExp(said.source, `${said.flags.replace("g", "")}g`))) out.push({ name: caught, kind: "body", better, at: one.index }); continue; }
        const item = caught.replace(/[不沒]$/, ""), found = Math.max(0, text.indexOf(item)), names = nameOf(item), isAllergy = Boolean(allergy) && word >= 0;
        if (!names.length) {
            if (isAllergy) out.push({ name: "", kind: "allergy", better, at: word, ...(text[found - 1] === "對" ? { raw: item } : {}), ...(JOINING.test(item) ? { bare: true as const } : {}) });
            else if (/[吃喝]$/.test(text.slice(0, found))) out.push({ name: "", kind: "eat", better, at: found });
            continue;
        }
        for (const name of names) {
            const after = text.slice(found).search(ALLERGY_WORD);
            if (isAllergy) { out.push({ name, kind: "allergy", better, at: after >= 0 ? found + after : word }); continue; }
            const places = [...text.matchAll(/不(?:能|可以|可|行)[^，]{0,3}[吃喝碰]/g)].map(one => one.index).filter(at => text.slice(at, at + 20).includes(name));
            for (const at of places.length ? places : [text.indexOf(name)]) out.push({ name, kind: "eat", better, at });
        }
    }
    if (word >= 0 && !out.some(one => one.kind !== "eat") && !DENIES.test(text) && !/不過敏/.test(text) && !PASSING.test(text)) out.push({ name: "", kind: "allergy", better: false, at: word, bare: true });
    return out;
}
/** 這個名稱是病名，不是對什麼過敏 */
export const isIllness = (name: string): boolean => ILLNESS.some(([one]) => one === name);
/** 整句（或整小句）前後兩段才湊得起來的（「吃了蝦所以過敏」）：只拿常見的名稱 */
export const loosePairs = (text: string): Array<{ name: string; at: number; body?: true }> => factsIn(text, text, []).flatMap(({ item, said, allergy }) => {
    const word = text.search(ALLERGY_WORD);
    return said ? [{ name: item, at: text.search(said), body: true as const }] : nameOf(item.replace(/[不沒]$/, "")).map(name => ({ name, at: allergy && word >= 0 ? word : Math.max(0, text.indexOf(name)) }));
});
/** 這一段是在說「好了」，不是別的東西好了（「燈關好了」）。text：人名已經拿掉。回傳寫明是哪幾樣；沒寫明是空的；不是就 null */
export function recoveredFrom(text: string): string[] | null {
    const names = [...new Set([...(text.match(ALLERGEN) ?? []), ...ILLNESS.filter(([, said]) => said.test(text)).map(([name]) => name)])];
    const bare = ILLNESS.reduce((left, [, said]) => left.replace(said, ""), text.replace(ALLERGEN, "")), left = bare.replace(/但是?|卻|可是|不過(?!敏)|然而|而且?|後來|現在|最近|終於|完全|慢慢|早就|已經?|真的|總算|對|也|都|全|就|的事?|[、，,\s。；！？]/g, "");
    if (/^(?:過敏)?(?:好了|痊癒了?|康復了?|不過敏了?|不會過敏了?|不再過敏了?|沒有?過敏了|沒事了)$/.test(left) || /^(?:停藥|不用再?吃藥)了?$/.test(left)) return names;
    return names.length && /^(?:又|再)?(?:可以|能|敢)再?[吃喝碰]了$/.test(left) ? names : null;
}
/** 拿掉常見過敏原的名稱，剩下的才看得出在說誰 */
export const withoutAllergens = (text: string): string => text.replace(ALLERGEN, "");
/** 寫到後來好了、不會過敏 */
const saysBetter = (text: string): boolean => /不過敏/.test(text) || (DENIES.test(text) && !/不能|不可|不行/.test(text));
/** 一整段裡寫到的那幾樣，一小句一小句認 */
export const safetyThings = (text: string): string[] => [...new Set(text.split(/[，。；！？\n]/).flatMap(clause => factsIn(clause, clause, []).map(fact => fact.item)))];
/** 這一小句記到了哪些東西的名稱 */
export const safetyItems = (clause: string, people: readonly string[]): string[] => factsIn(clause, clause, people).map(fact => fact.item);
