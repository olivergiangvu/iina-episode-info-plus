"use strict";
// Experimental PiP poster only. All native calls occur on the existing live render
// tick; async conversion completion never invokes mpv. No metadata/network fetch.
const ID="61";
function create(mpv,deps){
  let active=false,dirty=false,supported=null,current=null,last="",serial=0;
  const retired=new Set();
  function say(m){try{deps.log(m);}catch(_){}}
  function retire(){if(current&&current.state!=="pending")retired.add(current.output);current=null;}
  function cleanup(){
    if(!active||dirty)return;
    for(const p of retired){try{if(deps.file.exists(p))deps.file.delete(p);}catch(_){} retired.delete(p);}
  }
  function clear(){
    if(!active||!dirty)return;
    try{mpv.command("overlay-remove",[ID]);dirty=false;last="";}catch(_){}
  }
  function start(){active=true;supported=null;clear();retire();cleanup();}
  function suspend(){active=false;supported=null;last="";retire();}
  function ffmpeg(){
    for(const p of ["/opt/homebrew/bin/ffmpeg","/usr/local/bin/ffmpeg","ffmpeg"]){
      if(deps.utils.fileInPath(p))return p;
    }
    return null;
  }
  async function prepare(c){
    try{
      const bin=ffmpeg();
      if(!bin)throw Error("ffmpeg unavailable; using text-only fallback");
      const filter="scale="+c.w+":"+c.h+":force_original_aspect_ratio=decrease,pad="+c.w+":"+c.h+":(ow-iw)/2:(oh-ih)/2:black,format=rgb24";
      const r=await deps.utils.exec(bin,["-nostdin","-hide_banner","-loglevel","error","-protocol_whitelist","file","-i",c.source,"-frames:v","1","-an","-vf",filter,"-pix_fmt","bgra","-f","rawvideo","-y",c.output]);
      if(!active||current!==c){retired.add(c.output);return;}
      if(!r||r.status!==0)throw Error("poster conversion failed");
      const stat=await deps.utils.exec("/usr/bin/stat",["-f","%z",c.output]);
      if(!active||current!==c){retired.add(c.output);return;}
      if(!stat||stat.status!==0||String(stat.stdout).trim()!==String(c.w*c.h*4))throw Error("BGRA size check failed");
      c.state="ready";say("BGRA ready ("+c.w+"x"+c.h+"); awaiting live render");
    }catch(e){
      if(active&&current===c){c.state="failed";say(String(e&&e.message||"conversion unavailable"));}
      retired.add(c.output);
    }
  }
  function render(info,w,h){
    if(!active)return false;
    try{
      if(supported===null){
        const commands=mpv.getNative("command-list");
        supported=Array.isArray(commands)&&["overlay-add","overlay-remove"].every(n=>commands.some(c=>c&&c.name===n));
        if(!supported)say("bitmap commands unavailable; text-only fallback");
      }
      if(!supported)return false;
      const source=deps.getPoster(info);
      if(!source||typeof source!=="string"||source[0]!=="/"){clear();retire();cleanup();return false;}
      if(!current||current.source!==source){
        clear();if(dirty)return false;
        retire();cleanup();
        const width=Math.max(48,Math.min(144,Math.round(h/6)));
        const height=Math.round(width*1.5);
        current={source,w:width,h:height,output:source+".epplus-pip-"+Date.now()+"-"+(++serial)+".bgra",state:"pending"};
        prepare(current);
      }
      if(current.state!=="ready"){cleanup();return false;}
      const c=current,x=Math.round(h*48/720),y=Math.round(h*205/720);
      if(x+c.w>w||y+c.h>h*0.72){clear();return false;}
      const sig=[c.output,x,y].join("|");
      if(dirty&&last===sig)return true;
      dirty=true;
      mpv.command("overlay-add",[ID,String(x),String(y),c.output,"0","bgra",String(c.w),String(c.h),String(c.w*4)]);
      last=sig;say("overlay-add submitted; verify poster visually in native PiP");
      return true;
    }catch(_){clear();return false;}
  }
  return {start,suspend,clear,render};
}
module.exports={create};
