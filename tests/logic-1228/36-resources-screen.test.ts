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
const modules=String.raw`
window.__name=f=>f;
M["./kv-db"]={registerKvMigration(){},registerDynamicPrefix(){},kvGet:k=>localStorage.getItem(k),kvSet:(k,v)=>localStorage.setItem(k,v),kvRemove:k=>localStorage.removeItem(k)};
M["./character-storage"]=M["@/lib/character-storage"]={loadCharacters:()=>JSON.parse(localStorage.getItem("people")||"[]")};
window.people=(items)=>{localStorage.setItem("people",JSON.stringify(items));dispatchEvent(new CustomEvent("characters-updated"))}
`+bundle("@/lib/character-view","lib/character-view.ts")+bundle("./idb-open","lib/idb-open.ts")+bundle("./time-order","lib/time-order.ts")+bundle("@/lib/memory-storage","lib/memory-storage.ts")+bundle("./ui/page-shell","components/ui/page-shell.tsx")+bundle("./ui/card-grid","components/ui/card-grid.tsx")+String.raw`
window.mem=M["@/lib/memory-storage"];window.cv=M["@/lib/character-view"];
window.row=(id,createdAt="2024-02-29T00:00:00Z",o={})=>({id,characterId:"a",type:"long_term",content:id,createdAt,sourceApp:"chat",updatedAt:createdAt,importance:.5,...o});
M["./memory/memory-bank-page"]={MemoryBankPage:p=>M.react.createElement("div",{id:"memory","data-id":p.selectedCharId,"data-tab":p.openTab,"data-view":p.view},p.view==="list"?M.react.createElement("button",{id:"select",onClick:()=>p.onSelectChar("a")},"選取甲"):p.view)};
M["./vn/vn-asset-page"]={VnAssetPage:()=>M.react.createElement("div",{id:"assets"},"素材")};
`+bundle("app","components/phone-resources-app.tsx")+String.raw`
window.root=M.client.createRoot(document.getElementById("root"));
window.show=(initialPage="main")=>root.render(M.react.createElement(M.app.PhoneResourcesApp,{initialPage,onClose:()=>window.closedApp=true}));
`;
const style=src("styles/components.css")+src("styles/settings.css")+src("styles/power-save.css")+src("styles/power-save-surfaces.css")+".phone-shell{height:100%;position:absolute;inset:0;overflow:hidden;--home-bar:20px;--float-heading:serif;--c-text:#454545}.flex-1{flex:1 1 0%}.relative{position:relative}*{box-sizing:border-box}body{margin:0}";
function pair(ids:string,label:string,seed:string,body:(p:Page,other:()=>Promise<Page>)=>Promise<void>){
 ids.split(" ").forEach((id,power)=>test(id+" "+(power?"省電":"正常")+" "+label,async()=>{
 const context=await browser.newContext({viewport:{width:360,height:660},timezoneId:"Asia/Taipei",hasTouch:true,isMobile:true,offline:true});
 try{
 const url="https://fixture.invalid/";
 await context.route("**/*",r=>r.request().url()===url?r.fulfill({contentType:"text/html",body:'<meta name="viewport" content="width=device-width,initial-scale=1"><div class="phone-shell" id="root" '+(power?'data-power-save="" data-ui-motion="off"':'data-ui-motion="on"')+'></div>'}):r.abort());
 const open=async()=>{const p=await context.newPage();p.setDefaultTimeout(2000);await p.goto(url);await p.addStyleTag({content:style});await p.evaluate(shell+libs+modules);return p};
 const p=await open();await p.evaluate('(async()=>{people([{id:"a",name:"小滿"}]);'+seed+';show()})()');
 await p.locator(".resource-recent").waitFor();await body(p,open);
 }finally{await context.close()}
 }));
}
const rows=".resource-recent button";
const load=async(p:Page)=>p.locator(".resource-recent button,.resource-recent p:not([role])").first().waitFor();
const back=async(p:Page)=>p.getByLabel("返回").tap();
const simple='await mem.saveMemoryEntry(row("港口"))';
pair("RS01 RS02","跨年不同時區", 'await mem.saveMemoryBatch([row("早","2025-01-01T00:01:00+08:00"),row("晚","2024-12-31T23:50:00Z")])',async p=>{
 await load(p);assert.deepEqual(await p.evaluate('mem.loadMemoryEntries("a").then(x=>x.map(e=>e.id))'),["早","晚"]);assert.equal(await p.locator(rows+" span").first().innerText(),"晚");
});
pair("RS03 RS04","閏日跨月擠出最新", 'people([{id:"a",name:"甲"},{id:"b",name:"乙"}]);await mem.saveMemoryBatch([...Array.from({length:5},(_,i)=>row("早"+i,"2024-03-01T00:00:00+08:00")),row("晚","2024-02-29T21:00:00Z",{characterId:"b"})])',async p=>{
 await load(p);assert.equal(await p.locator(rows).count(),5);assert.ok((await p.locator(rows+" span").allTextContents()).includes("晚"));
});
pair("RS05 RS06","手動改了記憶日期", 'await mem.saveMemoryEntry(row("燈塔",undefined,{metadata:{timeSpan:"2025-06-01 ~ 2025-06-01"}}))',async p=>{
 await load(p);assert.match(await p.locator(rows+" time").innerText(),/2025.*6.*1/);
});
pair("RS07 RS08","開著時另一頁刪掉記憶",simple,async(p,open)=>{
 await load(p);const q=await open();await q.evaluate('mem.deleteMemoryEntry("港口")');await p.bringToFront();assert.deepEqual(await p.evaluate('mem.loadMemoryEntries("a")'),[]);await p.waitForTimeout(250);
 assert.equal(await p.locator(rows).count(),0);
});
pair("RS09 RS10","角色已刪仍能點進去",simple,async(p,open)=>{
 await load(p);const q=await open();await q.evaluate("people([])");await p.bringToFront();await p.waitForTimeout(250);if(await p.locator(rows).count())await p.locator(rows).tap();
 assert.equal(await p.locator('#memory[data-id="a"]').count(),0);
});
pair("RS11 RS12","隱藏後仍顯示",simple,async(p,open)=>{
 await load(p);const q=await open();await q.evaluate('cv.setHiddenIn("resources","a",true)');await p.bringToFront();assert.equal(await p.evaluate('cv.isHiddenIn("resources","a")'),true);await p.waitForTimeout(250);
 assert.equal(await p.locator(rows).count(),0);
});
pair("RS13 RS14","角色改名",simple,async p=>{
 await load(p);await p.evaluate('people([{id:"a",name:"小海"}])');await p.waitForTimeout(200);assert.equal(await p.locator(rows+" strong").innerText(),"小海");
});
pair("RS15 RS16","慢讀途中切隱藏",simple+';const read=mem.loadMemoryEntries;mem.loadMemoryEntries=async(...args)=>{const data=await read(...args);return new Promise(r=>window.finish=()=>r(data))}',async p=>{
 await p.waitForFunction("window.finish!==undefined");await p.evaluate('cv.setHiddenIn("resources","a",true);finish()');await load(p);assert.equal(await p.locator(rows).count(),0);
});
pair("RS17 RS18","長英文名把日期推到螢幕外",simple+';people([{id:"a",name:"W".repeat(80)}])',async p=>{
 await load(p);const rect=await p.locator(rows+" time").boundingBox();assert.ok(rect!.x+rect!.width<=360,JSON.stringify(rect));
});
pair("RS19 RS20","單一角色讀取失敗",simple+';people([{id:"a",name:"甲"},{id:"b",name:"乙"}]);const read=mem.loadMemoryEntries;mem.loadMemoryEntries=(id,o)=>id==="b"?Promise.reject(Error("offline")):read(id,o)',async p=>{
 await load(p);assert.equal(await p.locator(rows).count(),1);
});
pair("RS21 RS22","返回角色選單後開設定",simple,async p=>{
 await load(p);await p.getByText("記憶庫",{exact:true}).tap();await p.locator("#select").tap();await back(p);await p.getByLabel("更多").tap();
 assert.equal(await p.locator("#memory").getAttribute("data-id"),"");
});
pair("RS23 RS24","讀取期間新記憶取代舊文",simple+';const read=mem.loadMemoryEntries;mem.loadMemoryEntries=async(...args)=>{const data=await read(...args);return new Promise(r=>window.finish=()=>r(data))}',async(p,open)=>{
 await p.waitForFunction("window.finish!==undefined");const q=await open();await q.evaluate('mem.saveMemoryEntry(row("港口",undefined,{content:"約定已取消"}))');await p.bringToFront();await p.evaluate("finish()");await load(p);
 assert.equal(await p.locator(rows+" span").innerText(),"約定已取消");
});
pair("對照 對照","空庫、認知、空白及漫卷往返",'await mem.saveMemoryBatch([row("   "),row("不列",undefined,{type:"cognition"})])',async p=>{
 await load(p);assert.match(await p.locator(".resource-recent").innerText(),/還沒有記憶/);await p.getByText("漫卷資源",{exact:true}).tap();await p.locator("#assets").waitFor();await back(p);await load(p);
});
pair("對照 對照","同名、核心入口、返回與已隱藏", 'people([{id:"a",name:"小滿"},{id:"b",name:"小滿"}]);cv.setHiddenIn("resources","a",true);await mem.saveMemoryBatch([row("隱藏"),row("0 -1.5 １,０００ 😀\\n文字",undefined,{characterId:"b",type:"core"})])',async p=>{
 await load(p);assert.equal(await p.locator(rows).count(),1);await p.locator(rows).tap();await p.locator('#memory[data-id="b"][data-tab="core"]').waitFor();await back(p);await load(p);
});
pair("對照 對照","同分 101 筆、五筆上限與捲動", 'await mem.saveMemoryBatch(Array.from({length:101},(_,i)=>row("a".repeat(100)+i)))',async p=>{
 await load(p);assert.equal(await p.locator(rows).count(),5);assert.equal(await p.evaluate('mem.loadMemoryEntries("a").then(x=>x.length)'),101);
 await p.locator(rows).last().scrollIntoViewIfNeeded();await p.locator(rows).last().tap();await p.locator('#memory[data-tab="long"]').waitFor();await back(p);await load(p);
});
