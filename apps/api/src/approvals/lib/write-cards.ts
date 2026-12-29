// A write card: a call of run_plugin_api that waits for its person's yes, to an app account or a
// custom plugin (contracts/plugins.md, "Approval cards for writes"). Framework-free.
import type { Approval } from '../entities/approval.entity.js';

export const WRITE_TOOL = 'run_plugin_api';

/** Whether a card is one, also one kept without what it would send, as big ones once were. */
export const isWriteCard = (card: Pick<Approval, 'tool' | 'plugin'>): boolean => !!card.plugin || card.tool === WRITE_TOOL;

const cardId = (id: unknown): string | null => (typeof id === 'string' ? id : null);
/** The card one took the place of (contracts/plugins.md, "Changing a card that waits"), from its `plugin`. */
export const replacesOf = (plugin: Approval['plugin']): string | null => cardId(plugin?.replaces);
/** The newer card that took one's place. */
export const replacedByOf = (plugin: Approval['plugin']): string | null => cardId(plugin?.replacedBy);
