"use strict";
const {create:makeBitmap}=require("./pip-bitmap.js");
const ID="140141";
const labels={ready:"Resume verified",protected:"Resume protected",checking:"Checking resume",disabled:"Tracking off",disconnected:"Not connected",deferred:"API cooldown / offline",failed:"Resume check unavailable",queued:"Queued",conflict:"Different media identity"};
function clean(v){return String(v||"").replace(/[\x00-\x1f\x7f]/g," ").replace(/[{}\\$]/g,c=>({"{":"｛","}":"｝","\\":"＼","$":"＄"}[c])).replace(/\s+/g," ").trim();}
function shorten(v,n){const a=Array.from(clean(v));return a.length>n?a.slice(0,Math.max(0,n-1)).join("")+"…":a.join("");}
function wrap(v,n,max){
  const chars=Array.from(clean(v));const lines=[];
  while(chars.length&&lines.length<max){
    if(chars.length<=n){lines.push(chars.join(""));break;}
    let cut=n;const prefix=chars.slice(0,n).join("");const space=prefix.lastIndexOf(" ");
    if(space>n*.55)cut=Array.from(prefix.slice(0,space)).length;
    if(lines.length===max-1){lines.push(shorten(chars.join(""),n));break;}
    lines.push(chars.splice(0,cut).join("").trim());while(chars[0]===" ")chars.shift();
  }
  return lines;
}
function layout(w,h,hasPoster,cast){
  const width=Math.round(720*w/h);if(!Number.isFinite(width)||width<240)return null;
  const small=w<650||width<760,wide=!small&&width>=1080&&w>=850;
  const left=32,top=66,right=width-32, bottom=300;
  const pw=small?80:112,ph=Math.round(pw*1.5);
  const poster=hasPoster&&width>=440?{x:left+14,y:top+17,w:pw,h:ph}:null;
  const tx=poster?poster.x+poster.w+18:left+16;
  const portraitCol=wide&&cast.length?Math.min(300,Math.round(width*.27)):0;
  const end=right-16-portraitCol;
  const names=cast.slice(0,wide?2:3);
  const portraits=portraitCol?names.map((p,i)=>({x:end+12,y:top+24+i*84,w:44,h:66})):[]; 
  return {width,small,wide,left,top,right,bottom,poster,tx,end,portraitCol,names,portraits};
}
function build(d,status,options,w,h,hasPoster){
  if(!d||d.metadataPending||!d.tmdbId)return null;
  const cast=(options&&Array.isArray(options.cast)?options.cast:[]).filter(p=>p&&clean(p.name));
  const l=layout(w,h,hasPoster,cast);if(!l)return null;
  const title=d.isMovie?(d.epTitle||d.showTitle):d.showTitle;if(!clean(title))return null;
  const lines=[];
  function rect(x,y,w,h){lines.push("{\\an7\\pos("+x+","+y+")\\bord0\\shad0\\1c&H101010&\\1a&H30&\\p1}m 0 0 l "+w+" 0 "+w+" "+h+" 0 "+h+"{\\p0}");}
  function text(x,y,size,t,bold,max){t=shorten(t,max);if(t)lines.push("{\\an7\\pos("+x+","+y+")\\fnHelvetica Neue\\fs"+size+"\\bord0\\shad0\\1c&HFFFFFF&\\b"+(bold?1:0)+"\\q2}"+t);}
  const span=Math.max(55,l.end-l.tx),titleSize=l.small?34:38,bodySize=l.small?24:27;
  const cap=size=>Math.max(4,Math.floor(span/(size*.85)));
  rect(l.left,l.top,l.right-l.left,l.bottom-l.top);
  let y=l.top+13;
  text(l.tx,y,titleSize,title,true,cap(titleSize));y+=44;
  const sub=d.isMovie?[d.code||String(d.airDate||"").slice(0,4),d.rating?"Rating "+d.rating:""].filter(Boolean).join(" · "):[d.code,d.epTitle,d.rating?"Rating "+d.rating:""].filter(Boolean).join(" · ");
  if(sub){text(l.tx,y,bodySize,sub,false,cap(bodySize));y+=33;}
  if(status&&Object.prototype.hasOwnProperty.call(labels,status.state)){text(l.tx,y,23,"Trakt+ · "+labels[status.state],false,cap(23));y+=29;}
  const hasNames=!l.portraitCol&&l.names.length;
  const limit=l.bottom-12-(hasNames?28:0);
  const count=Math.max(0,Math.min(l.small?2:3,Math.floor((limit-y)/30)));
  if((!options||options.synopsis!==false)&&count)for(const line of wrap(d.overview,cap(bodySize),count)){text(l.tx,y,bodySize,line,false,cap(bodySize));y+=30;}
  if(hasNames)text(l.tx,l.bottom-34,22,"Cast: "+l.names.map(p=>clean(p.name)).join(" · "),false,cap(22));
  if(l.portraitCol)l.names.forEach((p,i)=>{
    const b=l.portraits[i],x=b.x+b.w+9,n=Math.max(5,Math.floor((l.right-x-10)/18));
    text(x,b.y+5,24,p.name,true,n);text(x,b.y+34,20,p.role,false,n+2);
  });
  return {payload:lines.join("\n"),layout:l};
}
function create(mpv,deps){
  const poster=makeBitmap(mpv,deps,{id:61}),faces=[makeBitmap(mpv,deps,{id:62,remote:true}),makeBitmap(mpv,deps,{id:63,remote:true})];
  let active=false,dirty=false,last="";
  function clear(){poster.clear();faces.forEach(f=>f.clear());if(active&&dirty){try{mpv.command("osd-overlay",[ID,"none",""]);dirty=false;last="";}catch(_){}}}
  function start(){active=true;clear();poster.start();faces.forEach(f=>f.start());}
  function suspend(){active=false;last="";poster.suspend();faces.forEach(f=>f.suspend());}
  function render(d,status,w,h,options){
    if(!active)return false;
    try{
      const has=!!(d&&!d.metadataPending&&deps.getPoster(d));
      const view=build(d,status,options,w,h,has);
      if(!view){clear();return false;}
      const l=view.layout,scale=h/720;
      // Pixel dimensions follow actual OSD geometry. Limit conversion size to avoid
      // unbounded allocations. Anchor images to the same ASS virtual coordinates.
      const px=b=>({x:Math.round(b.x*scale),y:Math.round(b.y*scale),w:Math.max(1,Math.min(320,Math.round(b.w*scale))),h:Math.max(1,Math.min(480,Math.round(b.h*scale)))});
      const sig=l.width+"\n"+view.payload;
      if(last!==sig||!dirty){mpv.command("osd-overlay",[ID,"ass-events",view.payload,String(l.width),"720","0"]);dirty=true;last=sig;}
      if(l.poster)poster.render(d,w,h,px(l.poster));else poster.render(null,w,h);
      faces.forEach((f,i)=>{if(l.portraits[i]&&l.names[i]?.photo)f.render(l.names[i],w,h,px(l.portraits[i]));else f.render(null,w,h);});
      return true;
    }catch(_){clear();return false;}
  }
  return {start,suspend,clear,render};
}
module.exports={create,build,layout,wrap,clean};
