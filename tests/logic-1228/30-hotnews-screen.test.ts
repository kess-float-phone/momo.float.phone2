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

const css=src("styles/hot-news.css");
const js=String.raw`
window.__name=f=>f;
const W=window,store=new Map();
M["./kv-db"]={registerKvMigration(){},kvGet:k=>store.get(k),kvSet:(k,v)=>store.set(k,v)};
M["lucide-react"]=new Proxy({},{get:()=>({size})=>M.react.createElement("svg",{width:size,height:size})});
W.calls=0;W.read=0;W.item=i=>({title:"生活"+i,description:"詳細內容"+i,link:"https://test.invalid/"+i,pubDate:new Date().toISOString(),multiSource:i%2===0,sourceName:"日報"});
W.make=n=>({updatedAt:new Date().toISOString(),items:Array.from({length:n},(_,i)=>W.item(i))});
W.posts=W.make(20);
W.fetch=async()=>{W.calls++;if(W.fail)throw Error("中斷");return Response.json(W.posts)};
document.addEventListener("click",e=>{if(e.target.closest("a"))e.preventDefault()});
`+bundle("./hot-news-text","lib/hot-news-text.ts")+'M["@/lib/hot-news-text"]=M["./hot-news-text"];'+bundle("@/lib/hot-news","lib/hot-news.ts")+bundle("@/lib/cross-app-timeline","lib/cross-app-timeline.ts")+bundle("@/components/ui/page-shell","components/ui/page-shell.tsx")+bundle("@/components/ui/art-backdrop","components/ui/art-backdrop.tsx")+bundle("app","components/hotnews/hot-news-app.tsx")+String.raw`
W.events=()=>M["@/lib/cross-app-timeline"].loadCrossAppItems("c",{enabled:{hotnews:true},userName:"小滿"});
W.root=M.client.createRoot(document.querySelector("#root"));W.draw=()=>W.root.render(M.react.createElement(M.app.HotNewsApp,{onClose:()=>W.root.render(null)}));W.draw();
`;
const bottom=(p:Page)=>p.locator(".hotnews-body").evaluate(el=>el.scrollTop=el.scrollHeight);
const refresh=(p:Page)=>p.locator(".hotnews-icon-btn").tap();
const visible=(p:Page,s:string)=>p.locator(s).evaluate(el=>{const box=el.getBoundingClientRect(),pane=document.querySelector(".hotnews-body")!.getBoundingClientRect();return box.bottom>pane.top&&box.top<pane.bottom});
for(const [power,fail,changed,broken,single] of [[false,"NW53","NW55","NW57","NW59"],[true,"NW54","NW56","NW58","NW60"]] as const){
 const mode=power?"省電":"正常";
 const run=(fn:(p:Page)=>Promise<void>)=>screen(power,async p=>{await p.waitForSelector(".hotnews-count");await fn(p)},js,css);
 test(fail+" "+mode+" 底部刷新失敗",()=>run(async p=>{await bottom(p);await p.evaluate(()=>(window as any).fail=true);await refresh(p);await p.waitForSelector(".hotnews-error-note");assert.ok(await visible(p,".hotnews-error-note"))}));
 test(changed+" "+mode+" 底部更新成功",()=>run(async p=>{await bottom(p);await p.evaluate(()=>{(window as any).posts.items[0].title="新頭條"});await refresh(p);await p.getByText("新頭條").waitFor();assert.ok(await visible(p,".hotnews-headline"))}));
 test(broken+" "+mode+" 失效連結被記入",()=>run(async p=>{await p.evaluate(()=>{const w=window as any;w.posts.items[0].link="https://#";w.posts.items[0].title="壞連結"});await refresh(p);await p.getByText("壞連結").tap();assert.deepEqual(await p.evaluate(()=>(window as any).events()),[])}));
 test(single+" "+mode+" 一則時更新時間",()=>run(async p=>{await p.evaluate(()=>{const w=window as any;w.posts=w.make(1)});await refresh(p);await p.waitForSelector(".hotnews-count",{state:"detached"});assert.equal(await p.locator(".hotnews-updated").count(),1)}));
 test("對照 "+mode+" 分類、到底、展開、不算已讀、點兩次",()=>run(async p=>{
  await p.getByText("熱門",{exact:true}).tap();assert.equal(await p.locator(".hotnews-item").count(),9);await p.getByText("生活",{exact:true}).tap();assert.equal(await p.locator(".hotnews-item").count(),19);
  await p.locator(".hotnews-details").last().tap();await p.getByText("詳細內容19").waitFor();assert.deepEqual(await p.evaluate(()=>(window as any).events()),[]);await p.locator(".hotnews-details").last().tap();await p.getByText("詳細內容19").waitFor({state:"hidden"});
  await p.locator(".hotnews-link").last().tap();await p.locator(".hotnews-link").last().tap();assert.equal(await p.evaluate(()=>(window as any).events().length),1)
 }));
 test("對照 "+mode+" 0 則重試與長標題",()=>run(async p=>{
  await p.evaluate(()=>{const w=window as any;w.posts=w.make(0)});await refresh(p);await p.waitForSelector(".hotnews-retry");
  await p.evaluate(()=>{const w=window as any;w.posts=w.make(1);w.posts.items[0].title="長文😀".repeat(100);document.querySelector<HTMLElement>("#root")!.style.setProperty("--app-text-scale","1.4")});
  await p.locator(".hotnews-retry").tap();await p.waitForSelector(".hotnews-headline");assert.equal(await p.locator(".hotnews-headline").textContent(),"長文😀".repeat(100));await bottom(p);assert.ok(await visible(p,".hotnews-more"))
 }));
}
