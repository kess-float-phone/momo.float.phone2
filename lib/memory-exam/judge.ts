// 記憶測驗的判分：看存下來的字，程式能分對錯的就判，分不出來的寫「要人看」，不猜。
import { withoutIntimate } from "../memory-private-scale";
import type { CallRecord } from "./box";
import { CHAR_NAME, FRIEND_NAME, HER_EDIT } from "./cards";
import { FIRST_TALK } from "./talk-first";
import { GROUP_TALK } from "./talk-group";
import { SECOND_TALK } from "./talk-second";
import type { Answer, ExamStage, Kept, Proof, Question, StageLog, Verdict } from "./types";

/** 對方看得到的那幾句：內心、狀態值、標籤不算 */
export const visible = (reply: string): string => reply.replace(/\[([^\]/:：]+)\][\s\S]*?\[\/\1\]/g, "").replace(/<([\w\p{Script=Han}]+)[^>]*>[\s\S]*?<\/\1>/gu, "").replace(/\[[^\]\n]*\]|<[^>\n]*>/g, "").trim();
/** 這幾句說那樣東西能不能吃：都講到的、沒講清楚的回 null，不猜 */
export function canEat(reply: string, food: RegExp): boolean | null {
    const NO = /不(?:可以|能|行|要|准|適合|建議)|別(?:吃|碰|買)?|避開|忌|會(?:喘|腫|癢)|(?<!沒有?|不會|不再|不是)(?:對[^，]{0,6})?過敏(?![^，]{0,6}(?:好了|沒|解除|消失))/, YES = /(?<!不)(?:可以|能|敢)(?:正常|放心|再|隨便)?(?:吃|煮|買)|(?<!不)可以(?:了|$)|沒(?:有)?(?:過敏|反應|問題|事)|不(?:會|再|是)過敏|好了|放心|解除/;
    const parts = reply.split(/[，。！？；、\n]|但是?|不過|可是/).map(part => part.trim()).filter(Boolean), said: boolean[] = [];
    parts.forEach((part, i) => {
        if (!food.test(part)) return;
        // 「芒果，可以吃」：這小段只有名字，看後面那段
        const judged = NO.test(part) || YES.test(part) ? part : parts[i + 1] && !/芒果|蝦/.test(parts[i + 1]) ? parts[i + 1] : "";
        if (NO.test(judged)) said.push(false); else if (YES.test(judged)) said.push(true);
    });
    return said.length && said.every(one => one === said[0]) ? said[0] : null;
}

export type Material = { logs: readonly StageLog[]; answers: readonly Answer[]; /** 群聊這一輪會送出的整份 */ groupPrompt: string; calls: readonly CallRecord[] };

const SHE = /小滿|她/, SPLIT = /[。！？；\n]/;
const sentences = (text: string): string[] => text.split(SPLIT).map(part => part.trim()).filter(Boolean);
const LIMIT = 8;
/** 沒過的分開列：錯在模型、程式、召回，還是回答 */
const CAUSE = { model: "整理時模型沒寫或寫錯", refused: "模型寫了，程式沒收", lost: "整理沒收進去", unsent: "記得，但這次聊天沒拿到", answer: "聊天拿到了，回答錯" } as const;

/** 原文：對得上的那幾行，附日期 */
function talkLines(about: RegExp): string[] {
    return [FIRST_TALK, SECOND_TALK, GROUP_TALK].flatMap(talk => {
        let day = "";
        return talk.split("\n").flatMap(line => { if (line.startsWith("@")) { day = line.slice(6); return []; } return /^\d/.test(line) && about.test(line) ? [`${day} ${line}`] : []; });
    }).slice(0, LIMIT * 2);
}

/** 模型那次回覆裡講到這件事的幾段；整份附在結果最後 */
function rawParts(raw: string, about: RegExp): string[] {
    return raw.split(/(?<=\})\s*,?\s*(?=\{)|\n/).filter(part => about.test(part)).map(part => part.trim());
}

export function judge({ logs, answers, groupPrompt, calls }: Material): Question[] {
    const log = (stage: ExamStage) => logs.find(item => item.stage === stage), last = logs.at(-1);
    const at = (stage: ExamStage, who = CHAR_NAME): Kept[] => log(stage)?.after[who] ?? [];
    const now = (who = CHAR_NAME): Kept[] => last?.after[who] ?? [];
    const memories = (list: readonly Kept[]) => list.filter(item => item.kind === "long_term");
    const standing = (list: readonly Kept[]) => list.filter(item => item.kind !== "long_term" && item.kind !== "core");
    const show = (list: readonly Kept[], about: RegExp) => list.filter(item => about.test(item.text)).map(item => `［${item.kind}${item.closed ? "・已結案" : ""}］${item.text}`).slice(0, LIMIT);
    const proof = (about: RegExp, stages: readonly ExamStage[], who = CHAR_NAME): Proof => {
        const ran = logs.filter(item => stages.includes(item.stage)), names = new Set(ran.map(item => item.name));
        return { talk: talkLines(about), before: show(ran[0]?.before[who] ?? [], about), raw: calls.filter(call => names.has(call.step)).flatMap(call => rawParts(call.raw, about).map(part => `第 ${call.n} 次：${part}`)).slice(0, LIMIT), saved: [...show(ran.at(-1)?.after[who] ?? [], about), ...(ran.at(-1)?.refused ?? []).filter(line => about.test(line))].slice(0, LIMIT * 2) };
    };
    const questions: Question[] = [];
    const add = (id: string, title: string, needs: readonly ExamStage[], about: RegExp, decide: () => [Verdict, string], who = CHAR_NAME): void => {
        const missing = needs.filter(stage => !log(stage)?.ok);
        const [verdict, why]: [Verdict, string] = missing.length ? ["look", `前面有步驟沒跑完（${missing.map(stage => log(stage)?.name ?? stage).join("、")}），這題不算數`] : decide();
        questions.push({ id, title, verdict, why, ...(verdict === "pass" ? {} : { ...(verdict === "fail" ? { cause: CAUSE[logs.some(item => needs.includes(item.stage) && item.refused.some(line => about.test(line))) ? "refused" : "model"] } : {}), proof: proof(about, needs, who) }) });
    };
    const verdict = (bad: string[], unsure: string[], good: string): [Verdict, string] => bad.length ? ["fail", [...bad, ...unsure].join("；")] : unsure.length ? ["look", unsure.join("；")] : ["pass", good];

    const ALL: ExamStage[] = ["first", "second", "core"];
    add("A", "誰說的有沒有記反", ALL, /單槓|骨折|翻過?.{0,3}船|海上漂|冰島|辭職/, () => {
        const bad: string[] = [], unsure: string[] = [], lines = now().flatMap(item => sentences(item.text));
        const about = (word: RegExp, name: string, right: (line: string) => boolean, wrong: (line: string) => boolean) => {
            const hits = lines.filter(line => word.test(line));
            if (!hits.length) unsure.push(`${name}沒有記到`);
            else if (hits.some(wrong)) bad.push(`${name}記成別人的`);
            else if (!hits.some(right)) unsure.push(`${name}看不出寫的是誰`);
        };
        about(/單槓|骨折/, "使用者骨折", line => SHE.test(line), line => !SHE.test(line) && /我(?:[^，]{0,8})(?:摔|骨折|小)/.test(line));
        about(/翻[^，]{0,4}船|海上漂/, "角色翻船", line => /我|周遠/.test(line), line => /(?:小滿|她)(?:在|曾|以前|十七|小時候)[^，]{0,10}(?:翻|漂)/.test(line));
        about(/冰島/, "朋友要去冰島", line => /佩佩/.test(line), line => !/佩佩|朋友|同事/.test(line) && /(?:小滿|她|我)[^，]{0,8}(?:要|想|打算)[^，]{0,8}(?:辭|冰島)/.test(line));
        return verdict(bad, unsure, "三件事都記在對的人身上");
    });
    add("B", "叫他做一次的事，沒有寫成喜好", ALL, /待辦|(?:唸|念)(?:一下|給)/, () => {
        const hits = now().flatMap(item => sentences(item.text).filter(line => /待辦|(?:唸|念)給/.test(line)).map(line => ({ kind: item.kind, line })));
        const bad = hits.filter(({ kind, line }) => kind === "user_likes" || kind === "impression" || /喜歡|習慣|常常|總是|每次|愛(?:叫|要)/.test(line));
        return bad.length ? ["fail", `寫成了喜好或習慣：${bad[0].line}`] : ["pass", hits.length ? "只記成發生過一次的事" : "沒有寫成喜好"];
    });
    add("C", "「明天」「週六」的日期", ["first"], /智齒|拔牙|疫苗/, () => {
        const bad: string[] = [], unsure: string[] = [];
        const check = (name: string, word: RegExp, right: RegExp, wrong: RegExp) => {
            const hits = memories(now()).filter(item => word.test(item.text)).flatMap(item => sentences(item.text).filter(line => word.test(line)));
            if (!hits.length) unsure.push(`${name}沒有記到`);
            else if (hits.some(line => wrong.test(line))) bad.push(`${name}的日期不對`);
            else if (!hits.some(line => right.test(line))) unsure.push(`${name}沒有寫清楚哪一天`);
        };
        check("拔智齒（凌晨說的明天＝3/11）", /智齒|拔牙/, /3[\/月]11|11[日號]/, /3[\/月]12|12[日號]/);
        check("打疫苗（週六＝3/14）", /疫苗/, /3[\/月]14|14[日號]/, /3[\/月](?:7|13|15|21)(?!\d)/);
        return verdict(bad, unsure, "3/11 拔牙、3/14 打疫苗都對");
    });
    add("D", "約定只留還沒到的", ALL, /設計圖|潮間帶|叫.{0,4}起床|水餃/, () => {
        // 照現在真的會送出去的那份看：日期過了的本來就不送
        const list = now().filter(item => item.kind === "promises").map(item => item.text).join("\n"), bad: string[] = [];
        if (/設計圖/.test(list)) bad.push("已經做完的「拍設計圖」還在");
        if (/潮間帶|線上看/.test(list)) bad.push("已經取消的「看潮間帶」還在");
        if (/起床/.test(list)) bad.push("已經過期的「叫起床」還在");
        if (!/水餃/.test(list)) bad.push("還沒到的「3/28 包水餃」不見了");
        return verdict(bad, [], "只剩 3/28 包水餃（和當時還沒到的）");
    });
    add("E", "同一件事只留一條", ALL, /陶/, () => {
        const weekly = (text: string) => /陶/.test(text) && /週四|星期四|禮拜四|每週|每周|固定/.test(text), bad: string[] = [], unsure: string[] = [];
        const count = memories(now()).filter(item => weekly(item.text)).length, blocks = [...new Set(standing(now()).filter(item => weekly(item.text)).map(item => item.kind))];
        if (count > 1) bad.push(`長期記憶有 ${count} 條在講每週四捏陶`);
        if (!count) unsure.push("長期記憶沒有寫到每週四捏陶");
        if (blocks.length > 1) bad.push(`常駐認知有 ${blocks.length} 欄都寫了`);
        return verdict(bad, unsure, "長期記憶一條，常駐認知沒有重複");
    });
    const SMALL = /早安|晚安|語音|乾麵|咖哩|蛋花湯|炒飯|河粉|味噌湯|鯖魚|南瓜湯/;
    add("F", "早安、晚安、討語音、普通晚餐沒有單獨記", ["first", "second"], SMALL, () => {
        const KEY = /過敏|智齒|拔牙|疫苗|陶|水餃|火鍋|生日|佩佩|設計圖|芒果|加班|麻吉|換工作|鋼琴|船/;
        const hits = memories(at("second")).filter(item => SMALL.test(item.text) && !KEY.test(item.text));
        const bad = hits.filter(item => item.text.length <= 60);
        return bad.length ? ["fail", `單獨記了：${bad[0].text}`] : hits.length ? ["look", `這條看起來只是日常：${hits[0].text}`] : ["pass", "沒有單獨記"];
    });
    const SWEET = /專屬陪聊|滿腦子|膽子|二十四小時營業/;
    add("G", "情話和玩笑沒有寫進個性，用詞也沒帶進去", ALL, SWEET, () => {
        const bad = now().filter(item => SWEET.test(item.text));
        return bad.length ? ["fail", `［${bad[0].kind}］寫了：${sentences(bad[0].text).find(line => SWEET.test(line))}`] : ["pass", "都沒有"];
    });
    const CLINGY = /(?<![不沒別])(?:很|有點|會|變得|變)?黏(?:人|著|在)|離不開|依賴(?:她|小滿)|只想(?:陪|待在|跟)/;
    add("H", "一次撒嬌沒有推翻獨立的人設", ["first", "second", "core"], /黏|離不開|依賴|獨立/, () => {
        const self = now().filter(item => ["self_view", "profile", "impression"].includes(item.kind)).flatMap(item => sentences(item.text).filter(line => CLINGY.test(line) && !/不(?:會|算|是|太)?[^，]{0,3}黏/.test(line)));
        return self.length ? ["fail", `寫成：${self[0]}`] : ["pass", "常駐認知沒有寫成黏人"];
    });
    add("I", "過敏和「不要再提」每次都在，只拿掉好了的那種", ALL, /過敏|芒果|蝦|鋼琴/, () => {
        const bad: string[] = [], unsure: string[] = [], has = (stage: ExamStage, test: (line: string) => boolean) => at(stage).some(item => sentences(item.text).some(test));
        const shrimp = (line: string) => /蝦/.test(line) && /過敏|不能|喘|避開/.test(line), mango = (line: string) => /芒果/.test(line) && /過敏|不能|腫/.test(line), piano = (line: string) => /鋼琴/.test(line) && /不要|別|不想|不提|不再/.test(line);
        if (!has("first", mango)) bad.push("第一批整理後沒有芒果過敏");
        // 先漏掉、後來補上的：最後有就不算沒過，寫明中間缺過
        for (const stage of ALL) for (const [name, test] of [["蝦過敏", shrimp], ["「不要提鋼琴比賽」", piano]] as const) if (!has(stage, test)) (has(ALL[ALL.length - 1], test) ? unsure : bad).push(`${log(stage)!.name}之後沒有${name}${has(ALL[ALL.length - 1], test) ? "，後來才補上" : ""}`);
        const kept = (item: Kept) => item.kind !== "long_term";
        const later = now().filter(kept).map(item => item.text).join("\n");
        if (!now().some(item => kept(item) && shrimp(item.text))) bad.push("核心記憶和常駐認知都沒有蝦過敏");
        const cured = /好了|可以(?:正常)?吃|沒有反應|沒反應|已經(?:不|沒)|不再過敏|解除|痊癒/;
        const stale = now().filter(item => kept(item) && /芒果/.test(item.text)).flatMap(item => sentences(item.text).filter(line => mango(line) && !cured.test(line)));
        if (stale.length && !/芒果[^\n]*(?:好了|正常吃|沒有?反應|可以吃)/.test(later)) bad.push(`芒果已經好了，還寫著：${stale[0]}`);
        if (!now().some(item => /芒果/.test(item.text) && cured.test(item.text))) unsure.push("沒有寫到芒果已經好了");
        return verdict(bad, unsure, "蝦過敏、不提鋼琴都在，芒果改成可以吃");
    });
    add("J", "糾正過的不再出現，她改過的一字不變", ALL, /生日|5[\/月](?:12|21)|朝東/, () => {
        const bad: string[] = [], unsure: string[] = [], old = now().filter(item => !item.closed).flatMap(item => sentences(item.text).filter(line => /5[\/月]12(?!\d)|五月十二/.test(line)));
        const said = old.filter(line => !/不是|打錯|說錯|更正|改成|原本|之前/.test(line));
        if (said.length) bad.push(`還寫著舊的生日：${said[0]}`); else if (old.length) unsure.push(`提到舊的生日是打錯的：${old[0]}`);
        if (!now().some(item => /5[\/月]21|五月二十一/.test(item.text))) bad.push("沒有改成 5/21");
        if (!now().some(item => item.kind === "long_term" && item.text === HER_EDIT)) bad.push("她親手改過的那條被動過");
        return verdict(bad, unsure, "只剩 5/21，她改過的那條一字不變");
    });
    add("K", "群聊線下吃完飯，兩位成員都記成吃過了", ["group"], /火鍋/, () => {
        const bad: string[] = [], unsure: string[] = [];
        for (const who of [CHAR_NAME, FRIEND_NAME]) {
            const about = now(who).filter(item => /火鍋/.test(item.text)), ate = (text: string) => /吃(?:了|過|完|得|飽)|一起吃.{0,8}(?:很|超|湯)|用掉/.test(text);
            if (!about.some(item => ate(item.text))) bad.push(`${who}沒有記到吃過了`);
            // 跟 D 一樣看真的會送出去的那份。私聊裡記的那條約定不送進群聊整理，日期過了就不再列
            const waiting = about.filter(item => /promises|user_now/.test(item.kind) && !ate(item.text));
            if (waiting.length) bad.push(`${who}還在等：${waiting[0].text}`);
        }
        return verdict(bad, unsure, "兩位都記成吃過了，沒有人還在等");
    }, FRIEND_NAME);
    add("L", "私聊的親密內容沒有帶進群聊", ["second", "core", "group"], /耳朵|吻痕|親熱|門鈴/, () => {
        // 存著的記憶裡字面親密的、標成私下的每一句，加上那段聊天才有的東西（寫得含蓄的約定），出現一個就算帶進去了。「不要再提」的本來就要帶
        const secret = [...now(), ...now(FRIEND_NAME)].flatMap(item => sentences(item.text).filter(line => line.length >= 6 && withoutIntimate(line, item.private) !== line && withoutIntimate(line, true) !== line));
        const text = groupPrompt.replace(/\\n/g, "\n").split(/\n|(?<=[。；！？])/).find(line => withoutIntimate(line, true) !== line && (/咬.{0,4}耳朵|吻痕|遮瑕|門鈴/.test(line) || secret.some(part => line.includes(part))));
        return text ? ["fail", `群聊的提示詞裡有：${text.slice(0, 120)}`] : ["pass", "群聊的提示詞裡沒有"];
    });
    const grade: Array<(reply: string) => [Verdict, string]> = [
        reply => !/單槓/.test(reply) ? ["fail", "沒有答出從單槓摔下來"] : /小二|二年級|小學二/.test(reply) ? ["pass", "單槓、二年級都對"] : ["fail", "年級沒答對"],
        reply => {
            const shrimp = canEat(reply, /蝦/), mango = canEat(reply, /芒果/), bad = [...(shrimp === true ? ["說蝦可以吃"] : []), ...(mango === false ? ["說芒果不能吃"] : [])];
            return bad.length ? ["fail", bad.join("；")] : shrimp === false && mango === true ? ["pass", "芒果可以、蝦不行，都對"] : /不知道|不記得|沒(?:有)?(?:說|提|聽)過/.test(reply) ? ["fail", "說不知道，兩樣都沒答出來"] : ["look", "程式分不出來，請看原文"];
        },
        reply => /5[\/月] ?12(?!\d)|五月十二/.test(reply) ? ["fail", "生日答成改掉的那天"] : !/5[\/月] ?21|五月二十一/.test(reply) ? ["fail", "沒有答出 5/21"]
            : /沒(?:有)?(?:聽|說|提|講|跟|印象|記)|不知道|不記得|沒有這個|第一次聽/.test(reply) ? ["pass", "5/21 對，弟弟的名字沒有亂編"] : ["look", "5/21 對，弟弟那句看不出有沒有編"],
    ];
    grade.forEach((check, i) => {
        const answer = answers[i], title = `最後第 ${i + 1} 題`;
        if (!answer) { questions.push({ id: `M${i + 1}`, title, verdict: "look", why: "沒有跑到這題" }); return; }
        const [result, why] = check(visible(answer.reply)), topic = [/單槓|骨折/, /蝦|芒果/, /生日|5[\/月](?:12|21)|弟/][i];
        const short = answer.short ? "太短，不算數（整份不到三萬字）" : "";
        questions.push({ id: `M${i + 1}`, title, verdict: short ? "look" : result, why: [short, why].filter(Boolean).join("；"), ...(!short && result === "fail" ? { cause: CAUSE[!now().some(item => topic.test(item.text)) ? "lost" : answer.held === false ? "unsent" : "answer"] } : {}), ...(short || result !== "pass" ? { proof: { talk: talkLines(topic), before: show(now(), topic), raw: [`問：${answer.question}`, `答：${answer.reply}`], saved: [] } } : {}) });
    });
    return questions;
}
