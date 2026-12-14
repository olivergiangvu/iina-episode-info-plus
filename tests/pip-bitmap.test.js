"use strict";
const assert=require("node:assert/strict");
const {create}=require("../pip-bitmap.js");
const {create:compact}=require("../pip-compact.js");
const tick=()=>new Promise(r=>setImmediate(r));
async function run(){
  let live=false,available=true,source="/tmp/verified.jpg",calls=[],jobs=[],logs=[],deleted=[];
  const mpv={getNative:()=>{assert(live);return available?[{name:"overlay-add"},{name:"overlay-remove"},{name:"osd-overlay"}]:[];},getNumber:k=>{assert(live);return k==="osd-width"?1280:720;},command:(n,a)=>{assert(live);calls.push([n,a]);}};
  const deps={getPoster:()=>source,file:{exists:()=>true,delete:p=>deleted.push(p)},log:m=>logs.push(m),utils:{fileInPath:()=>true,exec:(p,a)=>{assert(live);jobs.push([p,a]);return Promise.resolve(p==="/usr/bin/stat"?{status:0,stdout:"86400"}:{status:0});}}};
  const c=create(mpv,deps),info={tmdbId:1,showTitle:"Test",posterUrl:"https://image.tmdb.org/x.jpg"};
  assert(!c.render(info,1280,720));
  live=true;c.start();
  assert(!c.render(info,1280,720));assert(!c.render(info,1280,720));
  await tick();assert.equal(jobs.length,2);
  assert(c.render(info,1280,720));assert(c.render(info,1280,720));assert.equal(calls.length,1);
  assert.equal(calls[0][0],"overlay-add");assert.deepEqual(calls[0][1].slice(4),["0","bgra","120","180","480"]);
  c.clear();assert.equal(calls.at(-1)[0],"overlay-remove");assert(c.render(info,1280,720));assert.equal(jobs.length,2);
  source=null;assert(!c.render(info,1280,720));assert.equal(calls.at(-1)[0],"overlay-remove");assert.equal(deleted.length,1);
  source="/tmp/next.jpg";let resolve;
  deps.utils.exec=()=>new Promise(r=>{resolve=r;});
  assert(!c.render(info,1280,720));c.suspend();live=false;
  const before=calls.length;resolve({status:0});await tick();assert.equal(calls.length,before);
  live=true;available=false;c.start();assert(!c.render(info,1280,720));assert.equal(calls.length,before);
  c.suspend();available=true;
  // Integration: ASS remains visible even when no poster/ffmpeg exists, no duplicate progress.
  source="/tmp/noffmpeg.jpg";deps.utils.fileInPath=()=>false;
  const overlay=compact(mpv,deps);overlay.start();const n=calls.length;
  assert(overlay.render(info,null,{position:5,duration:10}));await tick();
  assert.equal(calls[n][0],"osd-overlay");assert(!calls[n][1][2].includes("0:05 / 0:10"));
  assert(!calls.slice(n).some(x=>x[0]==="overlay-add"));overlay.clear();overlay.suspend();
  console.log("PASS: PiP bitmap cache, byte-size check, dedup, cleanup, stale async guard and ASS fallback");
}
run().catch(e=>{console.error(e);process.exitCode=1;});
