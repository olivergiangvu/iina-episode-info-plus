"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const src=fs.readFileSync(path.join(__dirname,"../main.js"),"utf8");
const overlay=fs.readFileSync(path.join(__dirname,"../overlay.html"),"utf8");
const sidebar=fs.readFileSync(path.join(__dirname,"../sidebar.html"),"utf8");
function section(a,b){let i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i);return src.slice(i,j);}
let clicks=[],messages=[],watchers=new Map(),resumes=0,serial=0;
let ctx=vm.createContext({
  overlayTheme:"classic",cineOptions:{controls:true},cineWatcher:null,
  askEnabled:true,overlayEnabled:true,askVisible:false,askFor:null,currentEpisode:null,currentVideoUrl:"media-a",
  cardVisible:false,skipVisible:false,autoRequestSequence:0,alAioRetrySequence:0,
  core:{status:{paused:true},resume:()=>resumes++},
  iina:{mpv:{getNumber:k=>k==="duration"?120:30}},
  event:{on:(k,cb)=>{watchers.set(++serial,cb);return serial},off:(k,id)=>watchers.delete(id)},
  overlay:{setClickable:v=>clicks.push(v),postMessage:(k,d)=>messages.push([k,d]),show:()=>{},hide:()=>{}},
  sidebar:{postMessage:(k,d)=>messages.push([k,d])},log:()=>{},errStr:String
});
vm.runInContext(section("var overlayClickState = null;","// Skip intro / recap / credits")+section("function candidateInfos(fits)","function alNotSure("),ctx);
let a={tmdbId:"10",showTitle:"Example",season:1,episode:2,airDate:"1997-01-01"};
let b={...a,tmdbId:"11",airDate:"2026-01-01"};
assert.equal(ctx.candidateInfos([{info:a},{info:b},{info:a},{info:{...a,metadataPending:true}},{info:{...a,episode:0}}]).length,2);
ctx.syncOverlay();assert.equal(clicks.at(-1),false);
ctx.cardVisible=true;ctx.overlayTheme="cinematic";ctx.updateCinematicWatcher();ctx.syncOverlay();
assert.equal(clicks.at(-1),true);assert.equal(watchers.size,1);
ctx.updateCinematicWatcher();assert.equal(watchers.size,1);
for(const cb of watchers.values())cb();
assert.equal(messages.at(-1)[0],"cineProgress");
ctx.resumeCinematic();assert.equal(resumes,1);
ctx.core.status.paused=false;ctx.resumeCinematic();assert.equal(resumes,1);
ctx.cardVisible=false;ctx.stopCinematicWatcher();ctx.syncOverlay();assert.equal(watchers.size,0);assert.equal(clicks.at(-1),false);
ctx.core.status.paused=true;ctx.askFor={id:1,url:"media-a",infos:[a,b]};ctx.showCandidatePrompt();
assert.equal(ctx.askVisible,true);assert.equal(clicks.at(-1),true);
ctx.selectCandidate({id:0,index:1});assert.equal(ctx.autoRequestSequence,0);
ctx.currentVideoUrl="media-b";ctx.selectCandidate({id:1,index:1});assert.equal(ctx.autoRequestSequence,0);
ctx.currentVideoUrl="media-a";ctx.selectCandidate({id:1,index:1});
assert.equal(ctx.askVisible,false);assert.equal(ctx.autoRequestSequence,1);assert.equal(messages.at(-1)[0],"askPicked");assert.equal(messages.at(-1)[1].info.tmdbId,"11");
ctx.selectCandidate({id:1,index:0});assert.equal(ctx.autoRequestSequence,1);
ctx.skipVisible=true;ctx.askFor={id:2,url:"media-a",infos:[a]};ctx.showCandidatePrompt();ctx.clearCandidatePrompt();assert.equal(clicks.at(-1),true);
ctx.skipVisible=false;ctx.syncOverlay();assert.equal(clicks.at(-1),false);
ctx.askEnabled=false;ctx.askFor={id:3,url:"media-a",infos:[a]};ctx.showCandidatePrompt();assert.equal(ctx.askVisible,false);
assert(src.includes("!fast && !sidecarFallback && ids && !ids.imdb"));
assert(src.includes("if(!validRequest())return;"));
assert(sidebar.includes('saveSelection(d.info);'));
assert(sidebar.includes('iina.postMessage("episodeUserSelected", info)'));
assert(overlay.includes('ui("cine-next").style.display="none";'));
assert(overlay.includes('name.textContent=x.isMovie?x.epTitle:x.showTitle'));
for(const html of [overlay,sidebar]){
  const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  assert(scripts.length>0);for(const script of scripts)new vm.Script(script[1]);
}
console.log("PASS: cinematic watcher, resume guard, candidate deduplication, stale selection rejection, shared hit-testing, manual path and UI JS syntax");
