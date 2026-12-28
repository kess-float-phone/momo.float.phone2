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
 await page.waitForSelector(".appearance-main-menu");await page.waitForFunction("window.ready");
 await body(page);
 }finally{await page.close()}
}

const css="input[type=checkbox]{width:40px;height:22px}"+["styles/widgets.css","styles/settings.css","components/desktop-customizer.css"].map(src).join("\n");
const js=String.raw`
window.__name=f=>f;Object.defineProperty(document,"cookie",{value:"",writable:true});
const {createElement:h,useState}=M.react;
const store=new Map(),root=document.getElementById("root");root.dataset.app="theme";
Object.defineProperty(window,"localStorage",{value:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)}});
Object.defineProperty(window,"sessionStorage",{value:{getItem:()=>null}});
M["@/lib/kv-db"]=M["./kv-db"]={registerKvMigration(){},kvGet:k=>store.get(k),kvSet:(k,v)=>store.set(k,v),kvRemove:k=>store.delete(k)};
M["@/lib/custom-app-storage"]={loadInstalledCustomApps:()=>[],CUSTOM_APPS_UPDATED_EVENT:"custom"};
M["@/lib/custom-app-types"]={isCustomAppIconId:()=>false};
M["@/lib/use-return-scroll"]={useReturnScroll:()=>null};
M["@/lib/ui-accent-colors"]={BINDING_ACCENTS:{}};
M["@/components/ui/css-scheme-picker"]={default:()=>null};
M["@/components/ui/page-shell"]={PageShell:({children,onBack})=>h("div",{style:{height:"100%",overflowY:"auto"}},h("button",{onClick:onBack},"返回"),children)};
window.notes=[];window.actions=[];window.del=[];window.assets={old:"a",two:"b"};
window.pause=()=>{window.delay=new Promise(r=>window.release=()=>{window.delay=null;r("late")})};
M["@/lib/theme-storage"]={readThemeProfile:()=>({globalCustomCSS:""}),getThemeAssetMap:async ids=>Object.fromEntries(ids.map(k=>[k,assets[k]])),saveThemeAssetFromBlob:async f=>window.delay||f.name,deleteThemeAsset:async id=>del.push(id),describeAssetSaveError:()=>"讀圖失敗"};
`+["desktop-config","widget-types","desktop-layout-storage","theme-types","theme-preset-storage","desktop-appearance","theme-font","color-scheme"].map(n=>bundle("@/lib/"+n,"lib/"+n+".ts")+'M["./'+n+'"]=M["@/lib/'+n+'"];').join("")+
["ui/modal","desktop-customizer","color-scheme-picker","color-scheme-sync","phone-theme-app"].map(n=>bundle("@/components/"+n,"components/"+n+".tsx")).join("")+String.raw`
const T=M["@/lib/theme-types"],P=M["@/lib/theme-preset-storage"];
window.P=P;window.applied=null;window.storageMode=m=>{localStorage.setItem("float_color_scheme_v1",m);window.dispatchEvent(new Event("storage"))};
const noop=()=>{};
function App(){
 const [draft,setDraft]=useState(()=>T.normalizeThemeProfile({cssOverrides:{"--status-bar-top":"25px","--c-card":"hsl(0 100% 50%)"},wallpaperAssetId:"old",wallpaperLibrary:["old","two"],fontAssetId:"font",iconSkins:{chat:"shared",diary:"shared"},globalCustomCSS:"a{color:red}"}));
 window.draft=draft;
 return h(M["@/components/phone-theme-app"].PhoneThemeApp,{draft,pageIndex:0,pageCount:4,onPageChange:noop,onPreviewChange:noop,onDraftChange:setDraft,onApply:d=>{actions.push(d);if(window.fail)return Promise.reject(Error("未能儲存"));setDraft(d);window.applied=d},onClose:noop,onNotice:s=>notes.push(s),widgets:[],pageIcons:{page1:[],page2:[]},onDesktopThemeChange:noop,iconSkins:{}});
}
window.addEventListener("unhandledrejection",e=>{window.rejected=String(e.reason);e.preventDefault()});
M.client.createRoot(root).render(h(M.react.Fragment,null,h(App),h(M["@/components/color-scheme-sync"].ColorSchemeSync)));
setTimeout(()=>window.ready=true,120);
`;
function pair(ids:string,label:string,fn:(p:Page)=>Promise<void>){ids.split(" ").forEach((id,i)=>test(id+" "+(i?"省電":"正常")+" "+label,()=>screen(!!i,fn,js,css)))}
const tap=async(p:Page,label:string)=>p.getByText(label,{exact:true}).last().tap();
const pick=(p:Page,name="a.png")=>p.locator(".ac-sheet input[type=file]").first().setInputFiles({name,mimeType:name.endsWith("ttf")?"font/ttf":"image/png",buffer:Buffer.from("demo")});
const icon=async(p:Page)=>{await tap(p,"圖示");await p.getByLabel("更換聊天圖示").tap()};
pair("TH01 TH02","點遮罩重設",async p=>{await tap(p,"狀態列");await p.locator(".modal-overlay").tap({position:{x:5,y:5}});assert.equal(await p.evaluate('draft.cssOverrides["--status-bar-top"]'),"25px")});
pair("TH03 TH04","輸入法候選意外存檔",async p=>{await tap(p,"主題預設");const f=p.getByPlaceholder("輸入預設名稱");await f.fill("ㄨ");await f.dispatchEvent("keydown",{key:"Enter",isComposing:true,keyCode:229});assert.equal(await p.evaluate("P.readThemePresets().length"),0)});
pair("TH05 TH06","另一分頁跟隨手機",async p=>{await p.emulateMedia({colorScheme:"light"});await tap(p,"淺色");await p.evaluate('storageMode("auto")');await p.waitForTimeout(120);assert.equal(await p.getByText("跟隨手機",{exact:true}).getAttribute("aria-pressed"),"true")});
pair("TH07 TH08","編輯器帶回已清除的 CSS",async p=>{await tap(p,"CSS 變數");assert.equal(await p.locator("textarea").inputValue(),"")});
pair("TH09 TH10","套用失敗提示成功",async p=>{await tap(p,"CSS 變數");await p.locator("textarea").fill("p{color:green}");await p.evaluate("window.fail=true");await tap(p,"套用");await p.waitForTimeout(120);assert.doesNotMatch(await p.evaluate<string>("notes.join()"),/已套用/)});
pair("TH11 TH12","色盤 HSL 變黑",async p=>{await tap(p,"主題色");await tap(p,"卡片");assert.equal(await p.locator('input[type=color]').inputValue(),"#ff0000")});
pair("TH13 TH14","未套用色盤隨狀態列存入",async p=>{await tap(p,"主題色");await tap(p,"卡片");await p.locator('input[type=range]').fill("40");await tap(p,"返回");await p.getByLabel("狀態列",{exact:true}).evaluate((e:any)=>e.click());assert.ok(await p.evaluate("applied && !applied.hideTopBar"));assert.equal(await p.evaluate('applied?.cssOverrides["--c-card"]'),"hsl(0 100% 50%)")});
pair("TH15 TH16","只有協定的網址",async p=>{await icon(p);await p.getByLabel("聊天圖示 URL").fill("https://");await tap(p,"套用 URL");assert.notEqual(await p.evaluate("draft.iconSkins.chat"),"https://")});
pair("TH17 TH18","空網址刪上傳圖",async p=>{await icon(p);await tap(p,"套用 URL");assert.equal(await p.evaluate("draft.iconSkins.chat"),"shared")});
pair("TH19 TH20","刪一張連帶其他圖示",async p=>{await icon(p);await p.getByLabel("還原聊天圖示").tap();await p.locator(".modal-dialog button").last().evaluate((e:any)=>e.click());assert.equal(await p.evaluate("del.includes(draft.iconSkins.diary)"),false)});
pair("TH21 TH22","桌布上傳晚到切換失效",async p=>{await tap(p,"桌布");await p.evaluate("pause()");await pick(p);await p.locator(".wp-card").last().tap();await p.evaluate("release()");await p.waitForTimeout(100);assert.equal(await p.evaluate("draft.wallpaperAssetId"),"two")});
pair("TH23 TH24","上傳後覆蓋新字體模式",async p=>{await tap(p,"文字與介面");await p.evaluate("pause()");await pick(p,"a.ttf");await tap(p,"明體");await p.evaluate("release()");await p.waitForTimeout(100);assert.equal(await p.evaluate('draft.cssOverrides["--float-type-mode"]'),"serif")});
pair("TH25 TH26","已回主選單仍套用",async p=>{await tap(p,"桌布");await p.evaluate("pause()");await pick(p);await p.getByLabel("返回外觀").tap();await tap(p,"狀態列");await p.getByLabel("隱藏靈動島").evaluate((e:any)=>e.click());await tap(p,"確定");assert.equal(await p.evaluate('draft.cssOverrides["--status-island-visibility"]'),"hidden");await p.evaluate("release()");await p.waitForTimeout(120);assert.equal(await p.evaluate('draft.cssOverrides["--status-island-visibility"]'),"hidden")});
pair("TH27 TH28","鍵盤選桌布",async p=>{await tap(p,"桌布");await p.locator(".wp-card").last().press("Enter");assert.equal(await p.evaluate("draft.wallpaperAssetId"),"two")});
pair("TH29 TH30","字型刪除確認按鈕",async p=>{await tap(p,"文字與介面");await tap(p,"清除字型");await p.waitForTimeout(350);const rect=(await p.locator(".modal-dialog button").last().boundingBox())!;await p.touchscreen.tap(rect.x+rect.width/2,rect.y+rect.height/2);await p.waitForTimeout(100);assert.equal(await p.evaluate("draft.fontAssetId"),null,JSON.stringify(rect))});
pair("對照 對照","連按儲存只留一份",async p=>{await tap(p,"主題預設");await p.getByPlaceholder("輸入預設名稱").fill("甲");await p.locator(".modal-dialog button").first().dblclick();assert.equal(await p.evaluate("P.readThemePresets().length"),1)});
pair("對照 對照","切深色、確認、滑動和預覽",async p=>{await tap(p,"深色");assert.equal(await p.evaluate("document.documentElement.dataset.floatTheme"),"dark");await tap(p,"狀態列");await p.locator(".modal-dialog input[type=range]").first().fill("0");await tap(p,"確定");await p.waitForTimeout(340);assert.equal(await p.evaluate('applied.cssOverrides["--status-bar-top"]'),"0px");await tap(p,"文字與介面");await p.getByLabel("預覽完整桌面").tap();await tap(p,"繼續調整");const el=p.locator(".theme-interface");await el.hover();await p.mouse.wheel(0,520);await p.waitForTimeout(300);assert.ok(await el.evaluate(e=>e.scrollTop)>0)});
