import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type LoadedMemories, MEMORY_FILES_LINE, type PersonMemoryScope, type RunMemoryScope } from '../../agent-files/lib/memory-section.js';
import { MemoryLayers } from '../../agent-files/services/memory-layers.service.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { answerQuery } from '../../search-answers/lib/answer-query.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { MAP_ROOTS_REF, MAP_ROOTS_SEQ } from '../../workspace-map/lib/chat-scope.js';
import { type LoadFact, type LoadGroup, pickWithinBudget } from '../lib/load.js';
import { parseMemoryFile } from '../lib/memory-file.js';
import type { MemoryScope } from '../lib/memory-scope.js';
import { neverStore } from '../lib/never-store.js';
import { MemoryFilesService } from './memory-files.service.js';
import { type MemoryFileRow, MemoryIndexService } from './memory-index.service.js';
import { MemorySettingsService } from './memory-settings.service.js';

/** The ranking's words: at most this much of the run's message, or its task's title and description. */
const WORDS_CHARS = 400;

/**
 * The `run_roots` step that records what a chat run's memories drew on (contracts/memory.md,
 * "Hidden parts at start"). The table keeps one row per seq, and seq 0 is the map's row, which
 * `run.started` copies: the roots are added there too, so they count as used from the start, and
 * this row (before every event) names the step `memory`, so they count as read, not only listed.
 */
export const MEMORY_ROOTS_SEQ = -1;
export const MEMORY_ROOTS_REF = 'memory';

/** The heading of the workspace's file, and of the person's own. */
const JUST_FOR_YOU = 'Just for you';

interface FactRow {
  memory_id: string;
  text: string;
  since: string;
  confirmed: boolean;
  file_id: string;
  scope: MemoryScope;
  root_id: string | null;
  match: number;
  hidden: boolean;
}

/** A file that may load, with its heading and where it sorts. */
interface Place {
  file: MemoryFileRow;
  heading: string;
  /** Sort key: teamspaces in their order, each followed by its projects, then the workspace's, then the person's. */
  order: [number, number, string];
}

/**
 * What a run, or a person's device, loads of memory at its start (contracts/memory.md, "Run
 * start"): the facts of the scopes it reads ("Which scopes a run reads"), current, never a secret
 * or hidden one at a run's start, ranked for the task and kept to MEMORY_LOAD_TOKENS; what it
 * loaded (`run_memories`), and the share roots of the files it drew on (`run_roots`). It fills the
 * generated files' MemoryLayers.
 */
@Injectable()
export class MemoryLoadingService implements OnModuleInit {
  private readonly budgetChars: number;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly index: MemoryIndexService,
    private readonly files: MemoryFilesService,
    private readonly settings: MemorySettingsService,
    private readonly shareRoots: ShareRootsService,
    private readonly layers: MemoryLayers,
    @InjectEnv() env: Env,
  ) {
    this.budgetChars = env.MEMORY_LOAD_TOKENS * 4;
  }

  onModuleInit(): void {
    this.layers.use({ forRun: (scope) => this.forRun(scope), forPerson: (scope) => this.forPerson(scope) });
  }

  // --- runs ------------------------------------------------------------------------------------

  async forRun(scope: RunMemoryScope): Promise<LoadedMemories | null> {
    const { workspaceId, userId, run } = scope;
    // A fix run reads nothing of memory (contracts/memory.md, "Which scopes a run reads").
    if (run.kind === 'fix' || !(await this.settings.enabled(workspaceId))) return null;
    const access = await this.shareRoots.accessOf(workspaceId, userId);
    const readable = await this.index.files({ workspaceId, userId, access });
    const names = await this.names(workspaceId, readable);
    const teamOrder = new Map(scope.teams.map((team, i) => [team.id, i]));
    const task = run.kind === 'task';
    // Personal memories load only where only their person reads: a chat nobody else reads.
    const personal = run.kind === 'chat' && !scope.shared;
    const taskProject = task && run.taskId && scope.taskFolder ? await this.projectOfTask(workspaceId, run.taskId, scope.taskFolder.rootId) : null;
    const attached = !task && run.messageId ? await this.attachedProjects(workspaceId, run.messageId) : new Set<string>();
    // A chat focused on a project loads it as one its message attached (contracts/agent-runs.md, "A chat's focus").
    if (!task && scope.chatProject) attached.add(scope.chatProject.id);

    const places: Place[] = [];
    const wordMatched: string[] = [];
    for (const file of readable) {
      if (file.scope === 'workspace') places.push({ file, heading: names.workspace, order: [2, 0, ''] });
      else if (file.scope === 'team' && file.team_id && teamOrder.has(file.team_id)) places.push({ file, heading: names.teams.get(file.team_id) ?? 'Team folder', order: [0, teamOrder.get(file.team_id)! * 2, ''] });
      else if (file.scope === 'project' && file.team_id && teamOrder.has(file.team_id) && file.project_id) {
        // A task run: its task's project only. A chat run: projects it attaches, others only when their facts match its words.
        if (task && file.project_id !== taskProject) continue;
        const project = names.projects.get(file.project_id) ?? 'Project';
        places.push({ file, heading: `${names.teams.get(file.team_id) ?? 'Team folder'} · ${project}`, order: [0, teamOrder.get(file.team_id)! * 2 + 1, project.toLowerCase()] });
        if (!task && !attached.has(file.project_id)) wordMatched.push(file.id);
      } else if (file.scope === 'personal' && personal && file.user_id === userId) places.push({ file, heading: JUST_FOR_YOU, order: [3, 0, ''] });
    }
    const query = answerQuery(run.instruction.slice(0, WORDS_CHARS))?.tsquery ?? null;
    const rows = await this.factsOf(places.map((place) => place.file.id), query, { hidden: false });
    const matchedOnly = new Set(wordMatched);
    const facts = rows.filter((row) => !matchedOnly.has(row.file_id) || row.match > 0);
    const loaded = this.loaded(places, facts, null, await this.workspaceFile(workspaceId));
    await this.record(run, loaded, places);
    return loaded;
  }

  /** The project a task's file is in, or null. */
  private async projectOfTask(workspaceId: string, taskId: string, rootId: string): Promise<string | null> {
    const rows: Array<{ id: string }> = await this.db.query(
      `SELECT p."id" FROM "task_index" t JOIN "project_index" p ON p."workspace_id" = t."workspace_id" AND p."folder_key" = t."project_key"
       WHERE t."workspace_id" = $1 AND t."task_id" = $2 AND t."root_id" = $3 LIMIT 1`,
      [workspaceId, taskId.toUpperCase(), rootId],
    );
    return rows[0]?.id ?? null;
  }

  /** The projects a chat message attaches: a project's folder, its project.md, or a task file in it. */
  private async attachedProjects(workspaceId: string, messageId: string): Promise<Set<string>> {
    if (!isUuid(messageId)) return new Set();
    const rows: Array<{ id: string }> = await this.db.query(
      `WITH "nodes" AS (
         SELECT (a."value"->>'nodeId')::uuid AS "node" FROM "chat_messages" m, jsonb_array_elements(m."attachments") a
         WHERE m."id" = $2 AND a."value"->>'nodeId' ~* '^[0-9a-f-]{36}$'
       )
       SELECT p."id" FROM "project_index" p WHERE p."workspace_id" = $1 AND (p."folder_node_id" IN (SELECT "node" FROM "nodes") OR p."file_node_id" IN (SELECT "node" FROM "nodes"))
       UNION
       SELECT p."id" FROM "task_index" t JOIN "project_index" p ON p."workspace_id" = t."workspace_id" AND p."folder_key" = t."project_key"
       WHERE t."workspace_id" = $1 AND t."node_id" IN (SELECT "node" FROM "nodes")`,
      [workspaceId, messageId],
    );
    return new Set(rows.map((row) => row.id));
  }

  /**
   * What the run loaded (`run_memories`), and, for a chat run, the share roots of the teamspace and
   * project files its facts came from, as used from its start (contracts/memory.md, "Hidden parts
   * at start"). The workspace's file has no root; the person's own counts as nothing (personal
   * instructions don't either), and hidden ones never load at start. Reading the context again adds.
   */
  private async record(run: RunMemoryScope['run'], loaded: LoadedMemories, places: Place[]): Promise<void> {
    const ids = loaded.picked.facts.map((fact) => fact.id);
    await this.db.query(
      `INSERT INTO "run_memories" ("run_id", "workspace_id", "memory_ids", "chars", "hidden", "roots")
       SELECT r."id", r."workspace_id", $2::text[], $3, false, $4::uuid[] FROM "runs" r WHERE r."id" = $1
       ON CONFLICT ("run_id") DO UPDATE SET "memory_ids" = EXCLUDED."memory_ids", "chars" = EXCLUDED."chars", "roots" = EXCLUDED."roots"`,
      [run.id, ids, loaded.picked.chars, this.rootsOf(loaded, places)],
    );
    const roots = this.rootsOf(loaded, places);
    if (run.kind !== 'chat' || !run.chatId || !roots.length) return;
    await this.db.query(
      `INSERT INTO "run_roots" ("run_id", "seq", "kind", "ref", "roots") VALUES ($1, ${MAP_ROOTS_SEQ}, 'step', '${MAP_ROOTS_REF}', $2::uuid[])
       ON CONFLICT ("run_id", "seq") DO UPDATE SET "roots" = ARRAY(SELECT DISTINCT u FROM unnest("run_roots"."roots" || EXCLUDED."roots") AS u)`,
      [run.id, roots],
    );
    await this.db.query(
      `INSERT INTO "run_roots" ("run_id", "seq", "kind", "ref", "roots") VALUES ($1, ${MEMORY_ROOTS_SEQ}, 'step', '${MEMORY_ROOTS_REF}', $2::uuid[])
       ON CONFLICT ("run_id", "seq") DO UPDATE SET "roots" = ARRAY(SELECT DISTINCT u FROM unnest("run_roots"."roots" || EXCLUDED."roots") AS u)`,
      [run.id, roots],
    );
  }

  private rootsOf(loaded: LoadedMemories, places: Place[]): string[] {
    const used = new Set(loaded.picked.facts.map((fact) => fact.fileKey));
    const roots = places.filter((place) => used.has(place.file.id) && (place.file.scope === 'team' || place.file.scope === 'project')).map((place) => place.file.root_id);
    return [...new Set(roots.filter((root): root is string => !!root))];
  }

  // --- a person's device -----------------------------------------------------------------------

  /**
   * A person's own AGENTS.md (contracts/memory.md, "Local agents on a Mac"): the workspace's, their
   * teamspaces' and their own memories, hidden ones included (the folder is theirs alone), ranked
   * without a task, and where the memory files are. Projects' aren't inline: they are on disk.
   */
  async forPerson(scope: PersonMemoryScope): Promise<LoadedMemories | null> {
    const { workspaceId, userId } = scope;
    if (!(await this.settings.enabled(workspaceId))) return null;
    const access = await this.shareRoots.accessOf(workspaceId, userId);
    const readable = await this.index.files({ workspaceId, userId, access });
    const names = await this.names(workspaceId, readable);
    const teamOrder = new Map(scope.teams.map((team, i) => [team.id, i]));
    const places: Place[] = [];
    for (const file of readable) {
      if (file.scope === 'workspace') places.push({ file, heading: names.workspace, order: [2, 0, ''] });
      else if (file.scope === 'team' && file.team_id && teamOrder.has(file.team_id)) places.push({ file, heading: names.teams.get(file.team_id) ?? 'Team folder', order: [0, teamOrder.get(file.team_id)!, ''] });
      else if (file.scope === 'personal' && file.user_id === userId) places.push({ file, heading: JUST_FOR_YOU, order: [3, 0, ''] });
    }
    const facts = await this.factsOf(places.map((place) => place.file.id), null, { hidden: true });
    return this.loaded(places, facts, MEMORY_FILES_LINE, await this.workspaceFile(workspaceId));
  }

  // --- shared ------------------------------------------------------------------------------------

  /** Current facts of the files, never a secret one, with their match against the words; hidden ones only when asked. */
  private async factsOf(fileIds: string[], tsquery: string | null, options: { hidden: boolean }): Promise<FactRow[]> {
    if (!fileIds.length) return [];
    return this.db.query(
      `SELECT m."memory_id", m."text", m."since"::text AS "since", cardinality(m."confirmed_by") > 0 AS "confirmed", m."file_id", f."scope", f."root_id", m."hidden",
              CASE WHEN $2::text IS NULL THEN 0 ELSE ts_rank_cd(m."tsv", to_tsquery('simple', $2::text)) END::float8 AS "match"
       FROM "memory_facts" m JOIN "memory_files" f ON f."id" = m."file_id"
       WHERE m."file_id" = ANY($1::uuid[]) AND m."section" = 'current' AND NOT m."secret" AND ($3::boolean OR NOT m."hidden")
         AND (m."until" IS NULL OR m."until" > current_date)`,
      [fileIds, tsquery, options.hidden],
    );
  }

  /** The groups in order and the facts picked within the budget. */
  private loaded(places: Place[], rows: FactRow[], where: string | null, file: string | null): LoadedMemories {
    const sorted = [...places].sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1] || a.order[2].localeCompare(b.order[2]));
    const groups: LoadGroup[] = sorted.map((place) => ({ fileKey: place.file.id, heading: place.heading, scope: place.file.scope }));
    const facts: LoadFact[] = rows.map((row) => ({ id: row.memory_id, text: row.text, since: row.since, confirmed: row.confirmed, fileKey: row.file_id, scope: row.scope, match: Number(row.match) || 0 }));
    return { groups, picked: pickWithinBudget(facts, new Date(), this.budgetChars), where, file };
  }

  /** The names the headings use: the workspace's, the teamspaces', the projects'. */
  private async names(workspaceId: string, files: MemoryFileRow[]): Promise<{ workspace: string; teams: Map<string, string>; projects: Map<string, string> }> {
    const projectIds = [...new Set(files.map((file) => file.project_id).filter((id): id is string => !!id))];
    const [workspace, teams, projects] = await Promise.all([
      this.db.query(`SELECT "name" FROM "workspaces" WHERE "id" = $1`, [workspaceId]) as Promise<Array<{ name: string }>>,
      this.db.query(`SELECT "id", "name" FROM "teams" WHERE "workspace_id" = $1`, [workspaceId]) as Promise<Array<{ id: string; name: string }>>,
      projectIds.length
        ? (this.db.query(`SELECT "id", "name" FROM "project_index" WHERE "id" = ANY($1::uuid[])`, [projectIds]) as Promise<Array<{ id: string; name: string }>>)
        : Promise.resolve([]),
    ]);
    return { workspace: workspace[0]?.name ?? 'The workspace', teams: new Map(teams.map((team) => [team.id, team.name])), projects: new Map(projects.map((project) => [project.id, project.name])) };
  }

  /**
   * The workspace's MEMORY.md for the generated read-only file, without any line that fails
   * "Never stored" (contracts/memory.md: such a line is never loaded or returned to an agent).
   */
  private async workspaceFile(workspaceId: string): Promise<string | null> {
    const current = await this.files.workspaceCurrent(workspaceId);
    if (!current.content.trim()) return null;
    const secrets = await this.index.secretsOf(workspaceId);
    const parsed = parseMemoryFile(current.content);
    const drop = new Set<number>();
    for (const fact of parsed.facts) {
      if (neverStore(fact.text, { secrets }) === null) continue;
      for (let line = fact.startLine; line < fact.endLine; line++) drop.add(line);
    }
    if (!drop.size) return current.content;
    return current.content
      .split('\n')
      .filter((_, i) => !drop.has(i))
      .join('\n');
  }
}
