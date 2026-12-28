import test from "node:test";
import assert from "node:assert/strict";
import "../memory/helpers/memory-kit";
import {readCardWorldBooks as read} from "../../lib/character-worldbook-transfer";
import {isWorldBookEntryActivated as active} from "../../lib/llm-prompt-assembler";
import {parseWorldBookFromJson as parse} from "../../lib/settings-storage";
const card=(e:object)=>read(JSON.stringify({data:{worldBooks:[{name:"測試",entries:[{key:"ＡＢＣ",content:"記得帶傘",...e}]}]}}))[0].entries[0];
test("control 壞卡、深度、全半形、四種布林條件、0%",()=>{
 assert.deepEqual(read("{"),[]);assert.ok(active(card({}),"abc"));
 assert.ok(!active(card({scanDepth:1}),"abc",()=>"無"));
 assert.deepEqual([0,1,2,3].map(keyLogic=>active(card({keyLogic,keySecondary:"甲,乙"}),"abc甲")),[true,true,false,false]);
 assert.ok(!active(card({probability:0,useProbability:true}),"abc"));
});
test("B01 角色卡量詞內逗號不應拆成兩把鍵",()=>assert.ok(active(card({key:"^雨{1,3}$",use_regex:true}),"雨雨")));
test("B02 常駐條目開機率 0 也不應觸發",()=>assert.equal(active(card({constant:true,probability:0,useProbability:true}),""),false));
test("B03 酒館多行規則匯入後保留 m 旗標效果",()=>{
 const e=parse(JSON.stringify({entries:{"0":{uid:0,key:["/^雨$/m"],content:"帶傘"}}}))!.entries[0];
 assert.ok(e.use_regex);assert.ok(active(e,"今天\n雨\n明天"));
});
