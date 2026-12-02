import { randomBytes, createCipheriv } from 'node:crypto';
import { mkdir, writeFile, readFile, chmod } from 'node:fs/promises';
import { Writable } from 'node:stream';
import { createInterface } from 'node:readline/promises';
const dir = new URL('../.secrets/', import.meta.url);
await mkdir(dir, { recursive: true, mode: 0o700 });
await chmod(dir, 0o700);
let apiKey;
if (process.stdin.isTTY) {
  process.stdout.write('Dify API Key (hidden): ');
  const sink = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const rl = createInterface({ input: process.stdin, output: sink, terminal: true });
  apiKey = (await rl.question('')).trim();
  rl.close();
  process.stdout.write('\n');
} else { let value = ''; for await (const chunk of process.stdin) value += chunk; apiKey = value.trim(); }
if (!/^app-[a-zA-Z0-9]+$/.test(apiKey)) throw new Error('Invalid Dify app key format');
let master;
try { master = await readFile(new URL('master.key', dir)); }
catch { master = randomBytes(32); await writeFile(new URL('master.key', dir), master, { mode: 0o600 }); }
const iv = randomBytes(12);
const cipher = createCipheriv('aes-256-gcm', master, iv);
const ciphertext = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
await writeFile(new URL('dify.enc', dir), JSON.stringify({ iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') }), { mode: 0o600 });
console.log('Encrypted credential saved. No key is included in browser files.');
