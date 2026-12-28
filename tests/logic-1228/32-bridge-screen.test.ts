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
 page.setDefaultTimeout(3200);
 await page.route("**/*",r=>r.abort());
 await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}.phone-shell{position:absolute;inset:0;overflow:hidden;--home-bar:20px;--float-art-serif-regular:serif;--float-art-serif:serif}</style><div id="root" class="phone-shell" '+(power?'data-power-save="" data-ui-motion="off"':'data-ui-motion="on"')+'></div>');
 await page.addStyleTag({content:src("styles/components.css")+extra+"\n"+src("styles/power-save.css")+"\n"+src("styles/power-save-surfaces.css")});
 await page.evaluate(shell+libs+js);
 await page.waitForSelector("#root > div");
 await body(page);
 }finally{await page.close()}
}

const css=src("styles/reality-bridge.css");
const js=String.raw`
window.__name=f=>f;
const W=window,R=M.react,db=new Map();
M["../kv-db"]={kvGet:k=>db.get(k),kvSet:(k,v)=>db.set(k,v),registerKvMigration(){}};
M["../account-client"]={loadActiveAccountId:()=>"test"};
M["../cloud-backup/config"]=M["@/lib/cloud-backup/config"]={loadCloudBackupConfig:()=>({url:"https://example.invalid",key:"test-only"}),isCloudBackupConfigured:()=>true,normalizeBackupUrl:x=>x};
M["@/lib/character-storage"]={loadCharacters:()=>[{id:"a",name:"小禾"},{id:"b",name:"小雨"}]};
M["@/lib/character-view"]={orderCharacters:x=>x};
M["@/lib/personal-push-cloud"]={isPersonalPushCloudActive:()=>true,isPersonalScreenChatCloudReady:()=>true,personalPushFetch:async()=>Response.json({ok:true})};
M["@/lib/push-client"]={isShellEnvironment:()=>true};
M["@/components/reality-bridge-scheduler"]={pollRealityBridgeNow:async()=>0,REALITY_BRIDGE_FEED_UPDATED_EVENT:"changed"};
W.reads=0;
M["@/lib/shortcut-command-client"]={loadRecentShortcutCommands:async()=>[{id:"c",actionName:"次數"+ ++W.reads,createdAt:new Date().toISOString(),status:"pending"}],createShortcutCommand:async()=>new Promise(r=>W.send=()=>r({delivered:true,line:"personal"}))};
W.fetch=async()=>Response.json({ok:true,providerConfigured:true,recipient:"test@example.invalid",verified:true});
`+bundle("./types","lib/reality-bridge/types.ts")+bundle("@/lib/shortcut-email","lib/shortcut-email.ts")+bundle("@/lib/reality-bridge/text","lib/reality-bridge/text.ts")+bundle("@/lib/reality-bridge/storage","lib/reality-bridge/storage.ts")+String.raw`
const S=M["@/lib/reality-bridge/storage"];W.S=S;
S.readBridgeStateSnapshot=async(c,key)=>new Promise(r=>W.finish=()=>r({text:"第一個資料"+key}));
const stamp=new Date().toISOString();
S.saveBridgeDataItems(Array.from({length:30},(_,i)=>({id:"d"+i,key:"data"+i,name:"資料"+i,description:"測試",createdAt:stamp})));
S.saveBridgeRules(Array.from({length:100},(_,i)=>({id:"r"+i,name:"規則"+i,matchType:"t",enabled:true,actions:{},process:{mode:"raw"},createdAt:stamp})));
S.saveBridgeShortcutActions(Array.from({length:30},(_,i)=>({id:"s"+i,name:"捷徑"+i,shortcutName:"捷徑"+i,description:"測試",createdAt:stamp,deliveryMode:i===2?"email":"push",enabled:true,parameterSchema:'{"type":"object","properties":{"minutes":{"type":"integer","maximum":10}}}'})));
S.saveScreenChatSettings({enabled:true,characterId:"a"});
`+bundle("app","components/reality-bridge-app.tsx")+String.raw`
W.notes=[];W.root=M.client.createRoot(document.querySelector("#root"));W.root.render(R.createElement(M.app.RealityBridgeApp,{onClose(){},onNotice:t=>W.notes.push(t)}));
`;
const tap=(p:Page,k:string)=>p.getByText(k,{exact:true}).first().tap();
const label=(p:Page,k:string)=>p.getByLabel(k,{exact:true}).tap();
const step=(p:Page,n:number)=>p.locator(".rb-wiz-dot").nth(n-1).tap();
const next=(p:Page)=>label(p,"下一步");
const leave=(p:Page)=>p.locator(".rb-modal-mask").first().evaluate((e:any)=>e.click());
const last=(p:Page)=>p.evaluate(()=>(window as any).notes.at(-1));
for(const [power,a,b,c,d,e,f,g,h,i,j,k,l] of [[false,"RB65","RB67","RB69","RB71","RB73","RB75","RB77","RB79","RB81","RB83","RB85","RB87"],[true,"RB66","RB68","RB70","RB72","RB74","RB76","RB78","RB80","RB82","RB84","RB86","RB88"]] as const){
 const run=(fn:(p:Page)=>Promise<void>)=>screen(power,fn,js,css);
 const mode=power?"省電":"正常";
 test(a+" "+mode+" 重整最近捷徑",()=>run(async p=>{await label(p,"接收歷史");await tap(p,"最近捷徑");await p.getByText("次數1").waitFor();await label(p,"重新整理");assert.equal(await p.evaluate(()=>(window as any).reads),2)}));
 test(b+" "+mode+" 資料第31筆",()=>run(async p=>{
 await tap(p,"主動查詢");await label(p,"新建資料項");await next(p);await p.getByPlaceholder("例如：檢視健康資料").fill("今天");await p.getByPlaceholder("例如：health").fill("today");await next(p);await next(p);await label(p,"儲存資料項");
 assert.ok((await last(p))!=="資料項已儲存"||await p.evaluate(()=>(window as any).S.loadBridgeDataItems().some((x:any)=>x.name==="今天")))
 }));
 test(c+" "+mode+" 聯動第101筆",()=>run(async p=>{
 await label(p,"新建聯動");await next(p);await next(p);await p.locator("input[maxlength='60']").fill("  新指令  ");await next(p);await next(p);await next(p);await label(p,"儲存聯動");assert.ok(await p.evaluate(()=>(window as any).S.loadBridgeRules().some((x:any)=>x.id==="r99")))
 }));
 test(d+" "+mode+" 速聊改人點遮罩",()=>run(async p=>{
 await tap(p,"螢幕速聊");await p.locator(".rb-rcard").tap();await step(p,2);await p.locator(".rb-editor select").selectOption("b");await leave(p);assert.equal(await p.getByRole("dialog").count(),1)
 }));
 test(e+" "+mode+" 快照晚回來",()=>run(async p=>{
 await tap(p,"主動查詢");await tap(p,"資料0");await step(p,4);await tap(p,"已上傳過資料？讀取看看");await leave(p);await tap(p,"資料1");await step(p,4);
 await p.evaluate(()=>(window as any).finish());await p.waitForTimeout(60);assert.doesNotMatch(await p.locator(".rb-editor").innerText(),/第一個資料data0/)
 }));
 test(f+" "+mode+" 測試訊息晚回來",()=>run(async p=>{
 await tap(p,"快捷動作");await tap(p,"捷徑0");await step(p,6);await tap(p,"傳送測試通知");await leave(p);await tap(p,"捷徑1");await step(p,6);await p.evaluate(()=>(window as any).send());await p.waitForTimeout(60);assert.doesNotMatch(await p.locator(".rb-editor").innerText(),/已傳送/)
 }));
 test(g+" "+mode+" 編輯說明丟失條件",()=>run(async p=>{
 await tap(p,"快捷動作");await tap(p,"捷徑0");await step(p,4);await p.locator(".rb-param-desc").fill("分鐘");await step(p,6);await label(p,"儲存快捷動作");
 const obj=JSON.parse(await p.evaluate(()=>(window as any).S.loadBridgeShortcutActions()[0].parameterSchema));assert.deepEqual([obj.properties.minutes.type,obj.properties.minutes.maximum,obj.required],["integer",10,undefined])
 }));
 test(h+" "+mode+" 解綁狀態",()=>run(async p=>{
 await tap(p,"快捷動作");await tap(p,"捷徑2");await step(p,3);await tap(p,"解綁郵箱");await p.getByLabel("接收郵箱").waitFor();
 assert.equal(await p.evaluate(()=>(window as any).S.loadShortcutEmailReady()),false)
 }));
 test(i+" "+mode+" 資料項可和動作重名",()=>run(async p=>{
 await tap(p,"主動查詢");await tap(p,"資料0");await step(p,2);await p.getByPlaceholder("例如：檢視健康資料").fill("捷徑0");await step(p,4);await label(p,"儲存資料項");assert.notEqual(await last(p),"資料項已儲存")
 }));
 test(j+" "+mode+" 空加工允許保存",()=>run(async p=>{
 await tap(p,"規則0");await step(p,4);await tap(p,"AI 先處理");await step(p,5);await p.locator(".rb-action input").first().check();await step(p,6);await label(p,"儲存聯動");assert.notEqual(await last(p),"聯動已儲存")
 }));
 test(k+" "+mode+" 雙參數同名",()=>run(async p=>{
 await tap(p,"快捷動作");await tap(p,"捷徑0");await step(p,4);await tap(p,"＋ 新增參數");await p.locator(".rb-param-key").last().fill("minutes");await step(p,6);await label(p,"儲存快捷動作");assert.notEqual(await last(p),"快捷動作已加入現實橋工具箱")
 }));
 test(l+" "+mode+" 改訊號沒改摘要名稱",()=>run(async p=>{
 await tap(p,"規則0");await step(p,3);await p.locator("input[maxlength='60']").fill("新訊號");await step(p,6);await label(p,"儲存聯動");assert.match(await p.locator(".rb-rcard").first().innerText(),/新訊號/)
 }));
 test("對照 "+mode+" 捲到最後、切換開關、保護未存變更",()=>run(async p=>{
 await tap(p,"規則99");await step(p,3);await p.locator("input[maxlength='60']").fill("新訊號");await leave(p);await tap(p,"取消");assert.equal(await p.locator("input[maxlength='60']").inputValue(),"新訊號");await leave(p);await tap(p,"不存，離開");
 await p.getByLabel("啟用聯動").last().tap();assert.equal(await p.evaluate(()=>(window as any).S.loadBridgeRules().at(-1).enabled),false)
 }));
}
