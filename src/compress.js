const MAX_BYTES = 3_000_000;
async function decode(blob) {
  try {return await createImageBitmap(blob,{imageOrientation:'from-image'});} catch {
    const url=URL.createObjectURL(blob);
    try {const img=new Image();img.src=url;await img.decode();return img;}finally{URL.revokeObjectURL(url);}
  }
}
function encode(canvas,type,quality){return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('图片压缩失败，请换一张图片重试。')),type,quality));}
export async function compressImage(file,onStatus=()=>{}) {
  if(file.size>60_000_000)throw new Error('照片超过 60 MB，请换一张较小的图片。');
  if(!/\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.name)&&!/^image\/(jpeg|png|webp|heic|heif|avif)$/.test(file.type))throw new Error('请选择 JPG、PNG、WebP 或 HEIC 商品照片。');
  onStatus('正在读取商品图…');let source=file;let bitmap;
  try {bitmap=await decode(source);} catch {
    if(!/heic|heif/i.test(file.type+file.name))throw new Error('无法读取这张照片，请尝试 JPG 或 PNG 格式。');
    onStatus('正在转换手机照片…');
    try {const {default:heic2any}=await import('heic2any');const result=await heic2any({blob:file,toType:'image/jpeg',quality:.92});source=Array.isArray(result)?result[0]:result;bitmap=await decode(source);}
    catch {throw new Error('这张 HEIC 照片无法转换，请在相册中导出为 JPG 后重试。');}
  }
  try {
    const originalWidth=bitmap.width||bitmap.naturalWidth;const originalHeight=bitmap.height||bitmap.naturalHeight;
    const scale=Math.min(1,4096/Math.max(originalWidth,originalHeight));
    let width=Math.max(1,Math.round(originalWidth*scale));let height=Math.max(1,Math.round(originalHeight*scale));
    const canvas=document.createElement('canvas');const context=canvas.getContext('2d');
    const draw=()=>{canvas.width=width;canvas.height=height;context.drawImage(bitmap,0,0,width,height);};draw();
    onStatus('正在优化图片体积…');
    // Re-encode to remove EXIF/location metadata; preserve PNG transparency where possible.
    let blob=await encode(canvas,/png/i.test(source.type)?'image/png':'image/jpeg',.9);
    if(blob.size>MAX_BYTES){blob=await encode(canvas,'image/webp',.9);}
    for(let quality=.8;blob.size>MAX_BYTES&&quality>=.4;quality-=.1)blob=await encode(canvas,'image/webp',quality);
    while(blob.size>MAX_BYTES&&Math.max(width,height)>512){width=Math.round(width*.8);height=Math.round(height*.8);draw();blob=await encode(canvas,'image/webp',.75);}
    if(blob.size>MAX_BYTES)throw new Error('图片压缩后仍超过 3 MB，请选择其他照片。');
    const extension=blob.type==='image/png'?'png':blob.type==='image/webp'?'webp':'jpg';
    return {file:new File([blob],`product.${extension}`,{type:blob.type}),originalName:file.name,originalBytes:file.size,bytes:blob.size,width,height,preview:URL.createObjectURL(blob)};
  }finally{bitmap.close?.();}
}
export function fileSize(bytes){return bytes>=1_000_000?`${(bytes/1_000_000).toFixed(2)} MB`:`${Math.round(bytes/1000)} KB`;}
