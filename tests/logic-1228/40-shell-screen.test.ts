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
const run=(power:boolean,init:string,cb:(p:Page)=>Promise<void>)=>screen(power,async p=>{await p.waitForTimeout(150);await cb(p)},production+start+init+end,base,780);
const cases=[
 ["SH01","SH02"],["SH03","SH04"],["SH05","SH06"],["SH07","SH08"],["SH09","SH10"],["SH11","SH12"],["SH13","SH14"],
 ["SH15","SH16"],["SH17","SH18"],["SH19","SH20"],["SH21","SH22"],["SH23","SH24"],["SH25","SH26"],["SH27","SH28"],
 ["SH29","SH30"],["SH31","SH32"],["SH33","SH34"],["SH35","SH36"],["SH37","SH38"],["SH39","SH40"],["SH41","SH42"]
];
for(const power of [false,true]){
 const n=power?2:1, t=power?"省電":"正常",r:any={};
 const check=(i:number,label:string,value:any)=>test(cases[(i-1)/2][n-1]+" "+t+label,()=>assert.deepEqual(r[i],value));
 test("對照 "+t+" 桌面控制和來電掛載",async()=>{
 await run(power,'store.set("ai_phone_widgets_v1","[]");',async p=>{
 assert.equal(await p.locator('[data-ui="phone-screen"]').getAttribute('data-ui-motion')==="off",power);
 const notice=async(id:string,name:string)=>p.evaluate(([id,name])=>(window as any).send("ai-chat-message-notice",{sessionId:id,senderName:name,body:id}),[id,name]);
 const call=async(id:string,name:string)=>p.evaluate(([id,name])=>(window as any).send("ai-call-trigger",{sessionId:id,type:"voice",characterName:name}),[id,name]);
 await notice("A","😀星");await p.waitForSelector(".chat-message-notice-bar");
 r[1]=await p.locator(".chat-message-notice-avatar").textContent();
 await p.evaluate(()=>{
   const el=document.querySelector(".chat-message-notice-bar")!;
   for(const [type,y] of [["pointerdown",100],["pointermove",30],["pointerup",30]] as const)el.dispatchEvent(new PointerEvent(type,{pointerId:1,clientY:y,bubbles:true}));
 });
 await p.waitForTimeout(28); await notice("B","晴");await p.waitForTimeout(42);
 assert.equal(await p.locator(".chat-message-notice-body").textContent(),"B");
 await p.waitForTimeout(190);
 r[3]=await p.locator(".chat-message-notice-body").allTextContents();
 await call("G","晴");await p.waitForSelector(".incoming-call-bar");
 r[5]=await p.evaluate(()=>(window as any).log[0]?.senderCharacterId);
 await p.getByLabel("拒接").tap();await p.waitForTimeout(60);
 assert.equal(await p.evaluate(()=>(window as any).calls.length),1);
 await p.evaluate(()=>(window as any).calls[0].ok("明天見"));await p.waitForTimeout(60);
 r[7]=await p.evaluate(()=>(window as any).log.filter((x:any)=>x.content==="明天見"&&!x.senderCharacterId).length);
 await call("A","晴");await p.getByLabel("拒接").tap();await p.waitForTimeout(60);
 await p.evaluate(()=>{const w=window as any;w.sessions.splice(0,1);w.calls.at(-1).ok("晚到")});await p.waitForTimeout(65);
 r[9]=await p.evaluate(()=>(window as any).log.some((x:any)=>x.content==="晚到"));
 await call("B","晴");await p.getByLabel("拒接").tap();await p.waitForTimeout(60);
 await p.evaluate(()=>(window as any).calls.at(-1).no(Error("斷線")));await p.waitForTimeout(75);
 r[11]=await p.evaluate(()=>!!document.querySelector('.phone-shell-notice,[role=alert]')||(window as any).log.at(-1).role!=="user");
 await call("G","霞");await p.getByLabel("接聽").tap();await p.waitForTimeout(720);
 assert.equal(await p.locator("#chat").textContent(),"G");
 r[13]=await p.evaluate(()=>(window as any).accepted.characterName??"");
 });
 });
 check(1,"通知頭像","😀");
 check(3,"滑走 A 時 B 到達",["B"]);
 check(5,"群來電同名","two");
 check(7,"群聊拒接回覆歸屬",0);
 check(9,"拒接後刪除",false);
 check(11,"拒接生成失敗",true);
 check(13,"接聽轉接保留名字","霞");
}
for(const power of [false,true]){
 const t=power?"省電":"正常",r:any={};
 const check=(i:number,label:string,value:any)=>test(cases[(i-1)/2][+power]+" "+t+label,()=>assert.deepEqual(r[i],value));
 test("對照 "+t+" 桌面佈局、資料夾與小窗",async()=>{
 await run(power,`
 store.set("ai_phone_widgets_v1","[]");
 store.set(fk,JSON.stringify({"folder:a":{icons:["music","diary"],name:"記事"}}));
 store.set(dk,JSON.stringify(["letters","settings"]));
 store.set(key,JSON.stringify({page1:[{id:"folder:a",row:1,col:1},{id:"chat",row:1,col:2}],page2:[{id:"chat",row:1,col:2}]}));
 `,async p=>{
 const ids=(name:string)=>p.locator('[data-flip-id="icon:'+name+'"]');
 assert.equal(await ids("letters").count(),1);
 r[15]=await ids("letters").locator(".desktop-icon-badge").allTextContents();
 r[17]=await ids("chat").count();
 await ids("folder:a").first().evaluate((el:HTMLElement)=>el.click());
 const input=p.locator(".folder-name-input");
 await input.fill("  小屋  ");await input.press("Enter");await p.waitForTimeout(35);
 assert.equal(await ids("folder:a").innerText(),"小屋");
 r[19]=await input.inputValue();
 await input.fill("  ");await input.press("Enter");await p.waitForTimeout(35);
 assert.equal(await ids("folder:a").innerText(),"資料夾");
 r[21]=await input.inputValue();
 await input.fill("改名中");await input.evaluate(el=>el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,bubbles:true})));
 r[23]=await input.evaluate(el=>document.activeElement===el);
 await p.locator(".folder-overlay").evaluate((el:HTMLElement)=>el.click());
 await p.waitForTimeout(50);
 const swipe=async(type:string,dx:number)=>{
 await p.mouse.move(254,272);await p.mouse.down();await p.mouse.move(254-dx,272,{steps:5});
 if(type==="pointercancel") await p.locator(".phone-workspace").evaluate(el=>el.dispatchEvent(new PointerEvent("pointercancel",{bubbles:true,pointerId:1})));
 await p.mouse.up();await p.waitForTimeout(65);return p.locator(".dot.active").getAttribute("aria-label");
 };
 assert.equal(await swipe("pointerup",30),"第1頁");
 assert.equal(await swipe("pointerup",202),"第2頁");
 assert.equal(await swipe("pointerup",-191),"第1頁");
 r[25]=await swipe("pointercancel",180);
 await p.evaluate(()=>(window as any).send("open-mini-chat",{}));await p.locator("#chat").evaluate((el:HTMLElement)=>el.click());
 assert.equal(await p.evaluate(()=>(window as any).miniSound),"A");
 await p.locator("#expand").evaluate((el:HTMLElement)=>el.click());await p.waitForTimeout(60);
 r[27]=await p.evaluate(()=>(window as any).miniSound);
 await p.evaluate(()=>(window as any).send("open-app",{appId:"dwelling"}));
 await p.locator("#leave").evaluate((el:HTMLElement)=>el.click());await p.waitForTimeout(70);
 r[29]=await p.locator("#leave").count();
 await p.evaluate(()=>(window as any).send("open-app",{appId:"removed"}));await p.waitForTimeout(70);
 r[31]=await p.locator(".phone-swipe-layer,.phone-shell-notice").count()>0;
 });
 });
 check(15,"底欄未讀",["7"]);check(17,"跨頁同一圖示",1);
 check(19,"修剪後名稱","小屋");check(21,"空白名","資料夾");check(23,"組字確認不失焦",true);
 check(25,"取消滑動","第1頁");check(27,"放大小窗清音效",null);check(29,"棲所離開時保留背景",1);check(31,"開啟已移除的入口",true);
}
for(const power of [false,true]){
 const t=power?"省電":"正常",r:any={};
 const check=(i:number,label:string,value:any)=>test(cases[(i-1)/2][+power]+" "+t+label,()=>assert.deepEqual(r[i],value));
 test("對照 "+t+" 滿頁拖放與實際座標",async()=>{
 await run(power,`
 store.set("ai_phone_widgets_v1","[]");
 const all=Object.keys(get("@/lib/desktop-config").ICONS).filter(x=>!["settings","theme"].includes(x));
 store.set(dk,JSON.stringify(["settings","theme"]));
 store.set(key,JSON.stringify({page1:all.slice(0,24).map((id,i)=>({id,row:1+Math.floor(i/4),col:1+i%4}))}));
 `,async p=>{
 const pos=async (s:string)=>{const b=await p.locator(s).first().boundingBox();if(!b)throw Error(s);return [b.x+b.width/2,b.y+b.height/2] as const};
 const a=await pos('.dock-item'),b=await pos('.icon-grid-page1 .icon-glyph-box:nth-child(1)');
 const target=await pos('.icon-grid-page1 .icon-item:nth-child(6) .icon-glyph-box');
 assert.equal(await p.locator(".icon-grid-page1 .icon-item").count(),24);
 console.log(a,b,target);
 await p.mouse.move(...a);await p.mouse.down();await p.waitForTimeout(570);
 await p.waitForSelector(".phone-workspace.edit-mode");
 await p.mouse.move(a[0],a[1]-9);
 // First contact with a corner. No merge. The destination page has no spare cell.
 await p.mouse.move(target[0]-35,target[1]-35);await p.waitForTimeout(95);
 assert.equal(await p.locator(".drop-indicator").count(),1);
 await p.mouse.up();await p.waitForTimeout(600);
 r[33]=await p.locator('.dock [data-flip-id="icon:settings"],.icon-grid [data-flip-id="icon:settings"]').count();
 r[35]=await p.evaluate(()=>JSON.parse((window as any).store.get("ai_phone_dock_layout_v1")).includes("settings"));
 const orig=(await p.locator(".icon-grid-page1 .icon-item").first().getAttribute("data-flip-id"))!;
 await p.mouse.move(...b);await p.mouse.down();await p.mouse.move(b[0]+10,b[1]);await p.mouse.move(...target);await p.waitForTimeout(245);
 assert.equal(await p.locator(".merge-target").count(),1);
 await p.locator(".phone-workspace").evaluate(el=>el.dispatchEvent(new PointerEvent("pointercancel",{pointerId:1,bubbles:true})));
 await p.mouse.up();await p.waitForTimeout(400);
 r[37]=await p.locator('.icon-grid [data-flip-id="'+orig+'"]').count();
 r[39]=await p.locator(".folder-glyph-box").count();
 });
 });
 check(33,"已滿仍移除來源",1);check(35,"已滿後保存位置",true);check(37,"取消成組仍能看原圖示",1);check(39,"取消成組不建資料夾",0);
}
