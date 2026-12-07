// The answer's stream (contracts/search.md, "The stream"): its events and their frames.
// Framework-free.

export type AnswerEventType = 'answer.started' | 'answer.delta' | 'answer.completed' | 'answer.failed' | 'answer.none';

/** Why an answer failed once it started. */
export type AnswerFailure = 'model_error' | 'timeout' | 'unavailable';

/** One server-sent event: its name and its data as one line of JSON. No `id`: an answer is never resumed. */
export function answerFrame(event: AnswerEventType, data: Record<string, unknown>): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** What `answer.none` says. */
export const NOTHING_FOUND = 'Nothing you can open answers this.';

/** The longest an answer may take, from its call to its last word. */
export const ANSWER_TIMEOUT_MS = 90_000;
/** A comment line this often keeps proxies from closing a quiet stream. */
export const PING_MS = 15_000;
/** Answers one person may ask in a minute. */
export const ANSWERS_PER_MINUTE = 20;
