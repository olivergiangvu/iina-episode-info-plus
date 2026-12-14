"use strict";
// Native mpv ASS overlay, with optional beta bitmap transport. No subtitle or VO changes.
// Only call mpv while a loaded player is active. Teardown merely suspends.
const ID="140141";
function plain(v,max){
  return Array.from(String(v||"").replace(/[\x00-\x1f\x7f]/g," ").replace(/[{}\\$]/g,c=>({"{" :"｛","}":"｝","\\":"＼","$":"＄"}[c])).trim()).slice(0,max).join("");
}
function clock(v){v=Math.max(0,Math.floor(Number(v)||0));return Math.floor(v/60)+":"+String(v%60).padStart(2,"0");}
function build(d,status,progress,width){
  if(!d||d.metadataPending||!d.tmdbId)return "";
  width=Math.max(480,Math.min(2560,Math.round(width)||1280));
  const x=28,y=35,w=width-56;
  const title=plain(d.isMovie?(d.epTitle||d.showTitle):d.showTitle,50);
  const subtitle=d.isMovie?"":plain([d.code,d.epTitle].filter(Boolean).join(" · "),58);
  if(!title)return "";
  const lines=[];
  function rect(x,y,w,h,color,alpha){lines.push("{\\an7\\pos("+x+","+y+")\\bord0\\shad0\\1c&H"+color+"&\\1a&H"+alpha+"&\\p1}m 0 0 l "+w+" 0 "+w+" "+h+" 0 "+h+"{\\p0}");}
  function text(x,y,sz,color,t,bold){if(t)lines.push("{\\an7\\pos("+x+","+y+")\\fnHelvetica Neue\\fs"+sz+"\\bord0\\shad0\\1c&H"+color+"&\\b"+(bold?1:0)+"\\q2}"+t);}
  const labels={ready:"Resume verified",protected:"Resume protected",checking:"Checking resume",disabled:"Tracking off",disconnected:"Not connected",deferred:"API cooldown / offline",failed:"Resume check unavailable",queued:"Queued",conflict:"Different media identity"};
  const line=status&&Object.prototype.hasOwnProperty.call(labels,status.state)?"Trakt+ · "+labels[status.state]:"";
  const duration=Number(progress&&progress.duration),position=Number(progress&&progress.position);
  const valid=Number.isFinite(duration)&&duration>0&&Number.isFinite(position)&&position>=0;
  const ratio=valid?Math.min(1,position/duration):0;
  // Top area leaves the usual bottom subtitle/transport region untouched.
  const h=78+(subtitle?44:0)+(line?36:0)+(valid?50:0);
  rect(x,y,w,h,"101010","35");
  const maxChars=Math.max(12,Math.floor((w-42)/22));
  function truncate(t){return Array.from(t).length>maxChars?Array.from(t).slice(0,maxChars-1).join("")+"…":t;}
  let top=y+15;
  text(x+20,top,42,"FFFFFF",truncate(title),true);top+=48;
  if(subtitle){text(x+20,top,34,"EEEEEE",truncate(subtitle),false);top+=42;}
  if(line){text(x+20,top,29,"D5E2D9",truncate(line),false);top+=36;}
  if(valid){rect(x+20,top+6,w-40,5,"777777","00");if(ratio>0)rect(x+20,top+6,Math.max(1,Math.round((w-40)*ratio)),5,"FFFFFF","00");text(x+20,top+15,27,"EEEEEE",clock(position)+" / "+clock(duration),false);}
  return lines.join("\n");
}
function create(mpv,deps){
  const bitmap=deps&&!deps.rich?require("./pip-bitmap.js").create(mpv,deps):null;
  const rich=deps&&deps.rich?require("./pip-rich.js").create(mpv,deps):null;
  let active=false,dirty=false,last="",supported=null;
  function suspend(){active=false;last="";supported=null;if(bitmap)bitmap.suspend();if(rich)rich.suspend();}
  function clear(){
    if(bitmap)bitmap.clear();if(rich)rich.clear();
    if(!active||!dirty)return false;
    try{mpv.command("osd-overlay",[ID,"none",""]);dirty=false;last="";return true;}catch(e){return false;}
  }
  function start(){active=true;supported=null;last="";clear();if(bitmap)bitmap.start();if(rich)rich.start();}
  function render(d,status,progress,options){
    if(!active)return false;
    try{
      if(supported===null){
        const commands=mpv.getNative("command-list");
        supported=Array.isArray(commands)&&commands.some(c=>c&&c.name==="osd-overlay");
      }
      if(!supported)return false;
      const w=Number(mpv.getNumber("osd-width")),h=Number(mpv.getNumber("osd-height"));
      if(!(w>0&&h>0))return false;
      const width=Math.max(480,Math.min(2560,Math.round(720*w/h)));
      if(rich)return rich.render(d,status,w,h,options);
      const payload=build(d,status,bitmap?null:progress,width);
      if(!payload){clear();return false;}
      const sig=width+"\n"+payload;
      if(sig===last){if(bitmap)bitmap.render(d,w,h);return true;}
      mpv.command("osd-overlay",[ID,"ass-events",payload,String(width),"720","0"]);
      dirty=true;last=sig;if(bitmap)bitmap.render(d,w,h);return true;
    }catch(e){return false;}
  }
  return {start,suspend,clear,render};
}
module.exports={create,build,plain};
