// Which chats a person can read (contracts/chat-sharing.md): those they made or that are shared with
// them, not deleted. A message that quotes a chat (an answer opened as a chat) is hidden from a reader
// who can't read it. Framework-free: it takes the query function.

type Query = (sql: string, params: unknown[]) => Promise<unknown>;

/** Of `chatIds`, the chats of the workspace `userId` can read now. */
export async function readableChats(query: Query, workspaceId: string, userId: string, chatIds: Iterable<string>): Promise<Set<string>> {
  const ids = [...new Set(chatIds)];
  if (!ids.length) return new Set();
  const rows = (await query(
    `SELECT c."id" FROM "chats" c
     WHERE c."id" = ANY($1::uuid[]) AND c."workspace_id" = $2 AND c."deleted_at" IS NULL
       AND (c."created_by" = $3 OR EXISTS (SELECT 1 FROM "chat_members" m WHERE m."chat_id" = c."id" AND m."user_id" = $3))`,
    [ids, workspaceId, userId],
  )) as Array<{ id: string }>;
  return new Set(rows.map((row) => row.id));
}
