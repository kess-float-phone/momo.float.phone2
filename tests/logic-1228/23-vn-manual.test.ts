import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as p from "../../lib/vn-parser";
import {splitVnEdit as edit,joinVnEdit as save} from "../../lib/vn-edit";
import {breakVnLine} from "../../components/vn/vn-ui";
const parse=p.parseVnResponse;
const wrap=(s:string)=>"<content><scene>"+s+"</scene></content>";
const user=(s:string,speaker="我")=>parse(p.packageUserInput(s,"dialogue",{speaker})).frames;
const narr=(s:string)=>parse(p.packageUserInput(s,"narration")).frames;
const opt=(s:string)=>parse("<content><scene>雨</scene><options>"+s+"</options></content>").options?.choices??[];
test("對照 數字、前後空白、長文、轉義、切景與部分截斷",()=>{
 for(const s of ["0","-2","1.5","1,000","１２３","🪴".repeat(5000),"  花  ","<scene>&lt; 長文"])assert.equal(user(s)[0].text,s.trim());
 const raw=wrap('甲|"10 < 20"');assert.equal(save(raw,["10 < 20"]),raw);assert.equal(parse(save(raw,["雨\n天"])).frames[0].text,"雨 天");
 assert.deepEqual(parse(p.closeVnMarkup("<content><scene>風<scene>雨<options>「走」|「留")).frames.map(x=>x.text),["風","雨"]);
 assert.deepEqual(parse(p.packageMultiActions([{type:"scene_switch",text:"雨夜"},{type:"dialogue",text:"走吧"}])).frames.map(x=>x.bg),["雨夜","雨夜"]);
});
for(const [k,s] of [["VN01","第一行\n第二行"],["VN02","第一行\r\n第二行"],["VN03","好\n\n乙|\"代說\""]])test(k+" 換行不能變成其他人的旁白或對話",()=>{
 const out=user(s);assert.ok(out.every(x=>x.speaker==="我")&&out.map(x=>x.text).join("").replace(/\s/g,"")===s.replace(/\s/g,""));
});
test("VN04 多動作換行仍屬說話者",()=>assert.deepEqual(parse(p.packageMultiActions([{type:"dialogue",text:"雨\n雪"}],"甲")).frames.map(f=>f.speaker),["甲","甲"]));
test("VN05 旁白被認成對白",()=>assert.equal(narr('乙|"標本"')[0].speaker,undefined));
test("VN06 姓名含豎線",()=>assert.equal(user("走","小|滿")[0].speaker,"小|滿"));
test("VN07 旁白 CR 分隔",()=>assert.equal(narr("雨\r雪").length,2));
test("VN08 空對話標籤當正文",()=>assert.ok(!parse(wrap('甲|""')).frames.length));
test("VN09 無正文的空場景",()=>assert.equal(parse(wrap("")).frames.length,0));
test("VN10 空場景和選項標籤當正文",()=>assert.equal(parse("<content><options>走|留</options></content>").frames.length,0));
test("VN11 補選項後保留可見對話引號",()=>{
 const s=p.closeVnMarkup('<content><scene>雨</scene><options>"「我先走了」"|"走向車站"|"沒寫完');assert.deepEqual(parse(s).options?.choices,["「我先走了」","走向車站"]);
});
test("VN12 單一空選項",()=>assert.ok(opt("「」|「好」").every(x=>x.trim())));
test("VN13 選項重複",()=>assert.deepEqual(opt('"走"|"走"'),["走"]));
test("VN14 選項含字面豎線",()=>assert.deepEqual(opt('"輸入 A|B"|"其他"'),["輸入 A|B","其他"]));
test("VN15 舊式全包選項說話變動作",()=>assert.equal(p.splitChoice(opt("「轉身」|「去吧」")[0])[0].type,"dialogue"));
for(const [k,s,want] of [["VN16","握住你的手","narration"],["VN17","看著妳","narration"],["VN18","我不想沉默，你呢？","dialogue"],["VN19","為什麼你不說話？","dialogue"],["VN20","他沒有說話嗎？","dialogue"],["VN21","抬頭看見「出口」","narration"],["對照 22","「我不想去」。「回家吧」","dialogue"],["VN23","慢慢撐起傘","narration"]])test(k+" 選項分辨 "+s,()=>{
 const v=p.splitChoice(s);assert.ok(v.length&&v.every(x=>x.type===want&&x.text));

});
test("VN24 重複外框",()=>assert.deepEqual(parse(wrap("風")+wrap("雨")).frames.map(x=>x.text),["風","雨"]));
test("VN25 思考未閉合外洩",()=>assert.ok(!parse("<think>模型的內部草稿").frames.some(x=>x.text.includes("草稿"))));
test("VN26 思考內場景會顯示",()=>assert.ok(!parse("<think><scene>推理內容</scene>").frames.length));
test("VN27 保留非思考正文",()=>assert.equal(parse(p.closeVnMarkup("比較 a<b")).frames[0].text,"比較 a<b"));
test("VN28 已閉合場景混合普通文字",()=>assert.deepEqual(parse("<content>開門<scene>風</scene>關門</content>").frames.map(x=>x.text),["開門","風","關門"]));
test("VN29 直引號裡出現名稱",()=>assert.equal(parse(wrap('甲|"再見" 他翻到"終章"')).frames[0].text,"再見"));
test("VN30 不合法的屬性也能觸發場景",()=>assert.ok(!parse('<scene oldbg="測試">一</scene>').frames[0].bg));
test("VN31 全形豎線可播不可編",()=>assert.equal(edit(wrap("甲｜「雨」"))[0].speaker,"甲"));
test("VN32 豎線後空白可播不可編",()=>assert.equal(edit(wrap('甲| "雨"'))[0].speaker,"甲"));
test("VN33 範例對話與旁白無法逐句編輯",()=>{const raw=wrap('雨停了。\n甲|"走吧。"');assert.equal(parse(raw).frames.length,2);assert.equal(edit(raw).length,2)});
test("VN34 清空一幕應隱藏",()=>{const raw='<content><scene bg="門口">甲</scene><scene>風</scene></content>';assert.equal(parse(save(raw,["","風"])).frames.length,1)});
test("VN35 清空唯一一幕變成標籤",()=>assert.equal(parse(save(wrap("甲"),[""])).frames.length,0));
test("VN36 回顧編輯沒有排除想法",()=>assert.deepEqual(edit("<think><scene>想法</scene></think>"+wrap("回答")).map(x=>x.text),["回答"]));
test("VN37 斷行產生連續兩個換行",()=>{const s="那個下午。\n我還記得窗外下著雨。";assert.equal(breakVnLine(s,s),s)});
test("VN38 同一行貼兩句",()=>{const s='甲|"我先走。"乙|"慢一點。"';assert.equal(parse(wrap(s)).frames.length,2)});
test("對照 39 只有動作的選項保留右括號前後",()=>assert.equal(p.splitChoice("（走到窗邊）「晚安」")[0].text,"走到窗邊"));
test("對照 40 自己輸入的 XML 字面值經回顧修改仍是對話",()=>{const raw=p.packageUserInput("原話","dialogue",{speaker:"小&羊"});assert.deepEqual(parse(save(raw,["新話"])).frames.map(x=>x.speaker),["小&羊"])});
