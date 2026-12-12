// Supabase Edge Function: supabase functions new social-proxy，貼上，deploy --no-verify-jwt
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"Content-Type,authorization,apikey","Access-Control-Allow-Methods":"POST,OPTIONS","Access-Control-Expose-Headers":"x-proxy-set-cookie,x-proxy-location"};
async function handle(req){
 if(req.method==="OPTIONS")return new Response(null,{headers:cors});
 const {url,method="GET",headers={},body,redirect}=await req.json();
 if(!/(instagram\.com|threads\.(com|net))/.test(new URL(url).hostname))return new Response("host not allowed",{status:403,headers:cors});
 const up=await fetch(url,{method,headers,body:body??undefined,redirect:redirect==="manual"?"manual":"follow"});
 const sc=typeof up.headers.getSetCookie==="function"?up.headers.getSetCookie():[up.headers.get("set-cookie")].filter(Boolean);
 const out=new Headers(cors);out.set("x-proxy-set-cookie",encodeURIComponent(JSON.stringify(sc)));
 const loc=up.headers.get("location");if(loc)out.set("x-proxy-location",loc);
 return new Response(await up.text(),{status:up.status,headers:out});
}
Deno.serve(handle);
