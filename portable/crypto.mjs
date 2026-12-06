import { sha256 } from 'js-sha256';

export function createHash() {
  const hash = sha256.create();
  return { update(value) { hash.update(value); return this; }, digest() { return hash.hex(); } };
}
