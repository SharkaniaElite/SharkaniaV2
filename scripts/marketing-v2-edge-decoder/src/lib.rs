//! Isolated decoder candidate. No filesystem, sockets, credentials or production bindings.
//! The host supplies a fresh wasm instance for every operation.
use image::{
    codecs::{png::{PngDecoder, PngEncoder, CompressionType, FilterType},
             webp::WebPDecoder},
    DynamicImage, ExtendedColorType, ImageDecoder, ImageEncoder, ImageFormat, Limits,
    metadata::Orientation,
};
use std::{cell::RefCell, io::Cursor};
use zune_core::{bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions};

const MAX: usize = 2 * 1024 * 1024;
const MAX_PIXELS: u64 = 720 * 405;
const PNG_SIG: &[u8] = b"\x89PNG\r\n\x1a\n";
type Result<T> = std::result::Result<T, ()>;
fn allowed(w: u32, h: u32) -> bool {
    matches!((w,h), (970,250)|(640,200)|(728,90)|(320,100)|(300,250)|(720,405))
}
fn limits(w:u32,h:u32) -> Limits {
    let mut l=Limits::default();
    l.max_image_width=Some(w);
    l.max_image_height=Some(h);
    l.max_alloc=Some(16*1024*1024);
    l
}
fn be32(b:&[u8])->Result<u32>{Ok(u32::from_be_bytes(b.try_into().map_err(|_|())?))}
fn le32(b:&[u8])->Result<u32>{Ok(u32::from_le_bytes(b.try_into().map_err(|_|())?))}
fn be16(b:&[u8])->Result<u32>{Ok(u16::from_be_bytes(b.try_into().map_err(|_|())?) as u32)}

// Envelope validation is defense in depth, not the pixel decoder. Reject tails,
// inconsistent lengths, multiple frames, and PNG EXIF (including late chunks).
fn png_envelope(b:&[u8],w:u32,h:u32,clean:bool)->Result<()> {
    if !b.starts_with(PNG_SIG){return Err(())}
    let mut p=8usize;
    let mut seen_header=false;
    let mut seen_data=false;
    while p<b.len(){
        let header=b.get(p..p+8).ok_or(())?;
        let n=be32(&header[..4])? as usize;
        let end=p.checked_add(12).and_then(|v|v.checked_add(n)).ok_or(())?;
        let chunk=b.get(p+4..end).ok_or(())?;
        let kind=&chunk[..4];
        let data=&chunk[4..4+n];
        if crc32fast::hash(&chunk[..4+n])!=be32(&chunk[4+n..])?{return Err(())}
        if !seen_header && kind!=b"IHDR"{return Err(())}
        if clean && !matches!(kind,b"IHDR"|b"IDAT"|b"IEND"){return Err(())}
        match kind {
            b"IHDR" => {
                if seen_header || n!=13 || be32(&data[..4])?!=w || be32(&data[4..8])?!=h{return Err(())}
                seen_header=true;
            }
            b"IDAT" => { seen_data=true; }
            b"acTL"|b"fcTL"|b"fdAT"|b"eXIf" => return Err(()),
            b"IEND" => return if seen_header&&seen_data&&n==0&&end==b.len(){Ok(())}else{Err(())},
            _ => {}
        }
        p=end;
    }
    Err(())
}
fn webp_envelope(b:&[u8],w:u32,h:u32)->Result<()> {
    if b.len()<12 || &b[..4]!=b"RIFF" || &b[8..12]!=b"WEBP" ||
        le32(&b[4..8])? as usize!=b.len()-8{return Err(())}
    let mut p=12usize;
    let mut image_count=0;
    let mut extended=false;
    while p<b.len(){
        let head=b.get(p..p+8).ok_or(())?;
        let n=le32(&head[4..8])? as usize;
        let data_end=p.checked_add(8).and_then(|v|v.checked_add(n)).ok_or(())?;
        let end=data_end.checked_add(n%2).ok_or(())?;
        let data=b.get(p+8..data_end).ok_or(())?;
        if end>b.len() || (n%2==1 && b[data_end]!=0){return Err(())}
        match &head[..4]{
            b"ANIM"|b"ANMF" => return Err(()),
            b"VP8X" => {
                if extended||p!=12||n!=10||data[0]&0x02!=0{return Err(())}
                let cw=1+(data[4] as u32)+((data[5] as u32)<<8)+((data[6] as u32)<<16);
                let ch=1+(data[7] as u32)+((data[8] as u32)<<8)+((data[9] as u32)<<16);
                if (cw,ch)!=(w,h){return Err(())}
                extended=true;
            }
            b"VP8 "|b"VP8L" => {image_count+=1;if image_count!=1{return Err(())}}
            _ => {}
        }
        p=end;
    }
    if image_count==1{Ok(())}else{Err(())}
}
fn jpeg_envelope(b:&[u8],w:u32,h:u32)->Result<()> {
    if !b.starts_with(b"\xff\xd8"){return Err(())}
    let mut p=2usize;
    let mut scan=false;
    let mut frame=false;
    let mut saw_scan=false;
    while p<b.len(){
        if scan {
            while p<b.len() && b[p]!=0xff{p+=1}
        }
        if b.get(p)!=Some(&0xff){return Err(())}
        while b.get(p)==Some(&0xff){p+=1}
        let marker=*b.get(p).ok_or(())?;p+=1;
        if scan&&(marker==0||matches!(marker,0xd0..=0xd7)){continue}
        scan=false;
        if marker==0xd9{return if frame&&saw_scan&&p==b.len(){Ok(())}else{Err(())}}
        if matches!(marker,0|0x01|0xd0..=0xd8|0xdc){return Err(())}
        let n=be16(b.get(p..p+2).ok_or(())?)? as usize;
        if n<2{return Err(())}
        let end=p.checked_add(n).ok_or(())?;
        let seg=b.get(p+2..end).ok_or(())?;
        if matches!(marker,0xc0|0xc1|0xc2|0xc3|0xc5|0xc6|0xc7|0xc9|0xca|0xcb|0xcd|0xce|0xcf){
            if frame||!matches!(marker,0xc0|0xc1|0xc2)||seg.len()<6||seg[0]!=8||
                be16(&seg[1..3])?!=h||be16(&seg[3..5])?!=w{return Err(())}
            frame=true;
        }
        if marker==0xe2&&seg.starts_with(b"MPF\0"){return Err(())}
        if marker==0xda{
            if !frame{return Err(())}
            saw_scan=true;scan=true;
        }
        p=end;
    }
    Err(())
}
fn decode<D:ImageDecoder>(mut d:D,w:u32,h:u32)->Result<Vec<u8>>{
    if d.dimensions()!=(w,h) || d.total_bytes()>MAX_PIXELS*8{return Err(())}
    d.set_limits(limits(w,h)).map_err(|_|())?;
    if d.orientation().map_err(|_|())?!=Orientation::NoTransforms{return Err(())}
    let pixels=DynamicImage::from_decoder(d).map_err(|_|())?.into_rgba8();
    encode_rgba(pixels,w,h)
}
fn encode_rgba(pixels:image::RgbaImage,w:u32,h:u32)->Result<Vec<u8>>{
    if pixels.dimensions()!=(w,h) || pixels.as_raw().len()!=w as usize*h as usize*4{return Err(())}
    let mut out=Vec::new();
    PngEncoder::new_with_quality(&mut out,CompressionType::Fast,FilterType::Sub)
        .write_image(pixels.as_raw(),w,h,ExtendedColorType::Rgba8).map_err(|_|())?;
    if out.is_empty() || out.len()>MAX{return Err(())}
    png_envelope(&out,w,h,true)?;
    Ok(out)
}
// image's JPEG wrapper uses non-strict recovery, which can accept truncated
// entropy data with a forged EOI. Do not use that wrapper for ingestion.
fn strict_jpeg(b:&[u8],w:u32,h:u32)->Result<Vec<u8>>{
    jpeg_envelope(b,w,h)?;
    let options=DecoderOptions::default().set_strict_mode(true)
        .set_max_width(w as usize).set_max_height(h as usize)
        .jpeg_set_out_colorspace(ColorSpace::RGB);
    let mut d=zune_jpeg::JpegDecoder::new_with_options(ZCursor::new(b),options);
    d.decode_headers().map_err(|_|())?;
    if d.dimensions()!=Some((w as usize,h as usize)){return Err(())}
    if let Some(exif)=d.exif(){
        if Orientation::from_exif_chunk(exif)!=Some(Orientation::NoTransforms){return Err(())}
    }
    let rgb=d.decode().map_err(|_|())?;
    let pixels=image::RgbImage::from_raw(w,h,rgb).ok_or(())?;
    encode_rgba(DynamicImage::ImageRgb8(pixels).into_rgba8(),w,h)
}
fn sanitize_bytes(b:&[u8],w:u32,h:u32,format:u32)->Result<Vec<u8>>{
    if b.is_empty()||b.len()>MAX||!allowed(w,h){return Err(())}
    let expected=match format{1=>ImageFormat::Png,2=>ImageFormat::Jpeg,3=>ImageFormat::WebP,_=>return Err(())};
    if image::guess_format(b).map_err(|_|())?!=expected{return Err(())}
    match expected{
        ImageFormat::Png=>{
            png_envelope(b,w,h,false)?;
            let d=PngDecoder::with_limits(Cursor::new(b),limits(w,h)).map_err(|_|())?;
            if d.is_apng().map_err(|_|())?{return Err(())}
            decode(d,w,h)
        }
        ImageFormat::Jpeg=>{
            strict_jpeg(b,w,h)
        }
        ImageFormat::WebP=>{
            webp_envelope(b,w,h)?;
            let d=WebPDecoder::new(Cursor::new(b)).map_err(|_|())?;
            if d.has_animation(){return Err(())}
            decode(d,w,h)
        }
        _=>Err(())
    }
}
thread_local!{
    static INPUT: RefCell<Vec<u8>> = const{RefCell::new(Vec::new())};
    static OUTPUT: RefCell<Vec<u8>> = const{RefCell::new(Vec::new())};
}
// No unsafe pointer reconstruction: the host writes into the allocated wasm
// memory region; Rust retains ownership of both vectors.
#[no_mangle]
pub extern "C" fn input_ptr(n:usize)->usize{
    OUTPUT.with(|v|v.borrow_mut().clear());
    INPUT.with(|v|{
        let mut v=v.borrow_mut();
        if n==0||n>MAX{v.clear();return 0}
        v.resize(n,0);v.as_mut_ptr() as usize
    })
}
#[no_mangle]
pub extern "C" fn sanitize(n:usize,w:u32,h:u32,format:u32)->usize{
    OUTPUT.with(|v|v.borrow_mut().clear());
    let b=INPUT.with(|v|std::mem::take(&mut *v.borrow_mut()));
    if n!=b.len(){return 0}
    match sanitize_bytes(&b,w,h,format){
        Ok(out)=>OUTPUT.with(|v|{let n=out.len();*v.borrow_mut()=out;n}),
        Err(())=>0,
    }
}
#[no_mangle]
pub extern "C" fn output_ptr()->usize{
    OUTPUT.with(|v|{let v=v.borrow();if v.is_empty(){0}else{v.as_ptr() as usize}})
}
