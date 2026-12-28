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
 page.setDefaultTimeout(3600);
 await page.route("**/*",r=>r.abort());
 await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}.phone-shell{position:absolute;inset:0;overflow:hidden;--home-bar:20px;--float-art-serif-regular:serif;--float-art-serif:serif}</style><div id="root" class="phone-shell" '+(power?'data-power-save="" data-ui-motion="off"':'data-ui-motion="on"')+'></div>');
 await page.addStyleTag({content:src("styles/components.css")+extra+"\n"+src("styles/power-save.css")+"\n"+src("styles/power-save-surfaces.css")});
 await page.evaluate(shell+libs+js);
 await page.waitForSelector("#root > section");
 await body(page);
 }finally{await page.close()}
}

const css=["checkphone","checkphone-art","xiaohongshu"].map(x=>src("styles/"+x+".css")).join("\n");
const js=bundle("@/lib/bilingual-text","lib/bilingual-text.ts")+bundle("@/components/checkphone/checkphone-bilingual-text","components/checkphone/checkphone-bilingual-text.tsx")+bundle("@/lib/number-draft","lib/number-draft.ts")+String.raw`
M["@/lib/character-storage"]={loadCharacters:()=>[]};
M["@/lib/character-view"]={hiddenIdsIn:()=>[],isHiddenIn:()=>false,orderByCharacter:x=>x};
M["@/components/ui/use-character-view"]={useCharacterView:()=>0,useVisibleCharacters:()=>[]};
const mk=(id,type="post")=>({type,id:String(id),source:"user",authorId:"user",authorName:"甲",title:"標題"+id,body:"內文"+id,likeCount:0,commentCount:0,saveCount:0,liked:false,saved:false,comments:[],tags:[],recentLikeNames:[],recentSaveNames:[],createdAt:new Date(Date.now()-id*1000).toISOString()});
const settings={participantCharacterIds:[],sendToCharacterProbability:0,collapseBilingualTranslation:true};
M["@/lib/xiaohongshu-types"]={DEFAULT_XIAOHONGSHU_SETTINGS:settings};
window.__name=f=>f;window.saved={notes:[mk(1,"video"),mk(2,"video"),...Array.from({length:30},(_,i)=>mk(i+10))],settings,notifications:[],feedHiddenNoteIds:[],profile:{nickname:"甲",gender:"female"},userInteractions:{likedNoteIds:[],commentedNoteIds:[],savedNoteIds:[]},socialGraph:{followers:[],following:[]}};
M["@/lib/xiaohongshu-storage"]={loadXiaohongshuState:()=>window.saved,saveXiaohongshuState:s=>window.saved=s};
M["lucide-react"]=M["@phosphor-icons/react"]=new Proxy({},{get:()=>({size})=>M.react.createElement("svg",{width:size,height:size})});
`+bundle("x","components/xiaohongshu/xiaohongshu-app.tsx")+'M.client.createRoot(document.querySelector("#root")).render(M.react.createElement(M.x.XiaohongshuApp,{onClose(){}}));';
const video=async(page:Page)=>{
 await page.getByText("影片",{exact:true}).tap();await page.locator(".cp-xhs-note-card").first().tap();await page.waitForSelector(".cp-xhs-video-meta h3");assert.equal(await current(page),"標題1")
};
const current=(p:Page)=>p.locator(".cp-xhs-video-meta h3").first().textContent();
const swipe=async(p:Page,delta:number,cancel=false)=>{
 await p.locator(".cp-xhs-video-detail-screen").evaluate((el,{delta,cancel})=>{
  const event=(type:string,y:number)=>{const t=new Touch({identifier:1,target:el,clientX:125,clientY:y});el.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,changedTouches:[t],touches:/end|cancel/.test(type)?[]:[t]}))};
  event("touchstart",400);event("touchmove",400-delta);event(cancel?"touchcancel":"touchend",400-delta)
 },{delta,cancel});await p.waitForTimeout(300)
};
for(const [power,cancel,back,gender] of [[false,"XS106","XS108","XS110"],[true,"XS107","XS109","XS111"]] as const){
 const mode=power?"省電":"正常";
 const run=(f:(p:Page)=>Promise<void>)=>screen(power,f,js,css);
 test("對照 "+mode+" 影片 55/56",()=>run(async p=>{await video(p);await swipe(p,55);assert.equal(await current(p),"標題1");await swipe(p,56);assert.equal(await current(p),"標題2")}));
 test(cancel+" "+mode+" 系統取消手勢",()=>run(async p=>{await video(p);await swipe(p,75,true);assert.equal(await current(p),"標題1")}));
 test(back+" "+mode+" 滾輪後立刻返回",()=>run(async p=>{await video(p);await p.locator(".cp-xhs-video-detail-screen").dispatchEvent("wheel",{deltaY:80,deltaX:0});await p.evaluate(()=>document.querySelector<HTMLButtonElement>('[aria-label="返回"]')!.click());await p.locator(".cp-xhs-note-card").first().waitFor({state:"attached",timeout:160});await p.waitForTimeout(320);assert.equal(await p.locator(".cp-xhs-video-detail-screen").count(),0)}));
 test("對照 "+mode+" 滑至頁尾、打開、按讚",()=>run(async p=>{await p.locator(".cp-xhs-scroll").evaluate(el=>el.scrollTop=el.scrollHeight);await p.waitForFunction(()=>document.querySelectorAll(".cp-xhs-note-card").length===30);await p.locator(".cp-xhs-note-card").last().tap();await p.locator('[aria-label="按讚"]').first().tap();assert.equal(await p.evaluate(()=>(window as any).saved.notes.filter((x:any)=>x.liked).length),1)}));
 test(gender+" "+mode+" female 兩項都亮",()=>run(async p=>{await p.locator(".cp-xhs-tab").last().tap();await p.getByText("編輯資料",{exact:true}).first().tap();await p.waitForSelector(".xhs-profile-edit-gender");assert.equal(await p.locator(".xhs-profile-edit-gender .is-active").count(),1)}))
}
