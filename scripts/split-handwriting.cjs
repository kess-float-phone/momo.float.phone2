// 手寫體切片。每套都先改成 Float 自己的內部字型名（OFL 保留字型名規定）、把字身縮放到跟落雁體差不多大，再切段。
// 用法：NODE_PATH=<裝了 subset-font、fontkit 的暫存資料夾>/node_modules node scripts/split-handwriting.cjs <放原始 ttf 的資料夾>
// 檔名與來源見下面 SETS 和 public/fonts/handwriting/README.md。落雁體沿用 atelier-tc.css 全部分片、缺字用芫荽補；其他套只收 Big5。
const fs=require("fs"),path=require("path"),subsetFont=require("subset-font"),fontkit=require("fontkit");
const R=path.join(__dirname,"..")+"/",OUT=R+"public/fonts/handwriting/",SRC=process.argv[2]+"/";
const SAMPLE="今天的雨下得很慢，我把窗邊留給你。"; // 跟 lib/handwriting.ts 的 HANDWRITING_SAMPLE 一樣
const SETS=[
  {id:"iansui",family:"Float Hand Iansui",file:"Iansui-Regular.ttf",scale:.86,copyright:"Copyright 2025 The Iansui Project Authors (https://github.com/ButTaiwan/iansui)"},
  {id:"naikai",family:"Float Hand Round",file:"NaikaiFont-Regular.ttf",scale:.88,copyright:"Copyright (c) Nozomi Seto (setofont). Copyright (c) 2020, Chun yu Yao"},
  {id:"jason5",family:"Float Hand Flow",file:"JasonHandwriting5p.ttf",scale:.95,copyright:"Copyright 2021, Jason (Yu Ching Sung)"},
  {id:"jason6",family:"Float Hand Curl",file:"JasonHandwriting6p.ttf",scale:.9,copyright:"Copyright 2022, Jason (Yu Ching Sung)"},
];
const LICENSE="This Font Software is a modified subset licensed under the SIL Open Font License, Version 1.1.";
const has=file=>{const f=fontkit.openSync(file);return cp=>{if(!f.hasGlyphForCodePoint(cp))return false;const b=f.glyphForCodePoint(cp).path.commands.length>0;return b||cp===0x20||cp===0x3000||cp===0xa0}};
const range=cps=>{const s=[...cps].sort((a,b)=>a-b),o=[];for(let i=0;i<s.length;){let j=i;while(s[j+1]===s[j]+1)j++;o.push("U+"+s[i].toString(16).toUpperCase()+(j>i?"-"+s[j].toString(16).toUpperCase():""));i=j+1}return o.join(",")};
/** 換掉 name 表；scale 有給就改 unitsPerEm（整套等比縮放），行高統一成 .8／.2 */
function rebrand(file,family,copyright,scale){
  const b=fs.readFileSync(SRC+file),n=b.readUInt16BE(4),tables=[];
  for(let i=0;i<n;i++){const at=12+i*16;tables.push({tag:b.toString("latin1",at,at+4),data:Buffer.from(b.subarray(b.readUInt32BE(at+8),b.readUInt32BE(at+8)+b.readUInt32BE(at+12)))})}
  const get=tag=>tables.find(t=>t.tag===tag).data;
  const names=[[0,copyright],[1,family],[2,"Regular"],[3,family+" subset"],[4,family],[5,"Version 1.0"],[6,family.replace(/ /g,"")+"-Regular"],[13,LICENSE],[14,"https://openfontlicense.org"]].map(([id,text])=>[id,Buffer.from(text,"utf16le").swap16()]);
  const head=Buffer.alloc(6+names.length*12);head.writeUInt16BE(names.length,2);head.writeUInt16BE(head.length,4);let at=0;
  names.forEach(([id,text],i)=>{[3,1,0x409,id,text.length,at].forEach((v,k)=>head.writeUInt16BE(v,6+i*12+k*2));at+=text.length});
  tables.find(t=>t.tag==="name").data=Buffer.concat([head,...names.map(x=>x[1])]);
  if(scale){
    const em=Math.round(get("head").readUInt16BE(18)/scale),up=Math.round(em*.8),down=Math.round(em*.2);get("head").writeUInt16BE(em,18);
    const h=get("hhea");h.writeInt16BE(up,4);h.writeInt16BE(-down,6);h.writeInt16BE(0,8);
    const o=get("OS/2");o.writeInt16BE(up,68);o.writeInt16BE(-down,70);o.writeInt16BE(0,72);o.writeUInt16BE(up,74);o.writeUInt16BE(down,76);
  }
  const keep=tables.filter(t=>t.tag!=="DSIG"&&t.tag!=="FFTM"),dir=Buffer.alloc(12+keep.length*16);b.copy(dir,0,0,12);dir.writeUInt16BE(keep.length,4);let off=dir.length;const parts=[dir];
  keep.forEach((t,i)=>{const pad=Buffer.concat([t.data,Buffer.alloc((4-t.data.length%4)%4)]);dir.write(t.tag,12+i*16,"latin1");dir.writeUInt32BE(off,12+i*16+8);dir.writeUInt32BE(t.data.length,12+i*16+12);parts.push(pad);off+=pad.length});
  return Buffer.concat(parts);
}
const css=(family,file,cps)=>`@font-face {\n  font-family: "${family}";\n  src: url("/fonts/handwriting/${file}") format("woff2");\n  font-display: swap;\n  unicode-range: ${range(cps)};\n}\n`;
(async()=>{
  const cut=async(buf,cps,file)=>{const b=await subsetFont(buf,String.fromCodePoint(...cps),{targetFormat:"woff2",preserveNameIds:[13,14]});fs.writeFileSync(OUT+file,b);return b.length};
  const src=fs.readFileSync(R+"styles/atelier-tc.css","utf8");
  const slices=[...src.matchAll(/font-family: "Float Serif TC";\s*src: url\("[^"]*serif-(\d+)\.woff2"\)[\s\S]*?unicode-range: ([^;]+);/g)].map(m=>({n:m[1],cps:m[2].split(",").flatMap(r=>{const [a,b]=r.trim().slice(2).split("-").map(x=>parseInt(x,16));return Array.from({length:(b??a)-a+1},(_,i)=>a+i)})}));
  const latin=[...Array.from({length:95},(_,i)=>0x20+i),0xa0,0x2013,0x2014,0x2018,0x2019,0x201c,0x201d,0x2026];
  const big5=new Set(),td=new TextDecoder("big5");for(let h=0xa1;h<=0xf9;h++)for(let l=0x40;l<=0xfe;l++){const c=td.decode(Uint8Array.of(h,l));if([...c].length===1&&c!=="\ufffd")big5.add(c.codePointAt(0))}
  const jobs=[{n:"latin",cps:latin},...slices],sample=[...new Set([...SAMPLE].map(c=>c.codePointAt(0)))];
  fs.rmSync(OUT+"sets",{recursive:true,force:true});for(const f of fs.readdirSync(OUT))if(/\.woff2$/.test(f))fs.unlinkSync(OUT+f);

  // 落雁體：全域樣式，用到才下載分片
  const main=rebrand("ChenYuluoyan-2.0-Thin.ttf","Float Hand TC","Copyright (c) 2022, Wang, Li-Yu and Liu, Wei-Chen"),fill=rebrand("Iansui-Regular.ttf","Float Hand TC Fill",SETS[0].copyright);
  const hm=has(SRC+"ChenYuluoyan-2.0-Thin.ttf"),hf=has(SRC+"Iansui-Regular.ttf");
  let out="/* 手寫體：便籤和日記內容用。scripts/split-handwriting.cjs 產生。辰宇落雁體 2.0、芫荽，SIL OFL 1.1，授權在 public/fonts/handwriting。 */\n",total=0,n=0;const rest=[];
  const add=async(family,file,buf,cps)=>{total+=await cut(buf,cps,file);n++;return css(family,file,cps)};
  for(const j of jobs){const cps=[...new Set(j.cps)].filter(hm);rest.push(...j.cps.filter(c=>!hm(c)&&hf(c)));if(cps.length>=4)out+=await add("Float Hand TC",`hand-${j.n}.woff2`,main,cps)}
  const missing=[...new Set(rest)];for(let i=0;i<missing.length;i+=230)out+=await add("Float Hand TC",`fill-${String(i/230).padStart(2,"0")}.woff2`,fill,missing.slice(i,i+230));
  fs.writeFileSync(R+"styles/handwriting-tc.css",out);console.log("落雁體 檔數",n,"KB",Math.round(total/1024),"補字",missing.length);

  // 其他套：樣式不進全站，選到才載 sets/<id>.css（lib/handwriting.ts）
  fs.mkdirSync(OUT+"sets");let samples=css("Float Hand TC Sample","sets/luoyan-sample.woff2",sample);await cut(main,sample,"sets/luoyan-sample.woff2");
  for(const set of SETS){
    total=0;n=0;let count=0;const ok=has(SRC+set.file),buf=rebrand(set.file,set.family,set.copyright,set.scale);out="";fs.mkdirSync(OUT+"sets/"+set.id);
    const left=[],done=new Set();
    for(const j of jobs){const cps=[...new Set(j.cps)].filter(c=>ok(c)&&!done.has(c)&&(j.n==="latin"||big5.has(c)));cps.forEach(c=>done.add(c));if(cps.length<12){left.push(...cps);continue}out+=await add(set.family,`sets/${set.id}/${j.n}.woff2`,buf,cps);count+=cps.length}
    for(let i=0;i<left.length;i+=200){out+=await add(set.family,`sets/${set.id}/rest-${i/200}.woff2`,buf,left.slice(i,i+200));count+=Math.min(200,left.length-i)}
    fs.writeFileSync(OUT+`sets/${set.id}.css`,out);
    const small=sample.filter(ok);await cut(buf,small,`sets/${set.id}-sample.woff2`);samples+=css(set.family+" Sample",`sets/${set.id}-sample.woff2`,small);
    console.log(set.id,"字數",count,"檔數",n,"KB",Math.round(total/1024),"css",Math.round(out.length/1024));
  }
  fs.writeFileSync(OUT+"sets/samples.css",samples);
})();
