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
 await page.addStyleTag({content:src("styles/components.css")+extra+src("styles/power-save.css")+src("styles/power-save-surfaces.css")});
 await page.evaluate(shell+libs+js);
 await page.waitForSelector("#root > div");
 await body(page);
 }finally{await page.close()}
}

const code=Object.entries({"@/lib/vn-chapter":"lib/vn-chapter.ts",
 "./model-wrap":"lib/model-wrap.ts","./vn-parser":"lib/vn-parser.ts","@/lib/vn-edit":"lib/vn-edit.ts","@/lib/vn-builtin-scenes":"lib/vn-builtin-scenes.ts","@/lib/steady-tap":"lib/steady-tap.ts","@/lib/use-page-draft":"lib/use-page-draft.ts","@/lib/bilingual-text":"lib/bilingual-text.ts","./vn-ui":"components/vn/vn-ui.tsx",
}).map(([k,p])=>bundle(k,p)).join("");
const player=bundle("player","components/vn/vn-player.tsx"),assets=bundle("assets","components/vn/vn-asset-page.tsx");
function start(power:boolean,body:(page:Page)=>Promise<void>,optionCount=0,mode="player",height=660){
 const rawContent="<content><scene>雨聲</scene><options>"+Array.from({length:optionCount},(_,i)=>"選項"+(i+1)).join("|")+"</options></content>";
 const js=code+String.raw`
 M["@/lib/vn-parser"]=M["./vn-parser"];
 const characters=[{id:"a",name:"甲"}],scenes=[{id:"s",name:"咖啡廳",characterId:"",assetId:"builtin:vn/cafe"}];
 M["@/lib/character-storage"]={loadCharacters:()=>characters};M["@/components/ui/use-character-view"]={useVisibleCharacters:()=>characters};
 M["@/lib/vn-asset-storage"]={loadVnScenes:()=>`+(mode==="assets"?"scenes":"[]")+`,loadVnSprites:()=>[],resolveVnAssetMap:async()=>({}),findAddedBuiltinScene:()=>null,checkVnSceneName:()=>null};
 M["@/lib/vn-storage"]={subscribeVnStorage:()=>()=>{},getVnStorageVersion:()=>1,isVnChapterGone:()=>false,createOrGetVnSession:()=>({id:"s",chapters:[{index:0,title:"序"}]}),loadVnMessagesForChapter:()=>`+(optionCount?JSON.stringify([{role:"assistant",id:"m",rawContent}]):"[]")+`,loadVnConfig:()=>"0"};
 `+player+assets+"M.client.createRoot(document.querySelector('#root')).render(M.react.createElement("+ (mode==="assets"?"M.assets.VnAssetPage":"M.player.VnPlayer")+",{characterId:'a',chapterIndex:0}))";
 return screen(power,body,js,src("styles/vn.css"),height);
}
const hit=async(page:Page,selector:string)=>page.locator(selector).first().evaluate((node:any)=>{
 const r=node.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
 return {top:Math.round(r.top),reachable:node.contains(document.elementFromPoint(x,y))};
});
for(const [power,choices,rename,menu] of [[false,"VN41","對照 正常","VN45"],[true,"VN42","對照 省電","VN46"]] as const){
 test("對照 排隊、新增、移除、兩個選項 "+power,async()=>{
 await start(power,async p=>{await p.locator(".vn-input-field").fill("我先走了");await p.locator('[aria-label="新增"]').tap();assert.equal(await p.locator(".vn-pending-text").textContent(),"我先走了");await p.locator('[aria-label="移除"]').tap();assert.equal(await p.locator(".vn-pending-text").count(),0)});
 await start(power,async p=>{await p.locator(".vn-text").tap();await p.waitForTimeout(360);assert.equal((await hit(p,".vn-option-btn")).reachable,true)},2);
 });
 test(choices+" 長選項列開頭無法捲回",async()=>start(power,async p=>{
 await p.locator(".vn-text").tap();await p.waitForSelector(".vn-options");assert.equal(await p.locator(".vn-option-btn").count(),16);
 await p.mouse.move(180,250);await p.mouse.wheel(0,-1600);await p.waitForTimeout(420);
 const r=await hit(p,".vn-option-btn");assert.ok(r.reachable,JSON.stringify(r));
 },16));
 test(rename+" 可以點到改名輸入框",async()=>start(power,async p=>{
 await p.locator('[data-kind="scene"]').tap();await p.getByText("改名",{exact:true}).tap();await p.waitForSelector(".vna-naming-input");await p.waitForTimeout(400);
 const r=await hit(p,".vna-naming-input");assert.ok(r.reachable,JSON.stringify(r));
 },0,"assets"));
 test(menu+" 短視窗更多選單末項無法捲到",async()=>start(power,async p=>{
 await p.locator('[aria-label="更多"]').tap();await p.locator(".vn-menu").waitFor();await p.mouse.move(235,210);await p.mouse.wheel(0,600);await p.waitForTimeout(330);
 const r=await hit(p,'[title="歸檔章節"]');assert.ok(r.top<252,JSON.stringify(r));
 },0,"player",252));
}
