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
