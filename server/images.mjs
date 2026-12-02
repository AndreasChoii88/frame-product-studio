import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request } from 'node:https';
export function imageType(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return 'jpg';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}
function privateIP(ip) {
  if (ip.includes(':')) return /^(::|fc|fd|fe8|fe9|fea|feb)/i.test(ip) || ip.includes('.');
  const [a,b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && [18,19].includes(b));
}
export async function downloadImage(value, redirects = 0) {
  const url = new URL(value, 'https://api.dify.ai');
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || isIP(url.hostname)) throw new Error('生成图片地址不受支持');
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(({address}) => privateIP(address))) throw new Error('生成图片地址不受支持');
  const chosen = addresses.find(a => a.family === 4) || addresses[0];
  const result = await new Promise((resolve, reject) => {
    const req = request(url, {
      agent: false,
      lookup: (_host, options, cb) => options.all ? cb(null, [chosen]) : cb(null, chosen.address, chosen.family),
      signal: AbortSignal.timeout(60000),
      headers: { Accept: 'image/png,image/jpeg,image/webp' },
    }, res => {
      if ([301,302,303,307,308].includes(res.statusCode)) { res.resume(); return resolve({ redirect: new URL(res.headers.location, url).href }); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`图片下载失败（${res.statusCode}）`)); }
      let size = 0; const chunks = [];
      res.on('data', chunk => { size += chunk.length; if (size > 25_000_000) req.destroy(new Error('生成图片超过 25 MB')); else chunks.push(chunk); });
      res.on('error', reject);
      res.on('end', () => resolve({buffer: Buffer.concat(chunks)}));
    });
    req.on('error', reject); req.end();
  });
  if (result.redirect) { if (redirects >= 3) throw new Error('图片重定向过多'); return downloadImage(result.redirect, redirects + 1); }
  const extension = imageType(result.buffer);
  if (!extension) throw new Error('生成服务返回的不是有效图片');
  return { ...result, extension };
}
