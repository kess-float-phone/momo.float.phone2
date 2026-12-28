import "fake-indexeddb/auto";
import "../memory/helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
function unit(path:string,imports:any,global:any={}) {
  const js=ts.transpileModule(readFileSync(path,"utf8"),{fileName:path,compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX
  }}).outputText;
  const out:any={};
  Function("exports","require",...Object.keys(global),js)(out,(id:string)=>imports[id]??{},...Object.values(global));
  return out;
}

const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
const wait=()=>{let finish!:(x?:any)=>void;const pending=new Promise<any>(r=>finish=r);return {finish,pending}};

import * as kv from "../../lib/kv-db";
import * as p from "../../lib/theme-preset-storage";
import * as t from "../../lib/theme-types";
import * as pkg from "../../lib/theme-package";
import * as st from "../../lib/theme-storage";
import * as w from "../../lib/widget-storage";
import * as d from "../../lib/desktop-layout-storage";
import * as dt from "../../lib/desktop-config";
import JSZip from "jszip";
test.before(async()=>{globalThis.fetch=async()=>{throw Error("offline")};await kv.hydrateKvDb()});
const key="ai_phone_theme_presets_v1",profile=t.normalizeThemeProfile;
const snap=(q:any={},widgets:any[]=[])=>({themeProfile:profile(q),iconLayout:{page1:[],page2:[]},widgets});
const reset=()=>{kv.kvRemove(key);w.saveDIYTemplates([]);w.saveWidgets([]);st.writeThemeProfile(profile({}));d.writeDockLayout([...dt.DOCK_DEFAULT]);d.writeDesktopFolders({})};
const wd={id:"w",type:"diy-1",page:1,row:1,col:1,size:"2x2"};
const diy={id:"diy-1",name:"相簿",mode:"image",size:"2x2",slots:[]} as const;
const record=(id:string,data="YQ==")=>({id,type:"wallpaper" as const,mimeType:"image/png",dataUrl:"data:image/png;base64,"+data,updatedAt:"2024-02-29T10:01:01Z"});
async function pack(raw:any,files:Record<string,string>={}){
 const zip=new JSZip();zip.file("manifest.json",JSON.stringify({schema:"ai-phone-theme-package",version:1,...raw}));for(const [name,x] of Object.entries(files))zip.file(name,x);
 return new File([await zip.generateAsync({type:"uint8array"})],"主題.zip");
}
const manifest=async(s:any)=>JSON.parse(await (await JSZip.loadAsync(await (await pkg.createThemePackageBlob(s)).blob.arrayBuffer())).file("manifest.json")!.async("text"));
async function rejected(f:()=>any){try{await f();return false}catch{return true}}
test("TH33 隱藏相片仍進包",async()=>{reset();w.saveDIYTemplates([diy as any]);const m=await manifest(snap({},[{...wd,config:{"img-deleted":"data:image/jpeg;base64,Zm9ybWVy"}}]));assert.doesNotMatch(JSON.stringify(m.desktop),/Zm9ybWVy/)});
test("TH34 未使用的桌布也會分享",async()=>{reset();await st.writeThemeAssetRecords([record("here"),record("private")]);const m=await manifest(snap({wallpaperAssetId:"here",wallpaperLibrary:["here","private"]}));assert.ok(!m.assets.some((e:any)=>e.id==="private"))});
test("TH35 無桌面資料卻可取代既有元件",async()=>{reset();w.saveDIYTemplates([diy as any]);if(!await rejected(async()=>pkg.installThemePackageFile(await pack({}))))assert.equal(w.loadDIYTemplates().length,1)});
test("TH36 舊包省略 DIY 欄位",async()=>{reset();w.saveDIYTemplates([diy as any]);await pkg.installThemePackageFile(await pack({themeProfile:profile({}),desktop:{iconLayout:{page1:[],page2:[]},widgets:[]}}));assert.equal(w.loadDIYTemplates().length,1)});
test("TH37 預設引用的自訂元件消失",async()=>{reset();w.saveDIYTemplates([diy as any]);p.saveThemePreset("春",snap({},[wd]));await pkg.installThemePackageFile(await pack({themeProfile:profile({}),desktop:{widgets:[],diyTemplates:[]}}));const old=p.readThemePresets()[0];assert.ok(w.loadDIYTemplates().some(x=>x.id===old.widgets[0].type)||(old as any).diyTemplates?.length)});
test("TH38 跨包同 ID 影響本機預設",async()=>{reset();await st.writeThemeAssetRecords([record("sky")]);p.saveThemePreset("晴",snap({wallpaperAssetId:"sky"}));const m={themeProfile:profile({wallpaperAssetId:"sky"}),desktop:{widgets:[]},assets:[{id:"sky",type:"wallpaper",mimeType:"image/png",path:"sky.png"}]};await pkg.installThemePackageFile(await pack(m,{"sky.png":"b"}));assert.equal(await st.getThemeAssetDataUrl(p.readThemePresets()[0].themeProfile.wallpaperAssetId!),record("sky").dataUrl)});
test("TH39 未列在清單的桌布",async()=>{reset();const f=await pack({themeProfile:profile({wallpaperAssetId:"absent"}),desktop:{widgets:[]},assets:[]});if(!await rejected(()=>pkg.installThemePackageFile(f)))assert.ok(!st.readThemeProfile().wallpaperAssetId)});
test("TH40 匯出遺失的桌布",async()=>{reset();const s=snap({wallpaperAssetId:"none"});const m=await manifest(s);assert.ok(!m.themeProfile.wallpaperAssetId||m.assets.some((v:any)=>v.id==="none"))});
test("TH41 匯入兩筆同 ID",async()=>{reset();const f=await pack({themeProfile:profile({wallpaperAssetId:"dual"}),desktop:{},assets:["a","b"].map(path=>({id:"dual",type:"wallpaper",mimeType:"image/png",path}))},{a:"a",b:"b"});const r=await pkg.installThemePackageFile(f);assert.equal(r.summary.assetCount,(await st.readThemeAssetRecords(["dual"])).length)});
test("TH42 預檢沒發現檔案缺失",async()=>{reset();const f=await pack({desktop:{},assets:[{id:"t",type:"wallpaper",mimeType:"image/png",path:"gone.png"}]});assert.equal(await rejected(()=>pkg.inspectThemePackageFile(f)),true)});
test("TH43 重置誤刪沿用桌布",async()=>{reset();await st.writeThemeAssetRecords([record("both")]);st.writeThemeProfile(profile({wallpaperLibrary:["both"],iconSkins:{chat:"both"}}));const r=await pkg.resetThemePackageState();assert.ok(r.themeProfile.wallpaperLibrary.includes("both"));assert.ok(await st.getThemeAssetDataUrl("both"))});
test("TH44 重置誤刪模板底圖",async()=>{reset();w.saveDIYTemplates([{...diy,bgAssetId:"frame"} as any]);await st.writeThemeAssetRecords([record("frame")]);st.writeThemeProfile(profile({dockSkinAssetId:"frame"}));const r=await pkg.resetThemePackageState();assert.ok(await st.getThemeAssetDataUrl(r.diyTemplates[0].bgAssetId!))});
test("TH45 重置資源數",async()=>{reset();w.saveDIYTemplates([{...diy,bgAssetId:"only"},{...diy,id:"diy-2",bgAssetId:"only"}] as any);await st.writeThemeAssetRecords([record("only")]);assert.equal((await pkg.resetThemePackageState()).summary.assetCount,1)});
test("TH46 舊預設沒有 dock",()=>{reset();kv.kvSet(key,JSON.stringify([{name:"舊",id:"old",...snap()}]));assert.deepEqual(p.readThemePresets()[0].dock,dt.DOCK_DEFAULT)});
test("TH47 匯入小數列",async()=>{reset();const r=await pkg.installThemePackageFile(await pack({themeProfile:profile({}),desktop:{widgets:[{...wd,row:1.5}]}}));assert.equal(r.widgets.length,w.loadWidgets().length)});
test("TH48 預設小數格",()=>{reset();p.saveThemePreset("雨",snap({},[{...wd,col:1.5}]));assert.equal(p.readThemePresets()[0].widgets.length,0)});
test("TH49 非整數圖示",()=>{const q=d.normalizeDesktopIconLayout({page1:[{id:"chat",row:1.2,col:1}]});assert.equal(q.page1.length,0)});
test("TH50 跨頁重複圖示",()=>{const page=[{id:"chat",row:1,col:1}];assert.equal(d.getDesktopIconLayoutItems(d.normalizeDesktopIconLayout({page1:page,page2:page})).length,1)});
test("TH51 第三頁圖示",()=>assert.deepEqual(w.getDefaultPageIcons(3),dt.PAGE_3_DEFAULT));
test("TH52 第四頁圖示",()=>assert.deepEqual(w.getDefaultPageIcons(4),dt.PAGE_4_DEFAULT));
test("TH53 小數列放置報錯",()=>assert.doesNotThrow(()=>w.canPlaceWidget(w.buildOccupancyGrid([],[],1),"1x1",1.5,1)));
test("TH54 無效行列讀回",()=>{reset();w.saveWidgets([{...wd,row:0,col:-1}] as any);assert.equal(w.loadWidgets().length,0)});
test("TH55 預設名 24 位切半表情",()=>{reset();const saved=p.saveThemePreset("長".repeat(23)+"😀",snap());assert.doesNotMatch(saved.name,/[\ud800-\udfff]/u)});
test("TH56 引用 ID 空格",()=>{assert.deepEqual(profile({wallpaperAssetId:" a ",wallpaperLibrary:["a"]}).wallpaperLibrary,["a"])});
test("TH57 圖示方案前後空格",()=>{const q=profile({iconSchemes:[{id:"a"},{id:" b "}],activeIconSchemeId:" b "});assert.equal(q.activeIconSchemeId,"b")});
test("TH58 同一時間跨日不同時區",()=>{reset();kv.kvSet(key,JSON.stringify(["2027-01-01T00:01:00+08:00","2026-12-31T17:00:00Z"].map((updatedAt,i)=>({id:String(i),name:"名"+i,updatedAt,...snap()}))));assert.equal(p.readThemePresets()[0].id,"1")});
test("TH59 缺儲存仍拿到資源號",async()=>{const q=unit("lib/theme-storage.ts",{"./kv-db":kv,"@/lib/theme-types":t},{indexedDB:undefined,FileReader:class{result="data:font/ttf;base64,YQ==";onload!:Function;readAsDataURL(){this.onload()}}});assert.equal(await rejected(()=>q.saveThemeAssetFromBlob(new Blob(["a"],{type:"font/ttf"}),"font")),true)});
test("TH60 設定讀取依賴本機偏好權限",()=>{const q=unit("lib/theme-storage.ts",{"./kv-db":kv,"@/lib/theme-types":t},{window:{get localStorage(){throw Error("不可讀")}}});assert.doesNotThrow(q.readThemeProfile)});
test("對照 遺失清單檔拒絕安裝和保留原外觀",async()=>{reset();st.writeThemeProfile(profile({name:"原版"}));assert.ok(await rejected(async()=>pkg.installThemePackageFile(await pack({assets:[{id:"t",type:"font",mimeType:"font/ttf",path:"bad"}]}))));assert.equal(st.readThemeProfile().name,"原版")});
test("對照 完整 ZIP 及刪除預設仍引用的素材",async()=>{reset();await st.writeThemeAssetRecords([record("晴")]);const q=snap({wallpaperAssetId:"晴",wallpaperOpacity:0,globalCustomCSS:"甲\n😀"});p.saveThemePreset("好",q);await st.deleteThemeAsset("晴");assert.ok(await st.getThemeAssetDataUrl("晴"));const f=await pkg.createThemePackageBlob(q);const r=await pkg.installThemePackageFile(new File([f.blob],f.fileName));assert.equal(r.themeProfile.wallpaperOpacity,0);assert.equal(r.themeProfile.globalCustomCSS,"甲\n😀");assert.equal(r.summary.assetCount,1)});
test("對照 0、1、20、21、覆寫、刪除及空白",()=>{reset();assert.equal(p.readThemePresets().length,0);assert.throws(()=>p.saveThemePreset("　",snap()));for(let i=0;i<20;i++)p.saveThemePreset("預設"+i,snap());assert.throws(()=>p.saveThemePreset("超過",snap()));const q=p.saveThemePreset(" 預設0 ",snap({wallpaperBlur:22}));assert.equal(p.readThemePresets().length,20);p.deleteThemePreset(q.id);assert.equal(p.readThemePresets().length,19)});
test("對照 跨閏日、週日到週一、過去未來和同分",()=>{reset();kv.kvSet(key,JSON.stringify(["2024-02-29T23:59:59Z","2024-03-01T00:00:00Z","2026-12-27T23:59:59Z","2026-12-28T00:00:00Z","2026-12-28T00:00:00Z","2027-01-01T00:00:00Z"].map((updatedAt,i)=>({id:String(i),name:"名"+i,updatedAt,...snap()}))));assert.deepEqual(p.readThemePresets().map(x=>x.id),["5","3","4","2","1","0"])});
