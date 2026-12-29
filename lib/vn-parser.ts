import { unwrapModelFence } from "./model-wrap";
import type { VnFrame, VnOptions, VnParsedResponse } from "./vn-types";

export const VN_PARSER_VERSION = 1;

export function decodeXmlEntities(value: string): string {
  return value
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeXmlAttribute(value: string): string {
  return escapeXmlText(value)
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const THINK_BLOCK = /<(?:think|thinking)>[\s\S]*?<\/(?:think|thinking)>/gi;
/** 沒收尾的思考：到正文開始前都算 */
const THINK_OPEN = /<(?:think|thinking)>(?:(?!<content>)[\s\S])*/gi;
/** 給模型自己看的內心、數值、摘要 */
const INTERNAL = /<(summary|status|thoughts?)\b[^>]*>[\s\S]*?<\/\1>|[\[【](內心|心聲|好感度)[\]】][\s\S]*?[\[【]\/\2[\]】]|[\[【](?:好感度|親密度|信任度)\s*[:：][^\]】\n]{0,20}[\]】]/gi;
const OPTIONS_BLOCK = /<options\b[^>]*>[\s\S]*?(?:<\/options>|$)/gi;

export function stripVnThinking(text: string): string {
  return text.replace(THINK_BLOCK, "").replace(THINK_OPEN, "");
}

/** 不該出現在畫面上的內容換成等長空白：回顧編輯要靠原來的位置放回去 */
export function maskVnHidden(text: string): string {
  const blank = (found: string) => found.replace(/[^\r\n]/g, " ");
  return text.replace(THINK_BLOCK, blank).replace(THINK_OPEN, blank).replace(INTERNAL, blank);
}

/** 模型寫到一半停了：尾巴殘缺的標籤拿掉，沒收尾的 <scene>、<content> 補上，最後那一幕才不會不見。 */
export function closeVnMarkup(raw: string): string {
  // 只拿掉寫到一半的格式標籤；「a<b」這種正文要留著
  let text = raw.replace(/<\/?([a-z]+)([^<>]*)$/i, (found, name: string, rest: string) =>
    ["content", "scene", "options", "think", "thinking", "summary", "status"].some((tag) => rest ? tag === name.toLowerCase() : tag.startsWith(name.toLowerCase())) ? "" : found).trimEnd();
  text = text.replace(/(<scene(?:\s+[^>]*)?>)((?:(?!<\/scene>|<scene[\s>]|<options>|<\/content>)[\s\S])*)(?=<scene[\s>]|<options>|<\/content>|$)/gi, "$1$2</scene>");
  // 選項寫到一半：寫完整的留著，沒寫完的那個不要
  const cutOptions = text.match(/<options>((?:(?!<\/options>|<\/content>)[\s\S])*)$/i);
  if (cutOptions) {
    const whole = [...cutOptions[1].matchAll(/"[^"]+"|“[^“”]+”|「[^「」]+」/g)].map(item => item[0]);
    text = text.slice(0, cutOptions.index) + (whole.length ? `<options>${whole.join("|")}</options>` : "");
  }
  if (/<content>/i.test(text) && !/<\/content>/i.test(text)) text += "\n</content>";
  return text;
}

/** 同一行接著寫了兩個人的對白：在上一句收尾處分開 */
export function splitVnTalkLine(line: string): string[] {
  return /[|｜]/.test(line) ? line.split(/(?<=[。！？!?…~～]["”」])\s*(?=[^|｜"“”「」\s。！？，,]{1,12}[|｜]\s*["“「])/) : [line];
}

/** 一行變成一幕：「名字|"台詞"」是對白（直線、引號可以是全形，漏了收尾也認），台詞後面多寫的字另成一幕旁白 */
function talkFrames(line: string): Pick<VnFrame, "speaker" | "text">[] {
  // 名字裡可以有直線：後面接引號的那一條才是分隔
  const talk = line.match(/^((?:[^|｜]|[|｜](?!\s*["“「]))+)[|｜]\s*(?:"(.*)"|“(.*)”|「(.*)」|["“「](.*))([^"”」]*)$/);
  if (!talk) return [{ text: line }];
  let text = (talk[2] ?? talk[3] ?? talk[4] ?? talk[5] ?? "").trim();
  let after = talk[6].trim();
  // 「"台詞" 他翻到"終章"」：台詞收尾後空一格，後面的引號自己成對，那段是旁白
  const tail = talk[2] !== undefined && `"${talk[2]}"${talk[6]}`.match(/^"([^"]*[^"\s])"\s+((?:[^"]*"[^"]*")+[^"]*)$/);
  if (tail) { text = tail[1].trim(); after = tail[2].trim(); }
  const frames: Pick<VnFrame, "speaker" | "text">[] = text ? [{ speaker: talk[1].trim(), text }] : [];
  if (after) frames.push({ text: after });
  return frames;
}

const lineFrames = (line: string): Pick<VnFrame, "speaker" | "text">[] => splitVnTalkLine(line).flatMap(talkFrames);

const toLines = (text: string): string[] => text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);

/**
 * Parse AI output in `<scene>` XML format into VnFrames.
 */
export function parseVnResponse(rawText: string): VnParsedResponse {
  // Strip <think>/<thinking> blocks (model reasoning leakage)
  const trimmed = stripVnThinking(rawText.trim()).trim();

  // Extract <content>...</content> or use full text
  const contents = [...trimmed.matchAll(/<content>([\s\S]*?)<\/content>/gi)];
  const body = maskVnHidden(contents.length ? contents.map((found) => found[1].trim()).join("\n") : unwrapModelFence(trimmed)).trim();


  // Parse all <scene> tags
  const sceneRegex = /<scene(?:\s+([^>]*))?>([\s\S]*?)<\/scene>/gi;
  const frames: VnFrame[] = [];
  let lastBg: string | undefined;
  let lastSprite: string | undefined;
  let match: RegExpExecArray | null;
  let sceneCount = 0;
  let cursor = 0;

  const addLines = (text: string) => {
    for (const line of toLines(text)) {
      for (const frame of lineFrames(line)) frames.push({ bg: lastBg, sprite: lastSprite, ...frame, text: decodeXmlEntities(frame.text) });
    }
  };
  // <content> 裡、幕和幕之間的正文也是故事的一部分
  const addLoose = (text: string) => {
    if (!contents.length) return;
    const prose = text.replace(OPTIONS_BLOCK, "").replace(/<!--[\s\S]*?-->|<\/?[a-z][^<>]*>/gi, "");
    addLines(toLines(prose).filter((line) => /[\p{L}\p{N}]/u.test(line) && !line.startsWith("```")).join("\n"));
  };

  while ((match = sceneRegex.exec(body)) !== null) {
    addLoose(body.slice(cursor, match.index));
    cursor = sceneRegex.lastIndex;
    sceneCount += 1;
    const attrs = match[1] || "";
    const content = decodeXmlEntities(match[2].trim());

    // Parse bg and sprite attributes
    const bgMatch = attrs.match(/(?<![\w-])bg\s*=\s*["'“]([^"'”]*)["'”]/i);
    const spriteMatch = attrs.match(/(?<![\w-])sprite\s*=\s*["'“]([^"'”]*)["'”]/i);

    if (bgMatch) lastBg = decodeXmlEntities(bgMatch[1]);
    if (spriteMatch) lastSprite = decodeXmlEntities(spriteMatch[1]);

    if (!content) {
      // Empty scene with bg/sprite change = scene transition frame
      if (bgMatch || spriteMatch) {
        frames.push({ bg: lastBg, sprite: lastSprite, text: "" });
      }
      continue;
    }

    // Parse lines: "角色名|\"臺詞\"" = dialogue, other = narration
    const literal = isLiteralNarration(attrs);
    for (const line of toLines(content)) {
      for (const frame of literal ? [{ text: line }] : lineFrames(line)) frames.push({ bg: lastBg, sprite: lastSprite, ...frame });
    }
  }

  // If no scenes found, parse lines individually (fallback)
  if (sceneCount === 0) {
    addLines(body.replace(OPTIONS_BLOCK, "").replace(/<\/?(?:content|scene)\b[^>]*>/gi, ""));
  } else {
    addLoose(body.slice(cursor));
  }

  // Parse <options>
  let options: VnOptions | null = null;
  const optionsMatch = body.match(/<options\b[^>]*>([\s\S]*?)<\/options>/i);
  if (optionsMatch) {
    const optContent = optionsMatch[1].trim();
    // Split by | and clean quotes
    // 整個包在引號裡的直線是選項內容，不拿來分割
    const choices = (optContent.match(/\s*(?:"[^"\n]*"|“[^“”\n]*”)\s*(?=[|｜\n]|$)|[^|｜\n]+/g) ?? [])
      .map((c) => decodeXmlEntities(c.trim().replace(/^["“]|["”]$/g, "")).trim())
      .filter((c) => c.replace(/[「」“”"\s]/g, ""));
    // 整組都只用「」包住＝拿「」當外框（舊的寫法），拆掉；有的有、有的沒有，「」就是說出口的話
    if (choices.length > 1 && choices.every((c) => /^「[^「」]*」$/.test(c)) && !/["“]/.test(optContent)) choices.forEach((c, i) => { choices[i] = c.slice(1, -1); });
    const unique = [...new Set(choices.filter(Boolean))];
    if (unique.length > 0) {
      options = { choices: unique };
    }
  }

  return { frames, options, rawText: trimmed };
}

const ACTION_START = /^(?:我|（我）)?(?:什麼也沒說|沒有說話|沒說話|不說話|不出聲|不回答|沉默|安靜|默默|靜靜|輕輕|慢慢|悄悄|直接|只是|先|又)?[，,]?(?:地)?(?:點點?頭|點了點頭|搖搖?頭|搖了搖頭|低下?頭|抬起?頭|轉身|轉頭|回頭|別開|移開|伸手|伸出|舉起|放下|放開|鬆開|握住|握緊|牽起|牽住|拉住|拉起|拉開|撐起|撐開|推開|抱住|抱緊|靠近|靠過去|靠在|湊近|退後|退開|後退|走向|走過去|走近|走到|走開|離開|跟上|跟著|追上|坐下|坐到|站起|起身|停下|閉上|睜開|看著|看向|望著|望向|盯著|瞪|笑了|笑著|微笑|苦笑|嘆氣|嘆了|聳肩|聳聳肩|皺眉|揮手|揮揮手|指著|指向|比了|比出|遞給|遞出|接過|拿起|拿出|收起|打開|關上|敲|拍拍|拍了|摸摸|摸了|親了|吻|裝作|假裝|繼續走|繼續看|沉默|不說話|不出聲|什麼也沒說|轉過)/;
const SPOKEN_HINT = /[？?！!~～]|[吧嗎呢啊喔哦啦耶嘛呀][。…]*$|你|妳|謝謝|對不起/;
const SILENT = /不出聲|不說話|沒說話|沒有說話|什麼也沒說|沉默/;
const ASKING = /[？?]|[嗎呢吧][。…]*$/;
/** 「握住你的手」「看著妳」：你只是動作的對象 */
const ACTION_ON_YOU = new RegExp(`${ACTION_START.source}(?:了)?[你妳](?:的(?:手|衣角|袖子|肩膀|肩|臉|背影|頭髮|頭))?[。…]*$`);
/** 引號前面是這些字時，引號裡是看到的字樣或地方名 */
const NAMING_BEFORE = /(?:看見|看到|看向|望向|望著|盯著|指著|走向|走到|走進|推開|翻到|寫著|名為|叫做)(?:了)?(?:那個|那張|那塊)?$/;

/** 選項拆成說的和做的：「」裡是說出口的話；沒有「」時，開頭是動作就當動作，其餘照舊當一句話 */
export function splitChoice(choice: string): { type: "dialogue" | "narration"; text: string }[] {
  const text = choice.trim();
  const parts: { type: "dialogue" | "narration"; text: string }[] = [];
  const addAction = (raw: string) => {
    const action = raw.replace(/^[\s，,。：:；;]+|[\s，,：:；;]+$/g, "").replace(/^[（(]|[）)]$/g, "").trim();
    if (action) parts.push({ type: "narration", text: action });
  };
  const speechRe = /「([^「」]+)」|“([^“”]+)”|"([^"]+)"/g;
  let last = 0;
  for (const match of text.matchAll(speechRe)) {
    const said = (match[1] ?? match[2] ?? match[3]).trim();
    const at = match.index ?? 0;
    const before = text.slice(last, at);
    const after = text.slice(at + match[0].length);
    // 「看向「入口」的牌子」這種是名稱，不是說話
    const spoken = /[。！？!?…~～，]$/.test(said) || !before.trim() || /[：:，,。]\s*$|[說道問喊答]$/.test(before);
    if (!spoken && (NAMING_BEFORE.test(before.trim()) || (after.trim() && !/^[。，,！!？?]/.test(after.trim())))) continue;
    addAction(before);
    parts.push({ type: "dialogue", text: said });
    last = at + match[0].length;
  }
  if (last > 0) {
    addAction(text.slice(last));
    return parts;
  }
  const stage = text.match(/^[（(]([^（）()]+)[）)]\s*([\s\S]*)$/);
  if (stage) return [{ type: "narration", text: stage[1].trim() }, ...(stage[2].trim() ? splitChoice(stage[2]) : [])];
  const silent = SILENT.test(text) && !ASKING.test(text);
  const action = ACTION_START.test(text) && (!SPOKEN_HINT.test(text) || ACTION_ON_YOU.test(text));
  return [{ type: silent || action ? "narration" : "dialogue", text }];
}

const isLiteralNarration = (attrs: string): boolean => /(?<![\w-])type\s*=\s*"narration"/.test(attrs);

/** 她換行寫的每一行都還是她說的 */
function dialogueScenes(speaker: string, text: string): string {
  const lines = toLines(text);
  return (lines.length > 1 ? lines : [text]).map((line) => `<scene>${escapeXmlText(speaker)}|"${escapeXmlText(line)}"</scene>`).join("\n");
}

/** 旁白裡有長得像對白的行才註記，免得被認成別人說話 */
function narrationScene(text: string): string {
  const looksLikeTalk = toLines(text).some((line) => { const frames = lineFrames(line); return frames.length !== 1 || frames[0].text !== line; });
  return `<scene${looksLikeTalk ? ' type="narration"' : ""}>${escapeXmlText(text)}</scene>`;
}

/**
 * Package user input into the same XML format as AI output.
 */
export function packageUserInput(
  input: string,
  type: "dialogue" | "narration" | "scene_switch" | "choice",
  meta?: { speaker?: string; bg?: string }
): string {
  const speaker = meta?.speaker || "我";

  switch (type) {
    case "dialogue":
      return `<content>${dialogueScenes(speaker, input)}</content>`;
    case "narration":
      return `<content>${narrationScene(input)}</content>`;
    case "scene_switch":
      return `<content><scene bg="${escapeXmlAttribute(meta?.bg || input)}"></scene></content>`;
    case "choice":
      // 動作走旁白、說話走對話，兩者都有就分兩格；跟手動輸入存成同一種樣子
      return `<content>${splitChoice(input).map((part) => part.type === "narration" ? narrationScene(part.text) : dialogueScenes(speaker, part.text)).join("\n")}</content>`;
    default:
      return `<content><scene>${escapeXmlText(speaker)}|"${escapeXmlText(input)}"</scene></content>`;
  }
}

/**
 * Package multiple user actions into a single message.
 */
export function packageMultiActions(
  actions: { type: "dialogue" | "narration" | "scene_switch"; text: string }[],
  speaker?: string
): string {
  const s = speaker || "我";
  const scenes = actions.map((a) => {
    switch (a.type) {
      case "dialogue": return dialogueScenes(s, a.text);
      case "narration": return narrationScene(a.text);
      case "scene_switch": return `<scene bg="${escapeXmlAttribute(a.text)}"></scene>`;
    }
  });
  return `<content>\n${scenes.join("\n")}\n</content>`;
}
