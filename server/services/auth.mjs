import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const dummyHash = '0'.repeat(32) + ':' + '0'.repeat(128);
export const sessionMs = 12 * 60 * 60 * 1000;
export const tokenHash = token => createHash('sha256').update(token).digest('hex');
export const randomToken = () => randomBytes(32).toString('hex');

export function validUsername(value) {
  return typeof value === 'string' && /^[a-z0-9._-]{3,40}$/.test(value);
}

export function validPassword(value) {
  return typeof value === 'string' && value.length >= 12 && value.length <= 200;
}

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(password, salt, 64, options).toString('hex');
}

export async function verifyPassword(password, hash = dummyHash) {
  const [salt, key] = hash.split(':');
  const actual = await derive(password, salt, 64, options);
  return timingSafeEqual(actual, Buffer.from(key, 'hex'));
}

export function publicUser(user) {
  return { id: user.id, username: user.username, displayName: user.display_name, role: user.role_id };
}
