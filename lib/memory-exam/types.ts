import type { ApiConfig } from "../settings-types";
import type { CallRecord } from "./box";

export type ExamSetup = { /** 整理用：記憶原本設定的那組 */ memoryApi: ApiConfig; /** 答題用：私聊平常用的那組 */ chatApi: ApiConfig; /** 整理記憶的提示詞：平常用哪一份、這次送哪一份，結果分開寫明 */ prompts: PromptsUsed };
export type PromptsUsed = Record<"summary" | "core", { usual: string; sent: string; /** 這次要用她自己寫的那份時，整份文字；沒有就用內建的 */ text?: string }>;
export type ExamStage = "first" | "second" | "alone" | "core" | "group" | "answers";
export type Kept = { id: string; kind: string; text: string; closed?: true; /** 標成兩個人私下的 */ private?: true };
export type StageLog = { stage: ExamStage; name: string; ok: boolean; error?: string; before: Record<string, Kept[]>; after: Record<string, Kept[]>; /** 模型寫了、程式核對後沒收的，附原因 */ refused: string[] };
export type Verdict = "pass" | "fail" | "look";
export type Proof = { talk: string[]; before: string[]; raw: string[]; saved: string[] };
export type Question = { id: string; title: string; verdict: Verdict; why: string; /** 沒過的錯在哪一段 */ cause?: string; proof?: Proof };
export type Answer = { question: string; reply: string; sent: number; short: boolean; /** 這一題要用到的事，有沒有在送給模型的內容裡（不算題目自己） */ held?: boolean };
export type ExamReport = { at: string; model: string; chatModel: string; prompts: PromptsUsed; /** 同一份材料，消化分開跑和搭車跑各寫了什麼 */ compare: Array<{ item: string; alone: string[]; together: string[] }>; questions: Question[]; answers: Answer[]; stages: Array<{ name: string; ok: boolean; error?: string }>; calls: CallRecord[] };
export type ExamMessage = { type: "ready" } | { type: "progress"; name: string; done: number; total: number; calls: number } | { type: "calls"; calls: number } | { type: "done"; report: ExamReport } | { type: "error"; message: string; calls: number };
/** 最後答題那幾次不到這個字數就不算數 */
export const MIN_ANSWER_CHARS = 30_000;
