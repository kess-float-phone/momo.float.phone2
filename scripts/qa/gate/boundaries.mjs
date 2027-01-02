// 這個專案的共用模組邊界：哪件事只能寫在哪幾個檔。只放資料，比對方式在 arch.mjs 的 boundaryRules。
//   owners：共用的那一份自己；only：只看哪裡（不寫就是全部）；patterns：任何一個符合就算繞過
export const BOUNDARIES = [
  {
    name: "自己組 Supabase 的金鑰標頭",
    use: "資料表用 lib/server/supabase-rest.ts 的 supabaseRestFetch；儲存桶等缺的用法加在那裡",
    // mixology 是另一個資料庫、另一組金鑰，有自己的共用檔
    owners: ["lib/server/supabase-rest.ts", "lib/server/mixology-supabase.ts"],
    only: ["lib/server/", "app/api/"],
    // apikey 和 Authorization 寫在一起（不管先後），或用 set／append 塞 apikey
    patterns: [/\bapikey["']?\s*:[^,{}\n]+,\s*["']?Authorization\b/, /\bAuthorization["']?\s*:[^,\n]+,\s*["']?apikey["']?\s*:/, /\.(?:set|append)\(\s*["']apikey["']/],
  },
  {
    name: "自己讀 Supabase 的環境變數",
    use: "用 lib/server/supabase-rest.ts 的 getSupabaseServerConfig()",
    owners: ["lib/server/supabase-rest.ts"],
    only: ["lib/server/", "app/api/"],
    patterns: [/\bprocess\.env(?:\.|\[\s*["'])(?:NEXT_PUBLIC_)?SUPABASE_(?:URL|SERVICE_ROLE_KEY|SECRET_KEY)\b/],
  },
  {
    name: "自己判斷是不是原生 Anthropic",
    use: "用 lib/api-helpers.ts 的 isNativeAnthropicApi(config)",
    owners: ["lib/api-helpers.ts"],
    patterns: [/\bprovider\s*===?\s*["']Anthropic["']\s*&&\s*!\s*[\w$.?]*baseUrl\b/, /![\w$.?]*baseUrl(?:\?\.trim\(\)|\.trim\(\))?\s*&&\s*[\w$.?]*provider\s*===?\s*["']Anthropic["']/],
  },
  {
    name: "自己寫 Anthropic 官方端點的標頭",
    use: "用 lib/api-helpers.ts 的 buildRequestHeaders(config, baseUrl)",
    owners: ["lib/api-helpers.ts"],
    patterns: [/["']anthropic-dangerous-direct-browser-access["']/, /["']anthropic-version["']/],
  },
];
