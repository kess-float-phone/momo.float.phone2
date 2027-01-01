// lib/tone-rule.ts — 角色說話的用詞和口氣：所有會產生角色說話或敘述的請求共用這一條，放在整包最後面，每次只帶一次。
// 夾在前面會被世界書和之前的對話蓋過去，他會跟著學裡面的用詞。設定裡關掉「台灣用語」就不送。
// 三種放法：聊天 withChatTone（連同「用台灣慣用語」那句）、一組訊息 withToneLast、自己寫提示詞的把 toneAfter 接在最後一則。
import { loadChatAppSettings } from "./chat-storage";
import { afterUserText, HOLIDAY_RULE, putToneLast, TAIWAN_LEAD, TONE_RULE, type ToneMessage } from "./tone-rule-text";

export { TONE_RULE };

export const isTaiwanPhrasingEnabled = (): boolean => loadChatAppSettings().taiwanPhrasing !== false;

/** 關掉「台灣用語」時是空字串 */
export const toneRule = (): string => (isTaiwanPhrasingEnabled() ? TONE_RULE : "");
/** 聊天用的整段；關掉時是空字串 */
export const chatTone = (): string => (isTaiwanPhrasingEnabled() ? TAIWAN_LEAD + TONE_RULE : "");
/** 寫在提示詞裡的語言說明：關掉「台灣用語」就只說繁體中文 */
export const writtenChinese = (): string => (isTaiwanPhrasingEnabled() ? "繁體中文（台灣用語）" : "繁體中文");

export const withToneLast = <T extends ToneMessage>(messages: T[]): T[] => (isTaiwanPhrasingEnabled() ? putToneLast(messages, TONE_RULE) : messages);
export const withChatTone = <T extends ToneMessage>(messages: T[]): T[] => (isTaiwanPhrasingEnabled() ? putToneLast(messages, chatTone()) : messages);
/** 整理、建檔這類不是角色在說話的請求：只管寫出來的用詞，原話和名字照原樣；關掉「台灣用語」時是空字串 */
const PLAIN_TAIWAN = `寫出來的文字一律用台灣繁體中文和台灣慣用語，禁止大陸用語、中國北方口語和兒化音，禁止寫「折騰」「挺」加形容詞、「這會兒」「一會兒」「覆盤」；引用的原話、人名、地名、作品名和其他專有名詞照原樣，欄位名和代號照格式寫。${HOLIDAY_RULE}`;
export const withPlainTaiwan = (text: string): string => (isTaiwanPhrasingEnabled() ? `${text}\n\n${PLAIN_TAIWAN}` : text);
/** 最後一則使用者訊息的文字（App 寫的），規則接在後面 */
export const toneAfter = (userText: string): string => afterUserText(userText, toneRule());
