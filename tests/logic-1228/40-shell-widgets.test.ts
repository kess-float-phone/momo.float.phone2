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
 const page=await browser.newPage({viewport:{width:360,height},timezoneId:power?'America/New_York':'Asia/Taipei',isMobile:true,hasTouch:true,offline:true});
 try{
 page.setDefaultTimeout(2000);
 await page.route("**/*",r=>r.abort());
 await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}.phone-shell{position:absolute;inset:0;overflow:hidden;--home-bar:20px;--float-art-serif-regular:serif;--float-art-serif:serif}</style><div id="root" class="app-root" '+(power?'data-power-save="" data-ui-motion="off"':'data-ui-motion="on"')+'></div>');
 await page.addStyleTag({content:src("styles/components.css")+extra+"\n"+src("styles/power-save.css")+"\n"+src("styles/power-save-surfaces.css")});
 
 const errors:string[]=[];page.on("pageerror",e=>errors.push(e.stack||String(e)));
 await page.evaluate(shell+libs+js);
 await page.waitForSelector(".phone-swipe-layer",{state:"attached"}).catch(e=>{throw Error(errors.join("\n")||String(e))});
 await body(page);
 }finally{await page.close()}
}

const base = ["tokens","base","phone-shell","notice-bars","widgets"].map(n=>src("styles/"+n+".css")).join("\n");
const production = ["desktop-config","theme-types","widget-types","desktop-appearance","custom-app-types","custom-app-reply-chain","chat-notification-events"].map(n=>bundle("@/lib/"+n,"lib/"+n+".ts")).join("");
const start=String.raw`
window.__name=f=>f;
const store=window.store=new Map();
Object.defineProperty(document,"cookie",{value:"",writable:true});
Object.defineProperty(window,"localStorage",{value:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}});
const key="ai_phone_icon_layout_v2",dk="ai_phone_dock_layout_v1",fk="ai_phone_desktop_folders_v1";
const h=M.react.createElement,pass=({children})=>children,noop=()=>{};
const add=(k,obj)=>M["@/lib/"+k]=obj;
add("kv-db",M["./kv-db"]={registerKvMigration:noop,kvGet:k=>store.get(k),kvSet:(k,v)=>store.set(k,v),kvRemove:k=>store.delete(k),kvKeysWithPrefix:()=>[],hydrateKvDb:async()=>{}});
M["./theme-types"]=get("@/lib/theme-types");
const profile=M["./theme-types"].DEFAULT_THEME_PROFILE;
add("theme-storage",{readThemeProfile:()=>profile,collectThemeAssetIds:()=>[]});
add("power-save",{usePowerSave:()=>document.getElementById("root").hasAttribute("data-power-save")});
add("use-visible-timer",{useMinuteClock:()=>new Date(),useVisibleInterval:noop});
add("custom-app-storage",{loadCustomAppIconStyles:()=>({}),loadInstalledCustomApps:()=>[]});
add("custom-app-host-api",{loadCustomAppBadges:()=>({}),runDueCustomAppTasks:async()=>0});
add("custom-app-tool-runtime",{registerCustomAppBackgroundToolExecutor:()=>noop});
add("tool-executor",{completePendingMcpOAuthCallback:async()=>({})});
add("storage-health",{startStorageNotices:()=>noop});
add("generation-recovery",{recoverInterruptedGenerations:async()=>{}});
add("reply-versions",{settleInterruptedRegenerations:async()=>{}});
add("personal-push-version",{checkPushCloudVersionDaily:async()=>false});
add("chat-sound",{startChatSoundLoop:()=>noop,installChatSoundListener:()=>noop,playChatSoundOnce:noop,setMiniChatSoundSessionId:id=>window.miniSound=id});
add("call-vibration",{startIncomingCallVibration:()=>noop});
const sessions=window.sessions=[{id:"A",contactId:"one"},{id:"B",contactId:"two"},{id:"G",isGroup:true,groupName:"海港",contactId:"group",participantIds:["two","three"]}];
const log=window.log=[],calls=window.calls=[];
add("chat-storage",{CHAT_MESSAGE_PUSHED_EVENT:"push",CHAT_REQUEST_REPLY_EVENT:"ask",loadChatSessions:()=>sessions,findChatSessionById:id=>sessions.find(x=>x.id===id),loadChatMessages:id=>log.filter(x=>x.sessionId===id),pushChatMessage:m=>log.push(m)});
add("character-storage",{loadCharacters:()=>[{id:"one",name:"晴"},{id:"two",name:"晴"},{id:"three",name:"霞"}]});
add("chat-engine",{generateChatCompletion:(s,m)=>new Promise((ok,no)=>calls.push({s,m,ok,no})),flattenCompletionResult:x=>x});
add("rich-message-parser",{parseAIResponse:text=>({parts:[{content:text}],stateValues:[]})});
M["@/components/letters/letter-envelope"]={useUnopenedLetters:()=>7,DesktopLetterEnvelope:()=>null};
M["@/components/icon-glyph"]={IconStyleContext:M.react.createContext("fine"),IconGlyph:()=>null};
M["@/components/crash-boundary"]={CrashBoundary:pass,AppCrashBoundary:pass};
M["@/components/music/mini-app-window"]={__esModule:true,default:({visible,onExpand,children})=>visible?h("div",{},h("button",{id:"expand",onClick:onExpand},"放大"),children):null};
M["@/components/chat/phone-chat-app"]={PhoneChatApp:({initialSessionId,onSessionChange})=>h("button",{id:"chat",onClick:()=>onSessionChange(sessions[0])},initialSessionId||"清單")};
M["@/components/dwelling/dwelling-app"]={DwellingApp:({onClose})=>h("button",{id:"leave",onClick:onClose},"返回")};
window.send=(name,detail)=>window.dispatchEvent(new CustomEvent(name,{detail}));
window.addEventListener("ai-call-trigger",e=>{if(e.detail.__fromBar)window.accepted=e.detail});
`+bundle("./keep-unreadable","lib/keep-unreadable.ts")+bundle("@/lib/desktop-layout-storage","lib/desktop-layout-storage.ts")+bundle("@/lib/widget-storage","lib/widget-storage.ts")+bundle("@/lib/theme-font","lib/theme-font.ts")+bundle("@/components/notice-mount","components/notice-mount.tsx");
const end=bundle("desk","components/desktop-shell.tsx")+String.raw`
M.client.createRoot(document.getElementById("root")).render(h(M.desk.DesktopShell));
`;
const widgets=production+start+bundle("@/lib/use-visible-timer","lib/use-visible-timer.ts")+String.raw`
const realDate=window.realDate=Date;
window.at=new realDate(2024,1,28,23,59,59,0).valueOf();
window.Date=class extends realDate {constructor(...a){super(...(a.length?a:[window.at]))} static now(){return window.at}};
add("real-world/types",{loadRealWorldSettings:()=>({characters:{}}),REAL_WORLD_UPDATED_EVENT:"real"});
M["@/components/ui/modal"]={ContentDialog:({title,children})=>h("div",{id:"dialog"},title,children),ConfirmDialog:()=>null};
store.set("ai_phone_widgets_v1",JSON.stringify([{id:"cal",type:"calendar",size:"2x2",page:1,row:1,col:1},{id:"clk",type:"clock",size:"2x2",page:1,row:1,col:3},{id:"cc",type:"coupleChat",size:"2x4",page:1,row:3,col:1},{id:"photo",type:"photo",size:"2x2",page:1,row:5,col:1}]));
store.set(key,JSON.stringify({page1:[],page2:[]}));
`+bundle("@/lib/couple-widget-visibility","lib/couple-widget-visibility.ts")+bundle("@/components/widgets/widget-renderer","components/widgets/widget-renderer.tsx")+end;
for(const power of [false,true]){
 const n=Number(power),label=power?"省電":"正常", data:any={};
 test("對照 "+label+" 時鐘換日、相片、編輯模式",()=>screen(power,async p=>{
 await p.waitForTimeout(580);
 const val=(sel:string)=>p.locator(sel).first().textContent();
 assert.equal(await val(".wg-cal-today"),"28");
 for(const [y,m,d,day] of [[2024,2,29,"四"],[2024,3,1,"五"],[2024,3,4,"一"],[2025,1,1,"三"]] as const){
 await p.evaluate(([y,m,d])=>{const w=window as any;w.at=new w.realDate(y,m-1,d,0,0,1).valueOf();document.dispatchEvent(new Event("visibilitychange"))},[y,m,d]);
 await p.waitForTimeout(140);
 assert.equal(await val(".wg-clock-date"),m+"月"+d+"日");assert.equal(await val(".wg-clock-weekday"),"週"+day);
 data[m+"-"+d]=[await val(".wg-calendar-ym"),await val(".wg-cal-today"),await val(".wg-calendar-eng")];
 }
 const el=p.locator(".wg-photo").first();
 let count=0;
 p.on("filechooser",()=>count++);
 await el.tap();await p.waitForTimeout(90);assert.equal(count,1);
 await el.focus();await p.keyboard.press("Enter");await p.waitForTimeout(70);data.enter=count;
 await el.locator("input").setInputFiles({name:"sample.svg",mimeType:"image/svg+xml",buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="2000"><rect width="1" height="2000"/></svg>')});
 await p.waitForTimeout(680);
 data.src=await el.locator("img").getAttribute("src");
 data.stored=await p.evaluate(()=>JSON.parse((window as any).store.get("ai_phone_widgets_v1")).find((x:any)=>x.id==="photo")?.config?.imageDataUrl);
 assert.equal(await p.locator(".wg-couple-chat").count(),0);
 const box=(await p.locator(".icon-grid-page1 .icon-item .icon-glyph-box").first().boundingBox())!;
 await p.mouse.move(box.x+box.width/2,box.y+box.height/2);await p.mouse.down();await p.waitForTimeout(580);await p.mouse.up();await p.waitForTimeout(450);
 const badge=p.locator(".wg-couple-hidden-badge");
 assert.equal(await badge.textContent(),"平常隱藏中・點我設定");
 await badge.tap();await p.waitForTimeout(180);
 data.dialog=await p.locator("#dialog").count();
 },widgets,base,780));
 for(const [a,b,key,expect] of [
 ["SH41","SH42","2-29",["2024年2月","29","today is Thu"]],
 ["SH43","SH44","3-1",["2024年3月","1","today is Fri"]],
 ["SH45","SH46","3-4",["2024年3月","4","today is Mon"]],
 ["SH47","SH48","1-1",["2025年1月","1","today is Wed"]],
 ["SH49","SH50","enter",2],
 ["SH51","SH52","dialog",1],
 ] as const)test((n?b:a)+" "+label+" "+key,()=>assert.deepEqual(data[key],expect));
 test(["SH53","SH54"][n]+" "+label+" 細長圖預覽",()=>assert.notEqual(data.src,"data:,"));
 test(["SH55","SH56"][n]+" "+label+" 細長圖存檔",()=>assert.notEqual(data.stored,"data:,"));
}
