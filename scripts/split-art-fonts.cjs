// 照圖頁面的共用字型：明體數字兩份（小字、大字）＋細黑體中文分片。
// 用法：在裝了 subset-font 的資料夾執行
// NODE_PATH=<該資料夾>/node_modules node scripts/split-art-fonts.cjs <SourceSerif4[opsz,wght].ttf> <Newsreader[opsz,wght].ttf> <NotoSansTC[wght].ttf> <NotoSerifTC[wght].ttf>
const fs=require("fs"),path=require("path");
const subsetFont=require("subset-font");const R=path.join(__dirname,"..")+"/";
const [,,serif,news,sans,song]=process.argv;
const parse=s=>s.split(",").flatMap(r=>{const [a,b]=r.trim().slice(2).split("-").map(x=>parseInt(x,16));return Array.from({length:(b??a)-a+1},(_,i)=>a+i)});
(async()=>{
const D=R+"public/fonts/art-digits/";const digits="$%+,-./0123456789:<−";
const write=async(f,src,text,axes)=>{const b=await subsetFont(fs.readFileSync(src),text,{targetFormat:"woff2",variationAxes:axes});fs.writeFileSync(f,b);return b.length};
console.log("小數字 一般",await write(D+"serif-digits.woff2",serif,digits,{opsz:11,wght:365}),"細",await write(D+"serif-digits-light.woff2",serif,digits,{opsz:11,wght:315}),"大數字",await write(D+"serif-digits-large.woff2",news,digits,{opsz:60,wght:320}));
// 全形標點與常用符號：Big5 分片沒收到的，細明體、細黑體各補一片（400 的明體本來就有）。範圍要和 styles/art-fonts.css 一致
const punct="U+D7,U+F7,U+2015-2016,U+2025,U+2030,U+2032-2033,U+203B,U+20AC,U+2103,U+2190-2193,U+25CB,U+25CF,U+2605-2606,U+3000,U+3003-300B,U+300E-301F,U+3021-303F,U+30FB,U+FE30-FE4F,U+FF01-FF0B,U+FF0D-FF5E,U+FFE5";const marks=String.fromCodePoint(...parse(punct));
console.log("標點 細明體",await write(R+"public/fonts/atelier/tc/serif-light-punct.woff2",song,marks,{wght:300}),"細黑體",await write(R+"public/fonts/atelier/tc/sans-light-punct.woff2",sans,marks,{wght:300}));
// Big5 常用字（A440–C67E）
const dec=new TextDecoder("big5");const need=new Set();for(let h=0xa4;h<=0xc6;h++)for(let l=0x40;l<=0xfe;l++){if(l>0x7e&&l<0xa1)continue;if(h===0xc6&&l>0x7e)break;const c=dec.decode(new Uint8Array([h,l]));if(c.length===1&&c!=="\ufffd")need.add(c.codePointAt(0))}
const css=fs.readFileSync(R+"styles/atelier-tc.css","utf8");
const all=[...css.matchAll(/font-family: "Float Sans TC";\s*src: url\("[^"]*sans-(\d+)\.woff2"\)[\s\S]*?unicode-range: ([^;]+);/g)].map(m=>({n:m[1],range:m[2].trim(),cps:parse(m[2])}));
const use=all.filter(f=>f.n==="000"||f.cps.some(c=>need.has(c)));const cov=new Set(use.flatMap(f=>f.cps));
const latin="U+20-7E,U+A0,U+2013-2014,U+2018-2019,U+201C-201D,U+2026,U+2212";
let out='/* 細黑體：照設計圖做的頁面，小字、備註、日期用。分片範圍沿用 atelier-tc.css，只收常用字；罕用字退回 Float Sans TC。\n   重新產生：見 public/fonts/atelier/README.md。SIL OFL 1.1. */\n',tot=0;const sizes=[];
for(const f of [{n:"latin",range:latin,cps:parse(latin)},...use]){const s=await write(R+`public/fonts/atelier/tc/sans-light-${f.n}.woff2`,sans,String.fromCodePoint(...f.cps),{wght:300});tot+=s;sizes.push(s);out+=`@font-face {\n  font-family: "Float Sans Light TC";\n  src: url("/fonts/atelier/tc/sans-light-${f.n}.woff2") format("woff2");\n  font-display: swap;\n  unicode-range: ${f.range};\n}\n`}
fs.writeFileSync(R+"styles/atelier-tc-sans-light.css",out);
console.log("細黑體",sizes.length,"片",(tot/1048576).toFixed(2),"MB；拉丁",sizes[0],"第一片",sizes[1],"最大",Math.max(...sizes),"常用字",[...need].filter(c=>cov.has(c)).length+"/"+need.size)})();
