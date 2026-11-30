// The connect flows' return state (contracts/plugins.md, "Through the connect service"): 32
// random bytes, base64url, of which only the SHA-256 is stored. Framework-free.
import { createHash, randomBytes } from 'node:crypto';

export type OwnerKind = 'workspace' | 'person';

export const newState = (): string => randomBytes(32).toString('base64url');
export const hashState = (state: string): string => createHash('sha256').update(state).digest('hex');
export const STATE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
