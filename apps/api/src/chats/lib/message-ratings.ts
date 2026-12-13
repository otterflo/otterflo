// Good answer and Bad answer on an agent's answer in a chat (contracts/product-api.md, "Rating an
// answer"): the rules that need no database. Framework-free.

export const MESSAGE_RATINGS = ['up', 'down'] as const;
/** `up`: Good answer. `down`: Bad answer. */
export type MessageRating = (typeof MESSAGE_RATINGS)[number];

export const RATING_BY_RUN = "Rating an answer is a person's own: an agent run can't.";
export const RATING_NOT_AGENT = "Only an agent's answers can be rated.";
export const RATING_HIDDEN = "You can't rate an answer that is hidden from you.";

/** Whether a stored value is a rating: anything else reads as none. */
export function isMessageRating(value: unknown): value is MessageRating {
  return typeof value === 'string' && (MESSAGE_RATINGS as readonly string[]).includes(value);
}

/**
 * Why a message can't be rated, or null when it can: only an agent's answer, and one the reader
 * sees. A person's message, a tool's, and an answer hidden from them can't.
 */
export function ratingRefusal(message: { role: string; hidden?: boolean }): string | null {
  if (message.role !== 'assistant') return RATING_NOT_AGENT;
  if (message.hidden) return RATING_HIDDEN;
  return null;
}

/** The reader's ratings of these messages, by message id, from their rows. */
export function ratingsById(rows: ReadonlyArray<{ message_id: string; value: unknown }>): Map<string, MessageRating> {
  const ratings = new Map<string, MessageRating>();
  for (const row of rows) if (isMessageRating(row.value)) ratings.set(row.message_id, row.value);
  return ratings;
}
