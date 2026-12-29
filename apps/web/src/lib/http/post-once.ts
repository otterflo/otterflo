import { isApiError } from "@/lib/http/errors";
import { tabWords } from "@/lib/tab-words";

/*
 * Words whose answer got lost on the way may well have gone out: the connection broke, the service went
 * away for a moment, or the page was loaded again. Nobody is told that they couldn't go before somebody
 * looked, and the same words sent again are looked for first, so that nothing is said twice.
 */

/** Words nobody knows about, and when the newest ones before them were written. */
export interface Doubt {
  words: string;
  after: number;
}

export interface Once<Sent> {
  /** Where they go: a chat, a task's comments. */
  key: string;
  words: string;
  /** When the newest that this page knows of there was written: 0 where there is nothing, null when nobody can say. */
  after: number | null;
  post: () => Promise<Sent>;
  /** The person's own words there, written since. Throws when nobody can look. */
  find: (doubt: Doubt) => Promise<Sent | null>;
}

/** How long a server that was still busy with it gets, before the second look. */
const SECOND_LOOK_MS = 1_500;

/** Being sent from this page right now. */
const going = new Set<string>();

const keyOf = (key: string) => `unsure.${key}`;

function doubtAbout(key: string): Doubt | null {
  try {
    const doubt = JSON.parse(tabWords.get(keyOf(key)) ?? "null") as Partial<Doubt> | null;
    return typeof doubt?.words === "string" && typeof doubt.after === "number" ? { words: doubt.words, after: doubt.after } : null;
  } catch {
    return null;
  }
}

const settle = (key: string) => tabWords.set(keyOf(key), null);

/** No answer of the service's own came: it can't be reached, or only what stands in front of it spoke. */
export const gotNoAnswer = (error: unknown): boolean => isApiError(error) && (error.status === 0 || (error.status >= 500 && !error.spoken));

/** Sends words with `post`, or finds the ones that went out without an answer. */
export async function postOnce<Sent>({ key, words, after, post, find }: Once<Sent>): Promise<Sent> {
  going.add(key);
  try {
    const before = doubtAbout(key);
    if (before?.words === words) {
      const found = await find(before);
      settle(key);
      if (found) return found;
    }
    if (after !== null) tabWords.set(keyOf(key), JSON.stringify({ words, after } satisfies Doubt));
    try {
      const sent = await post();
      settle(key);
      return sent;
    } catch (error) {
      if (!gotNoAnswer(error) || after === null) {
        settle(key);
        throw error;
      }
      const found = await lookTwice(find, { words, after });
      if (!found) throw error;
      settle(key);
      return found;
    }
  } finally {
    going.delete(key);
  }
}

/** Words the page was loaded again over, when they did go out. Null when there are none, or nobody can say. */
export async function wentAfterAll<Sent>(key: string, find: Once<Sent>["find"]): Promise<{ words: string; sent: Sent } | null> {
  const doubt = going.has(key) ? null : doubtAbout(key);
  if (!doubt) return null;
  const sent = await lookTwice(find, doubt);
  if (!sent || going.has(key)) return null;
  settle(key);
  return { words: doubt.words, sent };
}

async function lookTwice<Sent>(find: Once<Sent>["find"], doubt: Doubt): Promise<Sent | null> {
  try {
    const found = await find(doubt);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, SECOND_LOOK_MS));
    return await find(doubt);
  } catch {
    // Still no connection: the same words sent again are looked for then.
    return null;
  }
}
