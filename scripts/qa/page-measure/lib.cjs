const KEY="float_color_scheme_v1";
const { chromium } = require("playwright");
const U="http://127.0.0.1:"+(process.env.PORT||3111), OUT=process.env.OUT||"/tmp/float-qa/out/";require("fs").mkdirSync(OUT,{recursive:true});
exports.OUT=OUT;
const fs=require("fs"),L="/tmp/float-qa/slots/";fs.mkdirSync(L,{recursive:true});
// 全機最多同時開 3 個瀏覽器：記憶體不夠
const take=async()=>{for(;;){for(let i=0;i<3;i++){const f=L+i;try{const pid=+fs.readFileSync(f,"utf8");try{process.kill(pid,0)}catch{fs.rmSync(f,{force:true})}}catch{}try{fs.writeFileSync(f,String(process.pid),{flag:"wx"});return f}catch{}}await new Promise(r=>setTimeout(r,500))}};
exports.open=async({seedPath="/qa-seed",q="",dark=false,w=402,h=874,seed=true,pre=null,routes=null,fill=null}={})=>{
 const slot=await take();const b=await chromium.launch();b.on("disconnected",()=>fs.rmSync(slot,{force:true}));process.on("exit",()=>fs.rmSync(slot,{force:true}));const c=await b.newContext({viewport:{width:w,height:h},deviceScaleFactor:+(process.env.DPR||1),hasTouch:true,isMobile:true,locale:"zh-TW",colorScheme:dark?"dark":"light",serviceWorkers:"block",userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'});
 await c.route("**/*",r=>new URL(r.request().url()).hostname==="127.0.0.1"?r.continue():r.abort());if(routes)await routes(c);
 if(dark)await c.addInitScript(k=>localStorage.setItem(k,"dark"),KEY);if(pre)await c.addInitScript(pre);const p=await c.newPage();p.setDefaultTimeout(20000);const go=async u=>{for(let i=0;;i++){try{return await p.goto(u,{timeout:90000})}catch(e){if(i>25||!/REFUSED|RESET|EMPTY/.test(e.message))throw e;await new Promise(r=>setTimeout(r,5000))}}};const errs=[];p.on("pageerror",e=>errs.push(e.message));
 if(seed){await go(U+seedPath+q);await p.waitForFunction(()=>document.querySelector("#seed")?.textContent==="done",null,{timeout:60000});if(fill)await fill(p);await p.waitForTimeout(700);}
 await go(U);await p.locator('[aria-label="Enter"],[aria-label="進入"]').click({timeout:40000});await p.waitForSelector(".dock",{timeout:20000});await p.getByText("我知道了").click({timeout:4000}).catch(()=>{});await p.addStyleTag({content:":root,.phone-shell-wrap,.phone-shell{--home-bar:24px} .phone-shell:has(textarea:focus,[contenteditable=\"true\"]:focus,input:not([type=checkbox],[type=radio],[type=range],[type=button],[type=submit],[type=file],[type=color]):focus){--home-bar:0px} nextjs-portal{display:none} html::after{content:\"\";position:fixed;z-index:2147483647;left:50%;bottom:8px;width:139px;height:5px;margin-left:-69.5px;border-radius:3px;background:var(--qa-bar,rgb(0 0 0 / 88%));pointer-events:none} html[data-float-theme=dark]{--qa-bar:rgb(255 255 255 / 92%)}"});await p.waitForTimeout(500);
 return {b,p,errs,shot:n=>p.screenshot({path:OUT+n+".png"})};};

exports.icon=async(p,id)=>{await p.evaluate(id=>{const e=document.querySelector(`[data-flip-id="icon:${id}"]`);if(!e)throw new Error("no icon "+id);e.click()},id);await p.waitForTimeout(1800)};

// 底部橫條檢查：從螢幕最底往上掃，列出按得到的東西的下緣離螢幕底幾 px（小於 34 就是不合格）。end=true 會先把每個捲動區捲到底
exports.foot=(p,name="",end=false)=>p.evaluate(async({name,end})=>{
 if(end){for(const e of document.querySelectorAll("*"))if(e.scrollHeight>e.clientHeight+4&&/auto|scroll/.test(getComputedStyle(e).overflowY))e.scrollTop=e.scrollHeight;await new Promise(r=>setTimeout(r,500))}
 const H=innerHeight,seen=new Map();
 for(let y=H-1;y>H-160;y--)for(let x=4;x<innerWidth;x+=7){let e=document.elementFromPoint(x,y);e=e&&e.closest('button,a,input,textarea,select,label,summary,[role="button"],[role="tab"],[role="switch"],[contenteditable="true"],[tabindex]:not([tabindex="-1"])');if(e&&!seen.has(e)&&!e.disabled){const r=e.getBoundingClientRect();if(r.height<H*.6)seen.set(e,H-1-y)}}
 return {name,typing:!!document.activeElement?.matches?.("input,textarea"),list:[...seen].map(([e,g])=>({t:(e.getAttribute("aria-label")||e.textContent||e.placeholder||e.className||e.tagName).trim().slice(0,14),gap:g,ok:g>=34})).sort((a,b)=>a.gap-b.gap).slice(0,8)};
},{name,end});
