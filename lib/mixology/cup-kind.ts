// 獨家特調：酒名或杯型材料寫明了哪種喝法，才換那種杯子；沒寫明一律鬱金香杯。

export type CupKind = "tulip" | "champagne" | "coupe" | "highball" | "hot-drink" | "martini" | "old-fashioned";

/** 只認寫明的喝法或杯子；「熱」「茶」「檸檬」這種沾到邊的字不換 */
const NAMED: [RegExp, CupKind][] = [
    [/馬丁尼|馬天尼|马丁尼|马天尼|martini/i, "martini"],
    [/淺碟|浅碟|黛[綺绮]莉|daiquiri|\bcoupe\b/i, "coupe"],
    [/香[檳槟]|champagne|prosecco/i, "champagne"],
    [/威士忌|古典杯|波本|whisk(?:e)?y|bourbon|old[\s-]?fashioned/i, "old-fashioned"],
    [/咖啡|拿[鐵铁]|卡布奇[諾诺]|摩卡|可可|[熱热]巧克力|奶茶|[熱热]茶|[熱热][紅红]酒|\b(?:coffee|latte|cappuccino|mocha|cocoa|espresso)/i, "hot-drink"],
    [/高球|琴通[寧宁]|highball|gin\s*(?:and|&)?\s*tonic/i, "highball"],
];

/** 酒名優先，酒名沒寫才看杯型材料的名字 */
export function cupKindFor(name: string, glasses: readonly string[] = []): CupKind {
    const named = (text: string) => NAMED.find(([pattern]) => pattern.test(text))?.[1];
    return named(name) ?? glasses.map(named).find(Boolean) ?? "tulip";
}
