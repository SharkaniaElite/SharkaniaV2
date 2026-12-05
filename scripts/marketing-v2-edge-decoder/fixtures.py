"""Generate and verify only synthetic raster fixtures; no production input."""
import sys, json, struct, random
from pathlib import Path
from PIL import Image, PngImagePlugin

root=Path(sys.argv[1])
sizes=[(970,250),(640,200),(728,90),(320,100),(300,250),(720,405)]
if len(sys.argv)>2 and sys.argv[2]=="verify":
    manifest=json.loads((root/"manifest.json").read_text())
    for case in manifest:
        if not case["ok"]: continue
        for p in [root/("node-"+case["name"]+".png"),root/("edge-"+case["name"]+".png")]:
            with Image.open(p) as im:
                im.verify()
            with Image.open(p) as im:
                im.load()
                assert im.format=="PNG" and im.mode=="RGBA" and im.size==(case["w"],case["h"])
                assert im.getexif()=={} and not im.info
                if case["name"].startswith("noise-"):
                    with Image.open(root/case["name"]) as original:
                        expected=original.convert("RGBA").getpixel((10,10))
                    assert all(abs(a-b)<=12 for a,b in zip(im.getpixel((10,10)),expected)), (p.name,im.getpixel((10,10)),expected)
                    continue
                expected=(47,102,163,128) if case["name"].startswith("alpha-") else (47,102,163,255)
                assert all(abs(a-b)<=12 for a,b in zip(im.getpixel((10,10)),expected)), (p.name,im.getpixel((10,10)))
                if case["name"].startswith("alpha-"): assert im.getpixel((50,50))==(12,34,56,210)
    print("PASS: output PNG fully decoded independently with exact dimensions and no metadata")
    sys.exit(0)
root.mkdir(parents=True,exist_ok=True)
manifest=[]
def case(name,data,w,h,mime,ok):
    (root/name).write_bytes(data)
    manifest.append(dict(name=name,w=w,h=h,mime=mime,ok=ok))
def saved(im,fmt,**opts):
    import io
    f=io.BytesIO(); im.save(f,fmt,**opts); return f.getvalue()
for w,h in sizes:
    for fmt,mime,ext in [("PNG","image/png","png"),("JPEG","image/jpeg","jpg"),("WEBP","image/webp","webp")]:
        im=Image.new("RGB",(w,h),(47,102,163))
        opts={}
        if fmt=="PNG":
            info=PngImagePlugin.PngInfo();info.add_text("QA","synthetic metadata");opts["pnginfo"]=info
        if fmt=="JPEG": opts["quality"]=95
        if fmt=="WEBP": opts["lossless"]=True
        case(f"{w}x{h}.{ext}",saved(im,fmt,**opts),w,h,mime,fmt!="JPEG")
w,h=970,250
alpha=Image.new("RGBA",(w,h),(47,102,163,128))
alpha.paste((12,34,56,210),(40,40,70,70))
case("alpha-png",saved(alpha,"PNG"),w,h,"image/png",True)
case("alpha-webp",saved(alpha,"WEBP",lossless=True),w,h,"image/webp",True)
case("progressive-jpeg",saved(Image.new("RGB",(w,h),(47,102,163)),"JPEG",quality=95,progressive=True),w,h,"image/jpeg",False)
p=(root/"970x250.png").read_bytes();j=(root/"970x250.jpg").read_bytes();web=(root/"970x250.webp").read_bytes()
for name,data,mime in [("png",p,"image/png"),("jpeg",j,"image/jpeg"),("webp",web,"image/webp")]:
    case("tail-"+name,data+b"tail",w,h,mime,False)
    case("truncated-"+name,data[:len(data)//2],w,h,mime,False)
    case("wrong-size-"+name,data,640,200,mime,False)
case("mime-mismatch",p,w,h,"image/jpeg",False)
case("over-limit",b"\x00"*(2*1024*1024+1),w,h,"image/png",False)
case("svg",b'<svg xmlns="http://www.w3.org/2000/svg"/>',w,h,"image/png",False)
case("invalid-target",p,970,251,"image/png",False)
# valid outer structure but corrupt IDAT CRC
bad=bytearray(p);i=bad.index(b"IDAT")+4;bad[i]^=0xff
case("corrupt-png",bad,w,h,"image/png",False)
# Corrupt actual compressed data while repairing container CRC; decoder must still deny.
import zlib
bad=bytearray(p);i=bad.index(b"IDAT");n=struct.unpack(">I",bad[i-4:i])[0];bad[i+4:i+4+n]=b"\x00"*n;bad[i+4+n:i+8+n]=struct.pack(">I",zlib.crc32(bad[i:i+4+n]))
case("corrupt-png-pixels",bad,w,h,"image/png",False)
im=Image.new("RGB",(w,h),(47,102,163));other=Image.new("RGB",(w,h),(10,20,30))
case("animated-png",saved(im,"PNG",save_all=True,append_images=[other],duration=100,loop=0),w,h,"image/png",False)
case("animated-webp",saved(im,"WEBP",save_all=True,append_images=[other],duration=100,loop=0),w,h,"image/webp",False)
exif=Image.Exif();exif[274]=6
case("rotated-jpeg",saved(im,"JPEG",exif=exif),w,h,"image/jpeg",False)
case("rotated-webp",saved(im,"WEBP",lossless=True,exif=exif),w,h,"image/webp",False)
case("png-exif",saved(im,"PNG",exif=exif),w,h,"image/png",False)
# High entropy images exercise actual compressed scans, not just solid-color fixtures.
nw,nh=720,405
noise=Image.frombytes("RGB",(nw,nh),random.Random(619).randbytes(nw*nh*3))
for fmt,mime,ext,opts in [("PNG","image/png","png",{}),("JPEG","image/jpeg","jpg",{"quality":95}),("WEBP","image/webp","webp",{"lossless":True})]:
    data=saved(noise,fmt,**opts)
    case("noise-"+ext,data,nw,nh,mime,fmt!="JPEG")
    if fmt=="JPEG":
        for fraction in (0.25,0.5,0.75):
            case("truncated-entropy-eoi-"+str(fraction),data[:int(len(data)*fraction)]+b"\xff\xd9",nw,nh,mime,False)
case("jpeg-disguised-as-png",j,w,h,"image/png",False)
case("jpeg-disguised-as-webp",j,w,h,"image/webp",False)
(root/"manifest.json").write_text(json.dumps(manifest))
