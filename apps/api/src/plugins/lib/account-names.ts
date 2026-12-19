// An app account's own name (contracts/plugins.md, "Account names"): what people call it ("Sam's
// LinkedIn", "Acme support inbox") and how agents pick it. One line, 1 to 60 characters, unique per
// workspace and provider in any case. Plain functions: the API, its migration and its tests share them.
import { invalid } from '../../common/lib/errors.js';
import { marketplaceName } from './marketplace.js';

export const ACCOUNT_NAME_MAX = 60;

const PROVIDER_NAMES: Record<string, string> = {
  imap: 'Email (IMAP)',
  github: 'GitHub',
  notion: 'Notion',
};

/** A provider's name as people know it: "Email (IMAP)", "LinkedIn". */
export const providerName = (provider: string): string =>
  PROVIDER_NAMES[provider] ?? marketplaceName(provider) ?? provider.split('-').map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');

/** The provider's word in a default name: a mailbox is "Email", not "Email (IMAP)". */
const NAME_WORDS: Record<string, string> = { imap: 'Email' };

const providerWord = (provider: string): string => NAME_WORDS[provider] ?? providerName(provider);

/** What makes two names the same: case and the spaces around them don't count. */
export const nameKey = (name: string): string => name.trim().toLowerCase();

/** One line of text with single spaces, without control characters. */
const tidy = (text: string): string => text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();

/** A name someone typed: one line, 1 to 60 characters. 400 with `field: "name"` otherwise. */
export function parseAccountName(input: unknown): string {
  if (typeof input !== 'string') throw invalid('Give the account a name.', { field: 'name' });
  const text = input.replace(/\t/g, ' ');
  if (/[\r\n\u2028\u2029]/.test(text)) throw invalid('A name is one line.', { field: 'name' });
  if (/[\u0000-\u001f\u007f]/.test(text)) throw invalid('A name has no control characters.', { field: 'name' });
  const name = text.replace(/\s+/g, ' ').trim();
  if (!name) throw invalid('Give the account a name.', { field: 'name' });
  if ([...name].length > ACCOUNT_NAME_MAX) throw invalid(`A name has at most ${ACCOUNT_NAME_MAX} characters.`, { field: 'name' });
  return name;
}

/** Cuts a name to the limit, keeping whole characters. */
const clip = (text: string, max = ACCOUNT_NAME_MAX): string => {
  const chars = [...text];
  return chars.length <= max ? text : chars.slice(0, max).join('').trimEnd();
};

/** A person's first name: "Sam" of "Sam Taylor", the part before @ of an email, or null. */
export function firstNameOf(name: string | null | undefined, email?: string | null): string | null {
  const first = tidy(name ?? '').split(' ')[0];
  if (first) return first;
  const local = tidy(email ?? '').split('@')[0];
  return local || null;
}

export interface DefaultNameFacts {
  provider: string;
  ownerKind: 'workspace' | 'person';
  /** The owner's name and email, for someone's own account. */
  ownerName?: string | null;
  ownerEmail?: string | null;
  /** The workspace's name, for the workspace's account. */
  workspaceName?: string | null;
}

/**
 * The name an account starts with: "Sam's LinkedIn" for someone's own, "Acme LinkedIn" for the
 * workspace's (the provider alone when there is no name to put first).
 */
export function baseAccountName(facts: DefaultNameFacts): string {
  const word = providerWord(facts.provider);
  if (facts.ownerKind === 'person') {
    const first = firstNameOf(facts.ownerName, facts.ownerEmail);
    return clip(first ? `${first}'s ${word}` : word);
  }
  const workspace = tidy(facts.workspaceName ?? '');
  return clip(workspace ? `${workspace} ${word}` : word);
}

/** "Sam's LinkedIn (@sam)": the base with the handle, cut so the handle still shows. */
function withSuffix(base: string, suffix: string): string {
  const room = ACCOUNT_NAME_MAX - [...suffix].length;
  if (room < 8) return clip(`${base}${suffix}`);
  return `${clip(base, room)}${suffix}`;
}

/**
 * The first free name of a new account: the base, then the base with its handle, then with a
 * number ("Sam's LinkedIn 2"). `taken` holds the `nameKey`s of the provider's accounts in the
 * workspace.
 */
export function pickAccountName(base: string, handle: string | null | undefined, taken: ReadonlySet<string>): string {
  const free = (name: string) => !taken.has(nameKey(name));
  if (free(base)) return base;
  const shown = tidy(handle ?? '');
  const handled = shown && nameKey(shown) !== nameKey(base) ? withSuffix(base, ` (${shown})`) : base;
  if (free(handled)) return handled;
  for (let n = 2; n < 10_000; n += 1) {
    const numbered = withSuffix(handled, ` ${n}`);
    if (free(numbered)) return numbered;
  }
  return withSuffix(handled, ` ${Date.now()}`);
}

/** An account as names match it: its own name, its handle and its id. */
export interface Nameable {
  id: string;
  name: string;
  handle: string;
}

/**
 * The accounts a `plugin` argument names, by priority: its name in any case, then its handle in
 * any case with `@` optional, then its id. The first kind that matches wins, so a name never loses
 * to another account's handle.
 */
export function accountsNamed<T extends Nameable>(accounts: readonly T[], given: string): T[] {
  const text = given.trim();
  if (!text) return [];
  const key = nameKey(text);
  const byName = accounts.filter((account) => nameKey(account.name) === key);
  if (byName.length) return byName;
  const handle = key.replace(/^@/, '');
  const byHandle = accounts.filter((account) => account.handle.trim().replace(/^@/, '').toLowerCase() === handle);
  if (byHandle.length) return byHandle;
  return accounts.filter((account) => account.id === text);
}

/** "Use plugin with one of: \"Sam's LinkedIn\", \"Acme LinkedIn\"": the names an agent can give, quoted. */
export const quotedNames = (accounts: ReadonlyArray<Pick<Nameable, 'name'>>): string => accounts.map((account) => JSON.stringify(account.name)).join(', ');
