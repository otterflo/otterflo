// What one stream of `GET /v1/me/events` carries, by its `only` (contracts/agents-anywhere.md,
// "Keeping them current"). Framework-free.

/** The names `only` takes, and how the events of each begin. */
const KINDS = { github: 'github.', chats: 'chat.' } as const;
export type StreamKind = keyof typeof KINDS;

const isKind = (name: string): name is StreamKind => Object.hasOwn(KINDS, name);

/** `only` as its names: `github`, `chats`, or both with a comma between. Null when it is missing or has anything else in it. */
export function kindsOf(only: unknown): StreamKind[] | null {
  if (typeof only !== 'string') return null;
  const names = only.split(',').map((name) => name.trim());
  return names.every(isKind) ? [...new Set(names)] : null;
}

/**
 * Whether a stream carries an event: those of the kinds it asked for. One that asked for none is
 * the desktop app's own, which has no use for the chats' events: they come with every message.
 */
export function carries(kinds: readonly StreamKind[] | null): (type: string) => boolean {
  return kinds ? (type) => kinds.some((kind) => type.startsWith(KINDS[kind])) : (type) => !type.startsWith(KINDS.chats);
}
