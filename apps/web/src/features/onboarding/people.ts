/**
 * Who a new company invites on its second step: colleagues with the same verified domain who are on
 * Otterflo already, each with a tick, and anyone whose address is typed (contracts/onboarding.md,
 * "People"). Everyone gets General; one more folder can be picked for each.
 */
import type { InvitationRole } from "@/lib/api/types";
import type { PlannedPerson } from "./finish-setup";
import { teamsOn, type TeamRow } from "./teams";
import type { Colleague } from "./types";
import { isEmail } from "./workspace-form";

export interface ColleaguePick {
  userId: string;
  checked: boolean;
  role: InvitationRole;
  /** A folder's row by its `key`, or null for General alone. */
  folder: string | null;
}

/** Someone who was typed in. */
export type TypedPerson = PlannedPerson;

export function initialPicks(colleagues: readonly Colleague[]): ColleaguePick[] {
  return colleagues.map((colleague) => ({ userId: colleague.userId, checked: true, role: "member", folder: null }));
}

export function setPick(picks: readonly ColleaguePick[], userId: string, change: Partial<Omit<ColleaguePick, "userId">>): ColleaguePick[] {
  return picks.map((pick) => (pick.userId === userId ? { ...pick, ...change } : pick));
}

/** Everybody at once: for who wants to invite none of them now, and for a change of mind. */
export function pickAll(picks: readonly ColleaguePick[], checked: boolean): ColleaguePick[] {
  return picks.map((pick) => ({ ...pick, checked }));
}

/** What a pasted list is made of: quoted names, addresses in brackets, what separates them, and words. */
const PARTS = /"[^"]*"|<[^<>]*>|[,;\n\t]|[^\s,;<>"]+/g;

/**
 * The addresses in what somebody typed or pasted, and what isn't one. The words in front of an address
 * are that person's name: "Avery Cole <avery@acme.example>", or a table with a column for each.
 *
 * A name alone is somebody at the company's own domain (`avery` → `avery@acme.example`), but not beside
 * whole addresses: there it can be a first name from another column, and nobody may be invited at an
 * address that somebody only guessed.
 */
export function readAddresses(text: string, domain: string | null): { emails: string[]; rejected: string[] } {
  const whole = text.includes("@");
  // "Cole, Avery <avery@acme.example>; Ellis, Drew <drew@acme.example>": the commas are in the names.
  const commaInNames = /[;\n]/.test(text.trim()) && /<[^<>\s]*@/.test(text);
  const emails: string[] = [];
  const rejected: string[] = [];
  let words: string[] = [];
  const add = (email: string, as: string) => {
    if (!isEmail(email) || email.length > 254) rejected.push(as);
    else if (!emails.includes(email.toLowerCase())) emails.push(email.toLowerCase());
  };
  const endName = () => {
    const name = words.join(" ");
    words = [];
    if (name) add(whole || !domain ? name : `${name}@${domain}`, name);
  };
  for (const [part] of text.matchAll(PARTS)) {
    const word = part.replace(/^[<"([]+\s*|\s*[>")\]]+$/g, "");
    if (part.includes("@")) {
      words = [];
      add(word, word);
    } else if (part === ";" || part === "\n" || (part === "," && !commaInNames) || (part === "\t" && !whole)) endName();
    else if (word.trim() && part !== ",") words.push(word);
  }
  endName();
  return { emails, rejected };
}

/** What the person has picked and typed so far. */
export interface PeopleChoice {
  picks: readonly ColleaguePick[];
  typed: readonly TypedPerson[];
}

/**
 * Adds what was typed or pasted, for the folder and the role picked beside it. Nobody is on the list
 * twice: a colleague among the suggestions gets the tick there, and what is picked beside the field
 * counts for them too. `rest` is what isn't an address: it stays in the field, with `problem` under it.
 * `newest` is whom to show: the last one that was added or found.
 */
export function addPeople(
  choice: PeopleChoice,
  text: string,
  { domain, ownEmail, colleagues, role, folder }: { domain: string | null; ownEmail: string; colleagues: readonly Colleague[]; role: InvitationRole; folder: string | null },
): PeopleChoice & { rest: string; problem: string | null; newest: string | undefined } {
  const { emails, rejected } = readAddresses(text, domain);
  let picks = choice.picks;
  const typed = [...choice.typed];
  let own = false;
  for (const email of emails) {
    const colleague = colleagues.find((person) => person.email.toLowerCase() === email);
    if (email === ownEmail.toLowerCase()) own = true;
    else if (colleague) {
      const ticked = picks.find((pick) => pick.userId === colleague.userId)?.checked;
      if (!ticked || role !== "member" || folder !== null) picks = setPick(picks, colleague.userId, { checked: true, role, folder });
    } else if (!typed.some((person) => person.email === email)) typed.push({ email, role, folder });
  }
  return {
    picks,
    typed,
    rest: rejected.join(", "),
    problem: rejected.length ? `“${rejected[0]}” isn't an email address.` : own ? "That's you." : null,
    newest: emails.at(-1),
  };
}

/** One invitation for each ticked colleague and each typed address. Whose folder isn't made after all comes into General alone. */
export function peopleToInvite(colleagues: readonly Colleague[], { picks, typed }: PeopleChoice, folders: readonly TeamRow[]): PlannedPerson[] {
  const there = new Set(teamsOn(folders).map((row) => row.key));
  const all = [
    ...picks.flatMap(({ userId, checked, role, folder }) => {
      const colleague = checked ? colleagues.find((person) => person.userId === userId) : undefined;
      return colleague ? [{ email: colleague.email.toLowerCase(), role, folder }] : [];
    }),
    ...typed,
  ];
  return all
    .filter((person, index) => all.findIndex((other) => other.email === person.email) === index)
    .map((person) => (person.folder !== null && !there.has(person.folder) ? { ...person, folder: null } : person));
}

/** What Continue does: emails go out with it, and nobody gets them back. */
export function continueLabel(count: number): string {
  return count === 0 ? "Continue" : `Continue and invite ${count}`;
}

/** Beside "Invite your team": how many go out with Continue, or that nobody has to be invited. */
export function invitationsLabel(count: number): string {
  if (count === 0) return "Optional";
  return count === 1 ? "1 invitation" : `${count} invitations`;
}
