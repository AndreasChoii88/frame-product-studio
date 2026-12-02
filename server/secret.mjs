import { readFileSync } from 'node:fs';
import { createDecipheriv } from 'node:crypto';
export function getApiKey() {
  const dir = new URL('../.secrets/', import.meta.url);
  const master = readFileSync(new URL('master.key', dir));
  const secret = JSON.parse(readFileSync(new URL('dify.enc', dir), 'utf8'));
  const decipher = createDecipheriv('aes-256-gcm', master, Buffer.from(secret.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(secret.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(secret.ciphertext, 'base64')), decipher.final()]).toString('utf8');
}
