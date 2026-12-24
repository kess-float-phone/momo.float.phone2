/** 讀存檔裡的清單：不是清單就當空的，夾在裡面的空值跳過。一筆壞掉不能讓整個畫面打不開。 */
export function parseRows<T extends object>(raw: string | null | undefined): T[] {
    if (!raw) return [];
    try {
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((row): row is T => Boolean(row) && typeof row === "object") : [];
    } catch {
        return [];
    }
}
