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
 await page.waitForFunction("window.ready===true");
 await body(page);
 }finally{await page.close()}
}

const js=String.raw`
window.__name=f=>f;document.getElementById("root").dataset.ui="phone-screen";window.notes=[];window.calls=[];window.confirm=()=>true;
Object.defineProperty(window,"indexedDB",{value:undefined});addEventListener("global-notice",e=>notes.push(e.detail));
const settings={nickname:"夥伴",avatarImage:""};
M["@/lib/mascot-settings"]={getMascotSettingsSnapshot:()=>settings,resolveMascotImageRef:async()=>"",subscribeMascotSettings:()=>()=>{}};
M["@/lib/media-cache-storage"]={loadMediaObjectUrl:async()=>null};M["@/lib/css-asset-tools"]={NINE_SLICE_CALIBRATION_EVENT:"mascot:nine-slice-calibration"};M["@/components/widgets/diy-widget-renderer"]={DIY_WIDGET_GUARD_STYLE:""};
M["./mascot-prompts"]={PAGE_GREETINGS:{desktop:"你好"}};
M["./mascot-tools"]={loadExpandedPackages:()=>[],clearExpandedPackages:()=>{}};
M["./mascot-engine"]={mascotChatWithTools:async(c,h)=>{calls.push({c,h});await window.hold;return {protocol:"text",toolCalls:[],toolFetches:[],reply:["舊回覆"],rawAssistant:"舊回覆"}}};
`+bundle("./clip-text","lib/clip-text.ts")+["state","context","events","chat-store"].map(n=>bundle("./mascot-"+n,"lib/mascot-"+n+".ts")+'M["@/lib/mascot-'+n+'"]=M["./mascot-'+n+'"];').join("")+bundle("app","components/mascot/mascot-float.tsx")+bundle("preview","components/mascot/mascot-preview-host.tsx")+String.raw`
window.st=M["./mascot-state"];window.db=M["./mascot-chat-store"];window.ev=M["./mascot-events"];
window.wb=t=>ev.notifyMascotPageContext({label:t,mode:"editing",page:"worldbook",fields:{worldbookName:t,boundCharacters:t}});
window.root=M.client.createRoot(document.getElementById("root"));root.render(M.react.createElement("div",null,M.react.createElement(M.app.MascotFloat),M.react.createElement(M.preview.MascotPreviewHost)));
window.ball=()=>st.activateMascot(new DOMRect(20,20,60,60));
window.cal=()=>{let d={request:{initial:{sliceLeft:8,sliceTop:8,sliceRight:8,sliceBottom:8,displayLeft:4,displayRight:4,displayTop:4,displayBottom:4,paddingLeft:8,paddingRight:8,paddingTop:8,paddingBottom:8},width:80,height:80,label:"甲",mediaRef:"假圖"},handled:false,resolve:x=>window.result=x,reject:()=>window.rejected=true};dispatchEvent(new CustomEvent("mascot:nine-slice-calibration",{detail:d}));return d.handled};
setTimeout(()=>{window.ready=true},120);
`;
function pair(ids:string,label:string,body:(p:Page)=>Promise<void>,open=true){
 ids.split(" ").forEach((id,i)=>test(id+" "+(i?"省電":"正常")+" "+label,()=>screen(!!i,async p=>{
 if(open){await p.evaluate("ball()");await p.locator(".mascot-float").tap();await p.waitForTimeout(310)}await body(p);
 },js)));
}
const input=(p:Page)=>p.locator(".mascot-chat-input");
const tap=async(p:Page,label:string)=>p.getByText(label,{exact:true}).tap();
const reset=async(p:Page)=>{await p.getByLabel("展開").tap();await tap(p,"新對話");await p.waitForTimeout(120)};
const pick=(p:Page,n=1,mimeType="image/gif")=>p.locator("input[type=file]").setInputFiles(Array.from({length:n},(_,i)=>({name:i+".gif",mimeType,buffer:Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==","base64")})));
const send=async(p:Page)=>{await p.getByLabel("傳送",{exact:true}).tap();await p.waitForFunction("calls.length>0")};
pair("MA01 MA02","收起時 DIY 預覽",async p=>{
 const handled=await p.evaluate('ev.requestDiyWidgetPreview({name:"甲",size:"1x1",htmlString:"測試"})');await p.waitForTimeout(160);
 assert.ok(!handled||await p.locator("iframe").count()===1);
},false);
pair("MA03 MA04","收起時九宮格",async p=>{const handled=await p.evaluate("cal()");await p.waitForTimeout(160);assert.ok(!handled||await p.locator(".mascot-nine-dialog").count()===1)},false);
pair("MA05 MA06","上一個預覽延遲到下一頁",async p=>{await p.evaluate('ev.requestDiyWidgetPreview({name:"甲",size:"1x1",htmlString:"測試"});wb("乙");ball()');await p.locator(".mascot-float").waitFor();assert.equal(await p.locator("iframe").count(),0)},false);
pair("MA07 MA08","切世界書需重新確認",async p=>{await p.evaluate('wb("甲")');await tap(p,"確認");await input(p).waitFor();await p.evaluate('ev.notifyMascotPageContext({page:"worldbook",mode:"viewing",label:"世界書列表",fields:{}})');await p.waitForTimeout(80);await p.evaluate('wb("乙")');await p.waitForTimeout(120);assert.equal(await p.locator(".mascot-confirm").count(),1)});
pair("MA09 MA10","舊對話復活",async p=>{
 await p.evaluate('window.hold=new Promise(r=>window.finish=r);true');await input(p).fill("舊內容");await send(p);await reset(p);await p.evaluate('finish()');await p.waitForFunction("!db.getMascotChatSnapshot().isThinking");assert.doesNotMatch(await p.evaluate<string>('JSON.stringify(db.getMascotChatSnapshot().messages)'),/舊內容/);
});
pair("MA11 MA12","新對話標題舊字",async p=>{await input(p).fill("舊約定");await send(p);await reset(p);assert.notEqual(await p.evaluate("db.getMascotChatSnapshot().sessions[0].title"),"舊約定")});
pair("MA13 MA14","新對話帶舊文字",async p=>{await input(p).fill("舊字");await reset(p);assert.equal(await input(p).inputValue(),"")});
pair("MA15 MA16","新對話帶舊圖",async p=>{await pick(p);await p.locator(".mascot-pending-image-item").waitFor();await reset(p);await input(p).fill("第二題");await send(p);assert.equal(await p.evaluate("calls[0].h.at(-1).images?.length??0"),0)});
pair("MA17 MA18","第一則長按選單",async p=>{
 const el=p.locator(".mascot-msg-bubble").first();await el.dispatchEvent("pointerdown",{pointerType:"touch",clientX:10,clientY:10});await p.waitForTimeout(540);await el.dispatchEvent("pointerup");const b=p.locator(".mascot-msg-context-menu button").last();await b.waitFor({state:"attached"});assert.ok(await b.evaluate(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}));
});
pair("MA19 MA20","取消長按還是收回",async p=>{const el=p.locator(".mascot-float");const box=(await el.boundingBox())!;await p.mouse.move(box.x+20,box.y+20);await p.mouse.down();await el.dispatchEvent("pointercancel");await p.waitForTimeout(980);assert.equal(await p.evaluate("st.getMascotState()"),"floating")});
pair("MA21 MA22","旋轉後找不到球",async p=>{const el=p.locator(".mascot-float");const b=(await el.boundingBox())!;await p.mouse.move(b.x+20,b.y+20);await p.mouse.down();await p.mouse.move(160,580,{steps:5});await p.mouse.up();await p.setViewportSize({width:660,height:360});await p.waitForTimeout(200);const r=(await el.boundingBox())!;assert.ok(r.y<360,JSON.stringify(r))});
pair("MA23 MA24","五張少一張無提示",async p=>{await pick(p,5);await p.waitForFunction('document.querySelectorAll(".mascot-pending-image-item").length===4');assert.ok(await p.evaluate("notes.length"))});
pair("MA25 MA26","非圖被當成圖片",async p=>{await p.locator("input[type=file]").setInputFiles({name:"文字.txt",mimeType:"text/plain",buffer:Buffer.from("測試")});await p.waitForTimeout(250);assert.equal(await p.locator(".mascot-pending-image-item").count(),0)});
pair("MA27 MA28","讀圖晚到",async p=>{await p.evaluate('window.FileReader=class{readAsDataURL(){this.result="data:image/gif;base64,YQ==";window.finish=()=>this.onload()}}');await pick(p);await input(p).fill("看這張");await send(p);await p.evaluate("finish()");await p.waitForTimeout(120);assert.equal(await p.locator(".mascot-pending-image-item").count(),0)});
pair("對照 對照","傳送中心能夠點到",async p=>{const b=p.locator(".mascot-chat-send");assert.ok(await b.evaluate(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}))});
pair("MA31 MA32","無圖也可確認校準",async p=>{await p.evaluate("cal()");await tap(p,"3 留白");await tap(p,"確認校準");await p.waitForTimeout(120);assert.ok(!await p.evaluate("window.result"))});
pair("對照 對照","收起仍能預覽狀態列",async p=>{assert.equal(await p.evaluate('ev.requestStatusBarPreview({displayName:"甲",renderHtml:"示例"})'),true);await tap(p,"關閉")},false);
pair("對照 對照","空白、表情、捲動、4 張、移除與返回",async p=>{
 await input(p).fill("   ");await p.locator(".mascot-chat-send").tap();assert.equal(await p.evaluate("calls.length"),0);
 await pick(p,4);await p.waitForFunction('document.querySelectorAll(".mascot-pending-image-item").length===4');await p.getByLabel("刪除").first().tap();
 await input(p).fill(" -1.5 0 １,０００😀 ");await send(p);assert.equal(await p.evaluate("calls[0].h.at(-1).images.length"),3);assert.equal(await p.evaluate("calls[0].h.at(-1).text"),"-1.5 0 １,０００😀");
 await p.evaluate('db.setMascotMessages(Array.from({length:40},(_,i)=>({role:"user",text:"長".repeat(100)+i})))');await p.waitForTimeout(850);const list=p.locator(".mascot-chat-messages");const prev=await list.evaluate(e=>e.scrollTop);await list.hover();await p.mouse.wheel(0,-600);await p.waitForTimeout(240);assert.ok(await list.evaluate(e=>e.scrollTop)<prev);
});
