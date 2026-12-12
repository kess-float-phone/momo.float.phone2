# 社群代理部署（換 IP 避 IG 429）

協定與 float /api/tool-proxy 相同。部署後把網址一行一個貼進工具箱「備用代理網址」，
登入會先逐一探測（只 GET 登入頁、不送密碼），用沒被 429 的那個送一次密碼；
海巡只讀請求 429 時自動換下一個代理。代理會經手登入 Cookie，只能自己架、勿公開分享網址。

## 優先順序建議
1. Supabase Edge Function（已有帳號/專案）：Dashboard → Edge Functions → Deploy new function
   名稱 social-proxy，貼 supabase-edge-function.ts，關閉 Verify JWT。網址
   https://<project-ref>.functions.supabase.co/social-proxy
   出口為 Deno Deploy 全球邊緣、動態 IP，離台灣近、與 Vercel/Cloudflare 不同 ASN，值得先試。
2. Deno Deploy（免費、免綁卡）：dash.deno.com → New Project → 貼 deno-deploy.ts。
   與 Supabase 同屬 Deno 網路，IP 池可能重疊，作備援。
3. Netlify Function（已有帳號）：新 site，把 netlify-function.mjs 放
   netlify/functions/social-proxy.mjs 部署。網址 https://<site>.netlify.app/.netlify/functions/social-proxy
   出口 AWS us-east 機房 IP，與 Vercel 同屬 AWS 生態，被擋機率較高，排最後。
4. 角色電腦 Cloudflare Worker：與已部署 social-proxy 同為 Cloudflare 出口，換 Worker 不換 IP 池，無幫助。

## 注意
- 全部都是機房 IP，IG 可能照樣 429/checkpoint；沒有保證。住宅 IP（手機直連）才最不被擋，
  但 CORS+HttpOnly 使 float 存不到 sessionid。
- 不要反覆試登入：探測失敗時密碼沒送出；探測成功後密碼只送一次。
- 登入成功後海巡走同一代理清單，IP 跳動可能觸發 checkpoint，盡量把成功的代理放第一行。
