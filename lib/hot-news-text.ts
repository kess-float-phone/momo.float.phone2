// lib/hot-news-text.ts — 把 RSS 的標題與摘要整理成乾淨的字：解碼、去標籤、拿掉裸露的長網址。
// Google 新聞的摘要是「被編碼過的 HTML」（&lt;a href=…&gt;），先去標籤再解碼會把整段原始碼露出來，
// 所以要解一層、去一層標籤，重複到沒有為止。

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", middot: "·", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’" };

function fromCode(code: number): string {
  try { return code > 0 ? String.fromCodePoint(code) : ""; } catch { return ""; }
}

function decodeEntitiesOnce(value: string): string {
  return value.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, dec, hex, name) =>
    dec ? fromCode(Number(dec)) : hex ? fromCode(parseInt(hex, 16)) : NAMED[String(name).toLowerCase()] ?? all);
}

function stripTagsOnce(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/li\s*>/gi, "；")
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    // 被截斷、沒有收尾的標籤
    .replace(/<\/?[a-z][^>]*$/i, " ");
}

/** %E4%B8%AD 這種連續編碼：解得開就換成字，解不開就拿掉 */
function decodePercentRuns(value: string): string {
  return value.replace(/(?:%[0-9a-f]{2}){3,}/gi, run => {
    try { return decodeURIComponent(run); } catch { return ""; }
  });
}

export function cleanFeedText(raw: unknown): string {
  let text = typeof raw === "string" ? raw : "";
  for (let i = 0; i < 4; i += 1) {
    const next = stripTagsOnce(decodeEntitiesOnce(text));
    if (next === text) break;
    text = next;
  }
  // 先拿掉網址再解 %XX：網址裡的編碼不會變成一串怪字留下來
  return decodePercentRuns(text.replace(/(?:https?:\/\/|www\.)[^\s<>"'，。；、「」（）]+/gi, " "))
    .replace(/[\u0000-\u001f\u200b-\u200d\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s*；\s*(?=；|$)/g, "")
    .replace(/\s+；/g, "；")
    .trim();
}

const bare = (value: string) => value.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");

/** 摘要：跟標題重複的那段拿掉（Google 新聞的摘要第一則就是標題＋來源），什麼都不剩就回空字串 */
export function cleanFeedSummary(raw: unknown, title: string, max = 160): string {
  const head = bare(title.replace(/\s+[-–—|]\s+[^-–—|]{1,20}$/, ""));
  const text = cleanFeedText(raw)
    .split("；")
    .map(part => part.trim())
    .filter(part => {
      const plain = bare(part);
      return plain && !(head && plain.startsWith(head) && plain.length - head.length <= 20);
    })
    .join("；");
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 只留可以點開的網址 */
export function safeNewsLink(raw: unknown): string {
  const link = typeof raw === "string" ? decodeEntitiesOnce(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim() : "";
  return /^https?:\/\/[^\s]+$/i.test(link) ? link : "";
}

const LOOSE_NAMED = new RegExp(`&(${Object.keys(NAMED).join("|")})(?![a-z0-9;])`, "g");

/** 畫面上顯示用：手機裡舊的那份、來源切一半的字，再收一次漏網的標籤屬性、實體碼和沒有 https 的網址。
 *  只用在顯示，不寫回存檔；清完什麼都不剩時由呼叫的地方決定怎麼辦。 */
export function readableNewsText(raw: unknown): string {
  return cleanFeedText(cleanFeedText(raw).replace(LOOSE_NAMED, (_, name: string) => NAMED[name]))
    // 開頭被切掉的標籤：…" target="_blank">標題
    .replace(/^[^<>]*\b(?:href|target|rel|class|style|src|color)\s*=\s*["'][^<>]*>/i, " ")
    .replace(/\b(?:href|target|rel|class|style|src|color)\s*=\s*(?:"[^"]*"?|'[^']*'?)/gi, " ")
    .replace(/<\/?(?:a|font|p|br|b|i|em|strong|span|div|img|ol|ul|li)\b/gi, " ")
    .replace(/&[a-z][a-z0-9]{1,30};/gi, " ")
    // 舊快取可能已把路徑解成中文。連同查詢參數移除，留下標點後的正文與品牌名 abc.com。
    .replace(/(?<![a-z0-9@.-])(?:[a-z0-9-]+\.)+[a-z]{2,24}[/?#][^\s<>"'，。！？；、：「」（）]*/gi, " ")
    .replace(/[A-Za-z0-9_-]{48,}/g, " ")
    .replace(/\s+([，。！？；、：])/gu, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
