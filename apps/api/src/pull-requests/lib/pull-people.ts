// Who wrote what on a pull request, in Otterflo's words (contracts/pull-request-review.md,
// "PullPerson"): a comment the App wrote shows as its agent for its person ("Otterflo for Alex") or
// as a person through Otterflo ("Alex Morgan via Otterflo") from Otterflo's own record, never from a
// footer; any other bot is a bot; a login linked to a member carries their Otterflo name.
// Framework-free.
import type { PullPerson } from './pull-types.js';

/** A GitHub actor as GraphQL or REST answers it. */
export interface RawPerson {
  login?: string | null;
  name?: string | null;
  avatarUrl?: string | null;
  avatar_url?: string | null;
}

/** What Otterflo recorded about a comment it posted (`github_posted_comments`). */
export interface PostedBy {
  actedAs: 'app' | 'person';
  /** Who pressed it. */
  user: { userId: string; name: string } | null;
  /** An agent's: its agent and the run's person. */
  agent: { id: string; name: string } | null;
  runPerson: { userId: string; name: string } | null;
}

export interface PeopleContext {
  /** Members of the workspace by their linked GitHub login (stream A's `peopleByLogin`), lower case. */
  members: ReadonlyMap<string, { userId: string; name: string }>;
}

export const isBotLogin = (login: string): boolean => /\[bot\]$/i.test(login);

/** A person from GitHub's actor, and what Otterflo recorded of it when it posted it. */
export function personOf(raw: RawPerson | null | undefined, context: PeopleContext, posted: PostedBy | null = null): PullPerson | null {
  if (!raw?.login) return posted?.actedAs === 'app' ? appPerson(posted, null) : null;
  const login = raw.login;
  const avatarUrl = raw.avatarUrl ?? raw.avatar_url ?? null;
  if (posted?.actedAs === 'app') return appPerson(posted, { login, avatarUrl });
  const member = context.members.get(login.toLowerCase()) ?? null;
  if (isBotLogin(login)) return { login, name: raw.name ?? null, avatarUrl, kind: 'bot', otterflo: null, agent: null };
  return { login, name: member?.name ?? raw.name ?? null, avatarUrl, kind: 'person', otterflo: member, agent: null };
}

function appPerson(posted: PostedBy, github: { login: string; avatarUrl: string | null } | null): PullPerson {
  if (posted.agent) {
    return {
      login: github?.login ?? '',
      name: posted.runPerson ? `Otterflo for ${firstName(posted.runPerson.name)}` : 'Otterflo',
      avatarUrl: github?.avatarUrl ?? null,
      kind: 'agent',
      otterflo: posted.runPerson,
      agent: posted.agent,
    };
  }
  return {
    login: github?.login ?? '',
    name: posted.user ? `${posted.user.name} via Otterflo` : 'Otterflo',
    avatarUrl: github?.avatarUrl ?? null,
    kind: 'via_otterflo',
    otterflo: posted.user,
    agent: null,
  };
}

/** "Alex" from "Alex Morgan". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** The plain name a line uses: Otterflo's, else GitHub's, else the login. */
export function nameOf(person: PullPerson | null): string {
  if (!person) return 'Someone';
  if (person.kind === 'via_otterflo') return person.otterflo?.name ?? person.name ?? person.login;
  return person.otterflo?.name ?? person.name ?? person.login;
}
