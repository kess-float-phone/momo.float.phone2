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
 page.setDefaultTimeout(8000);
 await page.route("**/*",r=>r.abort());
 await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}.phone-shell{position:absolute;inset:0;overflow:hidden;--home-bar:20px;--float-art-serif-regular:serif;--float-art-serif:serif}</style><div id="root" class="phone-shell" '+(power?'data-power-save="" data-ui-motion="off"':'data-ui-motion="on"')+'></div>');
 await page.addStyleTag({content:src("styles/components.css")+extra+"\n"+src("styles/power-save.css")+"\n"+src("styles/power-save-surfaces.css")});
 await page.evaluate(shell+libs+js);
 await page.waitForSelector("#root > div:visible");
 await body(page);
 }finally{await page.close()}
}

const base=String.raw`
M["lucide-react"]=new Proxy({},{get:()=>props=>get("react").createElement("svg",{width:props.size,height:props.size})});
const kv=new Map();M["../kv-db"]={registerKvMigration(){},kvGet:k=>kv.get(k),kvSet:(k,v)=>kv.set(k,v)};
M["../chat-engine"]={ChatEngineError:Error};
`+["use-page-draft","steady-tap","generation-runs","number-draft","model-wrap"].map(n=>bundle("@/lib/"+n,"lib/"+n+".ts")+'M["../'+n+'"]=M["@/lib/'+n+'"];').join("\n")
+["types","builtin","storage","state","prose","card-freeform","assembler","mechanism-protocol","mechanism-runtime","trusted-runtime","panel-say-guard","audio-player","css-scope","connectors","frame-height","ticket-doc","engine"].map(n=>bundle("./"+n,"lib/mixology/"+n+".ts")+'M["@/lib/mixology/'+n+'"]=M["./'+n+'"];').join("\n")
+["mechanism-panel","trusted-slot","ticket-frame","rich-text","prose-view","slot-editor","mixology-game"].map(n=>bundle("./"+n,"components/mixology/"+n+".tsx")).join("\n")
+String.raw`
const R=get("react"),h=R.createElement,root=get("client").createRoot(document.getElementById("root"));
const db=get("./storage"),e=get("./engine");
const materials=[],turn=(text,i)=>({id:"t"+i,role:i%2?"user":"assistant",text,createdAt:i,mechanismStore:{}});
const make=(id,count=3,m=null)=>{
 db.saveMixMaterial({kind:"character",name:id,id,charName:id,openings:["嗨"],createdAt:1});
 if(m)db.saveMixMaterial(m);
 const s=e.startMixSession({id:"r"+id,slots:{character:[{materialId:id}],...(m?{mechanism:[{materialId:m.id}]}:{})},name:"茶"});
 db.saveMixSession({...s,id,turns:Array.from({length:count},(_,i)=>turn(i===0?"嗨":"「"+id+"的對話"+i+"」",i))});
};
window.sent=[];window.notes=[];window.db=db;window.e=e;
const toast=s=>notes.push(s);
e.generateMixReply=async(id,text)=>{sent.push(text);throw Error("模擬失敗")};
const game=(id,hide=false)=>h("div",{className:"mixology-app",key:id,id,style:hide?{display:"none"}:{}},h(get("./mixology-game").MixologyGame,{sessionId:id,onBack:()=>{},onToast:toast}));
window.leave=()=>root.unmount();
const normal='A',other='B',mat={id:"m",kind:"mechanism",name:"手記",createdAt:1};
`;
const css=src("styles/mixology.css");
const game=(p:boolean,body:(page:Page)=>Promise<void>,init='make("A");root.render(game("A"));')=>screen(p,body,base+init,css);
for(const [power,k1,k2,k3,k4,k5,k6,k7,k8] of [[false,"MT116","MT118","MT120","MT122","MT124","MT126","MT128","MT130"],[true,"MT117","MT119","MT121","MT123","MT125","MT127","MT129","MT131"]] as const){
 test("對照 "+power+" 捲動較早記錄、傳送前失敗保留草稿",()=>game(power,async p=>{
 await p.waitForSelector(".mix-game-scroll:not([data-entering])");assert.equal(await p.locator("[data-turn-id]").count(),12);
 const sc=p.locator(".mix-game-scroll");await sc.hover();await p.mouse.wheel(0,-2000);await p.waitForFunction("document.querySelector('.mix-game-scroll').scrollTop===0");await p.tap(".mix-load-more");assert.equal(await p.locator("[data-turn-id]").count(),13);
 await p.fill(".mix-game-input","先留字");await p.tap(".mix-send-btn");await p.waitForSelector(".mix-turn-failed");assert.equal(await p.inputValue(".mix-game-input"),"先留字");
 },'make("A",13);root.render(game("A"))'));
 test(k1+" 輸入法確認",()=>game(power,async p=>{
 await p.fill(".mix-game-input","注");await p.dispatchEvent(".mix-game-input","keydown",{key:"Enter",code:"Enter",isComposing:true,keyCode:229,bubbles:true});assert.deepEqual(await p.evaluate("sent"),[]);
 }));
 test(k2+" 空白編輯失敗保留編輯框",()=>game(power,async p=>{
 await p.locator('[aria-label="編輯"]').last().tap();await p.fill(".mix-edit-large","   ");await p.tap(".mix-turn-edit-actions button:last-child");await p.waitForFunction("notes.length>0");assert.ok(await p.isVisible(".mix-edit-large"));
 }));
 test(k3+" 複製回傳false",()=>game(power,async p=>{
 await p.evaluate("Object.defineProperty(navigator,'clipboard',{value:undefined});document.execCommand=()=>false;true");
 await p.locator('[aria-label="複製"]').last().tap();assert.deepEqual(await p.evaluate("notes"),["複製失敗"]);
 }));
 const twin=String.raw`
const m={...mat,layout:{x:1,y:1,w:100,h:10,slot:"hidden"},dialogueButton:{icon:"note",title:"手記"},panelHtml:'<script>window.onMixDialogue=e=>mix.setStore({word:e.text});mix.setStore({word:"就緒"})</script>'};
make("A",3,m);make("B",3,m);
window.switchGame=()=>root.render([game("A"),game("B",true)]);
root.render([game("A",true),game("B")]);
`;
 test(k4+" 同機括的兩局切回甲",()=>game(power,async p=>{
 await p.waitForFunction("['A','B'].every(id=>db.getMixSession(id).mechanismStore?.m?.word==='就緒')");await p.evaluate("switchGame()");await p.tap("#A .mix-say-btn");
 await p.waitForFunction("['A','B'].some(id=>db.getMixSession(id).mechanismStore?.m?.word!=='就緒')");
 assert.deepEqual(await p.evaluate("['A','B'].map(id=>db.getMixSession(id).mechanismStore?.m?.word)"),["A的對話2","就緒"]);
 },twin));
 const trusted=String.raw`
const m={...mat,trusted:true,script:"mix.slot('float',el=>el.textContent='我在');mix.on('sessionEnd',()=>({state:{退出:1}}))"};
make("A",3,m);root.render(game("A"));`;
 test(k5+" 退出時信任式機括",()=>game(power,async p=>{
 await p.waitForSelector('.mix-game-scroll:not([data-entering])');await p.evaluate("leave()");await p.waitForTimeout(120);
 assert.equal(await p.evaluate("db.getMixSession('A').state?.退出"),1);
 },trusted));
 test(k6+" 單獨信任式介面沒有收起按鈕",()=>game(power,async p=>{
 await p.tap('[aria-label="修改方案"]');await p.waitForSelector(".mix-trusted-float",{state:"attached"});assert.equal(await p.getByText("收起機括介面",{exact:true}).count(),1);
 },trusted));
 test(k7+" 預設收起面板展開後未按設計寬度縮放",()=>game(power,async p=>{
 await p.tap('[aria-label="展開手記"]');await p.waitForSelector(".mix-panel-frame");await p.waitForTimeout(200);
 assert.equal(await p.evaluate("document.querySelector('.mix-panel-frame').style.width"),"390px");
 },'make("A",3,{...mat,panelHtml:"<p>字</p>",layout:{x:10,y:20,w:50,h:30,designWidth:390,collapsed:true,chrome:"bar"}});root.render(game("A"))'));
 test(k8+" 儲存時該條訊息剛被刪掉",()=>game(power,async p=>{
 await p.locator('[aria-label="編輯"]').last().tap();await p.fill(".mix-edit-large","打了很久的字");await p.evaluate("e.truncateMixAfterTurn('A','t0');true");
 await p.tap(".mix-turn-edit-actions button:last-child");await p.waitForFunction("notes.length>0");assert.ok(await p.isVisible(".mix-edit-large"));
 }));
}
