/*
 * What this device keeps for one person: open tabs, open folders, recent searches, queued
 * messages and the like name a person's items, so they are kept under the signed-in person's id
 * as well as the workspace's (`personKey`), never by the browser alone. Someone else signing in
 * on the same browser starts from their own; signing out forgets the person's (`forgetPerson`).
 */

let person: string | null = null;

/** Who is signed in, for `personKey`: the shell sets it from `me` before anything reads a key. */
export function setStoragePerson(userId: string | null): void {
  if (person === userId) return;
  person = userId;
  if (userId) forgetUnkeyed();
}

export function storagePerson(): string | null {
  return person;
}

/** `key` for the signed-in person (`key@<userId>`); `key` itself while nobody is. */
export function personKey(key: string): string {
  return person ? `${key}@${person}` : key;
}

/**
 * Keys from before they were kept per person, which could hold another person's items: open
 * tabs and folders, kept versions, recent searches, the chat column's queued messages and picks,
 * the side panel's sections, the task board's run groups (task titles). Matches a key without
 * `@<userId>` only.
 */
const UNKEYED = [
  /^otterflo\.files\.[^.@]+\.(tabs|expanded|kept|history)$/,
  /^otterflo\.search\.recent\.[^@]+$/,
  /^otterflo\.chats\.(queue|place|where|myFiles|agent|models)\.[^@]+$/,
  /^otterflo\.sidePanel\.[^@]+$/,
  /^otterflo\.tasks\.[^.@]+\.runGroups$/,
];

export function isUnkeyedItemKey(key: string): boolean {
  return UNKEYED.some((pattern) => pattern.test(key));
}

/** Drops keys from before they were per person. */
function forgetUnkeyed(): void {
  removeKeys(isUnkeyedItemKey);
}

/** Keys kept for a person with their id inside rather than at the end: their unsent messages (features/chats/drafts.ts), and the chat tabs' that version 0.33.0 left (features/chats/recent-chats.ts). */
const keyedInside = (key: string, userId: string) => key.includes(`@${userId}.`) || key.startsWith(`otterflo.chat-tabs.${userId}.`);

/** Forgets what this device and this tab kept for `userId` (on sign-out), and anything kept unkeyed. */
export function forgetPerson(userId: string | null): void {
  removeKeys(
    (key) => key.startsWith("otterflo.") && ((userId !== null && (key.endsWith(`@${userId}`) || keyedInside(key, userId))) || isUnkeyedItemKey(key)),
  );
  if (person === userId) person = null;
}

function removeKeys(match: (key: string) => boolean): void {
  for (const where of ["localStorage", "sessionStorage"] as const) {
    try {
      const storage = globalThis[where];
      if (!storage) continue;
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key !== null && match(key)) keys.push(key);
      }
      for (const key of keys) storage.removeItem(key);
    } catch {
      // Storage off: nothing was kept.
    }
  }
}
