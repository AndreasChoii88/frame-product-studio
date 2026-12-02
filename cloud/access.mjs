const encoder = new TextEncoder();
const COOKIE_NAME = '__Host-frame_session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;

export function accessConfigured(env) {
  return /^[a-f0-9]{32,128}$/.test(env.FRAME_ACCESS_CODE || '');
}

async function signingKey(env) {
  return crypto.subtle.importKey('raw', encoder.encode(env.FRAME_ACCESS_CODE),
    {name:'HMAC',hash:'SHA-256'}, false, ['sign','verify']);
}

export async function browserOwner(request, env) {
  if (!accessConfigured(env)) return null;
  const token = request.headers.get('Cookie')?.split(/;\s*/).find(part => part.startsWith(`${COOKIE_NAME}=`))?.slice(COOKIE_NAME.length + 1);
  const match = token?.match(/^([a-f0-9-]{36})\.(\d{10})\.([a-f0-9]{64})$/);
  if (!match) return null;
  const [,id,expiry,signature] = match;
  if (Number(expiry) <= Math.floor(Date.now() / 1000)) return null;
  const bytes = Uint8Array.from(signature.match(/../g), byte => parseInt(byte, 16));
  return await crypto.subtle.verify('HMAC', await signingKey(env), bytes, encoder.encode(`${id}.${expiry}`)) ? id : null;
}

export async function unlockBrowser(request, env) {
  if (!accessConfigured(env)) return {status:503,error:'站点尚未设置生成访问码，请联系管理员。'};
  // Bound the credential body before parsing it, including requests without Content-Length.
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let input = '', size = 0;
  if (reader) {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 512) { await reader.cancel(); return {status:413,error:'访问码过长。'}; }
      input += decoder.decode(value, {stream:true});
    }
    input += decoder.decode();
  }
  let code;
  try { code = JSON.parse(input).code; } catch { return {status:400,error:'请输入访问码。'}; }
  if (typeof code !== 'string') return {status:400,error:'请输入访问码。'};
  const digest = async value => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
  const [actual,expected] = await Promise.all([digest(code.trim()),digest(env.FRAME_ACCESS_CODE)]);
  let mismatch = 0;
  for (let i = 0; i < actual.length; i++) mismatch |= actual[i] ^ expected[i];
  if (mismatch) return {status:401,error:'访问码不正确。'};
  const id = await browserOwner(request, env) || crypto.randomUUID();
  const payload = `${id}.${Math.floor(Date.now() / 1000) + SESSION_SECONDS}`;
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(env), encoder.encode(payload)));
  const hex = Array.from(signature, value => value.toString(16).padStart(2, '0')).join('');
  return {cookie:`${COOKIE_NAME}=${payload}.${hex}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_SECONDS}`};
}
