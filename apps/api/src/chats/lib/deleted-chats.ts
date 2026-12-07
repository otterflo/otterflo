// Deleted chats (contracts/product-api.md, "Pin, archive and delete"): a chat deleted for everyone
// keeps its row, its messages and its runs, so its runs' spend still counts, and every read leaves
// it out. Framework-free.

/**
 * SQL that is true when `column` (a `chat_id`, possibly null) names no deleted chat: for lists of
 * runs and other rows that hang on a chat. `column` is trusted SQL, such as `r."chat_id"`.
 */
export function notInDeletedChat(column: string): string {
  return `(${column} IS NULL OR NOT EXISTS (SELECT 1 FROM "chats" dc WHERE dc."id" = ${column} AND dc."deleted_at" IS NOT NULL))`;
}
