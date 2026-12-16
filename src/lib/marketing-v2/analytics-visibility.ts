import type {Visibility} from "./analytics";
/** Browser sensor only: no event/network/SDK. Sample mounted slot and reset when hidden.
 * IntersectionObserver handles clipping; CSS visibility and opacity checked separately.
 * This does not prove perfect occlusion detection; unsupported APIs fail closed.
 */
export function observePromotionVisibility(element:HTMLElement,image:HTMLImageElement,sample:(v:Visibility)=>void):()=>void{
 const hidden=()=>sample({ratio:0,documentVisible:false,rendered:false,imageReady:false});
 if(typeof IntersectionObserver==="undefined"||typeof element.checkVisibility!=="function"||typeof image.checkVisibility!=="function"){hidden();return ()=>{};}
 let stopped=false,ratio=0,frame=0,last=-Infinity;
 const observer=new IntersectionObserver(entries=>{for(const e of entries)if(e.target===element)ratio=e.isIntersecting?e.intersectionRatio:0;if(ratio<0.5)hidden();},{threshold:[0,0.5,1]});
 function tick(now:number){
  if(stopped)return;
  if(now-last>=80){
   last=now;
   const r=element.getBoundingClientRect();
   const area=Math.max(0,Math.min(r.right,innerWidth)-Math.max(r.left,0))*Math.max(0,Math.min(r.bottom,innerHeight)-Math.max(r.top,0));
   const geometric=r.width>0&&r.height>0?area/(r.width*r.height):0;
   const rendered=element.isConnected&&image.isConnected&&element.contains(image)&&element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})&&image.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
   sample({ratio:Math.min(ratio,geometric),documentVisible:document.visibilityState==="visible",rendered,imageReady:image.complete&&image.naturalWidth>0&&image.naturalHeight>0});
  }
  frame=requestAnimationFrame(tick);
 }
 const visibility=()=>{hidden();last=-Infinity;};
 document.addEventListener("visibilitychange",visibility);observer.observe(element);frame=requestAnimationFrame(tick);
 return ()=>{stopped=true;cancelAnimationFrame(frame);observer.disconnect();document.removeEventListener("visibilitychange",visibility);hidden();};
}
