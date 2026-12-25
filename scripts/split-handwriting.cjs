// 手寫體切片：辰宇落雁體 2.0 為主，缺的字用芫荽補；分片範圍沿用 atelier-tc.css。
// 用法：NODE_PATH=<裝了 subset-font、fontkit 的暫存資料夾>/node_modules node scripts/split-handwriting.cjs <ChenYuluoyan-2.0-Thin.ttf> <Iansui-Regular.ttf>
const fs=require("fs"),path=require("path"),subsetFont=require("subset-font"),fontkit=require("fontkit");
const R=path.join(__dirname,"..")+"/",OUT=R+"public/fonts/handwriting/";
const has=file=>{const f=fontkit.openSync(file);return cp=>{if(!f.hasGlyphForCodePoint(cp))return false;const b=f.glyphForCodePoint(cp).path.commands.length>0;return b||cp===0x20||cp===0x3000||cp===0xa0}};
const range=cps=>{const s=[...cps].sort((a,b)=>a-b),o=[];for(let i=0;i<s.length;){let j=i;while(s[j+1]===s[j]+1)j++;o.push("U+"+s[i].toString(16).toUpperCase()+(j>i?"-"+s[j].toString(16).toUpperCase():""));i=j+1}return o.join(",")};
(async()=>{
  const [main,fill]=process.argv.slice(2),hm=has(main),hf=has(fill),bm=fs.readFileSync(main),bf=fs.readFileSync(fill);
  const css=fs.readFileSync(R+"styles/atelier-tc.css","utf8");
  const slices=[...css.matchAll(/font-family: "Float Serif TC";\s*src: url\("[^"]*serif-(\d+)\.woff2"\)[\s\S]*?unicode-range: ([^;]+);/g)].map(m=>({n:m[1],cps:m[2].split(",").flatMap(r=>{const [a,b]=r.trim().slice(2).split("-").map(x=>parseInt(x,16));return Array.from({length:(b??a)-a+1},(_,i)=>a+i)})}));
  const latin=[...Array.from({length:95},(_,i)=>0x20+i),0xa0,0x2013,0x2014,0x2018,0x2019,0x201c,0x201d,0x2026];
  const jobs=[{n:"latin",cps:latin},...slices];
  fs.mkdirSync(OUT,{recursive:true});for(const f of fs.readdirSync(OUT))if(/\.woff2$/.test(f))fs.unlinkSync(OUT+f);
  let out="/* 手寫體：便籤和日記內容用。scripts/split-handwriting.cjs 產生。辰宇落雁體 2.0、芫荽，SIL OFL 1.1，授權在 public/fonts/handwriting。 */\n",total=0,n=0;const rest=[];
  const face=async(family,file,buf,cps)=>{const b=await subsetFont(buf,String.fromCodePoint(...cps),{targetFormat:"woff2"});fs.writeFileSync(OUT+file,b);total+=b.length;n++;out+=`@font-face {\n  font-family: "${family}";\n  src: url("/fonts/handwriting/${file}") format("woff2");\n  font-display: swap;\n  unicode-range: ${range(cps)};\n}\n`};
  for(const j of jobs){const cps=[...new Set(j.cps)].filter(hm);rest.push(...j.cps.filter(c=>!hm(c)&&hf(c)));if(cps.length>=4)await face("Float Hand TC",`hand-${j.n}.woff2`,bm,cps)}
  const missing=[...new Set(rest)];for(let i=0;i<missing.length;i+=230)await face("Float Hand TC",`fill-${String(i/230).padStart(2,"0")}.woff2`,bf,missing.slice(i,i+230));
  fs.writeFileSync(R+"styles/handwriting-tc.css",out);console.log("檔數",n,"MB",(total/1048576).toFixed(1),"補字",missing.length)
})();
