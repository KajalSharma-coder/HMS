const https = require('node:https')
const dns = require('node:dns').promises
const net = require('node:net')
const zlib = require('node:zlib')
const { readHospitalImage } = require('./hospitalBrandingFiles')

function publicIp(ip) {
  if (net.isIPv4(ip)) { const p=ip.split('.').map(Number); return !(p[0]===10||p[0]===127||p[0]===0||p[0]>=224||p[0]===169&&p[1]===254||p[0]===172&&p[1]>=16&&p[1]<=31||p[0]===192&&p[1]===168) }
  if (net.isIPv6(ip)) { const mapped=ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);if(mapped)return publicIp(mapped[1]);return ip==='::1'?false:!(/^(::|fc|fd|fe8|fe9|fea|feb|ff)/i.test(ip)) }
  return false
}
async function loadReceiptLogo(value) {
  try {
    if (/^[0-9a-f-]{36}\.(png|jpg)$/.test(String(value || ''))) {
      const image = await readHospitalImage(value)
      if (!image) return null
      return image.mime === 'image/png' ? pngImage(image.data) : { type: 'jpeg', data: image.data, ...jpegDimensions(image.data) }
    }
    const url=new URL(value);const allowed=(process.env.RECEIPT_LOGO_ALLOWED_HOSTS||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean)
    if(url.protocol!=='https:'||url.username||url.password||url.port||!allowed.includes(url.hostname.toLowerCase()))return null
    const records=await dns.lookup(url.hostname,{all:true,verbatim:true});if(!records.length||records.some(x=>!publicIp(x.address)))return null
    const address=records[0].address;const raw=await new Promise((resolve,reject)=>{const request=https.request(url,{method:'GET',headers:{Accept:'image/png,image/jpeg'},servername:url.hostname,lookup:(_host,_opts,callback)=>callback(null,address,net.isIPv6(address)?6:4),timeout:3500},response=>{if(response.statusCode!==200||response.headers.location){response.resume();return reject(new Error('Unavailable image'))}const type=String(response.headers['content-type']||'').split(';')[0].trim().toLowerCase();if(!['image/png','image/jpeg'].includes(type)){response.resume();return reject(new Error('Unsupported image'))}const chunks=[];let size=0;response.on('data',chunk=>{size+=chunk.length;if(size>1024*1024){request.destroy(new Error('Image too large'));return}chunks.push(chunk)});response.on('end',()=>resolve({data:Buffer.concat(chunks),type}))});request.on('timeout',()=>request.destroy(new Error('Image timeout')));request.on('error',reject);request.end()})
    if(raw.type==='image/jpeg'&&raw.data[0]===0xff&&raw.data[1]===0xd8)return {type:'jpeg',data:raw.data,...jpegDimensions(raw.data)}
    if(raw.type==='image/png'&&raw.data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return pngImage(raw.data)
    return null
  } catch { return null }
}
async function loadSnapshotLogo(snapshot = {}) {
  if (snapshot.logoFile) {
    const image = await readHospitalImage(snapshot.logoFile)
    if (!image) return null
    try { return image.mime === 'image/png' ? pngImage(image.data) : { type: 'jpeg', data: image.data, ...jpegDimensions(image.data) } } catch { return null }
  }
  return loadReceiptLogo(snapshot.logoUrl)
}
function jpegDimensions(data){let i=2;while(i+9<data.length){if(data[i++]!==0xff)continue;const marker=data[i++],len=data.readUInt16BE(i);if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker))return {width:data.readUInt16BE(i+5),height:data.readUInt16BE(i+3)};i+=len}throw new Error('Invalid JPEG')}
function pngImage(data){let i=8,width,height,depth,color,ids=[],validHeader=false;while(i+12<=data.length){const len=data.readUInt32BE(i),type=data.toString('ascii',i+4,i+8),part=data.subarray(i+8,i+8+len);if(type==='IHDR'&&len===13){width=part.readUInt32BE(0);height=part.readUInt32BE(4);depth=part[8];color=part[9];validHeader=part[10]===0&&part[11]===0&&part[12]===0}if(type==='IDAT')ids.push(part);i+=len+12;if(type==='IEND')break}if(!validHeader||!width||!height||width>3000||height>3000||depth!==8||![0,2,6].includes(color)||!ids.length)throw new Error('Unsupported PNG encoding');if(color!==6)return {type:'png',data:Buffer.concat(ids),width,height,colors:color===2?3:1};return pngWithAlpha(Buffer.concat(ids),width,height)}
function pngWithAlpha(compressed,width,height){const bpp=4,rowBytes=width*bpp,raw=zlib.inflateSync(compressed,{maxOutputLength:(rowBytes+1)*height}),pixels=Buffer.alloc(rowBytes*height),rgb=Buffer.alloc((width*3+1)*height),alpha=Buffer.alloc((width+1)*height);if(raw.length!==(rowBytes+1)*height)throw new Error('Invalid PNG scanlines');for(let y=0;y<height;y++){const src=y*(rowBytes+1),dst=y*rowBytes,filter=raw[src];if(filter>4)throw new Error('Invalid PNG filter');for(let x=0;x<rowBytes;x++){const left=x>=bpp?pixels[dst+x-bpp]:0,up=y?pixels[dst-rowBytes+x]:0,upperLeft=y&&x>=bpp?pixels[dst-rowBytes+x-bpp]:0;let predictor=0;if(filter===1)predictor=left;else if(filter===2)predictor=up;else if(filter===3)predictor=Math.floor((left+up)/2);else if(filter===4){const p=left+up-upperLeft,pa=Math.abs(p-left),pb=Math.abs(p-up),pc=Math.abs(p-upperLeft);predictor=pa<=pb&&pa<=pc?left:pb<=pc?up:upperLeft}pixels[dst+x]=(raw[src+1+x]+predictor)&255}const rgbRow=y*(width*3+1),alphaRow=y*(width+1);rgb[rgbRow]=0;alpha[alphaRow]=0;for(let x=0;x<width;x++){rgb[rgbRow+1+x*3]=pixels[dst+x*4];rgb[rgbRow+2+x*3]=pixels[dst+x*4+1];rgb[rgbRow+3+x*3]=pixels[dst+x*4+2];alpha[alphaRow+1+x]=pixels[dst+x*4+3]}}return {type:'png',data:zlib.deflateSync(rgb),maskData:zlib.deflateSync(alpha),width,height,colors:3}}
module.exports={loadReceiptLogo,loadSnapshotLogo,pngImage,jpegDimensions}
