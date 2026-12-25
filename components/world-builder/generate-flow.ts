/** 生成模型視窗的狀態判斷（抽出來方便測） */
export type GenerateStatus = "idle" | "generating" | "done" | "failed";

/** 沒在生成、也沒有等著收下的成品時才能按；失敗後可以自己按再試，不會自動重送 */
export const canStartGenerate = (status: GenerateStatus): boolean => status === "idle" || status === "failed";

/** 關閉視窗：生成中只收起來（任務照跑、不會重送）；有花了額度的成品就先問；其他直接關 */
export const closeActionOf = (status: GenerateStatus, hasPaidResult: boolean): "hide" | "ask" | "reset" =>
  status === "generating" ? "hide" : hasPaidResult ? "ask" : "reset";
