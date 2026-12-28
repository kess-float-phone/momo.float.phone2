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
 page.setDefaultTimeout(4500);
 await page.route("**/*",r=>r.abort());
 await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}.phone-shell{position:absolute;inset:0;overflow:hidden;--home-bar:20px;--float-art-serif-regular:serif;--float-art-serif:serif}</style><div id="root" class="phone-shell" '+(power?'data-power-save="" data-ui-motion="off"':'data-ui-motion="on"')+'></div>');
 await page.addStyleTag({content:src("styles/components.css")+extra+"\n"+src("styles/power-save.css")+"\n"+src("styles/power-save-surfaces.css")});
 await page.evaluate(shell+libs+js);
 await page.waitForSelector("#root > div");
 await body(page);
 }finally{await page.close()}
}
const program=Object.entries({"@/lib/cocreate-keep":"lib/cocreate-keep.ts","@/lib/cocreate-storage":"lib/cocreate-storage.ts","@/lib/cocreate-types":"lib/cocreate-types.ts","@/lib/steady-tap":"lib/steady-tap.ts","@/lib/use-page-draft":"lib/use-page-draft.ts","@/lib/cocreate-tools":"lib/cocreate-tools.ts","app":"components/cocreate/cocreate-app.tsx"}).map(([k,p])=>bundle(k,p)).join("");
const setup=`
const kv=new Map(),people=[{id:"a",name:"甲"},{id:"b",name:"乙"}];
M["./kv-db"]={registerKvMigration(){},kvGet:k=>kv.get(k),kvSet:(k,v)=>kv.set(k,v)};
M["@/lib/character-storage"]={loadCharacters:()=>people};
M["@/lib/character-view"]={isHiddenIn:()=>false,visibleCharacters:()=>people};
M["@/components/ui/use-character-view"]={useVisibleCharacters:()=>people};
M["@/lib/settings-storage"]={resolveUserIdentity:()=>({name:"小滿"})};
M["@/lib/memory-summarizer"]={maybeRunSummarization:async()=>{}};
M["react-markdown"]={default:({children})=>children};
window.calls=[];window.events=[];window.summaries=[];window.archives=[];
M["@/lib/cocreate-memory"]={recordCoCreateProjectionEvent:q=>events.push(q),deleteCoCreateProjectionEntriesBySession:()=>0,unlinkCoCreateLongTermMemoriesBySession:async()=>0};
M["@/lib/cocreate-engine"]={CoCreateCutError:Error,
 generateCoCreateChapterAutoArchive:(v,c)=>new Promise(resolve=>{archives.push(c);window.archive=()=>resolve({summary:"舊摘要",archiveNote:"舊評語"})}),
 generateCoCreateSessionMemory:v=>new Promise(resolve=>{summaries.push(v);window.summary=()=>resolve({memory:"甲書的結局",messageCount:v.messages.length})}),
 generateCoCreateReply:(v,mode,cb,opt)=>new Promise((resolve,reject)=>{calls.push({v,mode});window.cb=cb;window.fail=(why="斷線")=>reject(new Error(why));window.finish=(content="甲的回應")=>resolve({content,model:"m",updatedSession:v});opt.signal.addEventListener("abort",()=>reject(new DOMException("停止","AbortError")))})
};
`+program+`
const db=M["@/lib/cocreate-storage"],t=M["@/lib/cocreate-tools"];
const book=(p,title)=>db.ensureActiveCoCreateChapter(db.createDefaultCoCreateSession(p,title));
const a=book("a","甲書"),b=book("b","乙書");a.chapters[0].content="山城";a.chapters[0].words=2;a.chapters[0].summary="原摘要";
const m=(v="前言",r="user",name="小滿",mode="write")=>db.createCoCreateMessage(r,mode,v,name,a.activeChapterId);
const pair=()=>a.messages=[m("提議"),m("老回應","assistant","甲")];
window.db=db;window.a=a;window.lib=()=>db.loadCoCreateLibrary();window.A=()=>lib().sessions.find(x=>x.id===a.id);window.B=()=>lib().sessions.find(x=>x.id===b.id);
const root=M.client.createRoot(document.querySelector("#root"));
function start(){db.saveCoCreateLibrary({activeSessionId:a.id,sessions:[a,b],settings:a.settings});root.render(M.react.createElement(M.app.CoCreateApp,{onClose(){}}))}
`;
const scene=(power:boolean,fn:(p:Page)=>Promise<void>,pre="")=>screen(power,async p=>{await p.locator(".cocreate-work-main").first().tap();await p.waitForSelector(".cocreate-input-row");await fn(p)},setup+pre+";start()",src("styles/cocreate.css"));
const tap=(p:Page,label:string)=>p.locator('[aria-label="'+label+'"]').first().tap();
const button=(p:Page,label:string)=>p.getByRole("button",{name:label,exact:true}).first().tap();
const tab=(p:Page,name:string)=>p.locator(".cocreate-tabs button",{hasText:name}).tap();
const send=async(p:Page,v="動筆")=>{await p.locator(".cocreate-input-row textarea").fill(v);await tap(p,"傳送");await p.waitForFunction("calls.length>0")};
const toB=async(p:Page)=>{await tap(p,"返回作品庫");await p.locator(".cocreate-work-main",{hasText:"乙書"}).tap();await p.waitForSelector(".cocreate-input-row")};
const done=async(p:Page,cmd="finish()")=>{await p.evaluate(cmd);await p.waitForSelector('[aria-label="傳送"]')};
const settings=async(p:Page)=>{await tap(p,"作品選單");await button(p,"共創設定")};
const remember=async(p:Page)=>{await settings(p);await button(p,"立即總結");await p.waitForFunction("summaries.length===1")};
const endSummary=async(p:Page)=>{await p.evaluate("summary()");await p.waitForFunction("events.length>0")};
const edit=async(p:Page)=>{await tap(p,"編輯第 01 章正文");await p.waitForFunction("document.querySelector('.cocreate-reader-body')?.innerText==='山城'");await p.waitForTimeout(100)};
const save=async(p:Page)=>{await tap(p,"儲存修改");await p.waitForSelector('[aria-label="編輯章節"]')};
const dropChapter=async(p:Page)=>{await tab(p,"章節");await tap(p,"刪除第 01 章");await button(p,"確認刪除")};
const changeNotebook=async(p:Page)=>{await tab(p,"檔案");await p.getByLabel("創作筆記本").fill("我的新筆記");await button(p,"儲存")};

const pickOld=async(p:Page,i=0)=>{await p.locator(".cocreate-block-meta button").nth(i).tap();await p.locator(".cocreate-sheet button").nth(1).tap()};
for(const [power,old,hidden,fail,sendAgain,signal,drop,ret] of [[false,"WZ01","WZ03","WZ05","WZ07","WZ09","WZ11","WZ13"],[true,"WZ02","WZ04","WZ06","WZ08","WZ10","WZ12","WZ14"]] as const){
 test("對照 "+power+" 重寫前原文不動，斷線恢復改稿",()=>scene(power,async p=>{
  await pickOld(p);await send(p,"新提議");assert.deepEqual(await p.evaluate("A().messages.map(x=>x.content)"),["提議","老回應"]);await done(p,"fail()");assert.deepEqual(await p.evaluate("A().messages.map(x=>x.content)"),["提議","老回應"]);assert.equal(await p.locator(".cocreate-input-row textarea").inputValue(),"新提議")
 },"pair()"));
 test("對照 "+power+" 刪掉整本後晚回來不復活，也不搶目前作品",()=>scene(power,async p=>{await send(p);await toB(p);await p.evaluate("db.deleteCoCreateSession(a.id)");await done(p);assert.ok(await p.evaluate("!A()&&lib().activeSessionId===B().id&&B().messages.length===0"))}));
 test(old+" 先前他人改過的使用者句被舊稿蓋回",()=>scene(power,async p=>{
  await send(p);await toB(p);await p.evaluate("db.saveCoCreateSession({...A(),messages:A().messages.map((x,i)=>i?x:{...x,content:'不同意'})},{keepActive:true})");assert.equal(await p.evaluate("A().messages[0].content"),"不同意");await done(p);assert.equal(await p.evaluate("A().messages[0].content"),"不同意")
 },"pair()"));
 test(hidden+" 晚到的回覆解除原句隱藏",()=>scene(power,async p=>{
  await send(p);await p.evaluate("db.saveCoCreateSession({...A(),messages:A().messages.map((x,i)=>i?x:{...x,promptHidden:true})})");await done(p);assert.equal(await p.evaluate("A().messages[0].promptHidden"),true)
 },"pair()"));
 test(fail+" 重寫失敗後下一句錯當編輯",()=>scene(power,async p=>{
  await pickOld(p);await send(p,"新提議");const box=p.locator(".cocreate-input-row textarea");await box.fill("下一個問題");await done(p,"fail()");assert.equal(await box.inputValue(),"下一個問題");await tap(p,"傳送");await p.waitForFunction("calls.length===2");assert.deepEqual(await p.evaluate("calls[1].v.messages.map(x=>x.content)"),["提議","老回應","下一個問題"]);
 },"pair()"));
 test(sendAgain+" 切書時改稿失敗，回來輸入框沒有改稿",()=>scene(power,async p=>{
  await pickOld(p);await send(p,"重寫的話");await toB(p);await done(p,"fail()");await tap(p,"返回作品庫");await p.locator(".cocreate-work-main",{hasText:"甲書"}).tap();assert.equal(await p.locator(".cocreate-input-row textarea").inputValue(),"重寫的話")
 },"pair()"));
 test(signal+" 甲書錯誤出現在乙書",()=>scene(power,async p=>{await send(p);await toB(p);await done(p,"fail('甲書的私密錯誤')");assert.doesNotMatch(await p.locator(".cocreate-app").innerText(),/甲書的私密錯誤/)}));
 test(drop+" 後人新編的末句在重寫被刪",()=>scene(power,async p=>{
  await pickOld(p);await send(p,"改提議");await toB(p);await p.evaluate("db.saveCoCreateSession({...A(),messages:A().messages.map((x,i)=>i===1?{...x,content:'另一頁剛寫完'}:x)},{keepActive:true})");await done(p);assert.ok(await p.evaluate("A().messages.some(x=>x.content==='另一頁剛寫完')"))
 },"pair()"));
 test(ret+" 失敗時舊訊息也覆蓋最新內文",()=>scene(power,async p=>{
  await send(p);await p.evaluate("db.saveCoCreateSession({...A(),messages:A().messages.map((x,i)=>i?x:{...x,content:'改成拒絕'})})");await done(p,"fail()");assert.equal(await p.evaluate("A().messages[0].content"),"改成拒絕")
 },"pair()"));
}
