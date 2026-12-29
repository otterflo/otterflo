// The chat an agent was asked for a routine in, kept as the routine's own (contracts/routines.md, "The
// chat it was asked in"), so a routine made in a chat doesn't get a second, empty one. Only when that
// is safe: what its runs write there must reach nobody new, and nothing else must be going on in it.
import type { EntityManager } from 'typeorm';

/** A chat's run that makes a routine. */
export interface AskedIn {
  chatId: string;
  runId: string;
}

/** The routine that would keep it. `rootId`: the team folder it lives in. */
export interface KeepsIt {
  workspaceId: string;
  ownerId: string;
  name: string;
  rootId: string;
}

/**
 * Keeps the chat for the routine and gives it the routine's name, or answers false and changes nothing.
 * It is kept when it is its owner's, nobody else reads it, no other routine posts in it, the message
 * being answered is the only one a person wrote there with nothing before it, its agent leads no
 * others (a lead can wait for days, and the routine's runs with it), it has no plan or code branch of
 * its own, and it works in no other team's folder.
 */
export async function keepAskedChat(tx: Pick<EntityManager, 'query'>, asked: AskedIn, routine: KeepsIt): Promise<boolean> {
  // Whoever adds a person, a message or a run to it, or deletes it, waits for this lock, so what is read below holds.
  const [chat]: Array<{ title: string | null; focus_id: string | null }> = await tx.query(
    `SELECT "title", "focus_id" FROM "chats" WHERE "id" = $1 AND "created_by" = $2 AND "deleted_at" IS NULL FOR UPDATE`,
    [asked.chatId, routine.ownerId],
  );
  if (!chat) return false;
  const [message]: Array<{ content: string }> = await tx.query(
    `SELECT m."content" FROM "chat_messages" m
     WHERE m."chat_id" = $1 AND m."run_id" = $2 AND m."role" = 'user'
       AND NOT EXISTS (SELECT 1 FROM "chat_messages" o WHERE o."chat_id" = $1 AND o."id" <> m."id" AND (o."role" = 'user' OR o."created_at" < m."created_at")
                         AND o."delivery_state" IS DISTINCT FROM 'removed')
       AND NOT EXISTS (SELECT 1 FROM "runs" r WHERE r."chat_id" = $1 AND r."id" <> $2)
       AND NOT EXISTS (SELECT 1 FROM "chat_members" p WHERE p."chat_id" = $1)
       AND NOT EXISTS (SELECT 1 FROM "routines" r WHERE r."chat_id" = $1)
       AND NOT EXISTS (SELECT 1 FROM "swarms" s WHERE s."lead_run_id" = $2)
       AND NOT EXISTS (SELECT 1 FROM "chat_plans" p WHERE p."chat_id" = $1)
       AND NOT EXISTS (SELECT 1 FROM "github_task_branches" b WHERE b."chat_id" = $1)
       AND ($3::uuid IS NULL OR $3::uuid = $4::uuid OR EXISTS (SELECT 1 FROM "project_index" p WHERE p."workspace_id" = $5 AND p."folder_node_id" = $3::uuid AND p."root_id" = $4::uuid))`,
    [asked.chatId, asked.runId, chat.focus_id, routine.rootId, routine.workspaceId],
  );
  if (!message) return false;
  if (titledByItself(chat.title, message.content)) await tx.query(`UPDATE "chats" SET "title" = $2 WHERE "id" = $1`, [asked.chatId, routine.name]);
  return true;
}

const words = (text: string): string => text.replace(/\s+/gu, ' ').trim();

/**
 * Whether a chat has no title, or still the one it got by itself: its first message's first line, cut
 * with "…" when it is long (the web's `titleFromMessage`). A title a person gave it stays.
 */
export function titledByItself(title: string | null, firstMessage: string): boolean {
  const named = words(title ?? '');
  if (!named) return true;
  const line = words(firstMessage.trim().split(/\r?\n/u)[0] ?? '');
  return named.endsWith('…') ? line.startsWith(named.slice(0, -1).trim()) : named === line;
}
