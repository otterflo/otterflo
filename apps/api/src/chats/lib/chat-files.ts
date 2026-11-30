import { randomBytes } from 'node:crypto';

/*
 * Chat files (contracts/product-api.md, "Pasting and dropping files into a message"): a chat's
 * pasted and dropped files live in a private share root of its own (contracts/access-token.md,
 * "Private roots"), reached only by a token that names it.
 */

/**
 * A private root's id: a version-8 UUID (RFC 9562), which only private roots have, so the storage
 * service knows one by its id alone and `"*"` never reaches it.
 */
export function privateRootId(): string {
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Whether a share root id is a private root's (version 8). */
export const isPrivateRootId = (rootId: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(rootId);

/** The chat's root's name, its folder in paths a run reads ("/Chat files <chatId>/…"). */
export const chatFilesRootName = (chatId: string) => `Chat files ${chatId}`;

/** The chat a path in a chat's root belongs to, or null. */
export function chatOfPath(path: string): string | null {
  const match = /^\/?Chat files ([0-9a-f-]{36})(?:\/|$)/i.exec(path);
  return match ? match[1]!.toLowerCase() : null;
}
