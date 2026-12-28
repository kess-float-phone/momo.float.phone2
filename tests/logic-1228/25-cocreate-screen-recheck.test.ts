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

for(const [power,chapter,removed,replied,memory,partner,notebook,emoji,archive,error,stage] of [[false,"CW86","CW88","CW90","CW92","CW94","CW96","CW98","CW100","CW102","CW104"],[true,"CW87","CW89","CW91","CW93","CW95","CW97","CW99","CW101","CW103","CW105"]] as const){
 test("對照 觸控、內捲、草稿切換與多行輸入 "+power,()=>scene(power,async p=>{
 const box=p.locator(".cocreate-input-row textarea");await box.fill("還在寫\n🌸");await toB(p);assert.equal(await box.inputValue(),"");await tap(p,"返回作品庫");await p.locator(".cocreate-work-main",{hasText:"甲書"}).tap();assert.equal(await box.inputValue(),"還在寫\n🌸");await settings(p);const el=p.locator(".cocreate-settings-scroll");await el.hover();await p.mouse.wheel(0,700);await p.waitForTimeout(150);assert.ok(await el.evaluate(x=>x.scrollTop>0));await button(p,"完成");await edit(p);await p.locator(".cocreate-reader-body").fill("遠行\n回來");await save(p);assert.equal(await p.evaluate("A().chapters[0].content"),"遠行\n回來")
 }));
 test(chapter+" 清空章節 "+power,()=>scene(power,async p=>{await edit(p);await p.locator(".cocreate-reader-body").evaluate(x=>{x.textContent="";x.dispatchEvent(new InputEvent("input",{bubbles:true}))});await save(p);assert.equal(await p.evaluate("A().chapters[0].content||''"),"")}));
 test(removed+" 手動刪章 "+power,()=>scene(power,async p=>{await dropChapter(p);assert.equal(await p.evaluate("A().chapters.length"),0);assert.equal(await p.evaluate("A().messages.length"),0)},"pair()"));
 test(replied+" 切作品等回覆 "+power,()=>scene(power,async p=>{await send(p);await toB(p);await done(p);assert.equal(await p.evaluate("B().messages.map(x=>x.content).join('')"),"")}));
 test(memory+" 切作品等記憶 "+power,()=>scene(power,async p=>{await remember(p);await toB(p);await endSummary(p);assert.equal(await p.evaluate("B().rollingSummary"),undefined)},"pair()"));
 test(partner+" 生成中選乙 "+power,()=>scene(power,async p=>{await send(p);await tab(p,"檔案");await p.locator(".cocreate-partner-card").last().tap();assert.equal(await p.evaluate("A().partnerCharacterId"),"b");await p.evaluate("finish()");await p.waitForFunction("A().backendLogs.length");assert.equal(await p.evaluate("A().partnerCharacterId"),"b")}));
 test(notebook+" 斷線時改筆記 "+power,()=>scene(power,async p=>{await send(p);await changeNotebook(p);assert.equal(await p.evaluate("A().writerNotebook"),"我的新筆記");await p.evaluate("fail()");await p.waitForSelector("[role=alert]");assert.equal(await p.evaluate("A().writerNotebook"),"我的新筆記")}));
 test(emoji+" 大頭貼 "+power,()=>scene(power,async p=>{assert.equal(await p.locator(".cocreate-faces i").last().textContent(),"🌸")},'people[0].name="🌸甲"'));
 test(archive+" 只改摘要回滾 "+power,()=>scene(power,async p=>{await edit(p);await p.locator(".cocreate-reader-summary").fill("新摘要");await save(p);await p.waitForFunction("A().chapters[0].summary==='新摘要'");await tap(p,"返回章節列表");await tap(p,"回滾這次修訂");await button(p,"確認回滾");await p.waitForFunction("A().revisions.length===0");assert.equal(await p.evaluate("A().chapters[0].summary"),"原摘要")}));
 test(error+" 長錯誤後能再送 "+power,()=>scene(power,async p=>{await send(p);await p.evaluate("fail('遠端傳回非常長的錯誤'.repeat(100))");await p.waitForSelector("[role=alert]");const box=await p.getByLabel("傳送").boundingBox();assert.ok(box&&box.y<660,JSON.stringify(box))}));
 test(stage+" 一般發言以工具字樣開頭 "+power,()=>scene(power,async p=>{assert.equal(await p.locator(".cocreate-block-meta button").count(),1)},'a.messages=[m("正在執行：寫論文")]'));
}
const clearTools=async(p:Page)=>{await tap(p,"作品選單");await button(p,"背景執行記錄");await p.locator(".cocreate-backend-clear-tools").tap();await button(p,"清理")};
const pickOld=async(p:Page,i=0)=>{await p.locator(".cocreate-block-meta button").nth(i).tap();await p.locator(".cocreate-sheet button").nth(1).tap()};
const selectTwo=async(p:Page)=>{await tab(p,"章節");await p.locator(".cocreate-chapter-main").nth(1).tap();await p.waitForFunction("archives.length===1")};
const two="a.chapters.push(db.createNextCoCreateChapter(a.chapters))";
const afterArchive=async(p:Page)=>{await p.evaluate("archive()");await p.waitForFunction("A().chapters[0].archivedAt")};
const rename=async(p:Page)=>{await tap(p,"作品選單");await button(p,"作品改名");await p.locator(".cocreate-text-field input").fill("改名");await button(p,"儲存")};
for(const [power,k,role] of [[false,"CW106","user"],[true,"CW107","assistant"]] as const)test(k+" 作者恰好叫 TOOL",()=>scene(power,async p=>{await clearTools(p);assert.equal(await p.evaluate("A().messages[0]?.content"),"一般文字")},'a.messages=[m("一般文字","'+role+'","TOOL")]'));
test("CW108 編輯模式選擇討論",()=>scene(false,async p=>{await pickOld(p);await button(p,"討論");await send(p);assert.equal(await p.evaluate("calls[0].mode"),"discuss")},"pair()"));
test("CW109 編輯途中返回丟失另寫的一句",()=>scene(true,async p=>{const x=p.locator(".cocreate-input-row textarea");await x.fill("我自己的句子");await pickOld(p);await tap(p,"返回作品庫");await p.locator(".cocreate-work-main").first().tap();assert.equal(await x.inputValue(),"我自己的句子")},"pair()"));
test("CW110 編輯中刪目標再送",()=>scene(false,async p=>{await pickOld(p);await dropChapter(p);await tab(p,"正文");await send(p,"重寫的一句");assert.ok(await p.evaluate("calls[0].v.chapters.some(x=>x.id===calls[0].v.activeChapterId)"))},"pair()"));
test("CW111 重試斷線丟掉後文",()=>scene(false,async p=>{await pickOld(p,1);await p.waitForFunction("calls.length");await done(p,"fail()");assert.ok(await p.evaluate("A().messages.some(x=>x.content==='後來的發言')"))},'pair();a.messages.push(m("後來的發言"))'));
test("CW112 再生成沿用舊結局",()=>scene(true,async p=>{await pickOld(p);await send(p,"拒絕上船");assert.notEqual(await p.evaluate("calls[0].v.rollingSummary"),"已經上船")},'pair();a.rollingSummary="已經上船";a.lastMemorySummarizedAt=a.messages[1].createdAt'));
test("CW113 自動歸檔蓋掉新內容摘要",()=>scene(false,async p=>{
 await selectTwo(p);await tap(p,"開啟第 01 章");await tap(p,"編輯章節");await p.waitForTimeout(180);await p.locator(".cocreate-reader-body").fill("住在海邊");await p.locator(".cocreate-reader-summary").fill("新摘要");await save(p);await p.waitForFunction("A().chapters[0].summary==='新摘要'");await afterArchive(p);assert.equal(await p.evaluate("A().chapters[0].summary"),"新摘要")
},two));
test("CW114 自動歸檔後改名丟歸檔",()=>scene(true,async p=>{await selectTwo(p);await afterArchive(p);await rename(p);assert.equal(await p.evaluate("A().chapters[0].summary"),"舊摘要")},two));
test("CW115 總結後立即改設定",()=>scene(false,async p=>{await remember(p);await endSummary(p);await settings(p);await p.locator(".cocreate-setting-toggle").first().tap();assert.equal(await p.evaluate("A().rollingSummary"),"甲書的結局")},"pair()"));
test("CW116 總結時刪章仍投影",()=>scene(true,async p=>{await remember(p);await dropChapter(p);await endSummary(p);assert.equal(await p.evaluate("events.length"),0)},"pair()"));
test("CW117 刪其他章切走目前章",()=>scene(false,async p=>{await dropChapter(p);assert.equal(await p.evaluate("A().activeChapterId"),await p.evaluate("A().chapters.at(-1).id"))},two+";a.chapters.push(db.createNextCoCreateChapter(a.chapters));a.activeChapterId=a.chapters[2].id"));
test("CW118 停止後舊回覆污染乙書",()=>scene(true,async p=>{await send(p);await toB(p);await tap(p,"停止生成");await p.waitForSelector('[aria-label="傳送"]');assert.equal(await p.evaluate("B().backendLogs.length"),0)}));
test("CW119 失敗記錄落在乙書",()=>scene(false,async p=>{await send(p,"甲書的秘密");await toB(p);await done(p,"fail()");assert.ok(!await p.evaluate("JSON.stringify(B()).includes('甲書的秘密')"))}));
test("CW120 手動改名被慢回覆還原",()=>scene(false,async p=>{await send(p);await rename(p);await p.waitForFunction("A().title==='改名'");await done(p);assert.equal(await p.evaluate("A().title"),"改名")}));
test("CW121 等回覆時新增章節",()=>scene(true,async p=>{await send(p);await tap(p,"寫作工具");await button(p,"新增章節");await p.waitForFunction("A().chapters.length===2");await p.evaluate("finish()");await p.waitForFunction("A().backendLogs.length");assert.equal(await p.evaluate("A().chapters.length"),2)}));
test("CW122 斷線提示只在記錄",()=>scene(false,async p=>{await send(p);await p.evaluate('cb.onAssistantDelta("起頭")');await done(p,'finish("起頭（連線中斷，只收到這些）")');assert.match(await p.locator(".cocreate-app").innerText(),/中斷/)}));
test("CW123 跟著首章總結又更改作品名",()=>scene(false,async p=>{await remember(p);await endSummary(p);await rename(p);assert.equal(await p.evaluate("A().rollingSummary"),"甲書的結局")},"pair()"));
test("CW124 自動歸檔後目錄計數與作品庫不符",()=>scene(true,async p=>{await selectTwo(p);await afterArchive(p);await p.waitForFunction("document.querySelector('.cocreate-stats').innerText.includes('1/2')");await tap(p,"返回作品庫");assert.match(await p.locator(".cocreate-work-main").first().innerText(),/1\/2/)},two));
test("CW125 載入較舊分頁改設定",()=>scene(false,async p=>{await p.evaluate("db.saveCoCreateSession({...A(),writerNotebook:'另頁最新筆記'})");await settings(p);await p.locator(".cocreate-setting-toggle").first().tap();assert.equal(await p.evaluate("A().writerNotebook"),"另頁最新筆記")}));
test("CW126 同一事件迴圈兩次快捷送出",()=>scene(true,async p=>{const x=p.locator(".cocreate-input-row textarea");await x.fill("寫一次");await x.evaluate(el=>{for(let i=0;i<2;i++)el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",ctrlKey:true,bubbles:true,cancelable:true}))});assert.equal(await p.evaluate("calls.length"),1)}));
test("CW127 中文組字尚未結束",()=>scene(false,async p=>{const x=p.locator(".cocreate-input-row textarea");await x.fill("ㄨ");await x.evaluate(el=>el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,ctrlKey:true,bubbles:true,cancelable:true})));assert.equal(await p.evaluate("calls.length"),0)}));
test("CW128 待回覆時手動刪章",()=>scene(false,async p=>{await send(p);await dropChapter(p);await p.waitForFunction("!A().chapters.length");await p.evaluate("finish()");await p.waitForFunction("A().backendLogs.length");assert.equal(await p.evaluate("A().chapters.length"),0)}));
test("CW129 切至已歸檔章節再發送",()=>scene(true,async p=>{await send(p);assert.equal(await p.evaluate("calls[0].v.activeChapterId===a.activeChapterId"),true)},two+';a.chapters[0].archivedAt=new Date().toISOString()'));
