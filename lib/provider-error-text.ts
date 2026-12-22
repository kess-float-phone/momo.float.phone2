// 廠商錯誤訊息可能是簡體、繁體或 OpenCC 轉過的寫法；比對關鍵字前先統一成同一種。

const CHAR_MAP: Record<string, string> = {
    参: "參", 数: "數", 当: "當", 请: "請", 体: "體", 图: "圖", 视: "視", 觉: "覺",
    态: "態", 错: "錯", 误: "誤", 输: "輸", 内: "內", 无: "無", 识: "識",
    别: "別", 处: "處", 类: "類", 传: "傳", 链: "鏈",
};

const WORD_MAP: Array<[RegExp, string]> = [
    [/支持/g, "支援"],
    [/引數/g, "參數"],
    [/影象/g, "影像"],
    [/型別/g, "類型"],
];

export function normalizeProviderErrorText(text: string): string {
    let out = "";
    for (const ch of text) out += CHAR_MAP[ch] ?? ch;
    for (const [pattern, replacement] of WORD_MAP) out = out.replace(pattern, replacement);
    return out;
}
