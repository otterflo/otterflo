// Storage access tokens: contracts/access-token.md.

export const TOKEN_ISSUER = 'otterflo-api';
export const TOKEN_AUDIENCE = 'otterflo-storage';
/** Tokens live 10 minutes. */
export const TOKEN_TTL_SECONDS = 600;
/** Clock skew the storage service allows. */
export const TOKEN_LEEWAY_SECONDS = 30;

export const STORAGE_ACTIONS = ['list', 'read', 'write'] as const;
export type StorageAction = (typeof STORAGE_ACTIONS)[number];

/**
 * Otterflo itself, as a system identity: the one-time moves (projects into their team's projects
 * folder, designs out of their `.design` names) and the files Otterflo keeps for designs
 * (index.html, design.json's bookkeeping) are changes it makes, recorded as "Otterflo". Its tokens
 * reach one team folder each, never "*" and never a private root.
 */
export const OTTERFLO_SYSTEM = { userId: 'otterflo-projects-mover', name: 'Otterflo' } as const;

/** Share root id (or "*" for every root) → allowed actions. */
export type RootGrants = Record<string, StorageAction[]>;

export type WorkspaceRole = 'owner' | 'admin' | 'member';

/**
 * One item of a private root shared with the token's person (contracts/access-token.md, "Items";
 * contracts/person-shares.md): reached while `node` is live in `root`, at `/Shared with you/<as>`.
 */
export interface ItemGrant {
  node: string;
  root: string;
  actions: StorageAction[];
  as: string;
}

/** At most this many items in one token: the newest shares (contracts/person-shares.md, "Storage access"). */
export const MAX_TOKEN_ITEMS = 100;

/** An agent acting for the person (`act` claim). */
export interface ActingAgent {
  id: string;
  name: string;
}

export interface AccessTokenClaims {
  iss: typeof TOKEN_ISSUER;
  aud: typeof TOKEN_AUDIENCE;
  sub: string;
  ws: string;
  name: string;
  act?: { type: 'agent'; id: string; name: string };
  /** The agent run the token is for: set only with `act`, when the API mints a run's token. */
  run?: string;
  /**
   * The device the changes are made on, such as "Alex's Mac": set only for the desktop app's
   * labeled tokens (contracts/access-token.md, `dev`). At most 64 characters.
   */
  dev?: string;
  roots: RootGrants;
  /** Items others shared with `sub`; absent when there are none. */
  items?: ItemGrant[];
  iat: number;
  exp: number;
  jti: string;
}

/**
 * Roots per role: owners and admins get every root ("*"); members get General plus each
 * team they belong to (`rootIds`), with every action.
 */
export function rootGrants(role: WorkspaceRole, rootIds: string[]): RootGrants {
  if (role === 'owner' || role === 'admin') return { '*': [...STORAGE_ACTIONS] };
  return Object.fromEntries([...new Set(rootIds)].map((rootId) => [rootId, [...STORAGE_ACTIONS]]));
}

export function accessTokenClaims(input: {
  userId: string;
  name: string;
  workspaceId: string;
  roots: RootGrants;
  agent?: ActingAgent | null;
  /** The run the agent works in. Ignored without `agent`: a run's changes are its agent's. */
  runId?: string | null;
  /** The device (the `dev` claim), for the desktop app's labeled tokens. */
  device?: string | null;
  items?: readonly ItemGrant[] | null;
  jti: string;
  now?: number;
}): AccessTokenClaims {
  const iat = input.now ?? Math.floor(Date.now() / 1000);
  return {
    iss: TOKEN_ISSUER,
    aud: TOKEN_AUDIENCE,
    sub: input.userId,
    ws: input.workspaceId,
    name: input.name,
    ...(input.agent ? { act: { type: 'agent' as const, id: input.agent.id, name: input.agent.name } } : {}),
    ...(input.agent && input.runId ? { run: input.runId } : {}),
    ...(input.device ? { dev: input.device } : {}),
    roots: input.roots,
    ...(input.items?.length ? { items: input.items.slice(0, MAX_TOKEN_ITEMS).map((item) => ({ ...item, actions: [...item.actions] })) } : {}),
    iat,
    exp: iat + TOKEN_TTL_SECONDS,
    jti: input.jti,
  };
}

/**
 * The agents the desktop app may label a storage token with (contracts/desktop.md, "Agent and
 * device labels"): the person's own agents on their Mac, Claude Code, Codex and Antigravity.
 */
export const LABEL_AGENTS: Readonly<Record<string, ActingAgent>> = {
  'claude-code': { id: 'claude-code', name: 'Claude Code' },
  codex: { id: 'codex', name: 'Codex' },
  antigravity: { id: 'antigravity', name: 'Antigravity' },
};
