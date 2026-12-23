/**
 * 查手機新舊文字相容：模板標籤改成台灣用語後，解析時仍要讀得懂舊寫法與已存資料；
 * 舊版英文約束（使用者沒改過時）送出前換成台灣繁體版。純函式，方便測試。
 */

// 標籤寫法 → 程式內部用的鍵名。舊模板／舊資料的寫法也換到同一個鍵，兩種都認得。
const TAGGED_FIELD_KEY_ALIASES: Array<[RegExp, string]> = [
  [/類型/g, "型別"],
  [/回覆對象/g, "回覆物件"],
  [/傳送者/g, "傳送人"],
  [/^對話串ID$/, "執行緒ID"],
  // 舊模板寫「賬號」（OpenCC 誤譯），現在統一讀「帳號」。
  [/賬號/g, "帳號"],
];

export function applyTaggedFieldKeyAliases(key: string): string {
  let normalized = key;
  for (const [pattern, alias] of TAGGED_FIELD_KEY_ALIASES) normalized = normalized.replace(pattern, alias);
  return normalized;
}

const LEGACY_USER_FACT_GUARD_PATTERN =
  /Do not invent or fabricate any content related to (.+?)\. Any part involving \1 must be based only on established facts from the provided context, memories, user profile, character data, or existing records\. If a user-related fact is not established, keep it vague or omit it instead of imagining specifics\./g;

export function upgradeLegacyCheckPhoneGuard(content: string): string {
  return content.replace(
    LEGACY_USER_FACT_GUARD_PATTERN,
    (_match, user: string) =>
      `不要虛構和${user}有關的內容。凡是涉及${user}的部分，只能根據上下文、記憶、使用者資料、角色資料或既有紀錄裡已確定的事實；沒確定的就寫得模糊或不寫，不要自行想像細節。`,
  );
}

// 正文裡常見的內容標記（聊天的［圖片］、［語音］這類），不是欄位標籤；行首遇到它們照舊算正文，不切斷上一個欄位。
const CONTENT_MARKER_KEYS = new Set([
  "圖片", "图片", "照片", "相片", "語音", "语音", "表情", "表情包", "貼圖", "贴图", "動圖", "动图",
  "影片", "視訊", "视频", "位置", "定位", "紅包", "红包", "轉帳", "轉賬", "转账", "檔案", "文件",
  "連結", "鏈接", "链接", "撤回", "已撤回", "通話", "通话", "語音通話", "視訊通話", "音樂", "音乐",
  "笑", "哭", "愛心", "爱心", "心", "捂臉", "偷笑", "微笑", "害羞", "擁抱", "嘆氣", "叹气", "OK", "ok",
]);

/** 行首 `[...]` 是不是欄位標籤：內容標記、純數字、帶標點的（［照片:描述］）都算正文；`[/內心]` 這類收尾標籤照舊算。 */
export function isCheckPhoneFieldKey(raw: string): boolean {
  const key = raw.trim();
  if (!key) return false;
  if (key.startsWith("/")) return true;
  if (/^\d+$/.test(key)) return false;
  if (/[:：，,。！!？?、…「」『』]/.test(key)) return false;
  return !CONTENT_MARKER_KEYS.has(key);
}

/**
 * 段落標題行（#帖子1、## 訂單2、# 熱搜）。標題後面不再有 #，
 * 所以正文裡的「#穿搭 #日常」「#話題#」不會被當成下一段把內容切斷；只有一個單獨的 #標籤 的行仍會被當標題。
 */
export function checkPhoneHeadingPattern(flags = "m", singleLevel = false): RegExp {
  return new RegExp(`^${singleLevel ? "#(?!#)" : "#+"}\\s*[^#\\s](?:[^#\\n]*[^#\\s])?\\s*$`, flags);
}

/** 查手機聊天補充塊的收尾提醒加一句使用者名字；沒設名字（或只是「使用者」）就不加。 */
export function buildCheckPhoneChatUserLine(userName?: string | null): string {
  const name = (userName ?? "").trim();
  if (!name || name === "使用者") return "";
  return `使用者就是「${name}」：和${name}的私聊已經在 [真實會話] 裡，不要再寫一個和${name}的補充會話，也不要讓別的聯絡人用${name}這個名字。`;
}

// 資產頁範例原本是 ¥ 和英文機構名，模型常照抄。出廠模板已改；存著的預設沒改過這幾行時，送出前逐行換掉，改過的不動。
const ASSETS_RULE_CURRENCY = "- [餘額] 和 [金額] 保留貨幣符號，幣別照角色所在地（例如 NT$、¥、$）。";
const LEGACY_ASSETS_LINES: Array<[string, string]> = [
  ["[機構]Aster Private", "[機構]晨星銀行"],
  ["[機構]Harbor Trust", "[機構]港灣信託"],
  ["[餘額]¥ 3,420", "[餘額]$ 3,420"],
  ["[餘額]¥ 86,000", "[餘額]$ 86,000"],
  ["[金額]- ¥32", "[金額]- $32"],
  ["- [餘額] 和 [金額] 保留貨幣符號。", ASSETS_RULE_CURRENCY],
];

export function upgradeLegacyCheckPhoneAssetsExample(content: string): string {
  if (!content.includes("checkphone_assets_instruction")) return content;
  return content
    .split("\n")
    .map((line) => {
      const trimmed = line.replace(/\r$/, "");
      const hit = LEGACY_ASSETS_LINES.find(([legacy]) => trimmed === legacy);
      return hit ? line.replace(hit[0], hit[1]) : line;
    })
    .join("\n");
}
