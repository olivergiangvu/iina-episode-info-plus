"use strict";
// Experimental PiP poster only. All native calls occur on the existing live render
// tick; async conversion completion never invokes mpv. No metadata/network fetch.
function create(mpv,deps,slot){
  const ID=String(slot&&slot.id||61);
  let active=false,dirty=false,supported=null,current=null,last="",serial=0,busy=false,photo=null;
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
  function forgetPhoto(){if(photo){retired.add(photo.path);photo=null;}}
  function start(){active=true;supported=null;clear();retire();forgetPhoto();cleanup();}
  function suspend(){active=false;supported=null;last="";retire();forgetPhoto();}
  function ffmpeg(){
    for(const p of ["/opt/homebrew/bin/ffmpeg","/usr/local/bin/ffmpeg","ffmpeg"]){
      if(deps.utils.fileInPath(p))return p;
    }
    return null;
  }
  async function prepare(c){
    busy=true;
    try{
      const bin=ffmpeg();
      if(!bin)throw Error("ffmpeg unavailable; using text-only fallback");
      let input=c.source;
      if(slot&&slot.remote){
        if(!/^https:\/\/image\.tmdb\.org\/t\/p\/w185\/[A-Za-z0-9._-]+$/.test(input))throw Error("unsupported cast artwork");
        if(!photo||photo.url!==input){
          forgetPhoto();
          const temp="@tmp/epplus-pip-cast-"+ID+"-"+Date.now()+"-"+(++serial)+".jpg";
          const path=String(deps.utils.resolvePath(temp)||"");
          if(!path.startsWith("/"))throw Error("invalid cast cache path");
          try{await deps.http.download(input,temp);}catch(e){retired.add(path);throw e;}
          if(!active||current!==c){retired.add(path);return;}
          photo={url:input,path};
        }
        input=photo.path;
      }
      const filter="scale="+c.w+":"+c.h+":force_original_aspect_ratio=decrease,pad="+c.w+":"+c.h+":(ow-iw)/2:(oh-ih)/2:black,format=rgb24";
      const r=await deps.utils.exec(bin,["-nostdin","-hide_banner","-loglevel","error","-protocol_whitelist","file","-i",input,"-frames:v","1","-an","-vf",filter,"-pix_fmt","bgra","-f","rawvideo","-y",c.output]);
      if(!active||current!==c){retired.add(c.output);return;}
      if(!r||r.status!==0)throw Error("poster conversion failed");
      const stat=await deps.utils.exec("/usr/bin/stat",["-f","%z",c.output]);
      if(!active||current!==c){retired.add(c.output);return;}
      if(!stat||stat.status!==0||String(stat.stdout).trim()!==String(c.w*c.h*4))throw Error("BGRA size check failed");
      c.state="ready";say("BGRA ready ("+c.w+"x"+c.h+"); awaiting live render");
    }catch(e){
      if(active&&current===c){c.state="failed";say(String(e&&e.message||"conversion unavailable"));}
      retired.add(c.output);
    }finally{busy=false;}
  }
  function render(info,w,h,box){
    if(!active)return false;
    try{
      if(supported===null){
        const commands=mpv.getNative("command-list");
        supported=Array.isArray(commands)&&["overlay-add","overlay-remove"].every(n=>commands.some(c=>c&&c.name===n));
        if(!supported)say("bitmap commands unavailable; text-only fallback");
      }
      if(!supported)return false;
      const source=slot&&slot.remote?info&&info.photo:deps.getPoster(info);
      if(!source||typeof source!=="string"||(!slot?.remote&&source[0]!=="/")||(slot?.remote&&!/^https:\/\/image\.tmdb\.org\/t\/p\/w185\/[A-Za-z0-9._-]+$/.test(source))){clear();retire();forgetPhoto();cleanup();return false;}
      if(box&&(!(box.w>0&&box.h>0)||box.x<0||box.y<0||box.x+box.w>w||box.y+box.h>h)){clear();return false;}
      const bw=box?Math.max(16,Math.round(box.w)):Math.max(48,Math.min(144,Math.round(h/6)));
      const bh=box?Math.max(16,Math.round(box.h)):Math.round(bw*1.5);
      if(!current||current.source!==source||current.w!==bw||current.h!==bh){
        clear();if(dirty)return false;
        retire();cleanup();
        if(busy)return false;
        const width=bw,height=bh;
        const output=slot&&slot.remote?String(deps.utils.resolvePath("@tmp/epplus-pip-"+ID+"-"+Date.now()+"-"+(++serial)+".bgra")||""):source+".epplus-pip-"+Date.now()+"-"+(++serial)+".bgra";
        if(!output.startsWith("/"))return false;
        current={source,w:width,h:height,output,state:"pending"};
        prepare(current);
      }
      if(current.state!=="ready"){cleanup();return false;}
      const c=current,x=box?Math.round(box.x):Math.round(h*48/720),y=box?Math.round(box.y):Math.round(h*205/720);
      if(x+c.w>w||y+c.h>(box?h:h*0.72)){clear();return false;}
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
