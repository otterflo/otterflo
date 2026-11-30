// Ids for artboards (8 characters), elements (6) and bindings (6): `[a-z0-9]`.

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export const ARTBOARD_ID_PATTERN = /^[a-z0-9]{8}$/;
export const ELEMENT_ID_PATTERN = /^[a-z0-9]{6}$/;
export const BINDING_ID_PATTERN = /^[a-z0-9]{6}$/;

export const isArtboardId = (value: unknown): value is string => typeof value === "string" && ARTBOARD_ID_PATTERN.test(value);
export const isElementId = (value: unknown): value is string => typeof value === "string" && ELEMENT_ID_PATTERN.test(value);
export const isBindingId = (value: unknown): value is string => typeof value === "string" && BINDING_ID_PATTERN.test(value);

/** The Web Crypto API, in browsers and in Node (globalThis.crypto). */
const webCrypto = (globalThis as unknown as { crypto: { getRandomValues<T extends Uint8Array>(array: T): T } }).crypto;

/** A random id of `length` characters of `[a-z0-9]`: 8 for an artboard, 6 for an element or a binding. */
export function newId(length = 6): string {
  let id = "";
  while (id.length < length) {
    for (const byte of webCrypto.getRandomValues(new Uint8Array(length * 2))) {
      // 252 = 36 × 7: anything above would favor the first letters.
      if (byte < 252 && id.length < length) id += ALPHABET[byte % 36];
    }
  }
  return id;
}

/** A random id that isn't in `taken`; it is added to `taken`. */
export function newUniqueId(length: number, taken: Set<string>): string {
  for (;;) {
    const id = newId(length);
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
}

/** FNV-1a, 32 bits. */
function hash32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * The same id for the same `seed` every time, unless it is taken: an element written without an
 * id gets one from where it sits, so reading the file again names it the same way until it is saved.
 */
export function stableId(seed: string, length: number, taken: Set<string>): string {
  for (let attempt = 0; ; attempt++) {
    let id = "";
    let round = 0;
    while (id.length < length) id += hash32(`${seed}#${attempt}#${round++}`).toString(36);
    id = id.slice(0, length);
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
}
