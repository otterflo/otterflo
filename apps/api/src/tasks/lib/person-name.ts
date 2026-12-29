// People by name, as an agent names them in the task tools (contracts/tasks-api.md, "People by
// name"): a member of the workspace by their whole name, or by a first name only they have. A name
// that fits two never picks one, and an email is never matched and never said. Framework-free.
import { nameKey } from '../../common/lib/name-key.js';
import { oneLine } from '../../common/lib/quoted-text.js';
import { clipText } from '../../common/lib/safe-text.js';

export interface NamedPerson {
  id: string;
  name: string | null;
}

/** What agents call a person who gave no name. The app shows their email there. */
export const NO_NAME = 'someone without a name';

/** As long as a name gets in what an agent reads. */
const MAX_NAME = 80;
/** As many people as an error lists. */
const MAX_LISTED = 10;
const COUNTS = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

/** A name on one line, without the marks that don't show and without any email address in it. */
function plain(name: string | null | undefined): string {
  return oneLine(name ?? '')
    .replace(/\p{Cf}/gu, '')
    .split(/\s+/)
    .filter((word) => word && !/\S@\S/.test(word))
    .join(' ');
}

/** A person's name as agents read it: one line, cut to a length, never an email. */
export function shownPerson(name: string | null | undefined): string {
  return clipText(plain(name), MAX_NAME) || NO_NAME;
}

/** The error of a run whose person left before it could start: the runner's words, then the person. */
const LEFT = /^(The run could not start: )?(.+?)(?= is no longer a member of this workspace)/s;

/** A run's error as agents read it. It names a person who left as the app does, by their email when they gave no name. */
export const shownError = (error: string) => error.replace(LEFT, (_, start: string | undefined, name: string) => (start ?? '') + shownPerson(name));

/** The form names compare in: "RENÉE  Cole" and "Renée Cole" are the same. */
const keyOf = (name: string | null | undefined) => nameKey(plain(name));

/** Whether `given` is the whole name, or the first word or words of it. */
const fits = (name: string, given: string) => name === given || name.startsWith(`${given} `);

/** A name's words without accents and punctuation, to guess who was meant. */
const wordsOf = (key: string) =>
  key
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

/** Whether all the words of one name are in the other: "Taylor", "Taylor, Sam" and "Dr. Sam Taylor" come close to Sam Taylor. */
function close(a: string[], b: string[]): boolean {
  const [few, many] = a.length <= b.length ? [a, b] : [b, a];
  return few.length > 0 && few.every((word) => many.includes(word));
}

/** "Sam Taylor", in quotes when it holds more than names are made of, which could pass for more of the sentence around it. */
const inSentence = (name: string) => (/[^\p{L}\p{M}\p{N} '’-]/u.test(name) ? JSON.stringify(name) : name);

const personIn = (person: NamedPerson) => `${inSentence(shownPerson(person.name))} (user:${person.id})`;
const agentIn = (agent: { id: string; name: string }) => `${inSentence(clipText(oneLine(agent.name), MAX_NAME))} (agent:${agent.id})`;

const list = (items: readonly string[]) =>
  items.slice(0, MAX_LISTED).join(', ') + (items.length > MAX_LISTED ? ` and ${items.length - MAX_LISTED} more` : '');

/** The end of every problem: who the agent works for, which is whom it mostly means. */
export function personYouWorkFor(person: NamedPerson): string {
  return `The person you work for is ${plain(person.name) ? personIn(person) : `user:${person.id}`}.`;
}

/**
 * The person `given` names among `people`, or a problem the agent can act on. `agents`: those the
 * name may mean too, where an agent could be meant.
 */
export function findPerson(
  given: string,
  people: readonly NamedPerson[],
  context: { person: NamedPerson; agents: ReadonlyArray<{ id: string; name: string }> },
): { id: string } | { problem: string } {
  const problem = (...sentences: string[]) => ({ problem: [...sentences, personYouWorkFor(context.person)].join(' ') });
  const key = keyOf(given);
  if (!key) return problem(given.includes('@') ? "Use a person's name, not an email address." : "Give a person's name.");
  const name = clipText(plain(given), MAX_NAME);
  const found = people.filter((person) => fits(keyOf(person.name), key));
  const agents = context.agents.filter((agent) => fits(keyOf(agent.name), key));

  if (found.length > 1) {
    return problem(
      `${COUNTS[found.length - 2] ?? found.length} people are called ${inSentence(name)}: ${list(found.map(personIn))}.`,
      "Say which with user:<id>. If you can't tell, ask.",
    );
  }
  if (found.length === 1 && agents.length) {
    return problem(
      `${JSON.stringify(name)} is a person here, ${personIn(found[0]!)}, and an agent, ${list(agents.map(agentIn))}.`,
      "Say which with user:<id> or agent:<id>. If you can't tell, ask.",
    );
  }
  if (found.length === 1) return { id: found[0]!.id };

  const words = wordsOf(key);
  const near = people.filter((person) => close(wordsOf(keyOf(person.name)), words));
  return problem(
    `Nobody in this workspace is called ${JSON.stringify(name)}.`,
    ...(agents.length ? [`That is an agent: ${list(agents.map(agentIn))}.`] : []),
    ...(near.length ? [`Did you mean ${list(near.map(personIn))}?`] : []),
    "If you can't tell who is meant, ask.",
  );
}
