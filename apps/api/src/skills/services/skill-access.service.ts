import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import type { SkillRow, SkillScope } from '../lib/skill-types.js';

/** Who reads: a person, and what they may open now. */
export interface SkillReader {
  workspaceId: string;
  userId: string;
}

export interface ReadOptions {
  /** Agents never see a skill that is off or held (contracts/skills.md, "Discovery and the index"). */
  forAgents?: boolean;
  /** Only these teamspaces' skills (and their projects'), besides the workspace's and the person's own. */
  teams?: readonly string[] | null;
  /** Leave the person's own skills out (a shared chat's run, a task run). */
  noPersonal?: boolean;
  /** Leave the workspace's own skills out. */
  noWorkspace?: boolean;
  /** Only these skills. */
  ids?: readonly string[];
  /** Ranked against these words: each row's `match`. */
  words?: string | null;
}

/** A row with its rank against a run's words and its recent uses. */
export type ReadSkill = SkillRow & { match: number; uses30: number; uses7: number; usedTimes: number; lastUsedAt: Date | null };

const SELECT = `
  SELECT s.*, t."name" AS "team_name", p."name" AS "project_name", st."state" AS "state_value"`;

/** The content words of a run's text, for `to_tsquery('simple', …)`: letters and digits, OR-ed. */
export function queryWords(text: string | null | undefined): string | null {
  if (!text) return null;
  const words = [...new Set(text.slice(0, 400).toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '').match(/[a-z0-9]{3,}/g) ?? [])].slice(0, 24);
  return words.length ? words.join(' | ') : null;
}

function rowOf(row: Record<string, unknown>): ReadSkill {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    skillNodeId: (row.skill_node_id as string | null) ?? null,
    rootId: (row.root_id as string | null) ?? null,
    scope: row.scope as SkillScope,
    teamId: (row.team_id as string | null) ?? null,
    teamName: (row.team_name as string | null) ?? null,
    projectId: (row.project_id as string | null) ?? null,
    projectName: (row.project_name as string | null) ?? null,
    userId: (row.user_id as string | null) ?? null,
    path: row.path as string,
    title: row.title as string,
    name: row.name as string,
    writtenName: (row.written_name as string | null) ?? null,
    description: (row.description as string | null) ?? null,
    whenToUse: (row.when_to_use as string | null) ?? null,
    listed: row.listed as boolean,
    frontMatter: (row.front_matter as Record<string, unknown>) ?? {},
    droppedKeys: (row.dropped_keys as string[]) ?? [],
    files: (row.files as SkillRow['files']) ?? [],
    bytes: Number(row.bytes ?? 0),
    version: row.version as number,
    problem: (row.problem as string | null) ?? null,
    updatedAt: row.updated_at as Date,
    updatedBy: (row.updated_by as SkillRow['updatedBy']) ?? null,
    state: ((row.state_value as 'off' | 'held' | null) ?? 'on') as SkillRow['state'],
    match: Number(row.match ?? 0),
    uses30: Number(row.uses30 ?? 0),
    uses7: Number(row.uses7 ?? 0),
    usedTimes: Number(row.used_times ?? 0),
    lastUsedAt: (row.last_used_at as Date | null) ?? null,
  };
}

/**
 * The one reader of the skills index (contracts/skills.md, "Who gets a skill"): only skills in
 * folders the reader can open now (the workspace's for members, team and project skills in the
 * roots they open, their own personal ones), never an off or held one to an agent. Every route,
 * the list at a run's start, materialization, list_skills, use_skill and a Mac's copies read
 * through it. It fails closed: a row it can't place is left out.
 */
@Injectable()
export class SkillAccessService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly shareRoots: ShareRootsService,
  ) {}

  async read(reader: SkillReader, options: ReadOptions = {}): Promise<ReadSkill[]> {
    if (!isUuid(reader.workspaceId) || !isUuid(reader.userId)) return [];
    const member: unknown[] = await this.db.query(`SELECT 1 FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [reader.workspaceId, reader.userId]);
    if (!member.length) return [];
    const access = await this.shareRoots.accessOf(reader.workspaceId, reader.userId);
    const params: unknown[] = [reader.workspaceId, reader.userId, access.all, [...access.roots]];
    const add = (value: unknown) => {
      params.push(value);
      return `$${params.length}`;
    };
    const reach = [
      ...(options.noWorkspace ? [] : [`s."scope" = 'workspace'`]),
      `(s."scope" IN ('team', 'project') AND s."root_id" IS NOT NULL AND ($3 OR s."root_id" = ANY($4::uuid[]))${options.teams ? ` AND s."team_id" = ANY(${add(options.teams.filter(isUuid))}::uuid[])` : ''})`,
      // Always named, so $2 has its type even when nothing personal is read.
      // A person's own: in their Private now (one they had before they left and came back is archived).
      `(s."scope" = 'personal' AND s."user_id" = $2::uuid AND ${options.noPersonal ? 'false' : 'true'}
         AND s."root_id" = (SELECT pr."root_id" FROM "person_roots" pr WHERE pr."workspace_id" = $1 AND pr."user_id" = $2::uuid))`,
    ];
    const where = [`s."workspace_id" = $1`, `(${reach.join(' OR ')})`];
    if (options.forAgents) where.push(`st."state" IS NULL`);
    if (options.ids) where.push(`s."id" = ANY(${add(options.ids.filter(isUuid))}::uuid[])`);
    const words = queryWords(options.words);
    const match = words ? `ts_rank_cd(s."tsv", to_tsquery('simple', ${add(words)}))` : '0';
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `${SELECT}, ${match} AS "match",
         (SELECT count(*) FROM "skill_uses" u WHERE u."skill_id" = s."id" AND u."at" > now() - interval '30 days') AS "uses30",
         (SELECT count(*) FROM "skill_uses" u WHERE u."skill_id" = s."id" AND u."at" > now() - interval '7 days') AS "uses7",
         (SELECT count(*) FROM "skill_uses" u WHERE u."skill_id" = s."id") AS "used_times",
         (SELECT max(u."at") FROM "skill_uses" u WHERE u."skill_id" = s."id") AS "last_used_at"
       FROM "skills" s
       LEFT JOIN "teams" t ON t."id" = s."team_id" AND t."workspace_id" = s."workspace_id"
       LEFT JOIN "project_index" p ON p."id" = s."project_id"
       LEFT JOIN "skill_states" st ON st."skill_id" = s."id"
       WHERE ${where.join(' AND ')}
       ORDER BY lower(s."title"), s."id"`,
      params,
    );
    // A team or project skill whose teamspace is gone is left out (fail closed).
    return rows.map(rowOf).filter((row) => row.scope === 'workspace' || row.scope === 'personal' || row.teamName !== null);
  }

  /** One skill the reader can open, or null. */
  async one(reader: SkillReader, skillId: string, options: ReadOptions = {}): Promise<ReadSkill | null> {
    if (!isUuid(skillId)) return null;
    return (await this.read(reader, { ...options, ids: [skillId] }))[0] ?? null;
  }

  /** Whether the reader may change each skill, read once for many (a list's rows). */
  async editor(reader: SkillReader): Promise<(skill: Pick<SkillRow, 'scope' | 'rootId' | 'userId'>) => boolean> {
    const roles: Array<{ role: string }> = await this.db.query(`SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [reader.workspaceId, reader.userId]);
    const role = roles[0]?.role ?? '';
    if (!role) return () => false;
    const admin = role.includes('owner') || role.includes('admin');
    const access = await this.shareRoots.accessOf(reader.workspaceId, reader.userId);
    return (skill) =>
      skill.scope === 'workspace' ? admin : skill.scope === 'personal' ? skill.userId === reader.userId : !!skill.rootId && (access.all || access.roots.has(skill.rootId));
  }

  /** Whether the reader may change a skill: who can edit its folder (owners and admins for the workspace's own). */
  async canEdit(reader: SkillReader, skill: Pick<SkillRow, 'scope' | 'rootId' | 'userId'>): Promise<boolean> {
    const roles: Array<{ role: string }> = await this.db.query(`SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [reader.workspaceId, reader.userId]);
    const role = roles[0]?.role ?? '';
    if (!role) return false;
    if (skill.scope === 'workspace') return role.includes('owner') || role.includes('admin');
    if (skill.scope === 'personal') return skill.userId === reader.userId;
    // Members can edit the team folders they open, and clients theirs (the storage token's rule).
    const access = await this.shareRoots.accessOf(reader.workspaceId, reader.userId);
    return !!skill.rootId && (access.all || access.roots.has(skill.rootId));
  }

  /** Whether the reader is an owner or an admin of the workspace. */
  async isAdmin(reader: SkillReader): Promise<boolean> {
    const roles: Array<{ role: string }> = await this.db.query(`SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [reader.workspaceId, reader.userId]);
    const role = roles[0]?.role ?? '';
    return role.includes('owner') || role.includes('admin');
  }
}
