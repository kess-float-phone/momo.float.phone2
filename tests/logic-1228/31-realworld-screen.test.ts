import test,{before,after} from "node:test";
import assert from "node:assert/strict";
import {readFileSync,existsSync} from "node:fs";
import {chromium,type Browser,type Page} from "playwright";
import ts from "typescript";
let browser:Browser;
before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||(existsSync("/usr/bin/chromium")?"/usr/bin/chromium":undefined)})});
after(async()=>{await browser?.close()});
const src=(p:string)=>readFileSync(p,"utf8");
const bundle=(key:string,path:string)=>{
 const js=path.endsWith(".js")?src(path):ts.transpileModule(src(path),{fileName:path,compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText;
 return "M["+JSON.stringify(key)+"]={};(function(exports,require){"+js+"\n})(M["+JSON.stringify(key)+"],get);\n";
};
const libs=Object.entries({"react":"react/cjs/react","react/jsx-runtime":"react/cjs/react-jsx-runtime","scheduler":"scheduler/cjs/scheduler","react-dom":"react-dom/cjs/react-dom","client":"react-dom/cjs/react-dom-client"}).map(([k,f])=>bundle(k,"node_modules/"+f+".production.js")).join("");
const shell=String.raw`const M={},none=new Proxy({},{get:()=>()=>null});const get=k=>M[k]??none;`;
async function screen(power:boolean,body:(page:Page)=>Promise<void>,js:string,extra="",height=660){
 const page=await browser.newPage({viewport:{width:360,height},isMobile:true,hasTouch:true,offline:true});
 try{
 page.setDefaultTimeout(3000);
 await page.route("**/*",r=>r.abort());
 await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}.phone-shell{position:absolute;inset:0;overflow:hidden;--home-bar:20px;--float-art-serif-regular:serif;--float-art-serif:serif}</style><div id="root" class="phone-shell" '+(power?'data-power-save="" data-ui-motion="off"':'data-ui-motion="on"')+'></div>');
 await page.addStyleTag({content:src("styles/components.css")+extra+"\n"+src("styles/power-save.css")+"\n"+src("styles/power-save-surfaces.css")});
 await page.evaluate(shell+libs+js);
 await page.waitForSelector("#root > div");
 await body(page);
 }finally{await page.close()}
}

const css=src("styles/real-world.css");
const mods=["types","relationship","self-profile","tone-samples","ai-self-model","migration"].map(k=>bundle("./"+k,"lib/real-world/"+k+".ts")+'M["@/lib/real-world/'+k+'"]=M["./'+k+'"];').join("");
const js=String.raw`
window.__name=f=>f;
const W=window,R=M.react,db=new Map();
M["lucide-react"]=new Proxy({},{get:()=>({size})=>R.createElement("svg",{width:size,height:size})});
M["@/lib/kv-db"]={kvGet:k=>db.get(k),kvSet:(k,v)=>db.set(k,v)};
M["@/lib/character-storage"]={loadCharacters:()=>[{id:"a",name:"小禾",persona:"守燈人",personality:"慢熱"},{id:"b",name:"小雨"}]};
M["@/lib/chat-storage"]={loadChatAppSettings:()=>({timeAware:true})};
M["@/lib/ui-accent-colors"]={BINDING_ACCENTS:{}};
M["@/lib/real-world/prompt"]={resolveAiSelfModelName:()=>"demo",buildAiSelfIdentityLines:()=>["本體"]};
M["@/lib/settings-storage"]={loadApiConfigs:()=>[{id:"c"}],loadBindingConfig:()=>({}),resolveBinding:()=>({apiConfigId:"c"})};
M["@/lib/tone-rule"]={toneAfter:x=>x};
W.hits=0;M["@/lib/api-helpers"]={simpleLLMCall:(_,msgs)=>{W.hits++;W.sent=JSON.stringify(msgs);return new Promise(resolve=>W.reply=resolve)}};
M["@/lib/real-world/location"]={getLocationResult:()=>null,locationShare:s=>s.location.share,getLocationHistory:()=>({}),refreshUserLocation:async()=>null,locatedWeatherCity:()=>"",homeWeatherCity:s=>s.user.city,LOCATION_UPDATED_EVENT:"loc",captureZoneCenter:()=>new Promise(resolve=>W.finish=()=>resolve({lat:15,lng:21})),fillZoneCities:async()=>{}};
M["@/lib/real-world/weather"]={readGeoCache:()=>null,readWeatherCache:()=>null,refreshRealWorldWeather:async()=>({failed:1}),testWeatherSource:async()=>({ok:true,text:"可以用"})};
`+mods+bundle("@/components/ui/page-shell","components/ui/page-shell.tsx")+bundle("@/components/ui/form","components/ui/form.tsx")+["where-pages","weather-page","self-profile-cards","real-world-app"].map(k=>bundle("./"+k,"components/real-world/"+k+".tsx")).join("")+String.raw`
const T=M["./types"];
W.read=T.loadRealWorldSettings;W.write=T.saveRealWorldSettings;
W.profile=()=>M["./self-profile"].getAiSelfProfile("a")?.text;
W.write(T.normalizeRealWorldSettings({characters:{a:{worldView:"ai_self",city:"臺南市",relations:["朋友"],relationNote:"從小一起長大"}},location:{enabled:true,zones:[{id:"z",lat:10,lng:20,name:"宿舍"}]},user:{timeZone:"America/New_York",city:"台北市"},weatherEnabled:true,weatherSource:"cwa",cwaAuthCode:"CWA-test"}));
M["./self-profile"].saveAiSelfProfile("a","初稿");
M["./tone-samples"].addToneSample("a","一起去散步？");
W.root=M.client.createRoot(document.querySelector("#root"));
W.draw=()=>W.root.render(R.createElement(M["./real-world-app"].RealWorldApp,{onClose:()=>W.root.render(null)}));W.draw();
`;
const tap=(p:Page,k:string)=>p.getByText(k,{exact:true}).first().tap();
const back=(p:Page)=>p.locator(".page-back-btn").tap();
const where=(p:Page)=>tap(p,"我們在哪裡");
const char=async(p:Page)=>{await where(p);await tap(p,"小禾")};
const start=async(p:Page)=>{await char(p);await tap(p,"請他寫／更新");await p.waitForFunction(()=>!!(window as any).reply)};
const done=async(p:Page)=>{await p.evaluate(()=>(window as any).reply({content:"舊請求的回覆"}));await p.waitForTimeout(80)};
const zone=async(p:Page)=>{await where(p);await tap(p,"隱藏地點");await p.getByPlaceholder("名字，例：家、公司").fill("工作室");await tap(p,"把現在的位置設為隱藏地點");await p.waitForFunction(()=>!!(window as any).finish)};
const finish=async(p:Page)=>{await p.evaluate(()=>(window as any).finish());await p.waitForTimeout(550)};
const saved=(p:Page)=>p.evaluate(()=>(window as any).read());
for(const [power,a,b,c,d,e,f,g,h,i,j,k] of [
 [false,"RL68","RL70","RL72","RL74","RL76","RL78","RL80","RL82","RL84","RL86","RL88"],
 [true,"RL69","RL71","RL73","RL75","RL77","RL79","RL81","RL83","RL85","RL87","RL89"]
] as const){
 const mode=power?"省電":"正常";
 const run=(body:(p:Page)=>Promise<void>)=>screen(power,body,js,css);
 test(a+" "+mode+" 親手更新檔案",()=>run(async p=>{
 await start(p);await p.locator("textarea").fill("剛手寫的新檔案");await p.locator("textarea").blur();assert.equal(await p.evaluate(()=>(window as any).profile()),"剛手寫的新檔案");
 await done(p);assert.equal(await p.evaluate(()=>(window as any).profile()),"剛手寫的新檔案")
 }));
 test(b+" "+mode+" 切角色又回來",()=>run(async p=>{
 await start(p);await back(p);await tap(p,"小雨");await back(p);await tap(p,"小禾");await p.locator("textarea").fill("回來後改的");await p.locator("textarea").blur();
 await done(p);assert.equal(await p.evaluate(()=>(window as any).profile()),"回來後改的")
 }));
 test(c+" "+mode+" 改半徑",()=>run(async p=>{
 await zone(p);await p.getByLabel("宿舍的範圍").selectOption("2000");await finish(p);assert.equal((await saved(p)).location.zones[0].radiusM,2000)
 }));
 test(d+" "+mode+" 等隱藏地點時關閉定位",()=>run(async p=>{
 await zone(p);await back(p);await p.getByLabel("跟著手機定位").tap();await back(p);assert.equal((await saved(p)).location.enabled,false);
 await p.evaluate(()=>{const w=window as any;w.opened=[];window.addEventListener("float-real-world-updated",()=>w.opened.push(w.read().location.enabled))});await finish(p);assert.ok(!(await p.evaluate(()=>(window as any).opened)).includes(true))
 }));
 test(e+" "+mode+" 首頁狀態",()=>run(async p=>assert.doesNotMatch(await p.locator(".rw-char").nth(2).innerText(),/照手機時間/)));
 test(f+" "+mode+" 語氣與關係",()=>run(async p=>{await start(p);const sent=await p.evaluate(()=>(window as any).sent);assert.match(sent,/守燈人/);assert.match(sent,/從小一起長大/)}));
 test(g+" "+mode+" 地名截斷",()=>run(async p=>{
 await where(p);const field=p.getByPlaceholder("例：花圃區").first();const long="甲".repeat(79)+"😃";await field.fill(long);await back(p);assert.ok((await saved(p)).user.virtualName.isWellFormed())
 }));
 test(h+" "+mode+" 本體列",()=>run(async p=>{await where(p);assert.doesNotMatch(await p.locator(".rw-char").filter({hasText:"小禾"}).innerText(),/臺南市/)}));
 test(i+" "+mode+" 清空授權碼仍說可以",()=>run(async p=>{await p.locator(".rw-char").nth(1).tap();await p.getByText("測試",{exact:true}).last().tap();await p.getByLabel("氣象署授權碼").fill("");assert.equal(await p.getByText("可以用",{exact:true}).count(),0)}));
 test(j+" "+mode+" 背景補齊城市後改別處",()=>run(async p=>{
 await where(p);await p.evaluate(()=>{const w=window as any,s=w.read();s.location.zones[0].city="高雄市";w.write(s)});
 await p.getByPlaceholder("例：花圃區").first().fill("月港");await back(p);assert.equal((await saved(p)).location.zones[0].city,"高雄市")
 }));
 test(k+" "+mode+" 等定位時繼續打字",()=>run(async p=>{
 await zone(p);const field=p.getByPlaceholder("名字，例：家、公司");await field.fill("新草稿");await finish(p);assert.equal(await field.inputValue(),"新草稿")
 }));
 test("對照 "+mode+" 連按、切換、捲到底、失敗留稿",()=>run(async p=>{
 await start(p);await p.getByText("他正在寫…").evaluate((el:any)=>el.click());assert.equal(await p.evaluate(()=>(window as any).hits),1);
 await p.evaluate(()=>(window as any).reply({error:"斷線"}));await p.getByText(/沒寫成功/).waitFor();assert.equal(await p.locator("textarea").inputValue(),"初稿");
 const bottom=await p.locator(".rw-body").evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop});assert.ok(bottom>0);await p.getByText("一起去散步？").waitFor();
 await back(p);await tap(p,"角色會知道什麼");await tap(p,"只有選的");await p.locator("input[type=checkbox]").last().tap();await back(p);assert.deepEqual((await saved(p)).location.visibleTo,["b"])
 }));
}
