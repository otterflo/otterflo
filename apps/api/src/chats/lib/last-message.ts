// The newest message a person typed in a chat, for its row in a list (contracts/product-api.md, "What
// chats are about"). An agent's words can be hidden from this reader, so they never count. Neither
// does what Otterflo writes in a person's name: an answer given on a card, what a comment asks an
// agent, "Ask Otterflo to fix", and what carries on a run its budget stopped. Most of those hold an
// agent's words, or name a repo or a file this reader may not be able to open. Framework-free: it
// takes the query function.
import { DECISION_CARD_TOOLS } from '../../approvals/lib/decision-cards.js';
import { oneLine } from '../../common/lib/quoted-text.js';
import { clipText } from '../../common/lib/safe-text.js';
import { COMMENT_ASKS } from '../../comments/lib/comment-prompt.js';
import { answeredKeysSql } from '../../decision-cards/lib/decision-words.js';
import { ASK_PATTERNS } from '../../github/lib/ask-texts.js';
import { CARRY_ON } from '../../spend/lib/spend-requests.js';

export interface LastMessage {
  /** Null once their account is gone. */
  authorId: string | null;
  authorName: string;
  /** One line. */
  text: string;
  at: Date;
}

/** The most characters of a message a row shows. */
export const ROW_TEXT_CHARS = 140;
/**
 * How many of a chat's newest messages are looked through for one: as many as its thread opens with
 * (`MESSAGES_PAGE`). Where a routine writes every hour, looking further would read all it ever wrote.
 */
export const LOOKED_AT = 200;
/** Read of each message: enough for that many once its line breaks and runs of spaces are gone. */
const READ_CHARS = 1000;
/** Marks that make text read differently from what it holds, as a note may not have (sharing/lib/access-requests.ts). */
const TURNING = /[\u202a-\u202e\u2066-\u2069]/g;
/** Something to see: neither a space nor a character that shows nothing, such as a zero-width space. */
const SEEN = /[^\s\p{Default_Ignorable_Code_Point}]/u;

/** A message's words for a row: one line, cut to fit; null when there is nothing to read. */
export function rowText(content: string): string | null {
  const line = oneLine(content).replace(TURNING, '').replace(/\s+/g, ' ').trim();
  return SEEN.test(line) ? clipText(line, ROW_TEXT_CHARS) : null;
}

interface Row {
  chat_id: string;
  author_user_id: string | null;
  author_name: string;
  text: string;
  created_at: Date | string;
  /** By its text alone, Otterflo may have written it. */
  unsure: boolean;
}

/** In SQL: an "Ask Otterflo to fix", what carries on a stopped run, or what a comment asks an agent (`$2` and `$3`: `ASK_WORDS`). */
export const IS_ASK = `(m."content" LIKE ANY ($2::text[]) OR starts_with(m."content", m."author_name" || $3))`;
export const ASK_WORDS: [patterns: string[], comment: string] = [[...ASK_PATTERNS, CARRY_ON], COMMENT_ASKS];
/** In SQL: the keys of the cards each chat's agents asked with. */
const CARDS = `WITH "cards" AS MATERIALIZED (
  SELECT r."chat_id", a."card"->>'key' AS "key"
  FROM "runs" r JOIN "approvals" a ON a."run_id" = r."id"
  WHERE r."chat_id" = ANY($1::uuid[]) AND a."tool" IN (${DECISION_CARD_TOOLS.map((tool) => `'${tool}'`).join(', ')})
)`;
/** In SQL: the answer to one of them. Inside `bool_or`, Postgres hashes the cards once instead of reading them again for each message. */
const IS_ANSWER = `(m."content" LIKE '%)' AND (SELECT bool_or((c."id", k."key") IN (SELECT "chat_id", "key" FROM "cards")) FROM (${answeredKeysSql('m."content"')}) k) IS TRUE)`;

/**
 * Each chat's newest message in a person's name, in the thread's order, among its newest `LOOKED_AT`:
 * one its sender took back is in no thread, so it doesn't count among them either. `typed`: and not
 * one Otterflo wrote.
 */
const newestSql = (typed: boolean) => `${typed ? CARDS : ''}
  SELECT c."id" AS "chat_id", l.*
  FROM unnest($1::uuid[]) AS c("id")
  CROSS JOIN LATERAL (
    SELECT m."author_user_id", m."author_name", left(ltrim(m."content", E' \\t\\r\\n'), ${READ_CHARS}) AS "text", m."created_at", (${IS_ASK} OR m."content" LIKE '%)') AS "unsure"
    FROM (SELECT * FROM "chat_messages" WHERE "chat_id" = c."id" AND "delivery_state" IS DISTINCT FROM 'removed' ORDER BY "created_at" DESC LIMIT ${LOOKED_AT}) m
    WHERE m."role" = 'user' AND m."author_agent" IS NULL
      ${typed ? `AND NOT ${IS_ASK} AND NOT ${IS_ANSWER}` : ''}
    ORDER BY m."created_at" DESC, m."id" DESC
    LIMIT 1
  ) l`;

/**
 * Of each of these chats, the newest message a person typed: one still waiting for the agent too.
 * The caller has checked that the chats are the reader's to read: everyone who reads a chat reads
 * what people typed in it.
 */
export async function lastMessages(query: (sql: string, params: unknown[]) => Promise<unknown>, chatIds: readonly string[]): Promise<Map<string, LastMessage>> {
  if (!chatIds.length) return new Map();
  const read = async (ids: readonly string[], typed: boolean) => (await query(newestSql(typed), [[...ids], ...ASK_WORDS])) as Row[];
  // The chats' cards are read only for the few whose newest text could be Otterflo's.
  const newest = await read(chatIds, false);
  const unsure = newest.filter((row) => row.unsure).map((row) => row.chat_id);
  const typed = unsure.length ? await read(unsure, true) : [];
  return new Map(
    [...newest.filter((row) => !row.unsure), ...typed].flatMap((row) => {
      const text = rowText(row.text);
      return text ? [[row.chat_id, { authorId: row.author_user_id, authorName: row.author_name, text, at: new Date(row.created_at) }] as const] : [];
    }),
  );
}
