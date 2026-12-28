import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import * as s from "../../lib/custom-app-storage";
import * as kv from "../../lib/kv-db";
import * as reg from "../../lib/custom-app-registration";
import * as st from "../../lib/settings-storage";
import {createCustomAppPackageFile} from "../../lib/custom-app-package";
import * as sdk from "../../lib/custom-app-sdk-registry";
import * as tools from "../../lib/custom-app-tool-runtime";
import * as tags from "../../lib/custom-app-tags";
import * as tagUI from "../../lib/custom-app-tag-profiles";
import * as dir from "../../lib/custom-app-chat-directives";
import * as ver from "../../lib/custom-app-market-update";
import * as own from "../../lib/custom-app-ownership";
const app=(id:string,extra:any={},assets:any={})=>{
 const manifest=s.normalizeCustomAppManifest({id,name:id,version:"1",...extra});
 return {id,name:manifest.name,version:manifest.version,manifest,entryHtml:"<p>ok</p>",permissions:manifest.permissions||[],assets,installedAt:"2024-02-29T00:00:00Z",updatedAt:"2024-02-29T00:00:00Z"};
};
const asset=(path:string,data:any)=>({[path]:{path,mime:"application/json",dataUrl:"data:application/json;charset=utf-8,"+encodeURIComponent(JSON.stringify(data))}});
test.before(async()=>{await kv.hydrateKvDb();await st.ensureSettingsStorageHydrated()});

test("對照 同名修剪、單主標籤、不同執行編號、版本去 v",()=>{
 const a=app("a",{name:"a  B",primaryTags:["music"]});assert.equal(s.getCustomAppInstallConflict(a,[app("b",{name:" A b "})])?.type,"name");
 assert.equal(s.getCustomAppInstallConflict(a,[app("b",{primaryTags:["Music"]})])?.type,"tag");
 assert.notEqual(s.generateCustomAppRuntimeId("甲"),s.generateCustomAppRuntimeId("甲"));assert.equal(ver.compareCustomAppVersions("v01.2.0","1_2"),0);
});
for(const [k,field] of [["MK01",{primaryTags:["stone","rain"]}],["MK02",{extensions:{chat:{scenes:[{id:"d",tag:"rain"}]}}}],["MK03",{extensions:{chat:{scenes:[{id:"d",appTags:["rain"]}]}}}] ] as const)test(k+" 主標籤衝突",()=>{
 const a=app("a",field),b=app("b",{primaryTags:["rain"]});assert.equal(s.getCustomAppInstallConflict(a,[b])?.type,"tag");
});
test("MK04 場景編號與另一場景的名稱一樣",()=>{
 const a=app("a",{extensions:{chat:{scenes:[{id:"x",label:"場景",tag:"第一"},{id:"y",label:"x",tag:"第二"}]}}});
 assert.deepEqual(tags.buildCustomAppChatTags(a,{sceneId:"x"}),["第一","x"]);
});
test("MK05 同一主標籤的中文次標籤在設定裡分不開",()=>{
 const a=app("a",{extensions:{chat:{scenes:[{id:"x",tags:["rain","室內"]},{id:"y",tags:["rain","室外"]}]}}});
 const list=tagUI.flattenTagGroups(tagUI.buildCustomAppTagGroups([a]));assert.equal(new Set(list.map(x=>x.id)).size,list.length);
});
test("MK06 版號精度",()=>assert.equal(ver.compareCustomAppVersions("9007199254740993","9007199254740992"),1));
test("MK07 正式版裝好後提示改裝舊候選版",()=>{
 const a=app("a",{version:"2.0.0"});assert.equal(ver.isCustomAppMarketItemNewerThanInstalled(a,{appId:"a",version:"1.0.0-rc.1"} as any),false);
});
test("MK08 同時間更新兩版",()=>{
 const data=["1","2"].map(version=>({appId:"a",version,updatedAt:"2024-02-29T00:00:00Z"})) as any[];
 assert.equal(ver.newestCustomAppMarketItem(data,"a")?.version,"2");
});
test("MK09 同名不同作品被配對",()=>{
 const a=app("a",{name:"童話"});assert.equal(own.linkedOwnMarketItem(a,[{id:"listing",name:"童話",manifest:{id:"other"},appId:"b"} as any])?.id,undefined);
});
test("MK10 顯示名稱過長切壞表情",()=>{
 const a=app("a",{name:"屋".repeat(39)+"😀"});assert.ok(a.name.isWellFormed());
});
test("MK11 工具編號為中文被無聲略過",()=>{
 const a=app("a",{extensions:{tools:[{id:"占卜",name:"占卜"}]}});assert.equal(a.manifest.extensions?.tools?.length,1);
});
test("MK12 時間參數冒號被拆開",()=>assert.deepEqual(dir.splitCustomAppDirectiveArgs("明天：18:30：吃飯"),["明天","18:30","吃飯"]));
test("MK13 空參數導致位置偏移",()=>assert.deepEqual(dir.splitCustomAppDirectiveArgs("甲::丙"),["甲","","丙"]));
test("MK14 單檔 HTML 只有空白",async()=>assert.rejects(s.loadSingleHtmlCustomApp(new File([" \n　"],"空.html"))));
test("MK15 單檔 HTML 過長漏最後字元",async()=>{
 const text="a".repeat(1800000)+"尾";const a=await s.loadSingleHtmlCustomApp(new File([text],"檔.html"));assert.equal(a.entryHtml.at(-1),"尾");
});
test("MK16 匯出最新圖示再讀回",async()=>{
 const a={...app("a"),iconDataUrl:"data:image/png;base64,AQ=="};
 const b=await s.loadCustomAppPackage(await createCustomAppPackageFile(a));assert.equal(b.iconDataUrl,a.iconDataUrl);
});
test("對照 入口、中文宣告與 2MiB 臨界資源往返",async()=>{
 const data=Buffer.alloc(2097152).toString("base64");
 const a=app("a",{}, {...asset("worldbooks.json",[{name:"銀河"}]),"img.png":{path:"img.png",dataUrl:"data:image/png;base64,"+data}});
 const b=await s.loadCustomAppPackage(await createCustomAppPackageFile(a));assert.equal(b.entryHtml,a.entryHtml);assert.equal(b.assets["img.png"].dataUrl.length,data.length+22);assert.ok(b.assets["worldbooks.json"]);
});
test("MK17 大一位元組的資源",async()=>{
 const a=app("a",{},{"img.png":{path:"img.png",dataUrl:"data:image/png;base64,"+Buffer.alloc(2097153).toString("base64")}});
 const b=await s.loadCustomAppPackage(await createCustomAppPackageFile(a));assert.ok(b.assets["img.png"]);
});
const entry=(id:string,characterId="甲",data:any={})=>s.appendCustomAppTimelineEntry(app(id),{characterId,summary:"私事",...data});
test("MK18 2 月 29 日跨時區查詢",()=>{
 s.installCustomApp(app("zone"));entry("zone","甲",{createdAt:"2024-03-01T00:01:00+08:00"});
 assert.ok(s.loadCustomAppTimelineEntries("甲",{afterTimestamp:"2024-03-01T00:00:00+08:00"}).some(x=>x.appId==="zone"));
});
test("MK19 兩種刪除條件不應刪掉兩人",()=>{
 const x=entry("remove","甲",{appEventId:"a"});entry("remove","乙",{appEventId:"b"});
 assert.ok(s.deleteCustomAppTimelineEntries("remove",{entryId:x.id,characterId:"乙",appEventId:"b"}).deletedCount<=1);
});
test("MK20 較舊的第 501 筆成功回傳卻無紀錄",()=>{
 s.installCustomApp(app("cap"));const t=entry("cap","甲",{createdAt:"2024-03-01T00:00:00Z"});
 kv.kvSet("ai_phone_custom_app_timeline_v1:cap",JSON.stringify(Array.from({length:500},(_,i)=>({...t,id:String(i)}))));
 assert.equal(s.loadCustomAppTimelineEntries("甲").filter(x=>x.appId==="cap").length,500);
 const old=entry("cap","甲",{createdAt:"2024-02-29T23:59:59Z"});assert.ok(s.loadCustomAppTimelineEntries("甲").some(x=>x.id===old.id));
});
test("MK21 同一事件補送重複",()=>{
 s.installCustomApp(app("twice"));for(let i=0;i<2;i++)entry("twice","乙",{appEventId:"same"});assert.equal(s.loadCustomAppTimelineEntries("乙").filter(x=>x.appId==="twice").length,1);
});
test("MK22 不存在的日期變三月",()=>assert.throws(()=>entry("invalid","甲",{createdAt:"2025-02-29"})));
test("MK23 超長角色編號讀不回",()=>{
 const who="A".repeat(161);s.installCustomApp(app("long"));const t=entry("long",who);assert.ok(s.loadCustomAppTimelineEntries(who).some(x=>x.id===t.id));
});
test("對照 時間線同時寫聊天會隱藏，刪除私有資料及樣式",()=>{
 s.installCustomApp(app("d"));s.writeCustomAppCollection("d","posts",[{id:"1"}]);entry("d","甲",{data:{alsoInChat:true}});assert.ok(!s.loadCustomAppTimelineEntries().some(x=>x.appId==="d"));
 s.setCustomAppIconStyle("d","global");s.uninstallCustomApp("d",{deleteData:true});assert.equal(s.getCustomAppIconStyle("d"),"cover");assert.deepEqual(s.readCustomAppCollection("d","posts"),[]);
});
const books=[{name:"春日",entries:[{content:"東方港口"}]},{name:"夏夜",entries:[{content:"銀河"}]}];
test("MK24 兩本中文世界書實數少一本",()=>{
 const a=app("liba",{},asset("worldbooks.json",books));const r=reg.applyCustomAppRegistrations(a);assert.equal(r.worldBooks,2);assert.equal(st.loadWorldBooks().filter(w=>w.id.startsWith("custom_app_liba_")).length,2);
});
test("MK25 兩本中文世界書綁到同一個編號",()=>{
 const a=app("libb",{},asset("worldbooks.json",books));reg.applyCustomAppRegistrations(a);
 const ids=st.loadBindingConfig().appDefaults?.["custom_app:libb"]?.worldBookIds;assert.equal(new Set(ids).size,2);
});
test("MK26 兩組中文正則互相覆蓋",()=>{
 const a=app("libc",{},asset("regex.json",books.map(x=>({name:x.name,rules:[{scriptName:x.name,findRegex:"a",replaceString:"b"}]}))));const r=reg.applyCustomAppRegistrations(a);
 assert.equal(r.regexes,2);assert.equal(st.loadRegexes().filter(w=>w.id.startsWith("custom_app_libc_")).length,2);
});
test("MK27 英文前綴相同的預設編號",()=>{
 const a=app("libd",{},asset("presets.json",books.map(x=>({name:"test"+x.name,content:x.name}))));reg.applyCustomAppRegistrations(a);
 const ids=st.loadPresets().flatMap(x=>x.prompts).map(p=>p.identifier).filter(x=>x.startsWith("custom_app_libd_prompt"));assert.equal(new Set(ids).size,2);
});
test("MK28 宣告世界書路徑",()=>{
 const a=app("libe",{resources:{worldBooks:["data/sea.json"]}},asset("data/sea.json",books.slice(0,1)));assert.equal(reg.applyCustomAppRegistrations(a).worldBooks,1);
});
test("MK29 複數 regexes 檔名",()=>{
 const a=app("libf",{},asset("regexes.json",[{name:"sky",rules:[{tags:["star"],findRegex:"a",replaceString:"b"}]}]));assert.deepEqual(s.getCustomAppPrimaryTags(a),["star"]);assert.equal(reg.applyCustomAppRegistrations(a).regexes,1);
});
test("MK30 預設綁定指向不存在的預設",()=>{
 const a=app("libg",{}, {...asset("presets.json",[{id:"a",name:"夜空",content:"星光"}]),...asset("bindings.json",{preset:"a"})});reg.applyCustomAppRegistrations(a);
 const id=st.loadBindingConfig().appDefaults?.["custom_app:libg"]?.presetId;assert.ok(st.loadPresets().some(p=>p.id===id),String(id));
});
