// lib/currency.ts — 聊天錢包、紅包、轉帳顯示的幣別：照所在地（現實世界設定的城市／國家），沒設、虛構地名或在台灣都只顯示「$」。
// 只決定顯示用的符號與名稱，不換算、不改存著的金額。
import { roundMoney } from "./number-draft";
import { loadRealWorldSettings } from "@/lib/real-world/types";
import { readGeoCache } from "@/lib/real-world/weather";

export type CurrencyInfo = { code: string; symbol: string; name: string };

const C = (code: string, symbol: string, name: string): CurrencyInfo => ({ code, symbol, name });

// 負責人決定（2026-12）：預設只顯示 $，不加 NT；真實國家（日本、中國…）才顯示當地符號
export const DEFAULT_CURRENCY: CurrencyInfo = C("TWD", "$", "新台幣");

const EUR = C("EUR", "€", "歐元");
const BY_COUNTRY: Record<string, CurrencyInfo> = {
  TW: DEFAULT_CURRENCY,
  CN: C("CNY", "¥", "人民幣"),
  HK: C("HKD", "HK$", "港幣"),
  MO: C("MOP", "MOP$", "澳門幣"),
  JP: C("JPY", "¥", "日圓"),
  KR: C("KRW", "₩", "韓元"),
  US: C("USD", "$", "美元"),
  CA: C("CAD", "C$", "加幣"),
  AU: C("AUD", "A$", "澳幣"),
  NZ: C("NZD", "NZ$", "紐幣"),
  GB: C("GBP", "£", "英鎊"),
  SG: C("SGD", "S$", "新加坡幣"),
  MY: C("MYR", "RM", "令吉"),
  TH: C("THB", "฿", "泰銖"),
  VN: C("VND", "₫", "越南盾"),
  PH: C("PHP", "₱", "披索"),
  ID: C("IDR", "Rp", "印尼盾"),
  IN: C("INR", "₹", "盧比"),
  CH: C("CHF", "CHF", "瑞士法郎"),
  RU: C("RUB", "₽", "盧布"),
  ...Object.fromEntries(["DE", "FR", "IT", "ES", "NL", "BE", "AT", "IE", "PT", "FI", "GR", "LU"].map(code => [code, EUR])),
};

/** 寫明是哪一國的。先看這個：London, Canada 是加拿大，不是英國 */
const COUNTRY_NAMES: Array<[RegExp, string]> = [
  [/日本|\bjapan\b/i, "JP"], [/韓國|\bkorea\b/i, "KR"], [/中國(?!城)|大陸|\bchina\b(?!\s*town)/i, "CN"], [/新加坡|\bsingapore\b/i, "SG"], [/馬來西亞|\bmalaysia\b/i, "MY"],
  [/泰國|\bthailand\b/i, "TH"], [/越南|\bvietnam\b/i, "VN"], [/英國|\bunited\s*kingdom\b|\buk\b/i, "GB"], [/加拿大|\bcanada\b/i, "CA"], [/澳洲|\baustralia\b/i, "AU"],
  [/紐西蘭|\bnew\s*zealand\b/i, "NZ"], [/法國|\bfrance\b/i, "FR"], [/德國|\bgermany\b/i, "DE"], [/義大利|\bitaly\b/i, "IT"], [/西班牙|\bspain\b/i, "ES"], [/美國|\bunited\s*states\b|\busa?\b/i, "US"],
];
/** 台灣、香港、澳門：後面常接著別的國名，看到就算 */
const FIRST = new Set(["TW", "HK", "MO"]);

/** 地名裡看得出國家時用（還沒查過天氣、沒有地理快取的城市）。順序：先比長的、具體的。英文要整個字，Chrome 不是 Rome。 */
const NAME_HINTS: Array<[RegExp, string]> = [
  [/台灣|臺灣|台北|臺北|新北|桃園|台中|臺中|台南|臺南|高雄|新竹|基隆|嘉義|彰化|宜蘭|花蓮|台東|臺東|屏東|苗栗|南投|雲林|澎湖|金門|馬祖|\b(?:taiwan|taipei|kaohsiung|taichung|tainan)\b/i, "TW"],
  [/香港|\bhong\s*kong\b/i, "HK"],
  [/澳門|\bmaca[uo]\b/i, "MO"],
  [/日本|東京|大阪|京都|橫濱|名古屋|札幌|福岡|神戶|沖繩|那霸|仙台|\b(?:japan|tokyo|osaka|kyoto|yokohama)\b/i, "JP"],
  [/韓國|南韓|首爾|釜山|仁川|濟州|\b(?:korea|seoul|busan)\b/i, "KR"],
  [/中國|大陸|北京|上海|廣州|深圳|杭州|成都|重慶|南京|武漢|西安|天津|蘇州|廈門|\b(?:china|beijing|shanghai|shenzhen|guangzhou)\b/i, "CN"],
  [/新加坡|\bsingapore\b/i, "SG"],
  [/馬來西亞|吉隆坡|\b(?:malaysia|kuala\s*lumpur)\b/i, "MY"],
  [/泰國|曼谷|清邁|\b(?:thailand|bangkok)\b/i, "TH"],
  [/越南|河內|胡志明|\b(?:vietnam|hanoi)\b/i, "VN"],
  [/英國|倫敦|曼徹斯特|愛丁堡|\b(?:united\s*kingdom|london|uk)\b/i, "GB"],
  [/加拿大|多倫多|溫哥華|蒙特婁|\b(?:canada|toronto|vancouver)\b/i, "CA"],
  [/澳洲|雪梨|墨爾本|布里斯本|\b(?:australia|sydney|melbourne)\b/i, "AU"],
  [/紐西蘭|奧克蘭|\b(?:new\s*zealand|auckland)\b/i, "NZ"],
  [/法國|巴黎|\b(?:france|paris)\b/i, "FR"],
  [/德國|柏林|慕尼黑|\b(?:germany|berlin|munich)\b/i, "DE"],
  [/義大利|羅馬|米蘭|\b(?:italy|rome|milan)\b/i, "IT"],
  [/西班牙|馬德里|巴塞隆納|\b(?:spain|madrid|barcelona)\b/i, "ES"],
  [/美國|紐約|洛杉磯|舊金山|西雅圖|芝加哥|波士頓|華盛頓|拉斯維加斯|夏威夷|\b(?:united\s*states|usa?|new\s*york|los\s*angeles|san\s*francisco|seattle|chicago)\b/i, "US"],
];

export function currencyForCountryCode(code: string | null | undefined): CurrencyInfo {
  const key = (code ?? "").trim().toUpperCase();
  return BY_COUNTRY[key] ?? DEFAULT_CURRENCY;
}

/** 城市（或國家名）→ 幣別。有地理快取（查過天氣）先看國碼，再看地名；都看不出就是新台幣。 */
export function currencyForPlace(place: string | null | undefined, countryCode?: string | null): CurrencyInfo {
  if (countryCode && BY_COUNTRY[countryCode.trim().toUpperCase()]) return currencyForCountryCode(countryCode);
  const text = (place ?? "").trim();
  if (!text) return DEFAULT_CURRENCY;
  for (const [re, code] of NAME_HINTS) if (FIRST.has(code) && re.test(text)) return currencyForCountryCode(code);
  // 寫了兩個國名時看最後面那個（地址的國家寫在最後）
  const named = COUNTRY_NAMES.map(([re, code]) => ({ code, at: text.search(re) })).filter(item => item.at >= 0).sort((a, b) => b.at - a.at)[0];
  if (named) return currencyForCountryCode(named.code);
  for (const [re, code] of NAME_HINTS) if (re.test(text)) return currencyForCountryCode(code);
  return DEFAULT_CURRENCY;
}

function currencyForCity(city: string): CurrencyInfo {
  const trimmed = city.trim();
  if (!trimmed) return DEFAULT_CURRENCY;
  return currencyForPlace(trimmed, readGeoCache(trimmed)?.countryCode);
}

/**
 * 角色的幣別：照他「對外顯示的所在地」。有虛擬地名（如潮島）就看虛擬地名，認不出就是新台幣——
 * 背後填的真實城市只用來查天氣，不決定幣別；平行世界、知道自己是角色時也不看真實城市。
 * 沒設就是新台幣。
 */
export function resolveCharacterCurrency(characterId: string | null | undefined): CurrencyInfo {
  if (!characterId) return DEFAULT_CURRENCY;
  try {
    const cfg = loadRealWorldSettings().characters[characterId];
    const virtual = cfg?.virtualName?.trim();
    if (virtual) return currencyForPlace(virtual);
    if (cfg?.worldView === "parallel" || cfg?.worldView === "aware_fiction") return DEFAULT_CURRENCY;
    return currencyForCity(cfg?.city ?? "");
  } catch {
    return DEFAULT_CURRENCY;
  }
}

/** 使用者自己的幣別（自己的錢包、群聊）：照現實世界裡使用者的城市；沒設就是新台幣。 */
export function resolveUserCurrency(): CurrencyInfo {
  try {
    return currencyForCity(loadRealWorldSettings().user.city ?? "");
  } catch {
    return DEFAULT_CURRENCY;
  }
}

/** 顯示金額：符號＋千分位。decimals 不給就保留原本的小數（最多 2 位）。 */
export function formatCurrencyAmount(amount: number, currency: CurrencyInfo = DEFAULT_CURRENCY, decimals?: number): string {
  const safe = Number.isFinite(amount) ? (decimals == null ? roundMoney(amount) : amount) : 0;
  const body = Math.abs(safe).toLocaleString("zh-TW", decimals == null
    ? { maximumFractionDigits: 2 }
    : { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `${safe < 0 ? "-" : ""}${currency.symbol}${body}`;
}

/** 卡片上的金額（微信橋接的轉帳、代付圖片）：不是數字就回空字串，讓呼叫端顯示自己的預設。 */
export function formatCardAmount(amount: unknown, currency: CurrencyInfo = DEFAULT_CURRENCY): string {
  return typeof amount === "number" && Number.isFinite(amount) ? formatCurrencyAmount(amount, currency) : "";
}

/** 圓形錢幣圖示裡的符號字級（相對圖示直徑）：NT$、HK$ 這種長符號縮小才放得進圓裡。 */
export function currencyIconFontRatio(symbol: string): number {
  const len = [...symbol].length;
  return len <= 1 ? 0.47 : len === 2 ? 0.36 : 0.27;
}

/** 聊天裡的錢（紅包、轉帳、代付）：私聊照對方角色所在地，群聊照使用者自己；都沒設是新台幣。 */
export function resolveSessionCurrency(session: { isGroup?: boolean; contactId?: string } | null | undefined): CurrencyInfo {
  if (!session) return resolveUserCurrency();
  return session.isGroup ? resolveUserCurrency() : resolveCharacterCurrency(session.contactId);
}
