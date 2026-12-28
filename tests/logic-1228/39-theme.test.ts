import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import "../memory/theme-font.test";
import "../memory/theme-frost.test";
import {localFn} from "./extract";
const file="components/phone-theme-app.tsx",parse=localFn(file,"parseColorAlpha"),build=localFn(file,"buildColor");
test("control 透明、全不透明、短碼與小數來回",()=>{
 assert.equal(parse("#abc").hex,"#aabbcc");for(const alpha of [0,.5,1])assert.deepEqual(parse(build("#ff0000",alpha)),{hex:"#ff0000",alpha});
});
test("TC1 四位透明短碼與八位長碼應一致",()=>assert.deepEqual(parse("#f000"),parse("#ff000000")));
test("TC2 空格斜線寫法的 CSS 顏色不應顯示成黑色",()=>assert.deepEqual(parse("rgb(255 0 0 / 50%)"),parse("rgba(255,0,0,0.5)")));
test("TC3 全透明的已套用主題色也要讀回",()=>{
 const shell={appendChild(){}},span={style:{},remove(){}},ctx={clearRect(){},fillRect(){},getImageData:()=>({data:[0,0,0,0]})};
 const document={querySelector:()=>shell,createElement:(tag:string)=>tag==="canvas"?{getContext:()=>ctx}:span};
 const read=localFn(file,"readCurrentColors",{document,COLOR_ITEMS:[{key:"--c-card"}],getComputedStyle:()=>({getPropertyValue:()=>"transparent",color:"rgba(0,0,0,0)"})});
 assert.equal(parse(read()["--c-card"]??"rgba(255,255,255,0.7)").alpha,0);
});
