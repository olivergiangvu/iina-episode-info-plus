"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict"),path=require("node:path");
const src=fs.readFileSync(path.join(__dirname,"../main.js"),"utf8");
const a=src.indexOf("function peerEvidenceMatches(v)"),b=src.indexOf("async function shareUserSelection",a);
assert(a>=0&&b>a);
let ids={},side=null,aios=null;
let ctx=vm.createContext({alHints:()=>({}),episodePlusIdentity:{inspectUrls:()=>ids},alAioIdentityContext:()=>side,episodePlusAios:{extract:()=>aios}});
vm.runInContext(src.slice(a,b),ctx);
const v={kind:"episode",tmdb:123,imdb:"tt1234567",year:2020,season:2,episode:3};
assert(ctx.peerEvidenceMatches(v));
for(const invalid of [{type:"movie"},{tmdb:456},{imdb:"tt7654321"},{season:1},{episode:4},{conflict:true}]){
 ids=invalid;assert(!ctx.peerEvidenceMatches(v),JSON.stringify(invalid));
}
ids={tmdb:123,type:"episode",season:2,episode:3};assert(ctx.peerEvidenceMatches(v));
side={...v};assert(ctx.peerEvidenceMatches(v));
side={...v,year:2021};assert(!ctx.peerEvidenceMatches(v));
side={...v,imdb:"tt7654321"};assert(!ctx.peerEvidenceMatches(v));
side=null;aios={conflict:true};assert(!ctx.peerEvidenceMatches(v));
assert(src.includes("peerEvidenceMatches(out.identity)"));
const html=fs.readFileSync(path.join(__dirname,"../overlay.html"),"utf8");
assert(html.includes("bottom:clamp(56px,19vh,156px)"));
console.log("PASS: explicit peer identity contradictions and Cinematic OSC safe-area contract");
