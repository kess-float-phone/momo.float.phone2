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

const b=(name:string)=>bundle("@/components/resource-hub/"+name,"components/resource-hub/"+name+".tsx");
const source=String.raw`
window.__name=f=>f;window.events=[];window.submits=[];
const data=new Map(),set=(k,v)=>data.set(k,v),store={hydrateKvDb:async()=>{},kvGet:k=>k.includes("notice")||k.includes("backup")?"1":data.get(k),kvSet:set,registerKvMigration(){}};
M["@/lib/kv-db"]=M["./kv-db"]=store;
const index={folders:[{name:"日常",count:1}],entries:[{folder:"日常",name:"星海",description:"[粗]甲花乙[/粗]",path:"甲",files:Array.from({length:8},(_,i)=>"甲/第"+i+".json"),images:[],author:"舊名",updatedAt:"2024-02-29T17:00:00Z"}]};
let next=index,cfg={githubToken:"",endpoint:"https://invalid.example"};
window.change=x=>next=x;
M["@/lib/resource-hub-client"]={fetchShareIndex:async()=>next,purgeShareIndexCache(){},loadResourceHubSource:()=>({owner:"qa",repo:"r",branch:"main"}),saveResourceHubSource(){},downloadResourceHubFile:async(_,p)=>events.push(p)};
M["@/lib/resource-hub-identity"]={ensureIdentityKey:async()=>"fake",sha256Hex:async()=>"me"};
M["@/lib/resource-hub-upload"]={loadUploadConfig:()=>cfg,saveUploadConfig:c=>cfg=c,loadMyUploads:()=>[{path:"甲",name:"星海"}],editResource:async(s,r,p)=>events.push(p),fileToUploadEntry:async f=>({name:f.name}),uploadResource:async(s,p)=>{submits.push(p);return {merged:false}}};
M["@/lib/resource-hub-flowers"]={fetchFlowerCounts:async()=>({}),hasSentFlowerToday:()=>false,sendFlower:async()=>false};
`+bundle("@/lib/use-return-scroll","lib/use-return-scroll.ts")+bundle("@/lib/resource-hub-types","lib/resource-hub-types.ts")+bundle("@/lib/resource-hub-profile","lib/resource-hub-profile.ts")+b("pixel-stickers")+'M["./pixel-stickers"]=M["@/components/resource-hub/pixel-stickers"];'+b("rich-text")+'M["./rich-text"]=M["@/components/resource-hub/rich-text"];'+b("rich-editor")+b("market-icons")+b("resource-hub-app");
const css=src("components/resource-hub/market.css")+".phone-shell{--float-sans:sans-serif;--art-body:14px;--art-title:18px;--art-small:12px}";
function pair(ids:string,title:string,body:(p:Page)=>Promise<void>,extra=""){
 ids.split(" ").forEach((id,i)=>test(id+" "+(i?"省電":"正常")+" "+title,()=>screen(!!i,async p=>{
 await p.waitForSelector(".rh-entry");await body(p);
 },source+extra+';M.client.createRoot(document.querySelector("#root")).render(M.react.createElement(M["@/components/resource-hub/resource-hub-app"].ResourceHubApp,{onClose:()=>window.left=true,onNotice:s=>events.push(s)}))',css)));
}
const tap=(p:Page,title:string)=>p.getByText(title,{exact:true}).last().tap();
const detail=async(p:Page)=>{await p.locator(".rh-entry").first().tap();await p.locator(".rh-detail2").waitFor()};
const upload=async(p:Page)=>{await tap(p,"上傳");await tap(p,"確認");await p.getByLabel("資源名稱",{exact:true}).waitFor()};
const settings=async(p:Page)=>{await p.getByLabel("資料夾與設定").tap();await tap(p,"倉庫設定")};
pair("RH01 RH02","斷線送花顯示今天已送",async p=>{
 await detail(p);await p.locator(".rh-flower-btn").tap();assert.doesNotMatch(await p.locator(".rh-toast").innerText(),/已經給它送過/);
});
pair("RH03 RH04","設定取消還有舊輸入",async p=>{
 await settings(p);await p.getByLabel("上傳服務地址").fill("https://cancel.invalid");await tap(p,"取消");await settings(p);
 assert.equal(await p.getByLabel("上傳服務地址").inputValue(),"https://invalid.example");
});
pair("RH05 RH06","清空選中的花字粗體",async p=>{
 await detail(p);await p.getByLabel("編輯").tap();const box=p.getByLabel("編輯說明");await box.getByText("甲花乙").waitFor();
 await box.evaluate(e=>{const t=e.querySelector("span")!.firstChild!;getSelection()!.setBaseAndExtent(t,1,t,2)});
 await tap(p,"清除");await tap(p,"儲存");await p.waitForFunction("events.length>0");
 assert.equal(await p.evaluate("events[0].description"),"[粗]甲[/粗]花[粗]乙[/粗]");
});
pair("RH07 RH08","刪除選取中的檔案",async p=>{
 await detail(p);await p.getByLabel("編輯").tap();await p.locator(".rh-edit-file").first().tap();await tap(p,"儲存");await p.locator(".rh-dialog").waitFor({state:"hidden"});
 await tap(p,"下載");assert.notEqual(await p.evaluate("events.at(-1)"),"甲/第0.json");
});
pair("RH09 RH10","重新整理不更新正文",async p=>{
 await detail(p);await p.evaluate("change({folders:[],entries:[]})");await p.getByLabel("資料夾與設定").tap();await tap(p,"重新整理");
 await p.getByText(/正在讀取目錄/).waitFor();await p.getByText(/正在讀取目錄/).waitFor({state:"hidden",timeout:4000});
 assert.equal(await p.locator(".rh-detail2").count(),0);
});
pair("RH11 RH12","清空投稿人",async p=>{
 await upload(p);await p.locator("select").selectOption("日常");await p.getByLabel("資源名稱",{exact:true}).fill("卡片");await p.getByLabel("投稿人（可選）").fill("");
 await tap(p,"提交");await p.waitForFunction("submits.length===1");assert.equal(await p.evaluate("submits[0].author"),"");
},'set("ai_phone_resource_hub_profile_v1",JSON.stringify({nickname:"本機暱稱"}));');
pair("RH13 RH14","上傳失敗後再開草稿",async p=>{
 await upload(p);await p.getByLabel("資源名稱",{exact:true}).fill("新卡");await p.getByLabel("投稿人（可選）").fill("筆名");
 await tap(p,"提交");await p.waitForFunction("events.length>0");await p.getByLabel("關閉").tap();await upload(p);
 assert.equal(await p.getByLabel("資源名稱",{exact:true}).innerText(),"新卡");assert.equal(await p.getByLabel("投稿人（可選）").inputValue(),"筆名");
});
pair("RH15 RH16","切換帳面暱稱後慢頭像覆寫",async p=>{
 await tap(p,"我的貨攤");await p.locator(".rh-profile-avatar input").setInputFiles({name:"a.png",mimeType:"image/png",buffer:Buffer.from("qa")});
 await p.locator(".rh-profile-nickname").tap();await p.locator(".rh-profile-nickname-input").fill("新暱稱");await p.keyboard.press("Enter");
 await p.evaluate("done('')");await p.locator(".rh-toast").waitFor();assert.match(await p.locator(".rh-profile-nickname").innerText(),/新暱稱/);
},'M["@/lib/resource-hub-profile"].fileToAvatarDataUrl=()=>new Promise(r=>window.done=r);');
pair("對照 對照","搜尋、橫向滑動選檔、下載和返回",async p=>{
 await p.getByLabel("搜尋資源").fill(" 星海 ");await detail(p);const strip=p.locator(".rh-file-strip");await strip.hover();await p.mouse.wheel(900,0);await p.waitForTimeout(200);
 assert.ok(await strip.evaluate(e=>e.scrollLeft>0));await p.locator(".rh-file-tile").last().tap();await tap(p,"下載");
 assert.equal(await p.evaluate("events[0]"),"甲/第7.json");await p.getByLabel("返回",{exact:true}).tap();assert.equal(await p.getByLabel("搜尋資源").inputValue()," 星海 ");
});
