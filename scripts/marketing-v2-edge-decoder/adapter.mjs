// Candidate for the Pages runtime; deliberately not imported by production.
const MAX=2*1024*1024;
const sizes=new Set(["970x250","640x200","728x90","320x100","300x250","720x405"]);
// JPEG is intentionally denied until a strict decoder is independently verified.
const formats=new Map([["image/png",1],["image/webp",3]]);
// Edge Runtime replaces the public Memory constructor to enforce its quotas.
 // Use the native buffer getter (brand check), not instanceof the replaced constructor.
 function memoryBufferGetter(){
  const proto=WebAssembly.Memory.prototype;
  const getter=Object.getOwnPropertyDescriptor(proto,"buffer")?.get??
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(new WebAssembly.Memory({initial:0,maximum:0})),"buffer")?.get;
  if(typeof getter!=="function")throw Error();
  return memory=>{
    const buffer=getter.call(memory);
    const length=Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,"byteLength").get.call(buffer);
    if(length>64*1024*1024)throw Error();
    return buffer;
  };
 }
export async function sanitizeRaster(module,bytes,width,height,mime){
  if(!(module instanceof WebAssembly.Module)||WebAssembly.Module.imports(module).length!==0||
    !(bytes instanceof Uint8Array)||!bytes.length||bytes.length>MAX||
    !Number.isInteger(width)||!Number.isInteger(height)||!sizes.has(width+"x"+height)||!formats.has(mime))
    throw Error("invalid_creative");
  try{
    const instance=await WebAssembly.instantiate(module);
    const {memory,input_ptr,sanitize,output_ptr}=instance.exports;
    if(typeof input_ptr!=="function"||
      typeof sanitize!=="function"||typeof output_ptr!=="function")throw Error();
    const getBuffer=memoryBufferGetter();
    getBuffer(memory);
    const ptr=input_ptr(bytes.length),inputBuffer=getBuffer(memory);
    if(!Number.isInteger(ptr)||ptr<=0||ptr+bytes.length>inputBuffer.byteLength)throw Error();
    new Uint8Array(inputBuffer,ptr,bytes.length).set(bytes);
    const len=sanitize(bytes.length,width,height,formats.get(mime)),start=output_ptr(),outputBuffer=getBuffer(memory);
    if(!Number.isInteger(len)||len<33||len>MAX||!Number.isInteger(start)||start<=0||
      start+len>outputBuffer.byteLength)throw Error();
    const png=new Uint8Array(outputBuffer,start,len).slice();
    const sig=[137,80,78,71,13,10,26,10];
    if(!sig.every((v,i)=>png[i]===v))throw Error();
    const view=new DataView(png.buffer);
    if(view.getUint32(16)!==width||view.getUint32(20)!==height||png[24]!==8||png[25]!==6)throw Error();
    const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",png));
    return {bytes:png,mime:"image/png",width,height,sha256:Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("")};
  }catch{throw Error("invalid_creative")}
}
