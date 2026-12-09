import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { isUuid } from '../../common/lib/ids.js';
import { StoragePublicClient, type StorageSession } from '../../storage/services/storage-public.client.js';
import { type ActingAgent, accessTokenClaims, type RootGrants } from '../../tokens/lib/access-token.js';
import { signJwt } from '../../tokens/lib/jwt.js';
import { SigningKeysService } from '../../tokens/services/signing-keys.service.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';

/** The skills index reads with its own token: read only, nothing it does is a change. */
export const SKILLS_READER = { userId: 'otterflo-skills-index', name: 'Otterflo skills index' } as const;
/** Index tokens are reused until this long before they expire. */
const TOKEN_REUSE_MS = 8 * 60_000;

/** Where a share root's skills belong: a team folder, or a person's Private. Chats' files are neither. */
export type RootPlace =
  | { kind: 'team'; rootId: string; teamId: string; teamName: string; isGeneral: boolean }
  | { kind: 'person'; rootId: string; userId: string; rootName: string };

/**
 * The storage service for skills: the index's read-only access (every team folder, and a person's
 * Private only by naming it: contracts/access-token.md, "Private roots"), and a person's own for
 * what people change through the routes.
 */
@Injectable()
export class SkillStorageService {
  private readonly tokens = new Map<string, { token: string; renewAt: number }>();

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly keys: SigningKeysService,
    private readonly storage: StoragePublicClient,
    private readonly storageAccess: StorageAccessService,
  ) {}

  /**
   * Read access for the index: every team folder, and the person roots named in `people` (their
   * Private, read only for its skill folders). Never a chat's files.
   */
  async forIndex(workspaceId: string, people: readonly string[] = []): Promise<StorageSession> {
    const named = [...new Set(people)].sort();
    const key = `${workspaceId}:${named.join(',')}`;
    const cached = this.tokens.get(key);
    if (cached && cached.renewAt > Date.now()) return this.storage.withToken(cached.token);
    const roots: RootGrants = { '*': ['list', 'read'] };
    for (const root of named) roots[root] = ['list', 'read'];
    const claims = accessTokenClaims({ userId: SKILLS_READER.userId, name: SKILLS_READER.name, workspaceId, roots, jti: randomUUID() });
    const token = signJwt({ ...claims }, await this.keys.signingKey());
    this.tokens.set(key, { token, renewAt: Date.now() + TOKEN_REUSE_MS });
    if (this.tokens.size > 1000) this.tokens.delete(this.tokens.keys().next().value!);
    return this.storage.withToken(token);
  }

  /** Read access to one root: a team folder's, or a person's Private. */
  forRoot(workspaceId: string, place: RootPlace): Promise<StorageSession> {
    return this.forIndex(workspaceId, place.kind === 'person' ? [place.rootId] : []);
  }

  /**
   * A person's own access (their changes are versions with their name), or an agent's for them,
   * their Private included, so a personal skill can be written. A run's agent gets it for a skill
   * the audience rule keeps in its person's Private: that one write is theirs, whatever the run's
   * own token reaches.
   */
  async as(actor: Actor, workspaceId: string, agent?: ActingAgent | null): Promise<StorageSession> {
    const person: Actor = actor.run ? { ...actor, run: null } : actor;
    const { token } = await this.storageAccess.issue(person, workspaceId, agent ?? undefined, { myFiles: 'write' });
    return this.storage.withToken(token);
  }

  /** What a share root is, for skills: a team folder, a person's Private, or nothing (a chat's files). */
  async placeOf(workspaceId: string, rootId: string): Promise<RootPlace | null> {
    if (!isUuid(workspaceId) || !isUuid(rootId)) return null;
    const teams: Array<{ id: string; name: string; is_general: boolean }> = await this.db.query(
      `SELECT "id", "name", "is_general" FROM "teams" WHERE "workspace_id" = $1 AND "root_id" = $2`,
      [workspaceId, rootId],
    );
    if (teams[0]) return { kind: 'team', rootId, teamId: teams[0].id, teamName: teams[0].name, isGeneral: teams[0].is_general };
    const people: Array<{ user_id: string; named_private_at: Date | null }> = await this.db.query(
      `SELECT "user_id", "named_private_at" FROM "person_roots" WHERE "workspace_id" = $1 AND "root_id" = $2`,
      [workspaceId, rootId],
    );
    if (people[0]) return { kind: 'person', rootId, userId: people[0].user_id, rootName: 'Private' };
    return null;
  }

  /** Every root skills may live in: the team folders and the people's Private. */
  async places(workspaceId: string): Promise<RootPlace[]> {
    const teams: Array<{ id: string; name: string; root_id: string; is_general: boolean }> = await this.db.query(
      `SELECT "id", "name", "root_id", "is_general" FROM "teams" WHERE "workspace_id" = $1 ORDER BY "is_general" DESC, lower("name")`,
      [workspaceId],
    );
    const people: Array<{ user_id: string; root_id: string }> = await this.db.query(
      `SELECT pr."user_id", pr."root_id" FROM "person_roots" pr
       JOIN "workspace_members" m ON m."workspace_id" = pr."workspace_id" AND m."user_id" = pr."user_id"
       WHERE pr."workspace_id" = $1`,
      [workspaceId],
    );
    return [
      ...teams.map((team): RootPlace => ({ kind: 'team', rootId: team.root_id, teamId: team.id, teamName: team.name, isGeneral: team.is_general })),
      ...people.map((person): RootPlace => ({ kind: 'person', rootId: person.root_id, userId: person.user_id, rootName: 'Private' })),
    ];
  }

  /** A person's Private, made the first time it is asked for (as their storage token makes it), or null. */
  async personRoot(workspaceId: string, userId: string): Promise<string | null> {
    const rows: Array<{ root_id: string }> = await this.db.query(`SELECT "root_id" FROM "person_roots" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId]);
    return rows[0]?.root_id ?? null;
  }
}
