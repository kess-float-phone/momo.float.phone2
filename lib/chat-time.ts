const WEEKDAY_NAMES = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

function padTwo(n: number): string {
    return n < 10 ? `0${n}` : `${n}`;
}

/** 讀日期；沒寫年份的（「12-20 21:30」）算今年，落在未來就算去年。瀏覽器自己會讀成 2001 年。 */
export function parseLooseDate(value: string, now = new Date()): Date {
    const short = /^\s*(\d{1,2})[-/.月](\d{1,2})日?(?:[\sT]+(\d{1,2})[:：](\d{2}))?\s*$/.exec(String(value));
    if (!short) return new Date(value);
    const at = (year: number) => new Date(year, Number(short[1]) - 1, Number(short[2]), Number(short[3] ?? 0), Number(short[4] ?? 0));
    const date = at(now.getFullYear());
    return date.getTime() > now.getTime() + 86400000 ? at(now.getFullYear() - 1) : date;
}

export function formatChatUiTime(dateStr: string): string {
    const date = parseLooseDate(dateStr);
    if (Number.isNaN(date.getTime())) return "";

    const now = new Date();
    const hhmm = `${padTwo(date.getHours())}:${padTwo(date.getMinutes())}`;

    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const yesterdayStart = new Date(todayStart.getTime() - 86400000);

    if (date.getTime() >= todayStart.getTime()) {
        return hhmm;
    }
    if (date.getTime() >= yesterdayStart.getTime()) {
        return `昨天 ${hhmm}`;
    }

    const sevenDaysAgo = new Date(todayStart.getTime() - 6 * 86400000);
    if (date.getTime() >= sevenDaysAgo.getTime()) {
        return `${WEEKDAY_NAMES[date.getDay()]} ${hhmm}`;
    }

    if (date.getFullYear() === now.getFullYear()) {
        return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`;
    }

    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`;
}
