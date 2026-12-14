"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const src=fs.readFileSync(require("node:path").join(__dirname,"../main.js"),"utf8");
function section(a,b){let i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i);return src.slice(i,j);}
const rows=[{"themoviedb-season":2,myanimelist:200,anilist:20},{"themoviedb-season":1,myanimelist:100,anilist:10},{"themoviedb-season":2,myanimelist:201,anilist:21},{"themoviedb-season":3,myanimelist:300,anilist:30}];
const part=(id,episodes,month)=>({id,episodes,startDate:{year:2026,month,day:1}});
const media=[part(21,12,7),part(20,12,1),part(30,12,10)];
let request=[];
let arm=rows,graph={data:{Page:{media}}};
const ctx=vm.createContext({HTTP_TIMEOUT_MS:10000,withTimeout:p=>p,iina:{http:{
 get:async(url,o)=>{request.push({url,o});return {statusCode:200,data:arm}},
 post:async(url,o)=>{request.push({url,o});return {statusCode:200,data:graph}}
}}});
vm.runInContext(section("function animePositiveInt(","async function segmentsFromAniSkip"),ctx);
const plain=x=>JSON.parse(JSON.stringify(x));
(async()=>{
 assert.deepEqual(plain(await ctx.animeEntryFor("tt1234567",2,13)),{mal:"201",anilist:"21",episode:1});
 assert.deepEqual(plain(await ctx.animeEntryFor("tt1234567",2,12)),{mal:"200",anilist:"20",episode:12});
 assert.equal(await ctx.animeEntryFor("tt1234567",2,25),null,"Never overflow into the next season");
 assert.equal(await ctx.animeEntryFor("tt1234567",0,1),null);
 assert.equal(await ctx.animeEntryFor("tt1234567",2,0),null);
 assert.equal(await ctx.animeEntryFor("tt1234567",2,1.5),null);
 assert.deepEqual(plain(request[1].o.data.variables.ids),[20,21]);
 assert.equal(request[1].o.headers.Authorization,undefined,"Public metadata only, no account");
 graph={data:{Page:{media:[part(20,12,1)]}}};
 assert.equal(await ctx.animeEntryFor("tt1234567",2,1),null,"Missing part must not guess");
 graph={data:{Page:{media:[part(20,12,1),part(21,null,7)]}}};
 assert.equal(await ctx.animeEntryFor("tt1234567",2,13),null);
 graph={data:{Page:{media:[part(20,12,1),part(21,12,1)]}}};
 assert.equal(await ctx.animeEntryFor("tt1234567",2,13),null,"Ambiguous order");
 graph={errors:[{message:"Rate limited"}],data:{Page:{media}}};
 assert.equal(await ctx.animeEntryFor("tt1234567",2,13),null);
 graph={data:{Page:{media}}};
 arm=[{myanimelist:200,anilist:20}];
 assert.equal(await ctx.animeEntryFor("tt1234567",2,1),null,"Unmapped season");
 arm=[rows[0],rows[0],rows[2]];
 assert.equal(await ctx.animeEntryFor("tt1234567",2,13),null,"Duplicate mapping");

 // Run the actual skip lifecycle with a deliberately late response.
 let release,clicks=[],visible=[],watchers=0,reported=[];
 const old={isMovie:false,parentImdbId:"tt1234567",season:2,episode:1};
 const next={...old,episode:2};
 const life=vm.createContext({
   currentEpisode:old,skipEnabled:true,segments:[],activeSegment:null,segmentCache:{},
   skipVisible:false,cardVisible:false,askVisible:false,overlayTheme:"classic",cineOptions:{controls:true},overlay:{setClickable:x=>clicks.push(x),show:()=>visible.push(true),hide:()=>visible.push(false)},
   log:()=>{},errStr:String,hideSkip:()=>{},stopTimeWatcher:()=>{watchers=0},startTimeWatcher:()=>{watchers++},
   segmentsFromChapters:()=>[],canonicalImdb:x=>x,tmdbKey:"",
   animeEntryFor:async()=>null,segmentsFromApis:()=>new Promise(r=>{release=r}),
   mergeSegments:x=>x,reportSkip:(i,list)=>reported.push({i,list})
 });
 vm.runInContext(section("var overlayClickState = null;","// Phase 2:")+section("var segmentRequestSequence = 0;","// Lets the sidebar"),life);
 life.syncOverlay();assert.equal(clicks.at(-1),false);assert.equal(visible.at(-1),false);
 life.syncOverlay();assert.equal(clicks.length,1,"Avoid repeating native hit-testing calls");
 life.skipVisible=true;life.syncOverlay();assert.equal(clicks.at(-1),true);
 life.skipVisible=false;life.cardVisible=true;life.syncOverlay();assert.equal(clicks.at(-1),false);assert.equal(visible.at(-1),true);
 let pending=life.resolveSegments(old);life.currentEpisode=next;
 release([{kind:"intro",start:0,end:90}]);await pending;
 assert.equal(life.segments.length,0);assert.equal(watchers,0);assert.equal(reported.length,0);
 pending=life.resolveSegments(next);life.skipEnabled=false;++life.segmentRequestSequence;
 release([{kind:"intro",start:0,end:90}]);await pending;
 assert.equal(life.segments.length,0);assert.equal(watchers,0);
 life.skipEnabled=true;pending=life.resolveSegments(next);
 release([{kind:"intro",start:0,end:80}]);await pending;
 assert.equal(life.segments[0].end,80);assert.equal(watchers,1);
 assert.equal(reported.length,1);
 assert(src.includes('"User-Agent": APP_USER_AGENT'));
 assert(src.includes('event.on("iina.window-will-close"'));
 assert(src.slice(src.indexOf('event.on("iina.window-will-close"')).includes("stopTimeWatcher();"));
 assert(src.includes("stopTimeWatcher();\n    hideOverlay();"));
 console.log("PASS: split-season mapping, refusal cases, stale skip lifecycle, overlay hit-testing and provider header");
})().catch(e=>{console.error(e);process.exitCode=1});
