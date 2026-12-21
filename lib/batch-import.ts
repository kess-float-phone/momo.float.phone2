/** 批次匯入共用：結果型別、同名處理、讓出主執行緒。世界書與角色卡共用。 */

export type ConflictChoice = "overwrite" | "skip" | "copy";
export type BatchOutcome = "success" | "overwrite" | "skip" | "copy" | "fail";

export type BatchResultRow = {
  file: string;
  outcome: BatchOutcome;
  /** 匯入後的項目名稱（失敗時可能沒有） */
  name?: string;
  /** 失敗原因 */
  reason?: string;
};

export type ConflictRequest = {
  fileName: string;
  itemName: string;
};

export type ConflictAnswer = {
  choice: ConflictChoice;
  /** 勾選「套用到全部」：之後的同名一律照此處理，不再詢問 */
  applyAll: boolean;
};

export type ConflictAsker = (req: ConflictRequest) => Promise<ConflictAnswer>;

export const BATCH_OUTCOME_LABEL: Record<BatchOutcome, string> = {
  success: "成功",
  overwrite: "覆蓋",
  skip: "略過",
  copy: "另存",
  fail: "失敗",
};

/** 每個檔案之間讓出一次，避免長批次卡住畫面。 */
export function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function normalizeImportName(name: string): string {
  return name.trim().toLocaleLowerCase();
}

/** 產生「名稱（2）」「名稱（3）」…，避開已存在的名稱。 */
export function uniqueCopyName(name: string, existingNames: Iterable<string>): string {
  const taken = new Set<string>();
  for (const n of existingNames) taken.add(normalizeImportName(n));
  const base = name.trim() || "未命名";
  for (let i = 2; ; i++) {
    const candidate = `${base}（${i}）`;
    if (!taken.has(normalizeImportName(candidate))) return candidate;
  }
}

/**
 * 同名處理的狀態機：第一次遇到同名才詢問；勾選「套用到全部」後沿用同一個選擇。
 * 沒勾選則每次同名都再問一次。
 */
export function createConflictResolver(ask: ConflictAsker) {
  let remembered: ConflictChoice | null = null;
  return async (req: ConflictRequest): Promise<ConflictChoice> => {
    if (remembered) return remembered;
    const answer = await ask(req);
    if (answer.applyAll) remembered = answer.choice;
    return answer.choice;
  };
}

export function summarizeBatch(rows: BatchResultRow[]): string {
  const count = (o: BatchOutcome) => rows.filter((r) => r.outcome === o).length;
  const parts: string[] = [];
  (["success", "overwrite", "copy", "skip", "fail"] as BatchOutcome[]).forEach((o) => {
    const n = count(o);
    if (n > 0) parts.push(`${BATCH_OUTCOME_LABEL[o]} ${n}`);
  });
  return parts.join("・") || "沒有可匯入的檔案";
}
