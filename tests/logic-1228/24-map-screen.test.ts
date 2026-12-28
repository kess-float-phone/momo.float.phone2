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

const ink=Object.entries({"./map-ink-stamps":"lib/map-ink-stamps.ts","@/lib/map-ink":"lib/map-ink.ts","@/lib/map-ink-paint":"lib/map-ink-paint.ts","@/lib/map-label-layout":"lib/map-label-layout.ts","./map-ink-art":"components/map/map-ink-art.tsx","map":"components/map/map-renderer.tsx","stream":"components/map/map-text-stream.tsx"}).map(([k,p])=>bundle(k,p)).join("");
const setup=ink+`
const h=M.react.createElement,root=M.client.createRoot(document.querySelector("#root"));
const world={id:"a",createdAt:"x",skeleton:{world:{name:"城"},mapInput:{regions:[]}},renderedMap:{
gridWidth:120,gridHeight:90,scale:10,outerContourPath:"M 100 100 L 1100 100 L 1100 800 L 100 800 Z",
l1Nodes:[{id:"here",x:600,y:450,nameCn:"城"},{id:"far",x:740,y:450,nameCn:"塔"}],l2Nodes:[],l3Nodes:[{name:"小屋",x:630,y:450}],edges:[["here","far"],["l3_0","here"]],trunkRoutes:[{path:"M 600 450 L 740 450"}],branchL2Routes:[],branchL3Routes:[{path:"M 600 450 L 630 450"}]}};
window.draw=(len,loading=false)=>root.render(h("div",{className:"adv-page adventure-shell","data-adventure-theme":"0"},
h("div",{className:"adv-sheet",style:{maxHeight:300}},h(M.stream.default,{loading,messages:Array.from({length:len},(_,i)=>({id:String(i),type:"character",speaker:"🌸桃",text:"訊息"+i+"。"}))}))));
window.show=()=>root.render(h("div",{className:"adv-page adventure-shell","data-adventure-theme":"0"},h("div",{className:"adv-cover"},h("div",{className:"adv-cover-map"},h(M.map.default,{world,currentNodeId:"here",visitedNodes:["here"],discoveredNodes:["here","far","l3_0"],people:[{nodeId:"here",name:"🌸桃"}],onNodeClick:id=>window.pick=id})))));
`;
const scene=(power:boolean,body:(p:Page)=>Promise<void>,s="show()")=>screen(power,body,setup+s,src("components/map/map.css"));
async function center(p:Page,i:number){
 await p.waitForSelector('.ink-map[data-wait="false"]');const b=await p.locator(".ink-spot > circle[fill=transparent]").nth(i).boundingBox();if(!b)throw Error("no node");
 return [Math.round(b.x+b.width/2),Math.round(b.y+b.height/2)] as const;
}
for(const [power,tap,road,emoji,avatar,scroll,font] of [[false,"AV48","AV50","AV52","AV54","AV56","AV58"],[true,"AV49","AV51","AV53","AV55","AV57","AV59"]] as const){
 test("對照 拖曳後點遠端地點、縮放 "+power,()=>scene(power,async p=>{
 const [x,y]=await center(p,1);await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+25,y,{steps:4});await p.mouse.up();await p.waitForTimeout(100);
 assert.equal(await p.evaluate("window.pick"),undefined);const [u,v]=await center(p,1);assert.ok(u>x);await p.touchscreen.tap(u,v);assert.equal(await p.evaluate("window.pick"),"far");
 const before=(await center(p,1))[0]-(await center(p,0))[0];await p.mouse.wheel(0,-200);await p.waitForTimeout(150);assert.ok((await center(p,1))[0]-(await center(p,0))[0]>before);
 }));
 test(tap+" 點所在地被鄰點攔截",()=>scene(power,async p=>{const [x,y]=await center(p,0);await p.waitForTimeout(power?0:1050);await p.touchscreen.tap(x,y);assert.equal(await p.evaluate("window.pick"),"here")}));
 test(road+" 已發現的小地點沒路",()=>scene(power,async p=>{await center(p,0);assert.equal(await p.locator(".ink-road").count(),2)}));
 test(emoji+" 地圖頭像",()=>scene(power,async p=>{await center(p,0);assert.equal(await p.locator(".ink-initial").textContent(),"🌸")}));
 test(avatar+" 對話頭像",()=>scene(power,async p=>{assert.equal(await p.locator(".adv-stream > div > div > div").first().textContent(),"🌸")},"draw(1)"));
 test(scroll+" 回溯到短紀錄後首筆新回覆",()=>scene(power,async p=>{
 const top=()=>p.locator(".adv-stream").evaluate((n:any)=>n.scrollTop);await p.waitForTimeout(550);assert.ok(await top()>0);
 await p.evaluate("draw(12)");await p.waitForTimeout(100);await p.locator(".adv-stream").evaluate((n:any)=>n.scrollTop=0);await p.evaluate("draw(13)");await p.waitForTimeout(380);assert.ok(await top()>0);
 },"draw(30)"));
 test(font+" 字級設定不重算",()=>scene(power,async p=>{await center(p,0);const f=()=>p.locator(".ink-name").first().getAttribute("font-size");const old=Number(await f());await p.evaluate('document.querySelector("#root").style.setProperty("--app-text-scale","1.5")');await p.waitForTimeout(150);assert.equal(Number(await f()),old*1.5)}));
 test("對照 回覆中上滑保留位置 "+power,()=>scene(power,async p=>{
 await p.waitForTimeout(580);const stream=p.locator(".adv-stream");const y=()=>stream.evaluate((n:any)=>n.scrollTop);const before=await y();await stream.hover();await p.mouse.wheel(0,-500);await p.waitForTimeout(250);const at=await y();assert.ok(at<before);
 await p.evaluate("draw(35,true)");await p.waitForTimeout(600);assert.equal(await y(),at);
 },"draw(30,true)"));
}
