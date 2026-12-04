// Pin, archive and delete (contracts/product-api.md, "Pin, archive and delete"): the rules that need
// no database. Framework-free.
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import type { ChatAccess } from '../../sharing/services/chat-readers.service.js';

/** The most chats one person may pin in a workspace. */
export const PIN_LIMIT = 20;

/** The pin a 21st pin is refused with. */
export const PIN_LIMIT_MESSAGE = `You can pin up to ${PIN_LIMIT} chats. Unpin one to pin this one.`;

/**
 * Whether someone may delete a chat for everyone: its creator, or an owner or admin of its
 * workspace, also one it isn't shared with (they can stop its runs already). `access` is theirs
 * to the chat, null when it isn't shared with them.
 */
export function canDeleteChat(access: ChatAccess | null, role: WorkspaceRole): boolean {
  return access === 'owner' || role === 'owner' || role === 'admin';
}

/** What update_chat asks for, as the calls that do it, in order: the ones that clear a mark first. */
export function markChanges(input: { pinned?: boolean; archived?: boolean }): Array<'pin' | 'unpin' | 'archive' | 'unarchive'> {
  const changes: Array<'pin' | 'unpin' | 'archive' | 'unarchive'> = [];
  if (input.pinned === false) changes.push('unpin');
  if (input.archived === false) changes.push('unarchive');
  if (input.pinned === true) changes.push('pin');
  if (input.archived === true) changes.push('archive');
  return changes;
}
