// lib/shopping-price-display.ts — 購物畫面的價格顯示。只影響看到的字，不改存檔、不改送進聊天或模型的內容。

/** 只動緊接在幣別後面、還沒加逗號的數字；型號、數量不碰。 */
function groupThousands(text: string): string {
    return text.replace(/([$€£₩]\s*|^\s*)(\d{4,})(?![\d,])/g, (_, lead: string, digits: string) => lead + digits.replace(/\B(?=(\d{3})+$)/g, ","));
}

/** 價格標籤的幣別統一顯示成 NT$（舊資料和模型可能寫 ¥ 或 $），金額加千分位，小數照原樣。 */
export function displayShoppingPrice(label: string | undefined): string {
    const text = label ?? "";
    if (/[A-Za-z]\s*\$/.test(text)) return groupThousands(text); // NT$ 已經對了；US$、HK$ 不亂改
    return groupThousands(text.replace(/[¥￥$]\s*/, "NT$"));
}

/** 合計、餘額這類數字：NT$ 加千分位，有小數才顯示。 */
export function displayShoppingAmount(amount: number): string {
    const safe = Number.isFinite(amount) ? amount : 0;
    return `${safe < 0 ? "-" : ""}NT$${Math.abs(safe).toLocaleString("zh-TW", { maximumFractionDigits: 2 })}`;
}
