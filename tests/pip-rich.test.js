"use strict";
const assert=require("node:assert/strict"),p=require("../pip-rich.js");
const d={tmdbId:1,showTitle:"Crash",epTitle:"Episode 7",code:"S02E07",overview:"A long episode description with several words and a second sentence. ".repeat(8),rating:"8.1"};
const cast=[{name:"Actor One",role:"Detective",photo:"https://image.tmdb.org/t/p/w185/a.jpg"},{name:"Actor Two",role:"Driver",photo:"https://image.tmdb.org/t/p/w185/b.jpg"}];
const opt={synopsis:true,cast};
for(const [w,h] of [[1280,720],[1920,1080],[640,360],[400,400],[2560,1080]]){
 const b=p.build(d,{state:"ready"},opt,w,h,true);assert(b);const l=b.layout;
 assert(l.bottom<=300);assert(l.tx<l.end);assert(b.payload.includes("Crash"));assert(b.payload.includes("S02E07"));assert(b.payload.includes("A long"));assert(!b.payload.includes("progress"));
 for(const box of [l.poster,...l.portraits].filter(Boolean)){assert(box.x>=l.left&&box.x+box.w<=l.right);assert(box.y>=l.top&&box.y+box.h<=l.bottom);}
 if(l.wide)assert(b.payload.includes("Actor One"));else assert.equal(l.portraits.length,0);
}
assert(!p.build({...d,metadataPending:true},null,opt,1280,720,true));
assert(!p.build(d,null,{synopsis:false},1280,720,true).payload.includes("A long"));
assert(p.build({tmdbId:1,isMovie:true,epTitle:"Movie X",code:"2026",overview:"Movie plot"},null,{},1280,720,false).payload.includes("Movie X"));
assert(!p.clean("{\\pos(0,0)} \${x}").includes("\\"));
assert(p.wrap("word ".repeat(80),20,2).length===2);
assert(p.measure("iiiiiiii",26,false)<p.measure("WWWWWWWW",26,false));
assert(p.measure("漢字",26,false)>p.measure("ab",26,false));
assert(p.fit("Kwak Sun-young",22,210,true)==="Kwak Sun-young");
const synopsis="Ki Tae-hyung races through the city, putting TCI under threat. Meanwhile, Sung Young-gil is forced to make a difficult choice.";
const refined=p.build({...d,overview:synopsis}, {state:"ready"}, {cast:[{name:"Kwak Sun-young",role:"Min So-hee",photo:cast[0].photo}]},1280,720,true);
assert(refined.payload.includes("Kwak Sun-young"));assert(refined.payload.includes("putting TCI"));assert(refined.payload.includes("difficult")&&refined.payload.includes("choice"));
for(const line of p.wrapPixels("漢字 ".repeat(80),26,190,3))assert(p.measure(line,26,false)<=190);
// Screenshot-derived width regression: the old estimator wrapped after TCI.
const observed="Ki Tae-hyung races through the city, putting TCI under threat. Meanwhile, Sung Young-gil is found dead in the same manner as Nam In-jung in the past.";
const v=p.build({...d,overview:observed},{state:"ready"},opt,1280,720,true);
const span=v.layout.end-v.layout.tx-8;
const old=p.wrapPixels(observed,26,span,3),improved=p.wrapPixels(observed,26,span,3,p.measureSynopsis);
assert(improved[0].length>old[0].length);
assert.equal(improved.join(" "),observed);
assert(v.payload.includes("in the past."));
assert(p.measureSynopsis("漢字",26)===p.measure("漢字",26,false));
for(const s of ["Wide WMWM text ".repeat(30),"漢字テスト ".repeat(30),"Tiếng Việt có dấu ".repeat(30)]){
  const lines=p.wrapPixels(s,26,span,3,p.measureSynopsis);assert(lines.length<=3);
  for(const line of lines)assert(p.measureSynopsis(line,26)<=span);
}
assert.deepEqual(p.wrapPixels("one two three",20,p.measureSynopsis("one two",20),3,p.measureSynopsis),["one two","three"]);
// RC.2 user screenshot: a long synopsis needs a fourth line, not another
// global font reduction. Verify the fourth row stays inside the prior card.
const gilded="As the city buzzes over Edison's electricity demonstration, Bertha plans a picnic that involves Mr. Raikes — but not Marian. Agnes entreats her niece to protect the family's reputation. George prepares for a legal battle.";
const long=p.build({...d,showTitle:"The Gilded Age",overview:gilded},{state:"ready"},opt,1280,720,true);
assert.equal(long.synopsisLines.join(" "),gilded);
const veryLong=p.build(d,{state:"ready"},opt,1280,720,true);
assert.equal(veryLong.synopsisLines.length,4);
assert(veryLong.synopsisLines.at(-1).endsWith("…"));
assert.equal(veryLong.layout.bottom,300);
for(const row of veryLong.payload.split("\n").filter(x=>x.includes("F4F2EF"))){
 const bounds=/\\clip\((\d+),(\d+),(\d+),(\d+)\)/.exec(row);
 assert(bounds);assert(Number(bounds[3])<=veryLong.layout.end);assert(Number(bounds[4])<=292);
}
let requests=[];
const metrics=p.createSynopsisMeasure(x=>requests.push(x));
assert.equal(metrics.get("Hello"),p.measureSynopsis);
assert.equal(metrics.get("Hello"),p.measureSynopsis);assert.equal(requests.length,1);
assert(!metrics.accept({id:999,widths:[]}));
const req=requests[0];assert(metrics.accept({id:req.id,widths:req.codes.map(()=>50)}));
assert(Math.abs(metrics.get("Hello")("H",26)-11.96)<0.001);
metrics.get("Hello");assert.equal(requests.length,1);
metrics.get("Other");assert.equal(requests.length,2);
assert(!metrics.accept({id:req.id,widths:req.codes.map(()=>50)}));
metrics.reset();assert.equal(metrics.get("Other"),p.measureSynopsis);assert.equal(requests.length,3);
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const page=fs.readFileSync(path.join(__dirname,"../overlay.html"),"utf8");
const begin=page.indexOf('iina.onMessage("pipMeasureSynopsis"'),end=page.indexOf('iina.onMessage("showData"',begin);
let handler,reply;
vm.runInNewContext(page.slice(begin,end),{iina:{onMessage:(n,f)=>handler=f,postMessage:(n,v)=>reply={n,v}},document:{createElement:()=>({getContext:()=>({measureText:()=>({width:55})})})}});
handler({id:1,codes:[65,66]});assert.equal(reply.n,"pipMeasuredSynopsis");assert.equal(reply.v.widths.length,2);
reply=null;handler({id:2,codes:[-1]});assert.equal(reply,null);
let live=true,calls=[],downloads=0,execs=0,bytes=new Map();
const mpv={command:(n,a)=>{assert(live);calls.push([n,a]);},getNative:()=>{assert(live);return [{name:"overlay-add"},{name:"overlay-remove"}];}};
const deps={getPoster:info=>info?"/tmp/poster.jpg":null,log:()=>{},file:{exists:()=>true,delete:()=>{}},http:{download:async()=>{downloads++;}},utils:{resolvePath:s=>"/tmp/"+s.slice(5),fileInPath:()=>true,exec:async(p,a)=>{execs++;if(p==="/usr/bin/stat")return {status:0,stdout:String(bytes.get(a.at(-1)))};const m=/scale=(\d+):(\d+)/.exec(a[a.indexOf("-vf")+1]);bytes.set(a.at(-1),Number(m[1])*Number(m[2])*4);return {status:0};}}};
async function run(){
 const c=p.create(mpv,deps);c.start();assert(c.render(d,null,1280,720,opt));await new Promise(r=>setImmediate(r));
 c.render(d,null,1280,720,opt);assert.equal(downloads,2);assert.equal(calls.filter(x=>x[0]==="overlay-add").length,3);
 const n=calls.length,j=execs;c.render(d,null,1280,720,opt);assert.equal(calls.length,n);assert.equal(execs,j);
 c.render(d,null,1280,720,{cast:[]});assert(calls.some(x=>x[0]==="overlay-remove"&&x[1][0]==="62"));
 c.clear();assert(calls.some(x=>x[0]==="osd-overlay"&&x[1][1]==="none"));
 c.suspend();live=false;const end=calls.length;assert(!c.render(d,null,1280,720,opt));assert.equal(calls.length,end);
 console.log("PASS: rich PiP geometry, metadata, cast, opt-out, dedup, cleanup");
}
run().catch(e=>{console.error(e);process.exitCode=1;});
