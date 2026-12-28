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
 page.setDefaultTimeout(2000);
 await page.route("**/*",r=>r.abort());
 await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}.phone-shell{position:absolute;inset:0;overflow:hidden;--home-bar:20px;--float-art-serif-regular:serif;--float-art-serif:serif}</style><div id="root" class="phone-shell" '+(power?'data-power-save="" data-ui-motion="off"':'data-ui-motion="on"')+'></div>');
 await page.addStyleTag({content:src("styles/components.css")+extra+"\n"+src("styles/power-save.css")+"\n"+src("styles/power-save-surfaces.css")});
 await page.evaluate(shell+libs+js);
 await page.waitForSelector("#root > div");
 await body(page);
 }finally{await page.close()}
}

const css=src("styles/app-market.css");
const base=String.raw`
const app=(id,name)=>({id,name,version:"1",manifest:{id,name,resources:{worldBooks:["books/sea.json"]},extensions:{events:[{event:"app.launched"}]}},assets:{"books/sea.json":{path:"books/sea.json",dataUrl:"data:application/json,[]"}},permissions:["app.data.read","app.data.write","notifications.write","geo.read","geo.watch","ai.generateImage"]});
const a=app("a","星海"),b=app("b","月光");
let list=[a,b],market=[{...a,id:"ma",appId:"a",authorName:"作者",version:"2",installCount:3,reviewStatus:"pending",updatedAt:"2024-02-29T00:00:00Z"}],rows={};
window.__name=f=>f;
window.notices=[];window.count=0;
window.forget=()=>{list=[b];window.dispatchEvent(new Event("change-apps"))};
M["@/lib/custom-app-storage"]={CUSTOM_APPS_UPDATED_EVENT:"change-apps",saveInstalledCustomApps:v=>list=v,loadInstalledCustomApps:()=>list,readCustomAppCollection:(_,k)=>rows[k]??[],writeCustomAppCollection:(_,k,v)=>rows[k]=v,getCustomAppIconStyle:()=>"cover",uninstallCustomAppAsync:async()=>{window.count++;await new Promise(r=>window.done=r)}};
M["@/lib/custom-app-registration"]={removeCustomAppRegistrationsAsync:async()=>({}),formatCustomAppRegistrationRemovalSummary:()=>""};
M["@/lib/custom-app-market-client"]={fetchCustomAppMarketItems:async()=>[{...market[0],reviewStatus:"approved",appId:"z",id:"mz",name:"雨天"}],fetchMyCustomAppMarketItems:async()=>market};
M["@/lib/moderation-client"]={submitContentReport:async r=>window.report=r};
M["@/lib/custom-app-market-update"]={isCustomAppMarketItemNewerThanInstalled:()=>false,updateInstalledCustomAppFromMarket:async v=>{window.count++;await new Promise(r=>window.finish=r);return {installed:{...v,version:"2"},previousVersion:"1"}}};
M["@/lib/custom-app-host-api"]={incrementCustomAppBadge:(_,n)=>n};
M["@/lib/pwa-display-mode"]={getPwaHostedSafeArea:()=>({}),PWA_DISPLAY_MODE_CHANGED_EVENT:"pwa"};
Object.defineProperty(navigator,"geolocation",{value:{getCurrentPosition:(ok,err,opt)=>ok({coords:{accuracy:opt.maximumAge}}),watchPosition:(ok,err,opt)=>{window.age=opt.maximumAge;return 7}}});
const root=M.client.createRoot(document.querySelector("#root")), show=(component,extra={})=>root.render(M.react.createElement(component,{onClose:()=>window.closedQA=true,onNotice:x=>window.notices.push(x),...extra}));
`+bundle("@/lib/market-sync","lib/market-sync.ts")+bundle("@/lib/custom-app-ownership","lib/custom-app-ownership.ts")+bundle("@/components/app-market/custom-app-failure","components/app-market/custom-app-failure.tsx")+bundle("runner","components/app-market/custom-app-runner.tsx")+bundle("market","components/app-market/app-market-app.tsx");
const ui=(p:boolean,body:(page:Page)=>Promise<void>)=>screen(p,body,base+'show(M.market.AppMarketApp)',css);
const runner=(p:boolean,body:(page:Page,frame:any)=>Promise<void>,html="<p>你好</p>")=>screen(p,async page=>{
 const frame=await (await page.waitForSelector("iframe")).contentFrame();
 await frame!.waitForFunction(()=>!!(window as any).AiPhone);
 await body(page,frame);
},base+"a.entryHtml="+JSON.stringify(html)+";show(M.runner.CustomAppRunner,{app:a})",css);
const check=(ids:string,title:string,body:(power:boolean)=>Promise<any>)=>ids.split(" ").forEach((id,i)=>test(id+" "+(i?"省電":"正常")+" "+title,()=>body(!!i)));
check("MK101 MK102","更新甲後離開切到乙",power=>ui(power,async p=>{
 await p.getByRole("tab",{name:"已安裝"}).tap();await p.getByLabel("管理星海").tap();
 await p.getByRole("dialog").getByText("更新",{exact:true}).tap();
 await p.getByLabel("關閉").tap();await p.getByLabel("管理月光").tap();
 await p.evaluate("finish()");await p.waitForFunction("notices.length>0");await p.waitForTimeout(60);
 assert.match(await p.getByRole("dialog").innerText(),/月光/);
}));
check("MK103 MK104","刪掉正在看的應用",power=>ui(power,async p=>{
 await p.getByRole("tab",{name:"已安裝"}).tap();await p.getByLabel("管理星海").tap();
 await p.evaluate("forget()");await p.getByText("已安裝 1 個",{exact:true}).waitFor();
 assert.equal(await p.getByRole("dialog").count(),0);
}));
check("MK105 MK106","等待審核中的本機副本",power=>ui(power,async p=>{
 await p.getByRole("tab",{name:"創作"}).tap();await p.getByText("本機測試",{exact:true}).waitFor();
 assert.doesNotMatch(await p.locator("main").innerText(),/已上架/);
}));
check("MK107 MK108","宣告了自訂位置的世界書",power=>ui(power,async p=>{
 await p.getByRole("tab",{name:"已安裝"}).tap();await p.getByLabel("管理星海").tap();
 assert.equal(await p.getByText("世界書",{exact:true}).getAttribute("data-active"),"true");
}));
check("MK109 MK110","舉報第 200 字為表情",power=>ui(power,async p=>{
 await p.getByText("取得",{exact:true}).tap();await p.getByText("舉報",{exact:true}).tap();
 const reason="字".repeat(199)+"🙂";await p.locator("textarea").fill(reason);
 await p.getByText("提交舉報").tap();await p.waitForFunction("!!window.report");assert.equal(await p.evaluate("report.reason"),reason);
}));
check("對照 對照","搜尋、單檔上傳、面板滑動與返回",power=>ui(power,async p=>{
 await p.getByLabel("搜尋 APP").fill("  下雪  ");await p.getByText("暫時沒有找到匹配的應用").waitFor();
 await p.getByLabel("搜尋 APP").fill("  作者  ");await p.getByText("雨天").waitFor();
 await p.getByRole("tab",{name:"創作"}).tap();await p.getByText("單檔案逐項上傳").tap();
 const el=p.locator(".app-market-sheet-body");await el.hover();await p.mouse.wheel(0,600);await p.waitForTimeout(160);
 assert.ok(await el.evaluate(e=>e.scrollTop>0||e.scrollHeight<=e.clientHeight));
 await p.getByText("取消",{exact:true}).tap();await p.getByLabel("返回桌面").tap();assert.ok(await p.evaluate("window.closedQA"));
}));

check("MK111 MK112","重複點解除安裝",power=>runner(power,async p=>{
 await p.getByLabel("應用選單").tap();await p.getByText("解除安裝",{exact:true}).tap();
 const btn=p.getByText("解除安裝並刪除資料");await btn.tap();await btn.evaluate((e:any)=>e.click());
 await p.waitForTimeout(50);assert.equal(await p.evaluate("count"),1);
}));
check("MK113 MK114","深色首屏回報",power=>runner(power,async(p,f)=>{
 await f.waitForFunction("getComputedStyle(document.body).backgroundColor==='rgb(12, 34, 56)'");await p.waitForTimeout(500);
 assert.equal(await p.locator("iframe").getAttribute("data-top-color-reported"),"true");
},"<style>html,body{margin:0;background:rgb(12,34,56)}</style><p>夜晚</p>"));
check("MK115 MK116","白畫面只有空白字元",power=>runner(power,async(p,f)=>{
 await f.evaluate("document.querySelector('div').textContent='  '");
 await p.waitForTimeout(8100);assert.ok(await p.getByRole("alert").isVisible());
},"<div> </div>"));
check("MK117 MK118","只有 body 純文字",power=>runner(power,async(p,f)=>{
 assert.equal((await f.locator("body").innerText()).trim(),"有內容");await p.waitForTimeout(8100);
 assert.equal(await p.getByRole("alert").count(),0);
},"有內容"));
check("MK119 MK120","診斷未寫入剪貼簿",power=>screen(power,async p=>{
 await p.getByText("複製診斷資訊").tap();await p.waitForTimeout(100);
 assert.ok(await p.evaluate("window.fallback===true"));
},base+'Object.defineProperty(navigator,"clipboard",{value:undefined});document.execCommand=()=>false;window.prompt=()=>window.fallback=true;show(M["@/components/app-market/custom-app-failure"].CustomAppFailurePanel,{detail:{source:"app",appName:"天氣",appVersion:"1",errors:[]}})',css));
for(const [id,title,expr,expect] of [
 ["MK121","中文資料表互相污染","await AiPhone.db.create('日記',{title:'小巷'});return (await AiPhone.db.list('訂單')).length",0],
 ["MK122","同編號重複建立","for(const title of ['甲','乙'])await AiPhone.db.create('orders',{id:'a',title});return (await AiPhone.db.list('orders')).length",1],
 ["MK123","紅點增量零","return await AiPhone.notifications.incrementBadge(0)",0],
 ["MK124","即時位置最大快取為 0","return (await AiPhone.geo.get({maximumAgeMs:0})).accuracy",0],
 ["MK125","SDK 能力列表","return (await AiPhone.app.getCapabilities()).sdk.ai.includes('generateImage')",true],
 ["MK126","啟動兩個訂閱者","let n=0;AiPhone.on('app.launched',()=>n++);AiPhone.on('app.launched',()=>n++);await new Promise(r=>setTimeout(r,300));return n",2],
 ["對照","刪除後重新讀取","const row=await AiPhone.db.create('draft',{text:'🙂'});await AiPhone.db.delete('draft',row.id);return await AiPhone.db.get('draft',row.id)",null]
] as const)test(id+" "+title,()=>runner(false,async(p,f)=>assert.equal(await f.evaluate("(async()=>{"+expr+"})()"),expect)));
test("MK127 持續定位最大快取為 0",()=>runner(false,async(p,f)=>{
 await f.evaluate("AiPhone.geo.watch({maximumAgeMs:0})");assert.equal(await p.evaluate("age"),0);
}));
