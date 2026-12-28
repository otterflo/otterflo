import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { slugWithId, workspaceUrl } from '../../common/lib/app-links.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { CreateSkillDto, PatchSkillDto, PatchSkillSettingsDto, SkillDetailDto, SkillDto, SkillsQueryDto } from '../dto/skills.dto.js';
import { catalogField } from '../lib/skill-catalog.js';
import { parseSkillFile, SKILL_FILE } from '../lib/skill-file.js';
import type { ScanFinding } from '../lib/skill-scan.js';
import type { SkillMode, SkillRow, SkillScope } from '../lib/skill-types.js';
import { type ReadSkill, SkillAccessService, type SkillReader } from './skill-access.service.js';
import { SkillIndexService } from './skill-index.service.js';
import { SkillStorageService } from './skill-storage.service.js';
import { type SkillAuthor, SkillWriterService } from './skill-writer.service.js';
import { cleanSkillPath, WorkspaceSkillsService } from './workspace-skills.service.js';

/** The switches of Settings › Skills (contracts/skills.md, "Settings › Skills"). */
export interface SkillSettings {
  agentsSave: boolean;
  offerToSave: boolean;
  imports: { github: boolean; upload: boolean };
  workspaceMode: SkillMode;
  teams: Array<{ teamId: string; name: string; mode: SkillMode }>;
}

interface SourceRow {
  skill_id: string;
  kind: 'person' | 'agent' | 'import';
  by: { userId: string | null; name: string; agent: { id: string; name: string } | null; runId?: string | null } | null;
  imported_from: Record<string, unknown> | null;
  imported_at: Date | null;
  copied_from: string | null;
  created_at: Date;
  scan: { status: 'passed' | 'warned' | 'held'; findings: ScanFinding[]; at: string } | null;
}

/** A change's line in a chat or a task (contracts/skills.md, "SkillNote"). */
export interface SkillNoteDto {
  id: string;
  at: string;
  action: 'saved' | 'improved' | 'saved_for_person';
  skill: { id: string; title: string; name: string; scope: SkillScope; team: { id: string; name: string } | null; project: { id: string; name: string } | null; url: string };
  reason: string | null;
  runId: string | null;
  previousVersion: number | null;
  shareTo: { scope: SkillScope; team: { id: string; name: string } | null; project: { id: string; name: string } | null } | null;
  undone: boolean;
  canUndo: boolean;
}

const PEOPLE_ONLY = "Skills are made and changed signed in, in Otterflo: not with an API key. Agents use save_skill.";

/**
 * Skills over REST (contracts/skills.md, "REST"): the Guide's lists, the skill page, making and
 * changing skills, turning them on and off, restore, delete, Recently changed, the chat lines,
 * Ask first's cards and Settings › Skills. People signed in, and API keys as their owner, read;
 * changes are for people signed in.
 */
@Injectable()
export class SkillsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectEnv() private readonly env: Env,
    private readonly access: WorkspaceAccessService,
    private readonly reader: SkillAccessService,
    private readonly writer: SkillWriterService,
    private readonly storage: SkillStorageService,
    private readonly index: SkillIndexService,
    private readonly workspaceSkills: WorkspaceSkillsService,
  ) {}

  // --- shapes ------------------------------------------------------------------------------------

  url(slug: string, skill: Pick<SkillRow, 'id' | 'name'>): string {
    return workspaceUrl(this.env.WEB_URL, slug, `/skills/${encodeURIComponent(slugWithId(skill.name, skill.id))}`);
  }

  private async sources(ids: string[]): Promise<Map<string, SourceRow>> {
    if (!ids.length) return new Map();
    const rows: SourceRow[] = await this.db.query(`SELECT * FROM "skill_sources" WHERE "skill_id" = ANY($1::uuid[])`, [ids]);
    return new Map(rows.map((row) => [row.skill_id, row]));
  }

  /** Whether the person who made a skill is still in the workspace: "Made by a former member" otherwise. */
  private async formerMembers(workspaceId: string, userIds: string[]): Promise<Set<string>> {
    const ids = [...new Set(userIds.filter(isUuid))];
    if (!ids.length) return new Set();
    const rows: Array<{ user_id: string }> = await this.db.query(`SELECT "user_id" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = ANY($2::uuid[])`, [workspaceId, ids]);
    const present = new Set(rows.map((row) => row.user_id));
    return new Set(ids.filter((id) => !present.has(id)));
  }

  async toDtos(reader: SkillReader, slug: string, rows: ReadSkill[]): Promise<SkillDto[]> {
    const sources = await this.sources(rows.map((row) => row.id));
    const former = await this.formerMembers(reader.workspaceId, [...sources.values()].map((source) => source.by?.userId ?? ''));
    const canEdit = await this.reader.editor(reader);
    const out: SkillDto[] = [];
    for (const row of rows) {
      const source = sources.get(row.id);
      const by = source?.by ? { userId: source.by.userId, name: source.by.userId && former.has(source.by.userId) ? 'A former member' : source.by.name, agent: source.by.agent } : null;
      out.push({
        id: row.id,
        title: row.title,
        name: row.name,
        description: row.description,
        scope: row.scope,
        team: row.teamId && row.teamName ? { id: row.teamId, name: row.teamName } : null,
        project: row.projectId && row.projectName ? { id: row.projectId, name: row.projectName } : null,
        path: row.path,
        state: row.state,
        listed: row.listed && !!row.description,
        files: row.files.map((file) => ({ path: file.path, size: file.size, ...(file.nodeId ? { nodeId: file.nodeId } : {}) })),
        droppedKeys: row.droppedKeys,
        source: {
          kind: source?.kind ?? 'person',
          by,
          importedFrom: source?.imported_from ?? null,
          copiedFrom: source?.copied_from ?? null,
          at: (source?.imported_at ?? source?.created_at ?? row.updatedAt).toISOString(),
        },
        scan: source?.scan ? { status: source.scan.status, findings: source.scan.findings, at: source.scan.at } : { status: 'passed', findings: [], at: row.updatedAt.toISOString() },
        usedTimes: row.usedTimes,
        weekUses: row.uses7,
        lastUsedAt: row.lastUsedAt ? new Date(row.lastUsedAt).toISOString() : null,
        catalog: catalogField(source?.imported_from, row.version),
        version: row.version,
        updatedAt: new Date(row.updatedAt).toISOString(),
        updatedBy: row.updatedBy,
        url: this.url(slug, row),
        canEdit: canEdit(row),
        problem: row.problem ?? (row.description ? null : 'No description: agents never see it in their list. Say the job and when it comes up.'),
      });
    }
    return out;
  }

  async open(actor: Actor, workspaceId: string): Promise<{ reader: SkillReader; slug: string; workspaceName: string; role: string }> {
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    return { reader: { workspaceId: workspace.id, userId: actor.userId }, slug: workspace.slug, workspaceName: workspace.name, role: String(role) };
  }

  /** The workspace's id, for a member (the route's id may be its slug). */
  async workspaceIdOf(actor: Actor, workspaceId: string): Promise<string> {
    return (await this.open(actor, workspaceId)).reader.workspaceId;
  }

  peopleOnly(actor: Actor): void {
    if (actor.apiKey || actor.run) throw forbidden(PEOPLE_ONLY);
  }

  async found(reader: SkillReader, skillId: string): Promise<ReadSkill> {
    const skill = await this.reader.one(reader, skillId);
    if (!skill) throw notFound("That skill isn't there, or you can't open its folder.");
    return skill;
  }

  private async editable(reader: SkillReader, skillId: string): Promise<ReadSkill> {
    const skill = await this.found(reader, skillId);
    if (!(await this.reader.canEdit(reader, skill))) throw forbidden(skill.scope === 'workspace' ? "Only owners and admins change the workspace's own skills." : `You can't change ${skill.path}.`);
    return skill;
  }

  async author(actor: Actor, workspaceId: string): Promise<SkillAuthor> {
    return { by: { userId: actor.userId, name: displayName(actor), agent: null }, files: await this.storage.as(actor, workspaceId) };
  }

  // --- reading -----------------------------------------------------------------------------------

  async parts(actor: Actor, workspaceId: string, query: SkillsQueryDto): Promise<{ parts: Array<{ scope: SkillScope; team: { id: string; name: string } | null; project: { id: string; name: string } | null; skills: SkillDto[] }> }> {
    const { reader, slug } = await this.open(actor, workspaceId);
    let rows = await this.reader.read(reader, { words: query.q ?? null });
    if (query.scope) rows = rows.filter((row) => row.scope === query.scope);
    if (query.teamId) rows = rows.filter((row) => row.teamId === query.teamId);
    if (query.projectId) rows = rows.filter((row) => row.projectId === query.projectId);
    if (query.state) rows = rows.filter((row) => row.state === query.state);
    if (query.q?.trim()) {
      const words = query.q.toLowerCase();
      rows = rows.filter((row) => row.match > 0 || `${row.title} ${row.name} ${row.description ?? ''}`.toLowerCase().includes(words));
    }
    const dtos = await this.toDtos(reader, slug, rows);
    const byId = new Map(dtos.map((dto) => [dto.id, dto]));
    const general: Array<{ id: string }> = await this.db.query(`SELECT "id" FROM "teams" WHERE "workspace_id" = $1 AND "is_general"`, [reader.workspaceId]);
    const generalId = general[0]?.id;
    const parts = new Map<string, { scope: SkillScope; team: { id: string; name: string } | null; project: { id: string; name: string } | null; skills: SkillDto[]; order: string }>();
    for (const row of rows) {
      const key = row.scope === 'workspace' ? 'workspace' : row.scope === 'personal' ? 'personal' : `${row.teamId}:${row.projectId ?? ''}`;
      const order =
        row.scope === 'workspace' ? '0' : row.scope === 'personal' ? '3' : `${row.teamId === generalId ? '1' : '2'}${(row.teamName ?? '').toLowerCase()}\u0000${row.projectId ? `1${(row.projectName ?? '').toLowerCase()}` : '0'}`;
      const part = parts.get(key) ?? {
        scope: row.scope,
        team: row.teamId && row.teamName ? { id: row.teamId, name: row.teamName } : null,
        project: row.projectId && row.projectName ? { id: row.projectId, name: row.projectName } : null,
        skills: [],
        order,
      };
      part.skills.push(byId.get(row.id)!);
      parts.set(key, part);
    }
    return { parts: [...parts.values()].sort((a, b) => a.order.localeCompare(b.order)).map(({ order: _order, ...part }) => part) };
  }

  async get(actor: Actor, workspaceId: string, skillId: string): Promise<SkillDetailDto> {
    const { reader, slug } = await this.open(actor, workspaceId);
    const skill = await this.found(reader, skillId);
    const [dto] = await this.toDtos(reader, slug, [skill]);
    let instructions = '';
    try {
      const { text } = await this.writer.skillText(reader.workspaceId, skill);
      instructions = parseSkillFile(text.slice(0, 64 * 1024), skill.title).instructions;
    } catch {
      // A SKILL.md that can't be read now: the page shows its problem.
    }
    return { ...dto!, instructions, frontMatter: skill.frontMatter, findings: dto!.scan.findings };
  }

  async uses(actor: Actor, workspaceId: string, skillId: string, query: { limit?: number; before?: string }) {
    const { reader } = await this.open(actor, workspaceId);
    await this.found(reader, skillId);
    const before = query.before && !Number.isNaN(Date.parse(query.before)) ? new Date(query.before) : null;
    const rows: Array<{ at: Date; user_id: string | null; person_name: string | null; person_email: string | null; agent: { id: string; name: string } | null; via: 'native' | 'mcp'; run_id: string | null; kind: string | null; chat_id: string | null; task_id: string | null; status: string | null; chat_title: string | null }> =
      await this.db.query(
        `SELECT u."at", u."user_id", pu."name" AS "person_name", pu."email" AS "person_email", u."agent", u."via", r."id" AS "run_id", r."kind", r."chat_id", r."task_id", r."status", c."title" AS "chat_title"
         FROM "skill_uses" u LEFT JOIN "users" pu ON pu."id" = u."user_id" LEFT JOIN "runs" r ON r."id" = u."run_id" LEFT JOIN "chats" c ON c."id" = r."chat_id"
         WHERE u."skill_id" = $1 ${before ? 'AND u."at" < $3' : ''} ORDER BY u."at" DESC LIMIT $2`,
        before ? [skillId, query.limit ?? 20, before] : [skillId, query.limit ?? 20],
      );
    const uses = [];
    for (const row of rows) {
      const open = row.run_id ? await this.canOpenRun(reader, row) : false;
      uses.push({
        at: new Date(row.at).toISOString(),
        person: open && row.user_id ? { userId: row.user_id, name: row.person_name?.trim() || row.person_email || 'Someone' } : null,
        agent: row.agent,
        via: row.via,
        // "A run you can't open": nothing of its chat, task or person (contracts/skills.md, case 19).
        run: open ? { id: row.run_id!, kind: row.kind, chatId: row.chat_id, taskId: row.task_id, status: row.status, title: row.kind === 'chat' ? row.chat_title : row.task_id } : null,
      });
    }
    return { uses };
  }

  /** Whether a reader can open a run: its chat's readers, or who can see its task (its team folder). */
  private async canOpenRun(reader: SkillReader, run: { run_id: string | null; kind: string | null; chat_id: string | null; task_id: string | null; user_id: string | null }): Promise<boolean> {
    if (run.user_id === reader.userId) return true;
    if (run.kind === 'chat' && run.chat_id) {
      const rows: unknown[] = await this.db.query(
        `SELECT 1 FROM "chats" c WHERE c."id" = $1 AND (c."created_by" = $2 OR EXISTS (SELECT 1 FROM "chat_members" m WHERE m."chat_id" = c."id" AND m."user_id" = $2))`,
        [run.chat_id, reader.userId],
      ).catch(() => []);
      return rows.length > 0;
    }
    if (run.kind === 'task' && run.task_id) {
      const rows: Array<{ root_id: string }> = await this.db.query(`SELECT "root_id" FROM "task_ids" WHERE "workspace_id" = $1 AND "task_id" = $2`, [reader.workspaceId, run.task_id]).catch(() => []);
      const root = rows[0]?.root_id;
      if (!root) return false;
      const fake: Pick<SkillRow, 'scope' | 'rootId' | 'userId'> = { scope: 'team', rootId: root, userId: null };
      return this.reader.canEdit(reader, fake);
    }
    return false;
  }

  async versions(actor: Actor, workspaceId: string, skillId: string) {
    const { reader } = await this.open(actor, workspaceId);
    const skill = await this.found(reader, skillId);
    const reasons: Array<{ version: number; reason: string | null; by: SourceRow['by'] }> = await this.db.query(
      `SELECT "version", "reason", "by" FROM "skill_changes" WHERE "skill_id" = $1 AND "version" IS NOT NULL ORDER BY "created_at"`,
      [skill.id],
    );
    const noteOf = new Map(reasons.map((row) => [row.version, row]));
    if (skill.scope === 'workspace') {
      const versions = await this.workspaceSkills.versions(reader.workspaceId, skill.id);
      return { versions: versions.filter((v) => !v.deleted).map((v) => ({ version: v.version, at: v.at.toISOString(), by: v.by, reason: v.reason ?? noteOf.get(v.version)?.reason ?? null })) };
    }
    const place = skill.rootId ? await this.storage.placeOf(reader.workspaceId, skill.rootId) : null;
    if (!place || !skill.skillNodeId) return { versions: [] };
    const files = await this.storage.forRoot(reader.workspaceId, place);
    const versions = await files.versions(skill.skillNodeId);
    return {
      versions: versions.map((v) => ({
        version: v.version,
        at: v.createdAt,
        by: { userId: isUuid(v.createdBy.userId) ? v.createdBy.userId : null, name: v.createdBy.name, agent: v.createdBy.agent ? { id: v.createdBy.agent.id, name: v.createdBy.agent.name } : null },
        reason: noteOf.get(v.version)?.reason ?? (v.restoredFrom ? `Restored version ${v.restoredFrom}` : null),
      })),
    };
  }

  // --- changing ------------------------------------------------------------------------------------

  /** A place a person may write a new skill in: its scope, and for a project its teamspace. */
  async placeFor(reader: SkillReader, target: { scope: SkillScope; teamId?: string | null; projectId?: string | null }): Promise<{ scope: SkillScope; teamId: string | null; projectId: string | null; userId: string | null; rootId: string | null }> {
    if (target.scope === 'workspace') {
      if (!(await this.reader.isAdmin(reader))) throw forbidden("Only owners and admins add the workspace's own skills. Suggest one in a team folder, or make it your own.");
      return { scope: 'workspace', teamId: null, projectId: null, userId: null, rootId: null };
    }
    if (target.scope === 'personal') return { scope: 'personal', teamId: null, projectId: null, userId: reader.userId, rootId: await this.storage.personRoot(reader.workspaceId, reader.userId) };
    let teamId = target.teamId ?? null;
    let projectId: string | null = null;
    if (target.scope === 'project') {
      if (!target.projectId) throw invalid('Say which project.');
      const rows: Array<{ root_id: string; team_id: string | null }> = await this.db.query(
        `SELECT p."root_id", t."id" AS "team_id" FROM "project_index" p LEFT JOIN "teams" t ON t."root_id" = p."root_id" AND t."workspace_id" = p."workspace_id" WHERE p."workspace_id" = $1 AND p."id" = $2`,
        [reader.workspaceId, target.projectId],
      );
      if (!rows[0]?.team_id) throw notFound("That project isn't there.");
      teamId = rows[0].team_id;
      projectId = target.projectId;
    }
    if (!teamId) throw invalid('Say which team folder.');
    const rows: Array<{ root_id: string }> = await this.db.query(`SELECT "root_id" FROM "teams" WHERE "workspace_id" = $1 AND "id" = $2`, [reader.workspaceId, teamId]);
    if (!rows[0]) throw notFound("That team folder isn't there.");
    if (!(await this.reader.canEdit(reader, { scope: 'team', rootId: rows[0].root_id, userId: null }))) throw forbidden("You can't add skills to that team folder.");
    return { scope: projectId ? 'project' : 'team', teamId, projectId, userId: null, rootId: rows[0].root_id };
  }

  async create(actor: Actor, workspaceId: string, input: CreateSkillDto): Promise<SkillDto> {
    this.peopleOnly(actor);
    const { reader, slug } = await this.open(actor, workspaceId);
    const place = await this.placeFor(reader, input);
    const made = await this.writer.create(reader.workspaceId, place, { title: input.title, description: input.description ?? '', instructions: input.instructions, files: input.files }, await this.author(actor, reader.workspaceId), { kind: 'person' });
    const skill = await this.found(reader, made.skillId);
    return (await this.toDtos(reader, slug, [skill]))[0]!;
  }

  async patch(actor: Actor, workspaceId: string, skillId: string, input: PatchSkillDto): Promise<SkillDto> {
    this.peopleOnly(actor);
    const { reader, slug } = await this.open(actor, workspaceId);
    const skill = await this.editable(reader, skillId);
    if (input.title === undefined && input.description === undefined && input.instructions === undefined) throw invalid('Change the title, the description or the instructions.');
    await this.writer.edit(reader.workspaceId, skill, { ...input, baseVersion: input.baseVersion }, await this.author(actor, reader.workspaceId));
    return (await this.toDtos(reader, slug, [await this.found(reader, skillId)]))[0]!;
  }

  async setState(actor: Actor, workspaceId: string, skillId: string, on: boolean, reason?: string): Promise<SkillDto> {
    this.peopleOnly(actor);
    const { reader, slug } = await this.open(actor, workspaceId);
    const skill = await this.editable(reader, skillId);
    const by = { userId: actor.userId, name: displayName(actor) };
    if (on) {
      // Turn on anyway: the person read the findings of this very version (contracts/skills.md, "Scanning").
      await this.db.query(`UPDATE "skill_sources" SET "scan" = jsonb_set("scan", '{approvedKey}', to_jsonb("scan"->>'key')) WHERE "skill_id" = $1 AND "scan" IS NOT NULL`, [skill.id]);
      await this.db.query(`UPDATE "skill_sources" SET "scan" = jsonb_set("scan", '{approvedBy}', $2::jsonb) WHERE "skill_id" = $1 AND "scan" IS NOT NULL`, [skill.id, JSON.stringify(by)]);
      await this.db.query(`DELETE FROM "skill_states" WHERE "skill_id" = $1`, [skill.id]);
    } else {
      await this.db.query(
        `INSERT INTO "skill_states" ("skill_id", "workspace_id", "state", "by", "reason") VALUES ($1, $2, 'off', $3, $4)
         ON CONFLICT ("skill_id") DO UPDATE SET "state" = 'off', "by" = EXCLUDED."by", "reason" = EXCLUDED."reason", "at" = now()`,
        [skill.id, reader.workspaceId, JSON.stringify(by), reason ?? null],
      );
    }
    await this.index.notifyFor(reader.workspaceId, skill);
    return (await this.toDtos(reader, slug, [await this.found(reader, skillId)]))[0]!;
  }

  async restore(actor: Actor, workspaceId: string, skillId: string, version: number): Promise<SkillDto> {
    this.peopleOnly(actor);
    const { reader, slug } = await this.open(actor, workspaceId);
    const skill = await this.editable(reader, skillId);
    const author = await this.author(actor, reader.workspaceId);
    // Undo of an agent's change: its other files go back too, and its line says Undone.
    const changes: Array<{ id: string; detail: { files?: Array<{ nodeId: string | null; before: number | null }> } | null }> = await this.db.query(
      `SELECT "id", "detail" FROM "skill_changes" WHERE "skill_id" = $1 AND "previous_version" = $2 AND "version" = $3 AND "status" IN ('saved', 'saved_for_person', 'added')`,
      [skill.id, version, skill.version],
    );
    await this.writer.restore(reader.workspaceId, skill, version, author, changes.length ? 'Undo' : null);
    for (const change of changes) {
      await this.writer.restoreFiles(author, change.detail?.files ?? []);
      await this.db.query(`UPDATE "skill_changes" SET "status" = 'undone', "decided_by" = $2, "decided_at" = now() WHERE "id" = $1`, [change.id, JSON.stringify({ userId: actor.userId, name: displayName(actor) })]);
    }
    return (await this.toDtos(reader, slug, [await this.found(reader, skillId)]))[0]!;
  }

  async remove(actor: Actor, workspaceId: string, skillId: string): Promise<void> {
    this.peopleOnly(actor);
    const { reader } = await this.open(actor, workspaceId);
    const skill = await this.editable(reader, skillId);
    await this.writer.remove(reader.workspaceId, skill, await this.author(actor, reader.workspaceId));
    // A made skill's Undo is its delete: its line says Undone.
    await this.db.query(`UPDATE "skill_changes" SET "status" = 'undone', "decided_at" = now() WHERE "skill_id" = $1 AND "kind" IN ('made', 'imported') AND "status" IN ('saved', 'saved_for_person')`, [skill.id]);
  }

  // --- recently changed and the chat lines --------------------------------------------------------

  async recent(actor: Actor, workspaceId: string, days = 7) {
    const { reader, slug } = await this.open(actor, workspaceId);
    const rows: Array<{ id: string; skill_id: string; kind: string; status: string; by: SourceRow['by']; reason: string | null; created_at: Date; previous_version: number | null; version: number | null }> = await this.db.query(
      `SELECT "id", "skill_id", "kind", "status", "by", "reason", "created_at", "previous_version", "version" FROM "skill_changes"
       WHERE "workspace_id" = $1 AND "skill_id" IS NOT NULL AND "kind" IN ('made', 'improved', 'imported') AND "status" IN ('saved', 'saved_for_person', 'added')
         AND ("by"->'agent' IS NOT NULL AND "by"->'agent' <> 'null'::jsonb OR "kind" = 'imported') AND "created_at" > now() - make_interval(days => $2)
       ORDER BY "created_at" DESC LIMIT 100`,
      [reader.workspaceId, days],
    );
    const skills = await this.reader.read(reader, { ids: [...new Set(rows.map((row) => row.skill_id))] });
    const byId = new Map((await this.toDtos(reader, slug, skills)).map((dto) => [dto.id, dto]));
    const items = [];
    for (const row of rows) {
      const skill = byId.get(row.skill_id);
      // Only changes in folders the caller can open.
      if (!skill) continue;
      items.push({
        skill,
        change: row.kind as 'made' | 'improved' | 'imported',
        by: row.by ? { userId: row.by.userId, name: row.by.name, agent: row.by.agent } : null,
        reason: row.reason,
        at: row.created_at.toISOString(),
        canUndo: skill.canEdit && (row.kind !== 'improved' || row.version === skill.version),
        previousVersion: row.kind === 'improved' ? row.previous_version : null,
      });
    }
    return { items };
  }

  /** The skill lines of a chat (its readers) or a task (who can see it), each only for readers who can open the skill's folder. */
  async notes(actor: Actor, where: { chatId?: string; taskId?: string }): Promise<SkillNoteDto[]> {
    let workspaceId: string | null = null;
    if (where.chatId) {
      if (!isUuid(where.chatId)) throw notFound('Chat not found.');
      const rows: Array<{ workspace_id: string }> = await this.db.query(
        `SELECT c."workspace_id" FROM "chats" c WHERE c."id" = $1 AND (c."created_by" = $2 OR EXISTS (SELECT 1 FROM "chat_members" m WHERE m."chat_id" = c."id" AND m."user_id" = $2))`,
        [where.chatId, actor.userId],
      );
      workspaceId = rows[0]?.workspace_id ?? null;
    } else if (where.taskId) {
      const rows: Array<{ workspace_id: string; root_id: string }> = await this.db.query(
        `SELECT "workspace_id", "root_id" FROM "task_ids" WHERE "task_id" = $1 LIMIT 20`,
        [where.taskId],
      );
      for (const row of rows) {
        const member: unknown[] = await this.db.query(`SELECT 1 FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [row.workspace_id, actor.userId]);
        if (member.length && (await this.reader.canEdit({ workspaceId: row.workspace_id, userId: actor.userId }, { scope: 'team', rootId: row.root_id, userId: null }))) {
          workspaceId = row.workspace_id;
          break;
        }
      }
    }
    if (!workspaceId) throw notFound(where.chatId ? 'Chat not found.' : 'Task not found.');
    const { reader, slug } = await this.open(actor, workspaceId);
    const rows: Array<{ id: string; skill_id: string | null; kind: string; status: string; created_at: Date; reason: string | null; run_id: string | null; previous_version: number | null; version: number | null; share_to: { scope: SkillScope; teamId: string | null; projectId: string | null } | null; by: SourceRow['by'] }> =
      await this.db.query(
        `SELECT * FROM "skill_changes" WHERE "workspace_id" = $1 AND ${where.chatId ? `"chat_id" = $2` : `"task_id" = $2`}
           AND "kind" IN ('made', 'improved') AND "status" IN ('saved', 'saved_for_person', 'undone', 'added') ORDER BY "created_at"`,
        [workspaceId, where.chatId ?? where.taskId],
      );
    const skills = await this.reader.read(reader, { ids: rows.map((row) => row.skill_id).filter((id): id is string => !!id) });
    const dtos = new Map((await this.toDtos(reader, slug, skills)).map((dto) => [dto.id, dto]));
    const teams = await this.teamNames(workspaceId);
    const notes: SkillNoteDto[] = [];
    for (const row of rows) {
      const skill = row.skill_id ? dtos.get(row.skill_id) : undefined;
      if (!skill) continue;
      const personal = row.status === 'saved_for_person' || (row.status === 'undone' && row.share_to !== null);
      // A line kept for its person is theirs alone.
      if (personal && row.by?.userId !== actor.userId) continue;
      notes.push({
        id: row.id,
        at: row.created_at.toISOString(),
        action: personal ? 'saved_for_person' : row.kind === 'improved' ? 'improved' : 'saved',
        skill: { id: skill.id, title: skill.title, name: skill.name, scope: skill.scope, team: skill.team, project: skill.project, url: skill.url },
        reason: row.reason,
        runId: row.run_id,
        previousVersion: row.kind === 'improved' ? row.previous_version : null,
        shareTo: row.share_to
          ? { scope: row.share_to.scope, team: row.share_to.teamId ? { id: row.share_to.teamId, name: teams.get(row.share_to.teamId) ?? 'A team folder' } : null, project: null }
          : null,
        undone: row.status === 'undone',
        canUndo: row.status !== 'undone' && skill.canEdit && (row.kind !== 'improved' || row.version === skill.version),
      });
    }
    return notes;
  }

  private async teamNames(workspaceId: string): Promise<Map<string, string>> {
    const rows: Array<{ id: string; name: string }> = await this.db.query(`SELECT "id", "name" FROM "teams" WHERE "workspace_id" = $1`, [workspaceId]);
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  // --- Ask first's cards ---------------------------------------------------------------------------

  async changes(actor: Actor, workspaceId: string) {
    const { reader, slug } = await this.open(actor, workspaceId);
    const rows: Array<{ id: string; skill_id: string | null; kind: string; scope: SkillScope; team_id: string | null; project_id: string | null; title: string; reason: string | null; by: SourceRow['by']; created_at: Date; expires_at: Date | null; detail: { before?: string | null; after?: string } | null; asks: string | null }> =
      await this.db.query(`SELECT * FROM "skill_changes" WHERE "workspace_id" = $1 AND "status" = 'pending' AND "asks" = 'ask_first' AND ("expires_at" IS NULL OR "expires_at" > now()) ORDER BY "created_at" DESC`, [reader.workspaceId]);
    const out = [];
    for (const row of rows) {
      if (!(await this.canDecide(reader, row))) continue;
      const skill = row.skill_id ? await this.reader.one(reader, row.skill_id) : null;
      out.push({
        id: row.id,
        kind: row.kind,
        scope: row.scope,
        teamId: row.team_id,
        projectId: row.project_id,
        title: row.title,
        reason: row.reason,
        by: row.by,
        at: row.created_at.toISOString(),
        expiresAt: row.expires_at?.toISOString() ?? null,
        before: row.detail?.before ?? null,
        after: row.detail?.after ?? null,
        skill: skill ? (await this.toDtos(reader, slug, [skill]))[0] : null,
      });
    }
    return { changes: out };
  }

  /**
   * Who decides a card: who can edit the place it was made for, and can open what it is about where
   * that is now. The skill it changes, or the project it makes one for, may have gone into someone's
   * Private since, and the card says what is in it.
   */
  private async canDecide(reader: SkillReader, row: { scope: SkillScope; team_id: string | null; skill_id: string | null; project_id: string | null }): Promise<boolean> {
    if (row.skill_id && !(await this.reader.one(reader, row.skill_id))) return false;
    if (!row.skill_id && row.project_id) {
      const projects: Array<{ root_id: string }> = await this.db.query(`SELECT "root_id" FROM "project_index" WHERE "id" = $1`, [row.project_id]);
      if (!projects[0] || !(await this.reader.canEdit(reader, { scope: 'team', rootId: projects[0].root_id, userId: null }))) return false;
    }
    if (row.scope === 'workspace') return this.reader.isAdmin(reader);
    if (!row.team_id) return false;
    const rows: Array<{ root_id: string }> = await this.db.query(`SELECT "root_id" FROM "teams" WHERE "id" = $1`, [row.team_id]);
    return !!rows[0] && this.reader.canEdit(reader, { scope: 'team', rootId: rows[0].root_id, userId: null });
  }

  /** Not now: the card goes. Add is SkillToolsService.applyChange (it writes as the agent for its person). */
  async dismiss(actor: Actor, workspaceId: string, changeId: string): Promise<void> {
    this.peopleOnly(actor);
    const { reader } = await this.open(actor, workspaceId);
    const rows: Array<{ scope: SkillScope; team_id: string | null; skill_id: string | null; project_id: string | null }> = await this.db.query(
      `SELECT "scope", "team_id", "skill_id", "project_id" FROM "skill_changes" WHERE "id" = $1 AND "workspace_id" = $2 AND "status" = 'pending'`,
      [changeId, reader.workspaceId],
    );
    if (!rows[0]) throw notFound("That suggestion isn't waiting any more.");
    if (!(await this.canDecide(reader, rows[0]))) throw forbidden("You can't decide that suggestion.");
    await this.db.query(`UPDATE "skill_changes" SET "status" = 'dismissed', "decided_by" = $2, "decided_at" = now() WHERE "id" = $1`, [changeId, JSON.stringify({ userId: actor.userId, name: displayName(actor) })]);
  }

  // --- settings ------------------------------------------------------------------------------------

  async settingsOf(workspaceId: string): Promise<SkillSettings> {
    const rows: Array<{ agents_save: boolean; offer_to_save: boolean; import_github: boolean; import_upload: boolean; mode: SkillMode }> = await this.db.query(`SELECT * FROM "skill_settings" WHERE "workspace_id" = $1`, [workspaceId]);
    const teams: Array<{ id: string; name: string; mode: SkillMode | null }> = await this.db.query(
      `SELECT t."id", t."name", ts."mode" FROM "teams" t LEFT JOIN "team_skill_settings" ts ON ts."team_id" = t."id" WHERE t."workspace_id" = $1 ORDER BY t."is_general" DESC, lower(t."name")`,
      [workspaceId],
    );
    const row = rows[0];
    const server = this.serverImports();
    return {
      agentsSave: row?.agents_save ?? true,
      offerToSave: row?.offer_to_save ?? true,
      imports: { github: (row?.import_github ?? true) && server.github, upload: (row?.import_upload ?? true) && server.upload },
      workspaceMode: row?.mode ?? 'auto',
      teams: teams.map((team) => ({ teamId: team.id, name: team.name, mode: team.mode ?? 'auto' })),
    };
  }

  /** Which ways in the server allows (`SKILLS_IMPORTS`). */
  serverImports(): { github: boolean; upload: boolean } {
    const value = this.env.SKILLS_IMPORTS;
    return { github: value.includes('github'), upload: value.includes('upload') };
  }

  async settings(actor: Actor, workspaceId: string): Promise<SkillSettings> {
    const { reader } = await this.open(actor, workspaceId);
    return this.settingsOf(reader.workspaceId);
  }

  async patchSettings(actor: Actor, workspaceId: string, input: PatchSkillSettingsDto): Promise<SkillSettings> {
    this.peopleOnly(actor);
    const { reader } = await this.open(actor, workspaceId);
    if (!(await this.reader.isAdmin(reader))) throw forbidden('Only owners and admins change Settings › Skills.');
    // Only what was sent changes, on the settings as they are when it is saved: a value read before could undo somebody else's save.
    await this.db.query(
      `INSERT INTO "skill_settings" AS s ("workspace_id", "agents_save", "offer_to_save", "import_github", "import_upload", "mode", "updated_at")
       VALUES ($1, COALESCE($2::boolean, true), COALESCE($3::boolean, true), COALESCE($4::boolean, true), COALESCE($5::boolean, true), COALESCE($6::text, 'auto'), now())
       ON CONFLICT ("workspace_id") DO UPDATE SET "agents_save" = COALESCE($2, s."agents_save"), "offer_to_save" = COALESCE($3, s."offer_to_save"),
         "import_github" = COALESCE($4, s."import_github"), "import_upload" = COALESCE($5, s."import_upload"), "mode" = COALESCE($6, s."mode"), "updated_at" = now()`,
      [reader.workspaceId, input.agentsSave ?? null, input.offerToSave ?? null, input.imports?.github ?? null, input.imports?.upload ?? null, input.workspaceMode ?? null],
    );
    for (const team of input.teams ?? []) {
      const found: unknown[] = await this.db.query(`SELECT 1 FROM "teams" WHERE "workspace_id" = $1 AND "id" = $2`, [reader.workspaceId, team.teamId]);
      if (!found.length) throw notFound(`Team ${team.teamId} isn't in this workspace.`);
      await this.db.query(
        `INSERT INTO "team_skill_settings" ("team_id", "workspace_id", "mode", "updated_at") VALUES ($1, $2, $3, now())
         ON CONFLICT ("team_id") DO UPDATE SET "mode" = EXCLUDED."mode", "updated_at" = now()`,
        [team.teamId, reader.workspaceId, team.mode],
      );
    }
    return this.settingsOf(reader.workspaceId);
  }

  // --- the workspace's own skills' files -----------------------------------------------------------

  async workspaceFile(actor: Actor, workspaceId: string, skillId: string, path: string): Promise<{ path: string; version: number; content: string }> {
    const { reader } = await this.open(actor, workspaceId);
    const skill = await this.found(reader, skillId);
    if (skill.scope !== 'workspace') throw invalid("That skill's files are in Files.");
    const clean = cleanSkillPath(path);
    if (!clean) throw invalid(`${path} isn't a path inside the skill's folder.`);
    const read = await this.workspaceSkills.read(reader.workspaceId, skill.id, clean.toLowerCase() === 'skill.md' ? SKILL_FILE : clean);
    if (!read) throw notFound(`The skill has no ${clean}.`);
    return { path: clean, version: read.version, content: new TextDecoder().decode(read.content) };
  }

  async putWorkspaceFile(actor: Actor, workspaceId: string, skillId: string, path: string, input: { content: string; baseVersion?: number }) {
    this.peopleOnly(actor);
    const { reader } = await this.open(actor, workspaceId);
    const skill = await this.editable(reader, skillId);
    if (skill.scope !== 'workspace') throw invalid("That skill's files are in Files.");
    const clean = cleanSkillPath(path);
    if (!clean) throw invalid(`${path} isn't a path inside the skill's folder.`);
    const author = await this.author(actor, reader.workspaceId);
    await this.workspaceSkills.save({ workspaceId: reader.workspaceId, skillId: skill.id, title: skill.title, files: [{ path: clean, content: Buffer.from(input.content) }], by: author.by, baseVersion: clean.toLowerCase() === 'skill.md' ? (input.baseVersion ?? null) : null });
    return this.workspaceFile(actor, workspaceId, skillId, clean);
  }

  async reindex(actor: Actor, workspaceId: string): Promise<void> {
    this.peopleOnly(actor);
    const { reader } = await this.open(actor, workspaceId);
    if (!(await this.reader.isAdmin(reader))) throw forbidden('Only owners and admins reindex skills.');
    void this.index.reindex(reader.workspaceId).catch(() => undefined);
  }

  /** Fails with 409 when a skill of that name… kept for imports' names. */
  ensureNoConflict(taken: boolean, title: string): void {
    if (taken) throw conflict(`There's a skill called ${title} there already.`);
  }
}
