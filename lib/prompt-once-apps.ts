// lib/prompt-once-apps.ts — 小紅書、行事曆、冒險、獨家特調送出前的整理：同一件事整包只講一次，打架的留一邊。
// 出廠的整行一字不差才動；使用者改過的提示詞、自己做的特調材料對不上，原樣送。要靠別句蓋過的，別句真的在這一包才拿掉。
// 輸出格式、欄位名、內建文風、怎麼說話、感情不是買賣、台灣用語都不動。存著的預設和設定頁看到的字也不動，只改送出的這一份。
import { PROSE_LINES } from "./house-prose";
import { pack, type Message, type Names } from "./prompt-pack";
import { swapWholeLines } from "./whole-line";

type Swap = readonly [from: string, to: string | null];
/** 還沒換名字的出廠提示詞：每一行都還在，才整組換 */
const swapAll = (text: string, ...swaps: readonly Swap[]): string =>
  swaps.every(([from]) => swapWholeLines(text, from, null) !== text) ? swaps.reduce((out, [from, to]) => swapWholeLines(out, from, to), text) : text;
const hasLine = (text: string, line: string): boolean => swapWholeLines(text, line, null) !== text;

// ── 小紅書 ──

const WHO_IS_IT = "身份按小紅書站內關係判斷；如果你已關注該帳號，可以按已知關係回應；否則只能根據公開內容、語氣、暱稱、圖片和已有記憶判斷是否熟悉";

/** 角色逛、留言、回覆、被 @ */
export function tidyXiaohongshuMessages(messages: Message[], names: Names): void {
  const p = pack(messages, names);
  // 自己逛自己發：同一行裡說兩遍的併起來
  if (p.hasLine("- 可採用日常經歷吐槽、疑問、分享技巧與心得等多種形式，標題和內容都應該口語化（除非是正式的技巧和心得的分享）。"))
    p.line("- 以碎片化、去精緻化的日常分享為主，使用口語、網路用語、表情等加強日常不經意感，*不煽情、不裝腔作勢。*", "- 以碎片化、去精緻化的日常分享為主，使用網路用語、表情等加強日常不經意感，*不煽情、不裝腔作勢。*");
  p.line("- *絕對禁止在小紅書講大道理、爹味說教*，*絕對禁止強行把日常生活上升高度*，小紅書必須是輕鬆、幽默、張力十足的，絕對禁止分享一些假大空道理，帖子與評論必須落於實際。",
    "- *絕對禁止在小紅書講大道理、空談、爹味說教，也絕對禁止強行把日常生活上升高度*；貼文與評論要輕鬆自然、貼近真實生活，落於實際。");
  p.line("- *絕對禁止評論的時候引用帖子/評論原文”，例如“XXXXX”這句太真實了——這種格式絕對禁止", "- *絕對禁止評論的時候引用貼文/評論原文，例如「“XXXXX”這句太真實了」這種格式*");

  // 像真實評論、符合人設：活人感和輸出規則各寫一次，併到活人感
  const stranger = p.has("沒有線索時就當陌生網友回應，不要裝熟。");
  const persona = (from: string, fit: string, dup: string, short: string) => {
    if (!p.hasLine(from)) return;
    const merged = p.hasLine(short) && p.line(dup, null);
    const next = `${merged ? fit : from.replace("，不熟別裝熟。", "")}${stranger ? "。" : "，不熟別裝熟。"}`;
    if (next !== from) p.line(from, next);
  };
  persona("- 評論必須貼合{{char}}人設、與作者的關係和當下狀態，不熟別裝熟。", "- 評論必須貼合{{char}}人設、語氣、與作者的關係和當下狀態",
    "- 評論需要像真實小紅書評論，符合{{char}}的人設、語氣、關係和當下狀態",
    "- {{char}}的評論要短、口語化，像隨手一打的真實評論，可用網路用語、表情、不完整句；不煽情、不裝腔作勢、不寫小作文。");
  for (const who of ["評論者", "@評論者"]) persona(`- 回覆貼合{{char}}人設、與${who}的關係和當下狀態，不熟別裝熟。`, `- 回覆貼合{{char}}人設、語氣、與${who}的關係和當下狀態`,
    "- 回覆要像真實小紅書評論區接話，符合{{char}}的人設、語氣、關係和當下狀態",
    "- 回覆要像真實評論區接話，短、口語化、就事論事，可用網路用語/表情/梗；不寫小作文、不煽情、不裝腔作勢。");
  p.line("- *絕對禁止“引用帖子原文+這句太真實了/說到我心趴上了”這種格式*。", "- *絕對禁止“引用貼文原文+這句太真實了/說到我心坎裡了”這種格式*。");
  // 像社群留言，但說話照台灣：不學大陸的網路流行語
  for (const line of ["- {{char}}的評論要短、口語化，像隨手一打的真實評論，可用網路用語、表情、不完整句；不煽情、不裝腔作勢、不寫小作文。", "- 回覆要像真實評論區接話，短、口語化、就事論事，可用網路用語/表情/梗；不寫小作文、不煽情、不裝腔作勢。",
    "- 以碎片化、去精緻化的日常分享為主，使用網路用語、表情等加強日常不經意感，*不煽情、不裝腔作勢。*", "- 以碎片化、去精緻化的日常分享為主，使用口語、網路用語、表情等加強日常不經意感，*不煽情、不裝腔作勢。*"]) p.line(line, `${line.replace("網路用語", "台灣的網路用語").replace("不寫小作文", "不寫長篇大論")}禁止大陸網路流行語和網紅腔。`);
  // 認不認得這個帳號：前面的身份提示照有沒有關注寫好了，沒關注時不能說破
  if (p.has("<xiaohongshu_user_identity_hint>")) for (const who of ["作者", "評論者", "@ 評論者"]) p.line(`- ${who}${WHO_IS_IT}`, `- ${who}身份按小紅書站內關係判斷，照前面的身份提示`);
  if (p.has("- 路人 NPC 之間也可以互相搭話或對你的主回覆發表看法")) {
    const mood = "- 延伸互動模擬真實樓中樓氛圍：禁止集體誇{{char}}，NPC多種性格並存（尖銳/溫和/挑事/看戲/敲碗後續/抬槓），可互相搭話、有不同觀點甚至拌嘴。";
    p.line(mood, mood.replace("可互相搭話、有不同觀點", "可有不同觀點").replace("抬槓", "硬槓"));
  }
  // 「只生成回覆」跟下面「可以輸出延伸互動」打架
  if (p.has("在主回覆之後，可以可選地輸出")) p.line("- 只生成回覆評論內容，不要輸出點讚、收藏或關注欄位", "- 只生成回覆評論內容和下面可選的延伸互動，不要輸出點讚、收藏或關注欄位");
}

/** 網友那幾份（設定裡可以改）：名字還沒換上去之前整理 */
export function tidyNetizenPrompt(prompt: string): string {
  let text = swapAll(prompt, [
    "內容可以是生活分享、吐槽、求助、推坑、城市日常、情緒記錄、教學、穿搭、美食、學習、工作、旅行等。",
    "內容可以是生活分享、吐槽、疑問、求助、推坑、踩雷、曬圖、碎碎念、城市日常、情緒記錄、教學、穿搭、美食、學習、工作、旅行等，多種形式並存。",
  ], [
    "- 筆記以碎片化、去精緻化的日常分享為主，標題正文口語化、可用網路用語/表情/不完整句，不煽情、不裝腔作勢、不寫長篇大論；多種形式並存（吐槽、疑問、求助、推坑、踩雷、曬圖、碎碎念等）。",
    "- 筆記以碎片化、去精緻化的日常分享為主，標題正文口語化、可用網路用語/表情/不完整句，不煽情、不裝腔作勢、不寫長篇大論。",
  ]);
  // 不能用她的身份留言：這一份前面兩行講得更完整
  if (hasLine(text, "所有評論和回覆都來自小紅書陌生網友，不能是發文的人。") && hasLine(text, "不要用使用者的暱稱、小紅書帳號或設定的名字，也不要用「原PO」「樓主」「本人」「我自己」的口氣，寫成使用者在自己的筆記下互動。"))
    text = swapWholeLines(text, "絕對禁止以{{user}}身份評論、回覆。", null);
  if (hasLine(text, "這些評論可以是普通評論，也可以是樓中樓回覆；需要像真實小紅書評論區，不要像機器人總結。"))
    text = swapWholeLines(text, "- 評論短、口語化、就事論事，可用網路用語/表情/梗；不寫長篇大論、不煽情、不裝腔作勢，別像機器人總結。", "- 評論短、口語化、就事論事，可用網路用語/表情/梗；不寫長篇大論、不煽情、不裝腔作勢。");
  if (hasLine(text, "可以連續回覆 1 到 4 條訊息；每條訊息要像真實聊天，可以短句、口語、帶 emoji，也可以分多條發。"))
    text = swapWholeLines(text, "別客服腔、別行銷帳號腔，符合這個陌生網友的身份和性格，自然像真人私聊。", "別客服腔、別行銷帳號腔，符合這個陌生網友的身份和性格。");
  return text;
}

// ── 行事曆 ──

/** 預設裡那一段：格式、條數、具體、參考已有日程，最後的要求都講了 */
export function tidyCalendarMessages(messages: Message[], names: Names): void {
  const p = pack(messages, names);
  if (p.hasLine("- 格式、日期、條數和每一欄怎麼填，照最後的要求") && p.line("你正在為{{char}}排日程；要排哪幾天、每天幾條，照最後的要求。", "你正在為{{char}}排日程；要排哪幾天、每天幾條、格式和每一欄怎麼填，都照最後的要求。"))
    p.line("- 格式、日期、條數和每一欄怎麼填，照最後的要求", null);
  p.line("- 每一條都要具體；禁止用空泛的事湊數，要湊滿就寫吃飯、移動、休息這些真的會做的事", "- 禁止用空泛的事湊數，要湊滿就寫吃飯、移動、休息這些真的會做的事");
  p.line("- 事項要具體自然，符合{{char}}近期生活節奏", "- 事項要自然，符合{{char}}近期生活節奏");
  p.line("- 應優先參考已有日程，避免無意義地推翻已經存在的安排", "- 避免無意義地推翻已經存在的安排");
}

// ── 地圖冒險 ──

const RPG_NAMES = [
  "- 使用者也是隊伍成員之一，旁白必須用 {{user}} 稱呼使用者，不要用\"你\"或\"你們\"指代使用者。",
  "- narration、choices.label、journal、world_events 這些會展示或傳給角色AI的文本，都必須使用 {{user}}。",
  "- 需要指代全隊時，寫\"隊伍\"、\"眾人\"或列出名字，不要寫\"你們\"。",
];

/** 主線什麼時候推：到關鍵節點就推（負責人 2026-12-31）。節奏只管鋪得多寬，不再數輪數 */
const ADVANCE_AT_KEY = [
  "- advance=true表示當前主線階段完成，請在關鍵劇情節點（獲得重要物品/擊敗關鍵敵人/揭示重大真相）時設為true",
  "- advance=true：在完成主線階段的關鍵事件時設為true（獲得關鍵物品/擊敗關鍵敵人/揭示重大真相）",
];
const PACE_ROUNDS = ["每個主線階段至少經過16-20輪互動後才設advance=true，", "。每個主線階段經過5-6輪互動就可以advance=true", "每個主線階段經過10-12輪互動後再設advance=true，"];

/** 主持人的提示詞（設定裡可以改）和每輪的現況：名字還沒換上去之前整理 */
export function tidyDungeonMaster(system: string, user: string): { system: string; user: string } {
  // 反轉什麼時候才能說：三個地方各說一次，併成一句
  system = swapAll(system, [
    "  · 中期（3階段左右）：衝突升級，線索一次給一個；密檔的反轉在最後一個主線階段前，禁止說出或暗示是誰",
    "  · 中期（3階段左右）：衝突升級，線索一次給一個；密檔的反轉和跟它有關的NPC秘密，在最後一個主線階段前禁止暴露，也禁止說出或暗示是誰",
  ], [
    "- 有秘密的NPC：初期正常表現，中期可以有說不清楚的地方；跟密檔反轉有關的秘密，最後一個主線階段前禁止暴露",
    "- 有秘密的NPC：初期正常表現，中期可以有說不清楚的地方",
  ]);
  const moving = "禁止原地打轉：新的麻煩、新的人或地點、NPC關係變化、行動帶來的後果、一個新線索，擇一就好，不必每次都給線索";
  if (hasLine(system, `- 每個場景都要有新的事發生，${moving}`))
    system = swapWholeLines(system, "- 不要讓玩家在同一個地方原地轉圈——如果當前地點的事件已經處理完，暗示他們該去哪裡", "- 如果當前地點的事件已經處理完，暗示他們該去哪裡");
  if (hasLine(system, `- 每次裁定都要有新的事發生，${moving}`))
    system = swapWholeLines(system, "4. 推進主線劇情（不要讓劇情停滯！但也不要替使用者做決定，必須尊重使用者決策！）", "4. 推進主線劇情（但不要替使用者做決定，必須尊重使用者決策！）");
  // 結局：怎麼稱呼她，現況那段講得更完整
  system = swapWholeLines(system, "- 指代玩家/使用者本人時，使用 {{user}}，不要寫\"你\"或\"你們\"", null);

  const cut = (from: string, to: string) => { user = user.replace(from, () => to); };
  if (RPG_NAMES.every(line => hasLine(system, line)) && system.includes("旁白裡所有成員都用名字稱呼。")) {
    // 現況那段管的是所有欄位：格式裡那行沒寫到的 situation 補進去，才不會少管一個
    system = swapWholeLines(system, RPG_NAMES[1], RPG_NAMES[1].replace("narration、choices.label", "narration、situation、choices.label"));
    cut("除了NPC說出口的話，指代使用者都必須寫\"{{user}}\"，不要寫\"你\"或\"你們\"；其餘成員也用名字。", "");
    cut("需要指代全隊時寫\"隊伍\"或\"眾人\"。", "");
    cut("用第三人稱記錄（用 {{user}} 而不是\"我\"或\"你\"）。", "用第三人稱記錄，不寫\"我\"。");
  }
  if (system.includes("你控制旁白和NPC，不替隊伍成員說話。")) cut("不替任何成員說話。", "");
  // 「隨機抽一個人」跟「可以指定誰擲」打架
  if (system.includes("- 指定誰擲：")) cut("屬性檢定時，系統會隨機選隊伍中一個人擲骰，結果代表整個隊伍的判定。", "屬性檢定不管是誰擲的，結果都代表整個隊伍的判定。");
  // 她自己寫的主持人提示詞沒講什麼時候推，就照原本的輪數
  if (ADVANCE_AT_KEY.some(line => hasLine(system, line))) for (const rounds of PACE_ROUNDS) cut(rounds, "");
  return { system, user };
}

/** 建世界：人物描寫寫兩次，前面那次還用了輸出裡沒有的欄位名 */
const WORLD_GEN_WORDING: readonly Swap[] = [
  ["只輸出下面這種\"標籤塊\"純文本格式，不要 JSON、不要 markdown 程式碼塊、不要任何額外說明文字。", "只輸出下面這種「標籤塊」純文字格式，不要 JSON、不要 markdown 程式碼塊、不要任何額外說明文字。"],
  ["- 主線型別傾向：{{main_quest_type}}", "- 主線類型傾向：{{main_quest_type}}"],
  ["[主城NPC性格]暗影林入口守林小屋的獨居老人，滿臉皺紋但眼神精亮，拄著一根比人還高的木杖。對每個進林子的人都要嘮叨一番「林子裡的規矩」，但說著說著就跑題講起自己當年的冒險故事。", "[主城NPC性格]暗影林入口守林小屋的獨居老人，滿臉皺紋但眼神精亮，拄著一根比人還高的木杖。對每個進林子的人都要念一遍「林子裡的規矩」，但說著說著就扯到自己當年的冒險故事。"],
];
export const tidyWorldGen = (prompt: string): string => swapAll(WORLD_GEN_WORDING.reduce((text, [from, to]) => swapWholeLines(text, from, to), prompt), [
  "- personality欄位要寫一段有畫面感的人物描寫（5-8句），包含外貌特徵、性格、經歷、說話方式、小習慣等，讓人一讀就能記住這個角色",
  "- [NPC性格]、[主城NPC性格] 要寫一段有畫面感的人物描寫（5-8句），包含外貌特徵、性格、經歷、說話方式、小習慣等，讓人一讀就能記住這個角色",
], ["- [NPC性格] 寫一段有畫面感的人物描寫（5-8 句）", null]);

/** 隊友 */
export function tidyCompanionMessages(messages: Message[], names: Names): void {
  const p = pack(messages, names);
  if (p.hasLine("- 不替{{user}}或其他角色說話/行動") && p.line("- 不要替使用者決定任何事！你只能描述你自己做的決定，禁止替代使用者推進劇情！", "- 不要替{{user}}或其他角色說話、行動，也不要替使用者決定任何事！你只能描述你自己做的決定，禁止替代使用者推進劇情！"))
    p.line("- 不替{{user}}或其他角色說話/行動", null);
}

// ── 獨家特調 ──

/** 只認官方材料的原文；她自己寫的材料、角色卡、機括都對不上，不會動到 */
export function tidyMixSystem(system: string, names: Names): string {
  const messages: Message[] = [{ role: "system", content: system }], p = pack(messages, names);
  const lead = "敘述用第幾人稱照開場白，整局不換；沒有開場白就用第三人稱。";
  if (p.hasLine(`你將完全成為「{{char}}」，活在故事裡，與「{{user}}」進行沉浸式角色扮演。${lead}`))
    p.line("以小說正文的形式輸出，敘述的人稱照開場白、整局不換（沒有開場白就用第三人稱），每輪 2~4 個自然段，段落之間空一行。", "以小說正文的形式輸出，每輪 2~4 個自然段，段落之間空一行。");
  if (p.has(PROSE_LINES.forward)) p.line("- 依據角色資料與已發生的劇情推進故事，主動推動情節，不原地打轉，不重複已說過的內容。", "- 依據角色資料與已發生的劇情推進故事，主動推動情節，不原地打轉。");
  return messages[0].content as string;
}
