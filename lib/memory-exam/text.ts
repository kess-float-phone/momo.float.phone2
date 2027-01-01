// 記憶測驗的結果寫成一份可以複製的文字。金鑰、網址先拿掉。
import { withoutSecrets } from "../plain-error";
import { MAX_CALLS } from "./box";
import type { ExamReport, Verdict } from "./types";

export const VERDICT_SAY: Record<Verdict, string> = { pass: "通過", fail: "沒過", look: "要人看" };
export const countVerdicts = (report: Pick<ExamReport, "questions">): Record<Verdict, number> => ({ pass: 0, fail: 0, look: 0, ...Object.fromEntries((["pass", "fail", "look"] as const).map(kind => [kind, report.questions.filter(item => item.verdict === kind).length])) });
const list = (title: string, lines: readonly string[]) => [`  ${title}：`, ...(lines.length ? lines.map(line => `    ${line.replace(/\n/g, "\n    ")}`) : ["    （沒有）"])];

export function examText(report: ExamReport, secrets: readonly string[] = []): string {
    const total = countVerdicts(report);
    const lines = [
        `記憶測驗　${report.at}`,
        `整理用 ${report.model}，答題用 ${report.chatModel}`,
        `通過 ${total.pass}、沒過 ${total.fail}、要人看 ${total.look}；用了 ${report.calls.length} 次 API（上限 ${MAX_CALLS}）`,
        "這次沒開向量召回，想起記憶只靠字詞。",
        ...([["summary", "長期記憶"], ["core", "核心記憶"]] as const).map(([kind, name]) => `${name}的提示詞：平常用${report.prompts[kind].usual}，這次送出${report.prompts[kind].sent}。`),
        ...report.stages.filter(stage => !stage.ok).map(stage => `沒跑完：${stage.name}（${stage.error ?? "沒有成功"}）`),
        "", "【每題】",
        ...report.questions.flatMap(item => [
            `${item.id}　${VERDICT_SAY[item.verdict]}　${item.title}：${item.why}${item.cause ? `（錯在：${item.cause}）` : ""}`,
            ...(item.proof ? [...list("聊天原文", item.proof.talk), ...list(item.id.startsWith("M") ? "當時記得的" : "整理前", item.proof.before), ...list("模型回覆", item.proof.raw), ...(item.id.startsWith("M") ? [] : list("程式存了什麼", item.proof.saved))] : []),
        ]),
        ...(report.compare.length ? ["", "【感想有沒有變淺：同一份材料，分開跑和合併跑】", "漏掉具體的緣由、感受或在意的事，就是變淺，要拆回兩次。", ...report.compare.flatMap(row => [row.item, ...list("分開跑", row.alone), ...list("合併跑", row.together)])] : []),
        "", "【每次送出】",
        ...report.calls.map(call => `第 ${call.n} 次　${call.step}：送 ${call.sent} 字，回 ${call.got} 字，${call.cut ? "被截斷" : "沒有截斷"}${call.error ? `，${call.error}` : ""}`),
        "", "【模型原始回覆】",
        ...report.calls.flatMap(call => [`── 第 ${call.n} 次　${call.step}`, call.raw || "（空的）"]),
    ];
    return secrets.reduce((text, key) => withoutSecrets(text, key), withoutSecrets(lines.join("\n")));
}
