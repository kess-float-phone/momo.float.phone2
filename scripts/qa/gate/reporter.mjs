// 把 node --test 的每一條結果寫成一行 JSON：哪個檔、過沒過、有沒有被跳過。
export default async function* (source) {
  for await (const { type, data } of source) {
    if (type !== "test:pass" && type !== "test:fail") continue;
    if (data.details?.type === "suite") continue;
    const state = data.skip !== undefined && data.skip !== false ? "skip" : data.todo !== undefined && data.todo !== false ? "todo" : type === "test:pass" ? "pass" : "fail";
    const error = data.details?.error;
    yield `${JSON.stringify({ file: data.file ?? "", name: data.name, nesting: data.nesting, state, ...(type === "test:fail" ? { error: String(error?.cause?.stack ?? error?.cause ?? error?.message ?? error).slice(0, 2000) } : {}) })}\n`;
  }
}
