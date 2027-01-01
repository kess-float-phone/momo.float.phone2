// 整檔載進來跑的測試用：讀記憶的入口（lib/memory-access）換成假的，引擎問它要什麼就照給的那兩個函式回
type Ask = (...args: any[]) => Promise<unknown>;
export const readerOf = ({ retrieveMemoriesForPrompt: recall, retrieveCoreMemoriesForPrompt: core }: { retrieveMemoriesForPrompt: Ask; retrieveCoreMemoriesForPrompt: Ask }) =>
    ({ memoriesFor: (_others: boolean, other?: Ask) => ({ recall: other ?? recall, core, list: async () => ({ core: [], longTerm: [] }), gavePrivate: () => false }) });
