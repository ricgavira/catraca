import { randomBytes } from 'node:crypto';

/** ID opaco com prefixo, como `usr_9f1c…`. */
export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString('base64url')}`;
}
