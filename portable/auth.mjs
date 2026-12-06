import scrypt from 'scrypt-js';
import { Buffer } from 'buffer';
export { validPassword, validUsername, publicUser } from '../server/services/user.mjs';

export function token() { return Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex'); }
function derive(password, salt) {
  return Buffer.from(scrypt.syncScrypt(Buffer.from(password), Buffer.from(salt), 32768, 8, 3, 64)).toString('hex');
}
export function hashPassword(password) {
  const salt = token();
  return salt + ':' + derive(password, salt);
}
export function verify(password, hash) {
  const [salt, expected] = hash.split(':');
  return derive(password, salt) === expected;
}
