export const DEFAULT_CHECKPHONE_BILINGUAL_PROMPT = [
  "本規則只適用非中文內容，中文照常輸出。",
  "查手機裡可閱讀的文字（標題、正文、備註、評論、訊息、內心想法、感受、狀態、動態與貼文正文）若不是中文，必須寫成：完整原文|完整台灣繁體中文譯文。",
  "非中文的動態或貼文正文，原文和譯文放在同一個欄位，不要把譯文另起一段或一行而不加「|」。",
  "「|」只用來分隔整段原文和譯文；文字內部請用冒號、逗號或換行。",
].join("\n");

/** 舊版英文出廠預設；儲存值仍等於它時視為沒改過，讀取時換成現行預設。 */
export const LEGACY_CHECKPHONE_BILINGUAL_PROMPT_EN =
  "This rule only applies to non-Chinese output; Chinese text should be output normally. For readable phone-check text, including titles, bodies, notes, comments, messages, inner thoughts, feelings, status text, Moments, posts, and feed bodies, non-Chinese content must use: complete original text|complete Traditional Chinese (Taiwan) translation. For non-Chinese Moments/post/feed body text, keep the original and Chinese translation in the same field; do not put the Chinese translation in a separate paragraph or line without \"|\". Use \"|\" only as the whole-text bilingual separator; use colons, commas, or line breaks inside the text.";

export const DEFAULT_XIAOHONGSHU_BILINGUAL_PROMPT = [
  "【小紅書雙語輸出規則（僅非中文角色使用，中文角色忽略此規則）】",
  "- 只對小紅書角色生成內容生效，包括帖子標題、正文、評論、回覆、圖片描述、影片描述、私信正文等自然語言內容。",
  "- 不要改動結構標籤、塊標題或欄位名，例如 #評論1、#角色回覆、[標題]、[正文]、[內容]、[圖片描述]、[影片描述]。",
  "- 如果某個欄位內容使用非中文語言，欄位值必須寫成“完整原文|對應的繁體中文譯文”。",
  "- 如果內容本來就是中文，正常輸出中文，不要新增 |譯文。",
  "- 豎線 | 只作為完整原文和完整譯文之間的分隔符，不要在原文或譯文內部濫用。",
].join("\n");

export const DEFAULT_CHAT_BILINGUAL_PROMPT = [
  "【雙語輸出規則（僅非中文角色使用，中文角色忽略此規則)】",
  "**雙語輸出作用範圍**：聊天訊息正文、[語音條:...]中的語音內容文字、[引用:原文片段]後面的回覆內容、[內心]...[/內心]中的內心想法。當本輪回覆使用非中文語言時，以上內容必須使用“原文|對應的繁體中文譯文”的格式輸出",
  "**格式要求**：",
  "- 原文在前，繁體中文譯文在後，中間只使用一個豎線 |",
  "- 如果內容本來就是中文，則不要新增 |譯文",
  "- 不要改動原有富媒體指令格式，只在其中的文本內容內部追加 |中文譯文",
  "- [引用:...] 中引用錨點(引用原文）保持原格式，不需要翻譯；只翻譯其後的回覆內容",
].join("\n");

export const DEFAULT_GROUP_CHAT_BILINGUAL_PROMPT = [
  "【群聊雙語規則（僅非中文角色使用，中文角色忽略此規則)】",
  "不同角色這一輪可以使用不同語言，請對每個角色的每條發言分別判斷。",
  "要求：",
  "- **中文正常輸出**：如果該條發言是中文，直接正常輸出，不要新增譯文",
  "- **非中文翻譯格式要求**：如果該條發言使用非中文語言，則該條發言內容必須使用“原文|對應的繁體中文譯文”的格式輸出，必須在原文和譯文之間用|分割",
  "- **不改變協議頭**：只在 [角色名]: 後面的正文內部使用雙語格式，不要改動 [角色名]: 字首",
].join("\n");

export const DEFAULT_OFFLINE_CHAT_BILINGUAL_PROMPT = [
  "【線下雙語規則（僅非中文角色對白使用，中文對白忽略此規則）】",
  "- 只對 <content> 中角色直接說出口的對白生效。",
  "- 旁白、動作描寫、環境描寫、事實陳述、心理/氛圍陳述、摘要欄位都不要雙語，不要新增 |譯文。",
  "- 如果角色對白使用非中文語言，請把該對白單獨成行，寫成“完整原文|對應的繁體中文譯文”。",
  "- 使用雙語格式的對白必須作為獨立段落輸出，前後用空行與旁白隔開；不要把旁白和“原文|譯文”混在同一段。",
  "- 如果對白本來就是中文，正常輸出中文，不要新增 |譯文。",
  "- 不要改動 <content>、摘要 XML 標籤或其他結構標籤。",
].join("\n");

export const DEFAULT_GROUP_OFFLINE_CHAT_BILINGUAL_PROMPT = [
  "【群聊線下雙語規則（僅非中文角色對白使用，中文對白忽略此規則）】",
  "- 只對 <content> 中群成員實際說出口的直接對白生效。",
  "- 旁白、動作描寫、環境描寫、事實陳述、群體氛圍陳述、摘要欄位都不要雙語，不要新增 |譯文。",
  "- 如果某個角色的對白使用非中文語言，請把該對白單獨成行，寫成“完整原文|對應的繁體中文譯文”。",
  "- 使用雙語格式的對白必須作為獨立段落輸出，前後用空行與旁白或其他動作隔開；不要把旁白和“原文|譯文”混在同一段。",
  "- 不要為了雙語恢復 [角色名]: 群聊氣泡格式；仍然遵守線下連續敘事和 XML 輸出格式。",
  "- 中文對白正常輸出，不要新增 |譯文；不要改動 XML 標籤。",
].join("\n");

export const DEFAULT_MOMENTS_BILINGUAL_PROMPT = [
  "【朋友圈雙語規則（僅非中文角色使用，中文角色忽略此規則)】",
  "- **不改變協議頭和結構標籤**：只對你實際輸出的正文內容使用雙語格式，不要翻譯或改動協議頭和結構標籤，不要改動 [回覆 暱稱]、[不回覆]、[NPC點贊]、[NPC評論]、暱稱、以及“暱稱 回覆 被回覆者暱稱:”這類結構。",
  "- **中文正常輸出無需譯文**：如果正文是中文，直接正常輸出，不要新增譯文",
  "- **非中文語言譯文輸出格式**：非中文語言，正文必須使用“原文|對應的繁體中文譯文”的格式輸出，必須有|分割符號。",
  "- **朋友圈正文雙語補充**：如果朋友圈正文、評論正文或回覆正文使用非中文，必須在同一段正文裡寫成“完整外文原文|完整繁體中文譯文”。",
  "- **照片雙語規則**：如果輸出 [照片:使用參考圖:描述] 或 [照片:不使用參考圖:描述]，只允許描述部分使用雙語格式，不要改動照片標籤外層結構。",
].join("\n");

export const DEFAULT_READING_BILINGUAL_PROMPT = [
  "【閱讀雙語規則（僅非中文角色使用，中文角色忽略此規則)】",
  "**作用範圍**：對討論正文（訊息回覆）和批註生效",
  "**輸出格式**：",
  "- 中文正常輸出無需譯文：如果討論正文/回覆訊息是中文，直接正常輸出，不要新增譯文",
  "- 非中文情況下譯文輸出格式：如果討論正文/回覆訊息使用非中文語言，則正文使用“原文|對應的繁體中文譯文”的格式輸出",
  "- 不要改變協議頭，只對內容本身作用：只對內容本身輸出譯文，不要改變 [批註:N]...[/批註]、【新增批註 ...】、【刪除批註 ...】、【修改批註 ...】這些結構",
].join("\n");

export const DEFAULT_VN_BILINGUAL_PROMPT = [
  "【對白雙語規則（僅非中文角色使用，中文角色忽略此規則)】",
  "- **只有對白需要雙語**：只有對白需要判斷是否雙語，旁白、動作、環境描寫一律正常輸出，不要新增譯文，只有角色名|\"臺詞\"裡的臺詞部分允許使用雙語格式",
  "- **中文正常輸出無需譯文**：如果對白臺詞是中文，直接正常輸出，不要新增譯文",
  "- **非中文譯文輸出規則**：如果對白臺詞使用非中文語言，則臺詞部分必須使用“原文|對應的繁體中文譯文”的格式輸出，格式為：角色名|\"原文|對應的繁體中文譯文\"",
  "- **不可改動協議頭**：不要改動 <scene>、角色名|、引號、bg、sprite、<options> 等結構",
].join("\n");

export const DEFAULT_ADVENTURE_BILINGUAL_PROMPT = [
  "【角色雙語規則（僅非中文角色使用，中文角色忽略此規則)】",
  "- **只對speech欄位生效**：只對你輸出 JSON 中的 speech 欄位生效。action、emotion、affinity 保持正常格式，不要翻譯，不要雙語",
  "- **中文無需譯文**：如果 speech 是中文，直接正常輸出，不要新增譯文。",
  "- **非中文譯文格式**：如果 speech 使用非中文語言，則 speech 使用“原文|對應的繁體中文譯文”的格式輸出，必須有|分割。",
  "- **json結構不變**：必須嚴格保持 JSON 結構和欄位名不變",
].join("\n");

/** 舊版出廠預設的譯文目標是簡體中文，或帶著錯字「輪迴復」；讀取時若儲存值仍等於舊版原文，換成現行預設（不回寫儲存資料）。 */
function toLegacyFactoryPrompt(defaultPrompt: string): string {
  return defaultPrompt.split("繁體中文").join("簡體中文").split("Traditional Chinese (Taiwan)").join("Simplified Chinese");
}

export function normalizeStoredBilingualPrompt(stored: string | undefined, defaultPrompt: string): string {
  const prompt = stored?.trim();
  if (!prompt) return defaultPrompt;
  const norm = (t: string) => t.replace(/\r\n/g, "\n").trim();
  const withTypo = (t: string) => t.split("輪回覆").join("輪迴復");
  const legacy = toLegacyFactoryPrompt(defaultPrompt);
  return [legacy, withTypo(legacy), withTypo(defaultPrompt)].some(old => norm(old) === norm(prompt)) ? defaultPrompt : prompt;
}

export function resolveBilingualPrompt(enabled: boolean, customPrompt: string | undefined, defaultPrompt: string): string {
  if (!enabled) return "";
  return normalizeStoredBilingualPrompt(customPrompt, defaultPrompt);
}

/** 查手機雙語提示：儲存值仍是舊版英文出廠預設（含更早的簡體譯文版）時，換成現行台灣繁體預設；自訂內容原樣保留。 */
export function normalizeCheckPhoneBilingualPrompt(stored: string | undefined): string {
  const norm = (t: string) => t.replace(/\r\n/g, "\n").trim();
  const prompt = stored ? norm(stored) : "";
  if (!prompt) return DEFAULT_CHECKPHONE_BILINGUAL_PROMPT;
  const legacy = [LEGACY_CHECKPHONE_BILINGUAL_PROMPT_EN, toLegacyFactoryPrompt(LEGACY_CHECKPHONE_BILINGUAL_PROMPT_EN)].map(norm);
  if (legacy.includes(prompt)) return DEFAULT_CHECKPHONE_BILINGUAL_PROMPT;
  return normalizeStoredBilingualPrompt(prompt, DEFAULT_CHECKPHONE_BILINGUAL_PROMPT);
}
