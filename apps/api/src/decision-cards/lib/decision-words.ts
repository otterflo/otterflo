// Decision cards' words (contracts/agent-swarms.md, "Asking the person: decision cards"): what goes
// back to the agent as the person's message, which answers a card takes, and which open card a typed
// message answers. These go to agents and into the chat as the person's own words. Framework-free.

/** A card asks with 1 to 5 answers. */
export const MAX_OPTIONS = 5;
/** At most this many images, each a workspace file the person can open. */
export const MAX_IMAGES = 6;
export const MAX_KEY_CHARS = 100;
export const MAX_TITLE_CHARS = 200;
export const MAX_SUMMARY_CHARS = 4_000;
export const MAX_LABEL_CHARS = 80;

/** `ask_person`'s input, as the tool checked it. */
export interface AskPersonInput {
  id: string;
  title: string;
  summary?: string;
  options: Array<{ label: string; primary?: boolean }>;
  other?: boolean;
  images?: Array<{ path: string; alt?: string }>;
}

/** `ask_to_merge`'s input: the repo (`owner/name`) or its folder, the pull request, and the head it was asked about. */
export interface AskToMergeInput {
  repo?: string;
  path?: string;
  number: number;
  headSha: string;
  summary?: string;
}

/** What goes back as the person's message: "Publish (on orbit-post)". */
export function answerText(answer: string, key: string): string {
  return `${answer.trim()} (on ${key})`;
}

/** A merge card's key in its conversation: `acme/web#12`. */
export function mergeKey(repo: string, number: number): string {
  return `${repo}#${number}`;
}

/**
 * The answer an ask_person card takes for a decision: one of its options (by its label, regardless
 * of case), or, when it offers Other, the person's own words. Deny declines it. A problem otherwise.
 */
export function chosenAnswer(card: Pick<AskPersonInput, 'options' | 'other'>, decision: 'allow_once' | 'always_allow' | 'deny', message: string | null | undefined): { answer: string } | { problem: string } {
  if (decision === 'deny') return { answer: 'Declined' };
  const said = message?.trim() ?? '';
  if (!said) return { problem: 'Pick one of the card\'s answers (send it as message).' };
  const option = card.options.find((choice) => choice.label.trim().toLowerCase() === said.toLowerCase());
  if (option) return { answer: option.label.trim() };
  if (card.other) return { answer: said };
  return { problem: `Pick one of the card's answers: ${card.options.map((choice) => choice.label.trim()).join(', ')}.` };
}

/** What a merge card's answer says back: Merged, or Not yet. */
export function mergeAnswer(merged: boolean, key: string): string {
  return answerText(merged ? `Merged ${key}` : 'Not yet', key);
}

/** An open card a typed message may answer. */
export interface OpenCard {
  approvalId: string;
  key: string;
  title: string;
}

/**
 * The open card a typed message names (its key or its title, regardless of case), or null. When
 * several are named, the longest name wins: "Spring launch post" over "Spring launch".
 */
export function typedCard(content: string, cards: readonly OpenCard[]): OpenCard | null {
  const text = content.toLowerCase();
  let best: { card: OpenCard; length: number } | null = null;
  for (const card of cards) {
    for (const name of [card.key, card.title]) {
      const wanted = name.trim().toLowerCase();
      if (wanted.length < 3 || !text.includes(wanted)) continue;
      if (!best || wanted.length > best.length) best = { card, length: wanted.length };
    }
  }
  return best?.card ?? null;
}

/** An ask_person card's details line: its summary, else who asks what. */
export function askDetails(agent: string, input: Pick<AskPersonInput, 'title' | 'summary'>): string {
  const summary = input.summary?.trim();
  return summary ? summary : `${agent} asks: ${input.title.trim()}`;
}
