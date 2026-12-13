/**
 * The buffers behind the typed arrays in `value`, to move rather than copy across postMessage.
 * Walks arrays, plain objects, Maps and Sets to a fixed depth; skips shared buffers, which can't be
 * moved. A buffer that can't be detached anyway (a WebAssembly memory's) makes postMessage throw:
 * callers send again without the list.
 */
export function transferablesIn(value: unknown, maxDepth = 32): ArrayBuffer[] {
  const found = new Set<ArrayBuffer>();
  const seen = new Set<object>();
  const visit = (item: unknown, depth: number): void => {
    if (typeof item !== "object" || item === null || depth > maxDepth || seen.has(item)) return;
    seen.add(item);
    if (item instanceof ArrayBuffer) {
      found.add(item);
      return;
    }
    if (ArrayBuffer.isView(item)) {
      if (item.buffer instanceof ArrayBuffer) found.add(item.buffer);
      return;
    }
    if (Array.isArray(item)) {
      for (let index = 0; index < item.length; index++) visit(item[index], depth + 1);
      return;
    }
    if (item instanceof Map) {
      item.forEach((entry) => visit(entry, depth + 1));
      return;
    }
    if (item instanceof Set) {
      item.forEach((entry) => visit(entry, depth + 1));
      return;
    }
    const proto = Object.getPrototypeOf(item);
    if (proto !== Object.prototype && proto !== null) return;
    for (const key of Object.keys(item)) visit((item as Record<string, unknown>)[key], depth + 1);
  };
  visit(value, 0);
  return [...found].filter((buffer) => buffer.byteLength > 0);
}
