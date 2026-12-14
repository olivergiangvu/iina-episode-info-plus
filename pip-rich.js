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
// Width estimation in ASS virtual pixels. Latin narrow/wide glyphs and
// full-width/CJK are distinguished; per-line clip remains the hard boundary.
function glyphWidth(c){
  if(/\p{Mark}/u.test(c))return 0;
  if(/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7ff\uff00-\uffef]/u.test(c)||c.codePointAt(0)>0xffff)return 1.04;
  if(/[ilI1.,:;!|'‘’\x60]/.test(c))return .29;
  if(/[mwMW@%&]/.test(c))return .89;
  if(/\s/.test(c))return .30;
  if(/[A-Z0-9]/.test(c))return .66;
  return .56;
}
function measure(t,size,bold){return Array.from(t).reduce((n,c)=>n+glyphWidth(c),0)*size*(bold?1.10:1.04);}
// RC.1 Mac screenshot: regular Latin synopsis occupies about 72–75%
// of the old estimated width. Apply a conservative 0.79 calibration ONLY
// to Latin synopsis glyphs; retain conservative CJK/fallback metrics.
// This is not an exact font measurement; ASS clip remains the hard boundary.
function synopsisGlyph(c){
  return glyphWidth(c)*(/[\u0020-\u024f\u1e00-\u1eff\u2000-\u206f]/u.test(c)?0.79:1);
}
function measureSynopsis(t,size){
  return Array.from(t).reduce((n,c)=>n+synopsisGlyph(c),0)*size*1.04;
}
function fitWith(v,size,max,bold,metric){
  const s=clean(v);if(metric(s,size,bold)<=max)return s;
  let out="";for(const c of s){if(metric(out+c+"…",size,bold)>max)break;out+=c;}
  return out.trimEnd()+"…";
}
function fit(v,size,max,bold){return fitWith(v,size,max,bold,measure);}
function wrapPixels(v,size,max,limit,metric=measure){
  let chars=Array.from(clean(v));const lines=[];
  if(!(max>0&&size>0&&limit>0))return lines;
  while(chars.length&&lines.length<limit){
    const rest=chars.join("");if(metric(rest,size,false)<=max){lines.push(rest);break;}
    if(lines.length===limit-1){lines.push(fitWith(rest,size,max,false,metric));break;}
    let n=0,used=0;while(n<chars.length&&used+metric(chars[n],size,false)<=max){used+=metric(chars[n],size,false);n++;}
    n=Math.max(1,n);
    // Do not backtrack when a complete word already fits exactly.
    if(chars[n]&&chars[n]!==" "&&chars[n-1]!==" "){
      let space=n-1;while(space>=0&&chars[space]!==" ")space--;
      if(space>n*.55)n=space;
    }
    lines.push(chars.splice(0,n).join("").trim());while(chars[0]===" ")chars.shift();
  }
  return lines;
}
function layout(w,h,hasPoster,cast){
  const width=Math.round(720*w/h);if(!Number.isFinite(width)||width<240)return null;
  const small=w<650||width<760,wide=!small&&width>=1080&&w>=850;
  const left=32,top=64,right=width-32,bottom=300;
  const pw=small?88:128,ph=Math.round(pw*1.5);
  const poster=hasPoster&&width>=440?{x:left+18,y:top+18,w:pw,h:ph}:null;
  const tx=poster?poster.x+poster.w+20:left+20;
  const portraitCol=wide&&cast.length?Math.min(340,Math.round(width*.255)):0;
  const end=right-20-portraitCol;
  const names=cast.slice(0,wide?2:3);
  const portraits=portraitCol?names.map((p,i)=>({x:end+20,y:top+43+i*80,w:44,h:66})):[]; 
  return {width,small,wide,left,top,right,bottom,poster,tx,end,portraitCol,names,portraits};
}
function build(d,status,options,w,h,hasPoster){
  if(!d||d.metadataPending||!d.tmdbId)return null;
  const cast=(options&&Array.isArray(options.cast)?options.cast:[]).filter(p=>p&&clean(p.name));
  const l=layout(w,h,hasPoster,cast);if(!l)return null;
  const title=d.isMovie?(d.epTitle||d.showTitle):d.showTitle;if(!clean(title))return null;
  const lines=[];
  function rounded(x,y,w,h,r,color,alpha){
    const path="m "+r+" 0 l "+(w-r)+" 0 b "+w+" 0 "+w+" 0 "+w+" "+r+" l "+w+" "+(h-r)+" b "+w+" "+h+" "+w+" "+h+" "+(w-r)+" "+h+" l "+r+" "+h+" b 0 "+h+" 0 "+h+" 0 "+(h-r)+" l 0 "+r+" b 0 0 0 0 "+r+" 0";
    lines.push("{\\an7\\pos("+x+","+y+")\\bord0\\shad0\\1c&H"+color+"&\\1a&H"+alpha+"&\\p1}"+path+"{\\p0}");
  }
  function text(x,y,size,t,bold,right,color,metric=measure){
    const max=Math.max(8,right-x-2);t=fitWith(t,size,max,bold,metric);
    if(t)lines.push("{\\an7\\pos("+x+","+y+")\\clip("+x+","+Math.max(0,y-2)+","+right+","+Math.min(l.bottom,y+Math.ceil(size*1.35))+")\\fnHelvetica Neue\\fs"+size+"\\bord0\\shad0\\1c&H"+color+"&\\b"+(bold?1:0)+"\\q2}"+t);
  }
  rounded(l.left,l.top,l.right-l.left,l.bottom-l.top,14,"171311","20");
  // Subtle raised top edge and a separator, no interactive affordances.
  rounded(l.left+15,l.top+1,l.right-l.left-30,2,1,"FFFFFF","C5");
  if(l.portraitCol)rounded(l.end+5,l.top+18,1,l.bottom-l.top-36,0,"FFFFFF","D5");
  let y=l.top+13;
  const titleSize=l.small?34:40,body=l.small?24:26,meta=l.small?22:24;
  text(l.tx,y,titleSize,title,true,l.end,"FFFFFF");y+=45;
  const sub=d.isMovie?[d.code||String(d.airDate||"").slice(0,4),d.rating?"★ "+d.rating:""].filter(Boolean).join("  ·  "):[d.code,d.epTitle,d.rating?"★ "+d.rating:""].filter(Boolean).join("  ·  ");
  if(sub){text(l.tx,y,meta,sub,false,l.end,"DED8D1");y+=30;}
  if(status&&Object.prototype.hasOwnProperty.call(labels,status.state)){
    const col=status.state==="ready"||status.state==="protected"?"C0E0B5":"D1D1D1";
    text(l.tx,y,21,"Trakt+ · "+labels[status.state],false,l.end,col);y+=28;
  }
  const hasNames=!l.portraitCol&&l.names.length;
  const limit=l.bottom-12-(hasNames?28:0),step=l.small?29:30;
  const count=Math.max(0,Math.min(l.small?3:4,Math.floor((limit-y)/step)));
  if((!options||options.synopsis!==false)&&count)for(const line of wrapPixels(d.overview,body,l.end-l.tx-8,count,measureSynopsis)){text(l.tx,y,body,line,false,l.end,"F4F2EF",measureSynopsis);y+=step;}
  if(hasNames)text(l.tx,l.bottom-33,21,"Cast: "+l.names.map(p=>clean(p.name)).join(" · "),false,l.end,"CEC8C0");
  if(l.portraitCol){
    text(l.end+20,l.top+15,19,"CAST",true,l.right-16,"AFA9A1");
    l.names.forEach((p,i)=>{
      const b=l.portraits[i],x=p.photo?b.x+b.w+12:b.x;
      const nameWidth=l.right-16-x-2;
      let nameSize=25;while(nameSize>20&&measure(clean(p.name),nameSize,true)>nameWidth)nameSize--;
      text(x,b.y+6,nameSize,p.name,true,l.right-16,"FFFFFF");
      text(x,b.y+36,21,p.role,false,l.right-16,"D0C9C2");
    });
  }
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
module.exports={create,build,layout,wrap,clean,measure,measureSynopsis,fit,wrapPixels};
