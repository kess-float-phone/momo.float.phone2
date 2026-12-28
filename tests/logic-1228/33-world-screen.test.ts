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
 page.setDefaultTimeout(3400);
 await page.route("**/*",r=>r.abort());
 await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}.phone-shell{position:absolute;inset:0;overflow:hidden;--home-bar:20px;--float-art-serif-regular:serif;--float-art-serif:serif}</style><div id="root" class="phone-shell" '+(power?'data-power-save="" data-ui-motion="off"':'data-ui-motion="on"')+'></div>');
 await page.addStyleTag({content:src("styles/components.css")+extra+"\n"+src("styles/power-save.css")+"\n"+src("styles/power-save-surfaces.css")});
 await page.evaluate(shell+libs+js);
 await page.waitForSelector("#root > div");
 await body(page);
 }finally{await page.close()}
}

const css=src("styles/world-builder.css");
const js=String.raw`
window.__name=f=>f;const R=M.react,W=window;
M.three={};(function(exports){`+src("node_modules/three/build/three.cjs")+String.raw`
})(M.three);
let cache=new Map(),loaded=false;
M["@/lib/kv-db"]={kvSet:(k,v)=>cache.set(k,v),kvGet:k=>cache.get(k),hydrateKvDb:()=>new Promise(r=>W.hydrate=()=>{cache.set("wb-settings",JSON.stringify({snap:true,avatarMotion:false}));cache.set("wb-tripo-api-key","test-saved");r()})};
M["@/lib/desktop-config"]={APP_PLAIN_DESCRIPTIONS:{}};
M["@/lib/character-storage"]={loadCharacters:()=>[{id:"a",name:"甲"},{id:"b",name:"乙"}]};
M["@/components/ui/use-character-view"]={useVisibleCharacters:(_,x)=>x};
M["next/dynamic"]={default:()=>props=>{W.current=props;R.useEffect(()=>{props.onSceneMounted()},[]);return R.createElement("button",{id:"floor",style:{position:"fixed",top:"200px",left:"10px"},onClick:()=>props.onPlace([0,0,0])},"地面")}};
M["./thumbnail-generator"]={getThumbnail:async()=>""};
M["./model-optimize"]={optimizeModelBlob:async b=>b};
W.saved=[];W.placed=[];W.records=[];W.leaves=0;W.close=()=>W.leaves++;
const delay=W.setTimeout;W.setTimeout=(f,t,...args)=>t===250?0:delay(f,t===8000?1:t,...args);
M["./model-db"]={getAllModels:async()=>[],saveModel:async m=>{W.saved.push(m)}};
M["./scene-db"]={saveScene:async(name,o)=>{W.records.push({name,objects:o,id:"x",updatedAt:Date.now()})},getAllScenes:async()=>W.records.slice()};
W.fetch=async(url,o)=>url.endsWith("/generate")?Response.json({taskId:"t"}):url.includes("/status/")?Response.json({status:"success",modelUrl:"test"}):new Response("synthetic");
`+["scene-store","generate-flow","WbConfirm","GenerateModal","ImportModal","SceneSaveLoadModal","SettingsModal","ModelPalette","PropertyPanel","WorldBuilder"].map(n=>bundle("./"+n,"components/world-builder/"+n+(/^[A-Z]/.test(n)?".tsx":".ts"))).join("")+String.raw`
M.client.createRoot(document.querySelector("#root")).render(R.createElement(M["./WorldBuilder"].default));
`;
const tap=async(p:Page,v:string)=>p.getByText(v,{exact:true}).first().tap();
async function boot(p:Page){
 await p.waitForSelector(".wb-initial-boot",{state:"hidden"});await p.evaluate(()=>(window as any).hydrate());
 await p.waitForFunction(()=>(window as any).current.characterNameById.size===2);
}
async function lamp(p:Page){
 await boot(p);await tap(p,"燈光");await tap(p,"聚光燈");await p.locator("#floor").tap();await p.waitForSelector(".wb-float-panel");
}
const count=(p:Page)=>p.evaluate(()=>(window as any).current.objects.length);
const pair=(a:string,b:string,name:string,body:(p:Page)=>Promise<void>)=>[a,b].forEach((k,i)=>test(k+" "+(i?"省電 ":"正常 ")+name,()=>screen(!!i,body,js,css)));
pair("WD09","WD10","只調光按返回",async p=>{
 await lamp(p);await tap(p,"儲存場景");await p.locator(".wb-scene-modal input").fill("屋");await tap(p,"儲存");await p.waitForSelector(".wb-scene-modal",{state:"hidden"});
 await p.locator(".wb-float-panel input[type=range]").nth(1).press("Home");
 await p.waitForFunction(()=>(window as any).current.objects[0].light.intensity===0);await tap(p,"返回");
 assert.equal(await p.evaluate(()=>(window as any).leaves),0);
});
pair("WD11","WD12","編輯存檔名時 Delete",async p=>{
 await lamp(p);await tap(p,"儲存場景");const name=p.locator(".wb-scene-modal input");await name.fill("屋");await name.press("Home");await name.press("Delete");assert.equal(await count(p),1);
});
pair("WD13","WD14","文字欄復原不應撤銷場景",async p=>{
 await lamp(p);await tap(p,"匯入模型");await p.locator("input[type=file]").setInputFiles({name:"屋.glb",mimeType:"model/gltf-binary",buffer:Buffer.from("stub")});
 const name=p.locator(".wb-modal-input").first();await name.fill("屋二");await name.press("Control+z");assert.equal(await count(p),1);
});
pair("WD15","WD16","化身完成後變更角色",async p=>{
 await boot(p);await tap(p,"生成模型");await p.locator("[type=password]").fill("test");
 await tap(p,"角色化身");await p.selectOption("select","a");await p.locator("input[type=file]").setInputFiles({name:"甲.png",mimeType:"image/png",buffer:Buffer.from("A")});await p.uncheck("input[type=checkbox]");await tap(p,"開始生成");await p.waitForSelector(".wb-modal-result");
 if(await p.isEnabled("select"))await p.selectOption("select","b");
 await tap(p,"新增到庫");assert.deepEqual(await p.evaluate(()=>(window as any).saved.map((m:any)=>[m.name,m.characterId])),[["甲·化身","a"]]);
});
pair("WD17","WD18","慢載入後偏好",async p=>{
 await boot(p);await tap(p,"偏好設定");assert.equal(await p.evaluate(()=>(window as any).current.settings.avatarMotion),false);
});
pair("WD19","WD20","初次開生成能讀到先前的 Key",async p=>{
 await boot(p);await tap(p,"生成模型");assert.equal(await p.inputValue("[type=password]"),"test-saved");
});
pair("WD21","WD22","間距按 Delete",async p=>{
 await lamp(p);await p.locator(".wb-array-toggle").tap();await p.locator(".wb-spacing-input").press("Home");await p.locator(".wb-spacing-input").press("Delete");
 assert.equal(await count(p),1);
});
pair("對照","對照","頂欄、分類橫捲可點，間距空值和零留在面板，負小數套用並撤銷重做",async p=>{
 await lamp(p);await tap(p,"偏好設定");await p.locator(".wb-modal-header button").tap();await p.locator(".wb-array-toggle").tap();
 // 面板長時可手動向上拖曳。
 const h=(await p.locator(".wb-float-header").boundingBox())!;
 await p.mouse.move(h.x+15,h.y+6);await p.mouse.down();await p.mouse.move(h.x+15,55,{steps:5});await p.mouse.up();
 for(const x of ["","0","-0.5"]){if(!x){await p.locator(".wb-spacing-input").press("Control+a");await p.locator(".wb-spacing-input").press("Backspace")}else await p.fill(".wb-spacing-input",x);await p.locator(".wb-array-apply").tap();assert.equal(await count(p),x==="-0.5"?3:1)}
 await tap(p,"撤銷");assert.equal(await count(p),1);await tap(p,"重做");assert.equal(await count(p),3);
});
