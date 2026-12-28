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

const code=String.raw`
window.__name=f=>f;window.notes=[];window.sent=[];window.cfg={owner:"qa",repo:"old"};window.reads=0;window.logs=[];
const data=new Map();Object.defineProperty(window,"localStorage",{value:{getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}});
Object.defineProperty(window,"indexedDB",{value:undefined});
M["./qa-agent-engine"]=M["@/lib/qa-agent-engine"]={resolveQaApiConfig:()=>({enableImageRecognition:true}),callQaAgent:async(h,o)=>{sent.push(o.context.at(-1));await window.hold;o.callbacks.onDelta("完成");o.onContext({role:"assistant",content:"完成"})}};
M["./qa-github"]=M["@/lib/qa-github"]={loadQaGithubConfig:()=>cfg,saveQaGithubConfig:c=>window.cfg=c,validateQaGithubConfig:c=>new Promise(r=>window.finish=()=>r({ok:true,fullName:c.owner+"/"+c.repo,defaultBranch:"main"}))};
M["@/lib/api-log-store"]={getQaApiLogs:()=>logs};
M["react-markdown"]={default:p=>p.children};
M["@/lib/agent-computer"]={agentComputerRequest:async()=>{reads++;await window.hold;return {content:"海",base64:"YQ=="}}};
M["@/lib/download-utils"]={downloadFile:async()=>{}};
`+bundle("./clip-text","lib/clip-text.ts")+bundle("@/lib/qa-chat-store","lib/qa-chat-store.ts")+bundle("@/lib/qa-prefs","lib/qa-prefs.ts")+bundle("card","components/qa-file-card.tsx")+bundle("app","components/phone-qa-app.tsx")+String.raw`
window.db=M["@/lib/qa-chat-store"];window.root=M.client.createRoot(document.querySelector("#root"));
window.init=async()=>{await db.hydrateQaChat();window.a=db.createQaSession();db.renameQaSession(a,"甲");window.b=db.createQaSession();db.renameQaSession(b,"乙");db.switchQaSession(a)};
window.mount=()=>root.render(M.react.createElement(M.app.PhoneQaApp,{onNotice:x=>notes.push(x)}));
window.card=()=>root.render(M.react.createElement(M.card.QaFileCard,{file:{name:"a.txt",path:"a.txt",workspace:"workshop"}}));
`;
const css=src("styles/qa.css")+".phone-shell{--float-sans:sans-serif;--art-body:16px;--app-font-family:sans-serif;--float-heading:serif;--art-small:13px}";
function pair(ids:string,label:string,body:(p:Page)=>Promise<void>,seed="mount()",h=660){
 ids.split(" ").forEach((id,i)=>test(id+" "+(i?"省電":"正常")+" "+label,()=>screen(!!i,body,code+"(async()=>{await init();"+seed+"})()",css,h)));
}
const input=(p:Page)=>p.locator(".qa-composer-input");
const drawer=async(p:Page)=>{await p.getByLabel("對話記錄",{exact:true}).tap();await p.waitForTimeout(400)};
const settings=async(p:Page)=>{await drawer(p);await p.getByText("工坊設定",{exact:true}).tap();await p.locator(".qa-settings-field").first().waitFor()};
const switchB=async(p:Page)=>{await drawer(p);await p.getByText("乙",{exact:true}).tap();await p.waitForTimeout(380)};
const files=(p:Page,...names:string[])=>p.locator('.qa-composer input[type=file]').first().setInputFiles(names.map(name=>({name,mimeType:"text/plain",buffer:Buffer.from("約定") })));
pair("QW01 QW02","設定儲存可觸及",async p=>{
 await settings(p);const b=p.locator(".qa-devnotice-btn.is-primary");await p.mouse.move(180,330);await p.mouse.wheel(0,900);await p.waitForTimeout(300);
 const r=(await b.boundingBox())!;assert.ok(r.y+5<568,JSON.stringify(r));await p.touchscreen.tap(r.x+r.width/2,Math.min(566,r.y+r.height/2));await p.waitForTimeout(150);assert.ok(!(await b.isVisible()));
},"mount()",568);
pair("對照 對照","660 高設定可按儲存",async p=>{
 await settings(p);const b=p.locator(".qa-devnotice-btn.is-primary");const r=(await b.boundingBox())!;await p.touchscreen.tap(r.x+r.width/2,r.y+r.height/2);await p.waitForTimeout(180);assert.ok(!(await b.isVisible()),JSON.stringify(r));
});
pair("QW03 QW04","草稿分開",async p=>{
 await input(p).fill("甲的話");await switchB(p);assert.equal(await input(p).inputValue(),"");
});
pair("QW05 QW06","切對話夾帶甲的附件",async p=>{
 await files(p,"甲.txt");await p.locator(".qa-file-chip").waitFor();await switchB(p);await input(p).fill("乙的話");await p.getByLabel("傳送",{exact:true}).tap();await p.waitForFunction("sent.length===1");assert.equal(await p.evaluate("sent[0].files?.length??0"),0);
});
pair("QW07 QW08","超過附件數沒有提示",async p=>{
 await files(p,...Array.from({length:7},(_,i)=>i+".txt"));await p.waitForFunction('document.querySelectorAll(".qa-file-chip").length===6');assert.ok(await p.evaluate("notes.length"));
});
pair("QW09 QW10","同名檔無提示",async p=>{
 await files(p,"甲.txt");await p.locator(".qa-file-chip").waitFor();await files(p,"甲.txt");await p.waitForTimeout(160);assert.ok(await p.evaluate("notes.length"));
});
pair("QW11 QW12","倉庫驗證錯配",async p=>{
 await p.getByLabel("連線倉庫",{exact:true}).tap();await p.getByText("驗證",{exact:true}).tap();await p.locator('input[placeholder="例：hello-world"]').fill("new");await p.evaluate("finish()");await p.waitForTimeout(120);
 assert.doesNotMatch(await p.locator(".qa-sheet").innerText(),/qa\/old/);
});
pair("QW13 QW14","未驗證倉庫標已連線",async p=>{assert.equal(await p.locator(".qa-header-sub").count(),0)});
pair("QW15 QW16","等待中切換另一對話",async p=>{
 await p.evaluate('window.hold=new Promise(r=>window.release=r);void db.sendQaMessage("等一下")');await switchB(p);
 assert.equal(await p.locator(".qa-send-btn.is-stop").count(),0);
});
pair("QW17 QW18","檔案卡連按檢視",async p=>{
 await p.getByLabel("檢視",{exact:true}).tap();await p.getByLabel("檢視",{exact:true}).tap();assert.equal(await p.evaluate("reads"),1);
},'window.hold=new Promise(()=>{});card()');
pair("QW19 QW20","檔案卡連按儲存",async p=>{
 await p.getByLabel("儲存",{exact:true}).tap();await p.getByLabel("儲存",{exact:true}).tap();assert.equal(await p.evaluate("reads"),1);
},'window.hold=new Promise(()=>{});card()');
pair("QW21 QW22","讀檔晚回落到下則",async p=>{
 await files(p,"約定.txt");await input(p).fill("見附檔");await p.getByLabel("傳送",{exact:true}).tap();await p.evaluate("finish()");await p.waitForTimeout(120);
 assert.equal(await p.locator(".qa-composer .qa-file-chip").count(),0);
},'window.FileReader=class{readAsText(){this.result="草稿";window.finish=()=>this.onload()}};mount()');
pair("QW23 QW24","複製失敗無提示",async p=>{
 await p.getByLabel("複製原始內容").first().tap();await p.waitForTimeout(120);assert.ok(await p.evaluate("notes.length"));
},'Object.defineProperty(navigator,"clipboard",{value:undefined});await db.sendQaMessage("一");mount()');
pair("QW25 QW26","呼叫記錄沒更新",async p=>{
 await p.getByLabel("呼叫記錄").tap();await p.locator(".qa-log-body").waitFor();await p.evaluate('logs.push({id:"a",messages:[],timestamp:new Date().toISOString(),rawResponse:"ok"})');await p.waitForTimeout(300);assert.equal(await p.locator(".qa-log-item").count(),1);
});
pair("QW27 QW28","關掉再開遺失草稿",async p=>{
 await input(p).fill("回程票");await p.evaluate("root.render(null)");await input(p).waitFor({state:"hidden"});await p.evaluate("mount()");assert.equal(await input(p).inputValue(),"回程票");
});
pair("QW29 QW30","小數輪數",async p=>{
 await settings(p);await p.locator('.qa-settings-field input').nth(2).fill("1.9");await p.locator(".qa-devnotice-btn.is-primary").tap();
 assert.notEqual(await p.evaluate('localStorage.getItem("ai_phone_qa_max_rounds")'),"1");
},"mount()",1200);
pair("對照 對照","空白、換行、表情、捲動及返回原對話",async p=>{
 await input(p).fill("   ");assert.ok(await p.locator(".qa-send-btn").isDisabled());await input(p).fill("  0 -1.5 １,０００\n😀  ");await p.locator(".qa-send-btn").tap();
 await p.waitForFunction("sent.length===1");assert.equal(await p.evaluate("sent[0].content"),"0 -1.5 １,０００\n😀");
 await p.evaluate('db.createQaSession();for(let i=0;i<22;i++)db.createQaSession()');await drawer(p);const list=p.locator(".qa-drawer-list");await list.hover();await p.mouse.wheel(0,650);await p.waitForTimeout(220);assert.ok(await list.evaluate(e=>e.scrollTop>0));await p.getByText("甲",{exact:true}).tap();await p.locator(".qa-msg-user").waitFor();
});
