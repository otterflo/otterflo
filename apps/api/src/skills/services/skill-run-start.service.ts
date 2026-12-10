import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AgentFileSections, type PersonSectionInput, type RunSectionInput } from '../../agent-files/services/agent-file-sections.service.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { RunContextParts } from '../../runs/services/run-context-parts.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { RunStorageService } from '../../runs/services/run-storage.service.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { ruleForTool } from '../../tool-rules/lib/tool-catalog.js';
import { MAP_ROOTS_REF, MAP_ROOTS_SEQ } from '../../workspace-map/lib/chat-scope.js';
import { type GivenName, givenNames, type RankedSkill, rankSkills, skillsSection } from '../lib/run-list.js';
import { materializedSkillFile, SKILL_FILE } from '../lib/skill-file.js';
import { SKILL_LIMITS, whereOf } from '../lib/skill-types.js';
import { type ReadSkill, SkillAccessService } from './skill-access.service.js';
import { SkillStorageService } from './skill-storage.service.js';
import { SkillsService } from './skills.service.js';
import { WorkspaceSkillsService } from './workspace-skills.service.js';

/** Agents that find skills in their own skills folder (contracts/skills.md, "Delivery"). */
export const NATIVE_HARNESSES: ReadonlySet<string> = new Set(['claude-code', 'opencode', 'codex']);

/** A skill a run gets, with the name it gives it, whether it is listed and copied, and what shadows it. */
export type RunSkillPick = ReadSkill & RankedSkill & GivenName & { where: string; listedHere: boolean; materialized: boolean };

/** What a run gets at its start. */
export interface RunSelection {
  skills: RunSkillPick[];
  /** The `## Skills` section of AGENTS.md and the guide, or null. */
  section: string | null;
}

const NOTHING: RunSelection = { skills: [], section: null };
const SELECTION_TTL_MS = 60_000;

/**
 * A copy for the runner (contracts/skills.md, "In a sandbox"): `{ id, name, title, scope, where,
 * rootId, folder, path, files: [{ path, size, content }] }`. `folder` and `path` are both its
 * folder's workspace path; `rootId` is null for the workspace's own skills.
 */
export interface ContextSkill {
  id: string;
  name: string;
  title: string;
  scope: string;
  where: string;
  rootId: string | null;
  folder: string;
  path: string;
  files: Array<{ path: string; size: number; content: string | null }>;
}

/**
 * What a run gets of skills at its start (contracts/skills.md, "Run start"): which skills reach
 * it ("Which skills a run gets"), ranked, the names it gives them, the list in AGENTS.md and the
 * built-in agent's guide (its own section of the generated files), the copies a coding agent finds
 * in its skills folder (the context's `skills`), `run_skills`, and the folders that count as used
 * from the start. Also the person's own: the list and the copies for their Mac.
 */
@Injectable()
export class SkillRunStartService implements OnModuleInit {
  private readonly logger = new Logger(SkillRunStartService.name);
  private readonly selections = new Map<string, { at: number; selection: Promise<RunSelection> }>();

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly reader: SkillAccessService,
    private readonly storage: SkillStorageService,
    private readonly workspaceSkills: WorkspaceSkillsService,
    private readonly skills: SkillsService,
    private readonly sections: AgentFileSections,
    private readonly contextParts: RunContextParts,
    private readonly runs: RunsService,
    private readonly runStorage: RunStorageService,
    private readonly tasks: TasksService,
    @InjectEnv() private readonly env: Env,
  ) {}

  onModuleInit(): void {
    this.sections.set('skills', {
      forRun: async (input) => (await this.forRunSection(input)).section,
      forPerson: (input) => this.forPerson(input),
    });
    this.contextParts.set('skills', (run) => this.contextSkills(run));
  }

  // --- which skills a run gets ---------------------------------------------------------------------

  /** A run's selection, worked out once and kept for a minute, so AGENTS.md, the guide and the copies agree. */
  private forRunSection(input: RunSectionInput): Promise<RunSelection> {
    const cached = this.selections.get(input.run.id);
    if (cached && cached.at > Date.now() - SELECTION_TTL_MS) return cached.selection;
    const selection = this.select(input).catch((error: unknown) => {
      this.selections.delete(input.run.id);
      throw error;
    });
    this.selections.set(input.run.id, { at: Date.now(), selection });
    for (const [id, entry] of this.selections) if (entry.at < Date.now() - SELECTION_TTL_MS) this.selections.delete(id);
    return selection;
  }

  /** The `skill` rule Off (it follows `read` when it has none, as the runner reads it): no skills at all in the run. */
  static skillsOff(rules: Record<string, ToolRuleValue>): boolean {
    const own = rules.skill ?? rules.read;
    return (own ?? ruleForTool('skill', rules, true)) === 'off';
  }

  private async select(input: RunSectionInput): Promise<RunSelection> {
    const { run } = input;
    if (!this.env.SKILLS_ENABLED || run.kind === 'fix' || SkillRunStartService.skillsOff(input.rules)) return NOTHING;
    // Personal skills: a private chat's run only (contracts/skills.md, "Decided" R2); never a task run's.
    const personal = run.kind === 'chat' && !input.shared;
    const teams = input.teams.map((team) => team.id);
    const rows = await this.reader.read(
      { workspaceId: run.workspaceId, userId: run.startedBy },
      { forAgents: true, teams, noPersonal: !personal, words: run.instruction },
    );
    const workspaceName = input.workspaceName;
    const ownProject = run.kind === 'task' && input.taskFolder ? await this.projectOfFolder(run.workspaceId, input.taskFolder) : null;
    const ranked = rankSkills(
      rows.map((row) => ({ ...row, where: whereOf(row, workspaceName), uses: row.uses30 })),
      ownProject,
    );
    const given = givenNames(ranked);
    const picks: RunSkillPick[] = ranked.map((skill, i) => ({ ...(rows.find((row) => row.id === skill.id)!), ...skill, ...given[i]!, where: skill.where, listedHere: false, materialized: false }));
    const native = NATIVE_HARNESSES.has(run.agent.harness);
    let copies = 0;
    for (const pick of picks) {
      if (pick.shadowedBy) continue;
      if (native && copies < this.env.SKILLS_MATERIALIZE_MAX) {
        pick.materialized = true;
        copies++;
      }
    }
    const listable = picks.filter((pick) => !pick.shadowedBy && pick.listed && pick.description);
    const settings = await this.skills.settingsOf(run.workspaceId);
    const save = settings.agentsSave && ruleForTool('save_skill', input.rules, false) !== 'off';
    const section = skillsSection({
      skills: listable.map((pick) => ({ given: pick.given, where: pick.where, description: pick.description, whenToUse: pick.whenToUse })),
      total: picks.filter((pick) => !pick.shadowedBy).length,
      native,
      materialized: native ? { count: copies, from: [...new Set(picks.filter((pick) => pick.materialized).map((pick) => (pick.scope === 'personal' ? 'your own' : pick.scope === 'project' ? (pick.teamName ?? pick.where) : pick.where)))] } : undefined,
      making: { save, offer: save && settings.offerToSave },
      listChars: this.env.SKILLS_LIST_TOKENS * 4,
    });
    // What the list names, for "Used skill" steps and the eval.
    const shown = new Set(native ? picks.filter((pick) => pick.materialized).map((pick) => pick.id) : this.listedIds(section, listable));
    for (const pick of picks) pick.listedHere = shown.has(pick.id) && !pick.shadowedBy;
    await this.record(run, picks);
    return { skills: picks, section };
  }

  /** The ids of the skills a rendered list names. */
  private listedIds(section: string | null, listable: RunSkillPick[]): string[] {
    if (!section) return [];
    return listable.filter((pick) => section.includes(`- ${pick.given} · `)).map((pick) => pick.id);
  }

  private async projectOfFolder(workspaceId: string, folder: { path: string; rootId: string }): Promise<string | null> {
    const rows: Array<{ id: string }> = await this.db.query(
      `SELECT "id" FROM "project_index" WHERE "workspace_id" = $1 AND "root_id" = $2 AND (lower("path") = lower($3::text) OR starts_with(lower($3::text), lower("path") || '/'))
       ORDER BY length("path") DESC LIMIT 1`,
      [workspaceId, folder.rootId, folder.path],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * `run_skills`, and for a chat run the folders of its listed and copied skills as used from its
   * start (contracts/skills.md, "Hidden parts at start"), in the run's seq-0 row beside its map's.
   * A personal skill only listed counts as nothing, as personal instructions do; using one is a
   * step placed in its person's Private.
   */
  private async record(run: Run, picks: RunSkillPick[]): Promise<void> {
    if (!picks.length) return;
    await this.db.query(
      `INSERT INTO "run_skills" ("run_id", "skill_id", "name", "path", "root_id", "listed", "materialized", "shadowed_by")
       SELECT $1, x."skill_id", x."name", x."path", x."root_id", x."listed", x."materialized", x."shadowed_by"
       FROM jsonb_to_recordset($2::jsonb) AS x("skill_id" uuid, "name" text, "path" text, "root_id" uuid, "listed" boolean, "materialized" boolean, "shadowed_by" uuid)
       ON CONFLICT ("run_id", "skill_id") DO UPDATE SET "name" = EXCLUDED."name", "path" = EXCLUDED."path", "root_id" = EXCLUDED."root_id",
         "listed" = EXCLUDED."listed", "materialized" = EXCLUDED."materialized", "shadowed_by" = EXCLUDED."shadowed_by"`,
      [
        run.id,
        JSON.stringify(
          picks.map((pick) => ({
            skill_id: pick.id,
            name: pick.given,
            path: pick.path,
            root_id: pick.rootId,
            listed: pick.listedHere,
            materialized: pick.materialized,
            shadowed_by: pick.shadowedBy,
          })),
        ),
      ],
    );
    if (run.kind !== 'chat') return;
    const roots = [...new Set(picks.filter((pick) => (pick.listedHere || pick.materialized) && pick.scope !== 'personal' && pick.rootId).map((pick) => pick.rootId!))];
    if (!roots.length) return;
    await this.db.query(
      `INSERT INTO "run_roots" ("run_id", "seq", "kind", "ref", "roots") VALUES ($1, ${MAP_ROOTS_SEQ}, 'step', '${MAP_ROOTS_REF}', $2::uuid[])
       ON CONFLICT ("run_id", "seq") DO UPDATE SET "roots" = ARRAY(SELECT DISTINCT u FROM unnest("run_roots"."roots" || EXCLUDED."roots") AS u)`,
      [run.id, roots],
    );
  }

  /** The run's skills as the MCP tools need them: what it recorded at its start, else worked out now. */
  async ofRun(run: Run): Promise<RunSkillPick[]> {
    const cached = this.selections.get(run.id);
    if (cached) return (await cached.selection.catch(() => NOTHING)).skills;
    return (await this.selectFor(run)).skills;
  }

  /** A run's selection from the run alone (a call that comes after the minute the start's is kept). */
  async selectFor(run: Run): Promise<RunSelection> {
    const rows: Array<{ name: string }> = await this.db.query(`SELECT "name" FROM "workspaces" WHERE "id" = $1`, [run.workspaceId]);
    const folder = run.kind === 'task' && run.taskId ? await this.tasks.folderOf(run.workspaceId, run.taskId) : null;
    const taskFolder = folder ? { path: folder.path, rootId: folder.rootId } : null;
    // As at the run's start: a run that plans first gets the rules it works by once its plan is approved (contracts/agent-runs.md, "Plan first").
    const [narrowing, rules] = await Promise.all([this.runStorage.narrowingFor(run, taskFolder ?? undefined), this.runs.rulesOnceApproved(run)]);
    const teams = await this.teamsOf(run, taskFolder, narrowing?.roots ?? null);
    return this.forRunSection({ run, workspaceName: rows[0]?.name ?? 'The workspace', personName: '', teams, shared: !!narrowing?.shared, taskFolder, rules });
  }

  /** The teams a run works in: a task run's own; a chat run's person's teams that its readers can all open, General first. */
  private async teamsOf(run: Run, taskFolder: { rootId: string } | null, only: string[] | null): Promise<Array<{ id: string; name: string }>> {
    if (run.kind === 'task') {
      if (!taskFolder) return [];
      const rows: Array<{ id: string; name: string }> = await this.db.query(`SELECT "id", "name" FROM "teams" WHERE "workspace_id" = $1 AND "root_id" = $2`, [run.workspaceId, taskFolder.rootId]);
      return rows;
    }
    const rows: Array<{ id: string; name: string; root_id: string }> = await this.db.query(
      `SELECT t."id", t."name", t."root_id" FROM "teams" t WHERE t."workspace_id" = $1
         AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" m WHERE m."team_id" = t."id" AND m."user_id" = $2))
       ORDER BY t."is_general" DESC, lower(t."name")`,
      [run.workspaceId, run.startedBy],
    );
    return rows.filter((row) => !only || only.includes(row.root_id)).map(({ id, name }) => ({ id, name }));
  }

  // --- the copies in a sandbox ---------------------------------------------------------------------

  /**
   * The context's `skills` (contracts/skills.md, "In a sandbox"): each copied skill with its files
   * inline, within 512 KiB a skill and 4 MiB a run; a larger file is left out and its SKILL.md
   * says where to read it. Empty for the built-in agent and with the `skill` rule Off.
   */
  async contextSkills(run: Run): Promise<ContextSkill[] | undefined> {
    if (!this.env.SKILLS_ENABLED || !NATIVE_HARNESSES.has(run.agent.harness) || run.kind === 'fix') return [];
    try {
      const selection = await this.selectFor(run);
      const out: ContextSkill[] = [];
      let runBytes = 0;
      for (const pick of selection.skills.filter((skill) => skill.materialized)) {
        const copy = await this.copyOf(run.workspaceId, pick, SKILL_LIMITS.inlinePerRun - runBytes);
        if (!copy) continue;
        runBytes += copy.files.reduce((sum, file) => sum + (file.content ? file.size : 0), 0);
        out.push(copy);
      }
      return out;
    } catch (error) {
      this.logger.warn(`Run ${run.id}: its skills couldn't be read, so it starts without copies: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }

  /** One skill's copy: its SKILL.md cut and named, and its files within the budget. */
  private async copyOf(workspaceId: string, pick: RunSkillPick, room: number): Promise<ContextSkill | null> {
    const budget = Math.min(SKILL_LIMITS.inlinePerSkill, room);
    const contents = new Map<string, Buffer>();
    if (pick.scope === 'workspace') {
      for (const file of await this.workspaceSkills.files(workspaceId, pick.id)) contents.set(file.path, file.content);
    } else {
      const place = pick.rootId ? await this.storage.placeOf(workspaceId, pick.rootId) : null;
      if (!place || !pick.skillNodeId) return null;
      const files = await this.storage.forRoot(workspaceId, place);
      contents.set(SKILL_FILE, (await files.readContent(pick.skillNodeId)).bytes);
      let used = contents.get(SKILL_FILE)!.length;
      for (const file of pick.files) {
        if (!file.nodeId || used + file.size > budget) continue;
        try {
          const read = await files.readContent(file.nodeId, undefined, { maxBytes: budget - used });
          contents.set(file.path, read.bytes);
          used += read.bytes.length;
        } catch {
          // Too big or gone now: left out, and SKILL.md says where it is.
        }
      }
    }
    const skillMd = contents.get(SKILL_FILE);
    if (!skillMd) return null;
    const left = pick.files.filter((file) => !contents.has(file.path)).map((file) => `${pick.path}/${file.path}`);
    const notes = [`A read-only copy of ${pick.path}/SKILL.md, made by Otterflo. Change the skill there, or with save_skill, never here.`];
    if (left.length) notes.push(`Not copied here (too large): ${left.join(', ')}. Read them with read_file at those workspace paths.`);
    const text = materializedSkillFile(new TextDecoder().decode(skillMd.subarray(0, 64 * 1024)), pick.given, notes);
    const files: ContextSkill['files'] = [{ path: SKILL_FILE, size: Buffer.byteLength(text), content: Buffer.from(text).toString('base64') }];
    let used = Buffer.byteLength(text);
    for (const file of pick.files) {
      const bytes = contents.get(file.path);
      if (!bytes || used + bytes.length > budget) {
        files.push({ path: file.path, size: file.size, content: null });
        continue;
      }
      used += bytes.length;
      files.push({ path: file.path, size: bytes.length, content: bytes.toString('base64') });
    }
    return { id: pick.id, name: pick.given, title: pick.title, scope: pick.scope, where: pick.where, rootId: pick.rootId, folder: pick.path, path: pick.path, files };
  }

  // --- the person's own (their Mac) ----------------------------------------------------------------

  /**
   * A person's AGENTS.md section and their Mac's copies (contracts/skills.md, "On a Mac"): the
   * workspace's, their teamspaces' with their projects', and their own, ranked without a task, at
   * most 60, each with its files by node id and version (the workspace's own inline).
   */
  async forPerson(input: PersonSectionInput): Promise<{ section: string | null; answer: Record<string, unknown> }> {
    if (!this.env.SKILLS_ENABLED) return { section: null, answer: { skills: [] } };
    const rows = await this.reader.read({ workspaceId: input.workspaceId, userId: input.userId }, { forAgents: true, teams: input.teams.map((team) => team.id) });
    const rules = await this.runs.rulesFor({ workspaceId: input.workspaceId, startedBy: input.userId, mode: 'auto' as Run['mode'] }).catch(() => ({}) as Record<string, ToolRuleValue>);
    if (SkillRunStartService.skillsOff(rules)) return { section: null, answer: { skills: [] } };
    const ranked = rankSkills(rows.map((row) => ({ ...row, where: whereOf(row, input.workspaceName), uses: row.uses30, match: 0 })));
    const given = givenNames(ranked);
    const picks = ranked.map((skill, i) => ({ row: rows.find((row) => row.id === skill.id)!, skill, given: given[i]! })).filter((pick) => !pick.given.shadowedBy);
    const settings = await this.skills.settingsOf(input.workspaceId);
    const save = settings.agentsSave && ruleForTool('save_skill', rules, false) !== 'off';
    const listable = picks.filter((pick) => pick.row.listed && pick.row.description);
    const section = skillsSection({
      skills: listable.map((pick) => ({ given: pick.given.given, where: pick.skill.where, description: pick.row.description, whenToUse: pick.row.whenToUse })),
      total: picks.length,
      native: false,
      making: { save, offer: false },
      listChars: this.env.SKILLS_LIST_TOKENS * 4,
    });
    const copies = [];
    for (const pick of picks.slice(0, this.env.SKILLS_MATERIALIZE_MAX)) {
      const copy = await this.macCopy(input.workspaceId, pick.row, pick.given.given, pick.skill.where).catch(() => null);
      if (copy) copies.push(copy);
    }
    return { section, answer: { skills: copies } };
  }

  private async macCopy(workspaceId: string, row: ReadSkill, name: string, where: string) {
    const notes = [`A read-only copy of ${row.path}/SKILL.md, made by Otterflo. Change the skill there, or with save_skill, never here.`];
    if (row.scope === 'workspace') {
      const files = await this.workspaceSkills.files(workspaceId, row.id);
      const skillMd = files.find((file) => file.path === SKILL_FILE);
      if (!skillMd) return null;
      return {
        id: row.id,
        name,
        title: row.title,
        scope: row.scope,
        where,
        path: row.path,
        workspace: true,
        skillMd: materializedSkillFile(new TextDecoder().decode(skillMd.content), name, notes),
        files: files.filter((file) => file.path !== SKILL_FILE).map((file) => ({ path: file.path, nodeId: null, version: file.version, size: file.content.length, content: file.content.toString('base64') })),
      };
    }
    const place = row.rootId ? await this.storage.placeOf(workspaceId, row.rootId) : null;
    if (!place || !row.skillNodeId) return null;
    const read = await (await this.storage.forRoot(workspaceId, place)).readContent(row.skillNodeId);
    return {
      id: row.id,
      name,
      title: row.title,
      scope: row.scope,
      where,
      path: row.path,
      workspace: false,
      skillMd: materializedSkillFile(new TextDecoder().decode(read.bytes.subarray(0, 64 * 1024)), name, notes),
      files: row.files.map((file) => ({ path: file.path, nodeId: file.nodeId, version: file.version, size: file.size })),
    };
  }
}
