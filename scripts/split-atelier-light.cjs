const fs=require("fs"),path=require("path");
// 用法：在裝了 subset-font 的資料夾執行 NODE_PATH=<該資料夾>/node_modules node scripts/split-atelier-light.cjs <NotoSerifCJKtc-Light.otf>
const subsetFont=require("subset-font");const R=path.join(__dirname,"..")+"/";
(async()=>{const css=fs.readFileSync(R+"styles/atelier-tc.css","utf8");const src=fs.readFileSync(process.argv[2]);
const F=[...css.matchAll(/font-family: "Float Serif TC";\s*src: url\("[^"]*serif-(\d+)\.woff2"\)[\s\S]*?unicode-range: ([^;]+);/g)].map(m=>{const cps=[];for(const r of m[2].split(",")){const [a,b]=r.trim().slice(2).split("-").map(x=>parseInt(x,16));for(let i=a;i<=(b??a);i++)cps.push(i)}return{n:m[1],range:m[2].trim(),cps}});
// Big5 常用字（A440–C67E）
const dec=new TextDecoder("big5");const need=new Set();for(let h=0xa4;h<=0xc6;h++)for(let l=0x40;l<=0xfe;l++){if(l>0x7e&&l<0xa1)continue;if(h===0xc6&&l>0x7e)break;const c=dec.decode(new Uint8Array([h,l]));if(c.length===1&&c!=="\ufffd")need.add(c.codePointAt(0))}
let left=new Set(need);const pick=[];for(const f of F){const hit=f.cps.filter(c=>left.has(c)).length;f.hit=hit}
console.log("片數",F.length,"Big5 常用",need.size,"每片命中",F.slice(0,60).map(f=>f.hit+"/"+f.cps.length).join(" "));
const use=F.filter(f=>f.hit>0||f.n==="000");const cov=new Set(use.flatMap(f=>f.cps));console.log("取用",use.length,"涵蓋常用",[...need].filter(c=>cov.has(c)).length);
const O=R+"public/fonts/atelier/tc/";let out="/* 細明體：照設計圖做的頁面用。分片範圍沿用 atelier-tc.css，只收常用字；罕用字退回 Float Serif TC。\n   重新產生：見 public/fonts/atelier/README.md。SIL OFL 1.1. */\n",tot=0;
const latin=[];for(let i=0x20;i<=0x7e;i++)latin.push(i);for(const i of [0xa0,0xb7,0x2013,0x2014,0x2018,0x2019,0x201c,0x201d,0x2026,0x2212])latin.push(i);
const jobs=[{n:"latin",range:"U+20-7E,U+A0,U+2013-2014,U+2018-2019,U+201C-201D,U+2026,U+2212",cps:latin},...use];
for(const f of jobs){const b=await subsetFont(src,String.fromCodePoint(...f.cps),{targetFormat:"woff2"});tot+=b.length;fs.writeFileSync(O+"serif-light-"+f.n+".woff2",b);out+=`@font-face {\n  font-family: "Float Serif Light TC";\n  src: url("/fonts/atelier/tc/serif-light-${f.n}.woff2") format("woff2");\n  font-display: swap;\n  unicode-range: ${f.range};\n}\n`}
fs.writeFileSync(R+"styles/atelier-tc-light.css",out);console.log("檔數",jobs.length,"MB",(tot/1048576).toFixed(1),"第一片 KB",(fs.statSync(O+"serif-light-000.woff2").size/1024|0))})()
