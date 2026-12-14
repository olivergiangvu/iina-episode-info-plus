"use strict";
// A read-only cue, not a button. Native PiP owns its mouse/keyboard routing.
// Existing Plugins menu Alt+s is the only action; no new binding or auto-seek.
const ID="140151";
const labels={intro:"Skip intro",recap:"Skip recap",outro:"Skip credits",credits:"Skip credits",preview:"Skip preview"};
function create(mpv){
  let live=false,dirty=false,last="",supported=null;
  function clear(){if(!live||!dirty)return false;try{mpv.command("osd-overlay",[ID,"none",""]);dirty=false;last="";return true;}catch(_){return false;}}
  function start(){live=true;supported=null;last="";clear();}
  function suspend(){live=false;supported=null;last="";}
  function render(seg){
    if(!live)return false;
    try{
      const label=seg&&Object.prototype.hasOwnProperty.call(labels,seg.kind)?labels[seg.kind]:null;
      const t=Number(mpv.getNumber("time-pos"));
      if(!label||!Number.isFinite(t)||!Number.isFinite(seg.start)||!Number.isFinite(seg.end)||t<seg.start||t>=seg.end){clear();return false;}
      if(supported===null){const c=mpv.getNative("command-list");supported=Array.isArray(c)&&c.some(v=>v&&v.name==="osd-overlay");}
      if(!supported)return false;
      const w=Number(mpv.getNumber("osd-width")),h=Number(mpv.getNumber("osd-height"));
      if(!(w>0&&h>0)){clear();return false;}
      const width=Math.round(720*w/h);if(width<450){clear();return false;}
      const payload="{\\an9\\pos("+(width-48)+",78)\\fnHelvetica Neue\\fs24\\b1\\bord2\\shad1\\3c&H181818&\\1c&HFFFFFF&}"+label+" available"+"\\N"+"{\\fs18\\b0\\1c&HE0E0E0&}Option+S in active IINA";
      const sig=width+"\n"+payload;
      if(dirty&&last===sig)return true;
      mpv.command("osd-overlay",[ID,"ass-events",payload,String(width),"720","0"]);dirty=true;last=sig;return true;
    }catch(_){clear();return false;}
  }
  return {start,suspend,clear,render};
}
module.exports={create};
