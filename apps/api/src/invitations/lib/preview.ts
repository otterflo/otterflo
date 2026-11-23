// What the public invite preview (GET /v1/invitations/:id) says about an invitation, before
// anyone signs in. Framework-free.

export const INVITE_STATUSES = ['pending', 'accepted', 'canceled', 'rejected', 'expired'] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

/** An invitation's status as the preview shows it: a pending one past `expiresAt` is `expired`. */
export function previewStatus(stored: string, expiresAt: Date, now: Date = new Date()): InviteStatus {
  if (stored === 'pending') return expiresAt.getTime() <= now.getTime() ? 'expired' : 'pending';
  if (stored === 'accepted' || stored === 'rejected' || stored === 'canceled') return stored;
  // Better Auth writes only the four above; anything else can't be used either.
  return 'canceled';
}

/**
 * An address with all but its first character hidden, domain kept: "a•••@northwind.example".
 * Anything that isn't an address is hidden whole.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) return '•••';
  return `${[...email.slice(0, at)][0]}•••${email.slice(at)}`;
}

/** A person's name for the preview: their name, or their masked address when they have none. */
export function previewName(name: string | null | undefined, email: string): string {
  return name?.trim() || maskEmail(email);
}
