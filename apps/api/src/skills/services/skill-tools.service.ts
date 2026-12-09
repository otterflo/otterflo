import { Injectable } from '@nestjs/common';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { McpApprovalsService } from '../../mcp/services/mcp-approvals.service.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { DEFAULT_RUN_MODE } from '../../runs/lib/run-types.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { PluginUsesService } from '../../sharing/services/plugin-uses.service.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { givenNames, placeKey, rankSkills } from '../lib/run-list.js';
import { parseSkillFile } from '../lib/skill-file.js';
import { heldReason, type ScanFinding } from '../lib/skill-scan.js';
import type { ListSkillsInput, SaveSkillInput, SkillToolset } from '../lib/skill-tools.js';
import { type SkillMode, type SkillScope, whereOf } from '../lib/skill-types.js';
import { type ReadSkill, SkillAccessService } from './skill-access.service.js';
import { type RunSkillPick, SkillRunStartService } from './skill-run-start.service.js';
import { SkillStorageService } from './skill-storage.service.js';
import { type SkillPlace, SkillWriterService } from './skill-writer.service.js';
import { SkillsService } from './skills.service.js';

/** One MCP request's caller: a run's person with the run's agent, or a key's or a connection's owner. */
export interface SkillCaller {
  actor: Actor;
  agent: ActingAgent;
  run: (() => Promise<Run>) | null;
  /** The storage the caller's file tools use: a run's token (its reach and write scope), or the person's for their agent. */
  storage: () => Promise<StorageSession>;
  signal: AbortSignal;
  /** Settings › Skills: agents may make and improve skills. */
  saves: boolean;
}

/** A skill as list_skills and use_skill see it, with the name it goes by for this caller. */
type Known = ReadSkill & { given: string; where: string; shadowedBy: string | null; materialized?: boolean };

/** Tools whose step means the run read something strangers wrote (contracts/skills.md, "Guardrails" 2, R7). */
const OUTSIDE_TOOLS = ['webfetch', 'websearch', 'web_fetch', 'web_search', 'fetch', 'run_plugin_api', 'get_plugin_result'];

/** "Save what we did here as a skill for Fernway." (the chat menu's Save as a skill, whose place is the person's Share). */
const SAVE_ASKED = /^save what we did here as a skill(?:,? (?:just )?for (.+?))?\.?\s*$/i;

const MODE_ASK_DAYS = 14;

/**
 * list_skills, use_skill, save_skill and delete_skill for one caller (contracts/skills.md, "Using
 * a skill", "Making and improving skills", "Guardrails"). A run sees the skills it got at its
 * start; a key or a connection, everything its person may open. Changes follow the folder's
 * permissions through the caller's storage, the audience rule, the outside-world rule (R7) and
 * Ask first, and each says so with Undo (`skill_changes`).
 */
@Injectable()
export class SkillToolsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly reader: SkillAccessService,
    private readonly runStart: SkillRunStartService,
    private readonly writer: SkillWriterService,
    private readonly storage: SkillStorageService,
    private readonly skills: SkillsService,
    private readonly runs: RunsService,
    private readonly approvals: McpApprovalsService,
    private readonly pluginUses: PluginUsesService,
  ) {}

  for(caller: SkillCaller): SkillToolset {
    return {
      list: (input) => this.list(caller, input),
      use: (input) => this.use(caller, input),
      save: (input) => this.save(caller, input),
      remove: (input) => this.remove(caller, input),
      saves: caller.saves,
    };
  }

  private workspaceOf(caller: SkillCaller): string {
    return caller.actor.apiKey!.workspaceId;
  }

  private async slug(workspaceId: string): Promise<{ slug: string; name: string }> {
    const rows: Array<{ slug: string; name: string }> = await this.db.query(`SELECT "slug", "name" FROM "workspaces" WHERE "id" = $1`, [workspaceId]);
    return rows[0] ?? { slug: workspaceId, name: 'The workspace' };
  }

  /** What the caller may use: a run's skills (with their names in the run), or its person's. */
  private async known(caller: SkillCaller): Promise<Known[]> {
    if (caller.run) {
      const run = await caller.run();
      return (await this.runStart.ofRun(run)) as RunSkillPick[];
    }
    const workspaceId = this.workspaceOf(caller);
    const { name } = await this.slug(workspaceId);
    const rows = await this.reader.read({ workspaceId, userId: caller.actor.userId }, { forAgents: true });
    const ranked = rankSkills(rows.map((row) => ({ ...row, where: whereOf(row, name), uses: row.uses30 })));
    const given = givenNames(ranked);
    return ranked.map((skill, i) => ({ ...rows.find((row) => row.id === skill.id)!, given: given[i]!.given, shadowedBy: given[i]!.shadowedBy, where: skill.where }));
  }

  /** The skill a call names: its name here, `<place>/<name>` for a shadowed one, its title, or its id. */
  private find(known: Known[], given: string): Known | null {
    const wanted = given.trim();
    const lower = wanted.toLowerCase();
    const slash = lower.lastIndexOf('/');
    if (slash > 0) {
      const [place, name] = [lower.slice(0, slash), lower.slice(slash + 1)];
      const hit = known.find((skill) => skill.name === name && placeKey(skill) === place);
      if (hit) return hit;
    }
    return (
      known.find((skill) => !skill.shadowedBy && skill.given === lower) ??
      known.find((skill) => skill.id === wanted) ??
      known.find((skill) => !skill.shadowedBy && skill.title.toLowerCase() === lower) ??
      known.find((skill) => !skill.shadowedBy && skill.name === lower) ??
      null
    );
  }

  private nothing(given: string): ToolError {
    return new ToolError(`There's no skill called ${given.trim()} here. list_skills shows the ones you can use.`);
  }

  // --- list_skills and use_skill -------------------------------------------------------------------

  async list(caller: SkillCaller, input: ListSkillsInput): Promise<unknown> {
    const workspaceId = this.workspaceOf(caller);
    const { slug } = await this.slug(workspaceId);
    let known = await this.known(caller);
    if (input.scope) known = known.filter((skill) => skill.scope === input.scope);
    if (input.team) {
      const team = input.team.trim().toLowerCase();
      known = known.filter((skill) => skill.teamName?.toLowerCase() === team);
    }
    if (input.query?.trim()) {
      // Ranked by the query's words as search ranks them, the run's own order breaking ties.
      const matched = await this.reader.read({ workspaceId, userId: caller.actor.userId }, { forAgents: true, ids: known.map((skill) => skill.id), words: input.query });
      const score = new Map(matched.map((row) => [row.id, row.match]));
      const words = input.query.toLowerCase().split(/\s+/).filter((word) => word.length > 2);
      known = known
        .map((skill) => ({ skill, score: (score.get(skill.id) ?? 0) + (words.some((word) => `${skill.title} ${skill.description ?? ''}`.toLowerCase().includes(word)) ? 0.001 : 0) }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((entry) => entry.skill);
    }
    const limit = input.limit ?? 20;
    const shown = known.slice(0, limit);
    const shadowing = new Map(known.map((skill) => [skill.id, skill]));
    return {
      skills: shown.map((skill) => ({
        name: skill.shadowedBy ? `${placeKey(skill)}/${skill.name}` : skill.given,
        title: skill.title,
        scope: skill.scope,
        where: skill.where,
        description: skill.description,
        files: skill.files.map((file) => `${skill.path}/${file.path}`),
        usedTimes: skill.usedTimes,
        lastUsedAt: skill.lastUsedAt ? new Date(skill.lastUsedAt).toISOString() : null,
        url: this.skills.url(slug, skill),
        ...(skill.shadowedBy ? { note: `${shadowing.get(skill.shadowedBy)?.where ?? 'A nearer'}'s ${shadowing.get(skill.shadowedBy)?.title ?? 'skill'} is used here instead.` } : {}),
      })),
      note:
        known.length > shown.length
          ? `${known.length - shown.length} more: narrow with query, scope or team.`
          : shown.length
            ? 'Load one with use_skill before you start the job it is for.'
            : 'No skills match. Carry on without one.',
    };
  }

  async use(caller: SkillCaller, input: { skill: string }): Promise<unknown> {
    const workspaceId = this.workspaceOf(caller);
    const skill = this.find(await this.known(caller), input.skill);
    if (!skill) throw this.nothing(input.skill);
    let text: string;
    try {
      text = (await this.writer.skillText(workspaceId, skill)).text;
    } catch {
      throw new ToolError(`The ${skill.title} skill can't be read right now. Try again.`);
    }
    const parsed = parseSkillFile(text.slice(0, 64 * 1024), skill.title);
    // A local session's use has no step of its own: it is counted here (a run's, from its step).
    if (!caller.run) {
      await this.db.query(`INSERT INTO "skill_uses" ("workspace_id", "skill_id", "run_id", "user_id", "agent", "via") VALUES ($1, $2, NULL, $3, $4, 'mcp')`, [
        workspaceId,
        skill.id,
        caller.actor.userId,
        JSON.stringify({ id: caller.agent.id, name: caller.agent.name }),
      ]);
    }
    return {
      name: skill.given,
      title: skill.title,
      where: skill.where,
      path: skill.path,
      instructions: parsed.instructions,
      files: skill.files.map((file) => ({ path: `${skill.path}/${file.path}`, size: file.size })),
      note: `Follow these instructions for this job. Read its files with read_file when the instructions need them. Say in your answer that you used the ${skill.title} skill.`,
    };
  }

  // --- save_skill ----------------------------------------------------------------------------------

  /** A team (by name, key or id) the caller can name, and a project in it (by name or id). */
  private async placeFrom(caller: SkillCaller, input: SaveSkillInput, run: Run | null): Promise<SkillPlace & { rootId: string | null; label: string }> {
    const workspaceId = this.workspaceOf(caller);
    const scope: SkillScope = input.scope ?? (input.project ? 'project' : input.team ? 'team' : 'personal');
    if (scope === 'personal') return { scope, userId: caller.actor.userId, rootId: await this.storage.personRoot(workspaceId, caller.actor.userId), label: 'your Private' };
    if (scope === 'workspace') return { scope, rootId: null, label: 'the workspace' };
    let teams: Array<{ id: string; name: string; key: string; root_id: string }> = await this.db.query(`SELECT "id", "name", "key", "root_id" FROM "teams" WHERE "workspace_id" = $1`, [workspaceId]);
    // A task run's own team only (its token writes nowhere else).
    if (run?.kind === 'task') {
      const picks = await this.runStart.ofRun(run);
      const own = picks.find((pick) => pick.teamId)?.teamId;
      const folder = run.taskId ? await this.taskRoot(run) : null;
      teams = teams.filter((team) => team.root_id === folder || team.id === own);
    }
    const wanted = input.team?.trim().toLowerCase();
    let team = wanted ? teams.find((row) => row.name.toLowerCase() === wanted || row.key.toLowerCase() === wanted || row.id === input.team) : teams.length === 1 ? teams[0] : undefined;
    let projectId: string | null = null;
    let projectName: string | null = null;
    if (scope === 'project' || input.project) {
      if (!input.project) throw new ToolError('Name the project: project: "Holiday drop".');
      const projects: Array<{ id: string; name: string; root_id: string }> = await this.db.query(
        `SELECT "id", "name", "root_id" FROM "project_index" WHERE "workspace_id" = $1 AND (lower("name") = lower($2) OR "id"::text = $2) ${team ? 'AND "root_id" = $3' : ''}`,
        team ? [workspaceId, input.project.trim(), team.root_id] : [workspaceId, input.project.trim()],
      );
      const project = projects.find((row) => teams.some((t) => t.root_id === row.root_id));
      if (!project) throw new ToolError(`${input.project} isn't a project ${run ? 'this run' : 'you'} can reach.`);
      team = teams.find((row) => row.root_id === project.root_id);
      projectId = project.id;
      projectName = project.name;
    }
    if (!team) throw new ToolError(input.team ? `${input.team} isn't a teamspace ${run ? 'this run' : 'you'} can reach.` : 'Name the teamspace: team: "Fernway".');
    return { scope: projectId ? 'project' : 'team', teamId: team.id, projectId, rootId: team.root_id, label: projectName ? `${team.name} · ${projectName}` : team.name };
  }

  private async taskRoot(run: Run): Promise<string | null> {
    const rows: Array<{ root_id: string }> = await this.db.query(`SELECT "root_id" FROM "task_index" WHERE "workspace_id" = $1 AND "task_id" = $2 AND "owns_id" LIMIT 1`, [run.workspaceId, run.taskId]);
    return rows[0]?.root_id ?? null;
  }

  /** The mode of agents' changes to a place's skills: a teamspace's (its projects follow it) or the workspace's. */
  private async modeOf(workspaceId: string, place: SkillPlace): Promise<SkillMode> {
    const settings = await this.skills.settingsOf(workspaceId);
    if (place.scope === 'workspace') return settings.workspaceMode;
    if (place.scope === 'personal') return 'auto';
    return settings.teams.find((team) => team.teamId === place.teamId)?.mode ?? 'auto';
  }

  /** Who can open a place: everyone for the workspace's and General, else the teamspace's members and the owners and admins. */
  private async audienceOf(workspaceId: string, place: SkillPlace): Promise<Set<string> | 'everyone'> {
    if (place.scope === 'workspace') return 'everyone';
    const rows: Array<{ is_general: boolean }> = await this.db.query(`SELECT "is_general" FROM "teams" WHERE "id" = $1`, [place.teamId]);
    if (rows[0]?.is_general) return 'everyone';
    const people: Array<{ user_id: string }> = await this.db.query(
      `SELECT m."user_id" FROM "workspace_members" m WHERE m."workspace_id" = $1
         AND (m."role" LIKE '%owner%' OR m."role" LIKE '%admin%' OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = $2 AND tm."user_id" = m."user_id"))`,
      [workspaceId, place.teamId],
    );
    return new Set(people.map((row) => row.user_id));
  }

  /**
   * The audience rule (contracts/skills.md, "Guardrails" 1; contracts/memory.md, "The audience
   * rule"): a skill a run makes or changes may go to a place only when everyone who can open it
   * could already read what the run drew on. A private chat's, or one shared with only some of
   * them, is saved in the person's Private instead, with Share; after someone's own plugin
   * account, their Private or a folder some of them can't open, it is theirs alone (hidden).
   */
  private async audience(run: Run, place: SkillPlace & { rootId: string | null; label: string }): Promise<{ ok: true } | { ok: false; hidden: boolean }> {
    if (place.scope === 'personal') return { ok: true };
    const audience = await this.audienceOf(run.workspaceId, place);
    // What the run used before (its steps' places; not what was loaded at its start).
    const used: Array<{ roots: string[]; plugins: string[] | null }> = await this.db.query(`SELECT "roots", "plugins" FROM "run_roots" WHERE "run_id" = $1 AND "seq" > 0`, [run.id]);
    const roots = [...new Set(used.flatMap((row) => row.roots ?? []))];
    const accounts = [...new Set(used.flatMap((row) => row.plugins ?? []))];
    if (accounts.length && (await this.pluginUses.ownAmong(run.workspaceId, accounts)).length) return { ok: false, hidden: true };
    if (roots.length) {
      const teams: Array<{ root_id: string; is_general: boolean; id: string }> = await this.db.query(`SELECT "root_id", "is_general", "id" FROM "teams" WHERE "workspace_id" = $1 AND "root_id" = ANY($2::uuid[])`, [run.workspaceId, roots]);
      // A root no team owns: a person's Private or a chat's files.
      if (teams.length < roots.length) return { ok: false, hidden: true };
      for (const team of teams) {
        if (team.is_general || team.root_id === place.rootId) continue;
        const reach = await this.audienceOf(run.workspaceId, { scope: 'team', teamId: team.id });
        if (reach === 'everyone') continue;
        if (audience === 'everyone' || [...audience].some((person) => !reach.has(person))) return { ok: false, hidden: true };
      }
    }
    if (run.kind === 'task') {
      // A task run's work is seen by its team: its teamspace and projects, not the workspace's or another's.
      const root = await this.taskRoot(run);
      return place.rootId && place.rootId === root ? { ok: true } : { ok: false, hidden: false };
    }
    if (!run.chatId) return { ok: false, hidden: false };
    const readers: Array<{ user_id: string }> = await this.db.query(
      `SELECT c."created_by" AS "user_id" FROM "chats" c WHERE c."id" = $1 UNION SELECT m."user_id" FROM "chat_members" m WHERE m."chat_id" = $1`,
      [run.chatId],
    );
    const readerSet = new Set(readers.map((row) => row.user_id));
    if (audience !== 'everyone' && [...audience].every((person) => readerSet.has(person))) return { ok: true };
    if (audience === 'everyone') {
      const members: Array<{ count: number }> = await this.db.query(`SELECT count(*)::int AS "count" FROM "workspace_members" WHERE "workspace_id" = $1 AND NOT ("user_id" = ANY($2::uuid[]))`, [run.workspaceId, [...readerSet]]);
      if ((members[0]?.count ?? 1) === 0) return { ok: true };
    }
    // The person picked this place themselves (Save as a skill in the chat's menu): that is their Share.
    const asked = SAVE_ASKED.exec(run.instruction.trim());
    if (asked) {
      const named = (asked[1] ?? '').toLowerCase();
      if (named && (named.includes(place.label.toLowerCase().split(' · ')[0]!) || (place.scope === 'workspace' && named.includes('everyone')))) return { ok: true };
    }
    return { ok: false, hidden: false };
  }

  /** Whether the run read the outside world before this call: a web page, mail or messages through a plugin, a held or imported skill. */
  private async readOutside(run: Run): Promise<string | null> {
    const rows: Array<{ tool: string }> = await this.db.query(
      `SELECT lower("data"->'tool'->>'name') AS "tool" FROM "run_events" WHERE "run_id" = $1 AND "type" = 'step.started' AND lower("data"->'tool'->>'name') = ANY($2::text[]) LIMIT 1`,
      [run.id, OUTSIDE_TOOLS],
    );
    if (rows[0]) return rows[0].tool.includes('plugin') ? 'reading an app account' : rows[0].tool.includes('search') ? 'searching the web' : 'reading a web page';
    const imported: unknown[] = await this.db.query(
      `SELECT 1 FROM "skill_uses" u JOIN "skill_sources" s ON s."skill_id" = u."skill_id"
       WHERE u."run_id" = $1 AND s."kind" = 'import' AND s."scan"->>'status' = 'warned' LIMIT 1`,
      [run.id],
    );
    return imported.length ? 'using an imported skill' : null;
  }

  async save(caller: SkillCaller, input: SaveSkillInput): Promise<CallToolResult> {
    if (!caller.saves) throw new ToolError("Agents can't make or change skills in this workspace (Settings › Skills).");
    const workspaceId = this.workspaceOf(caller);
    const run = caller.run ? await caller.run() : null;
    if (run?.kind === 'fix') throw new ToolError("A fix run doesn't change skills.");
    const by = { userId: caller.actor.userId, name: displayName(caller.actor), agent: { id: caller.agent.id, name: caller.agent.name } };
    const files = await caller.storage();
    const { slug } = await this.slug(workspaceId);

    // The skill it changes, or the place a new one goes.
    let existing: Known | null = null;
    let place: SkillPlace & { rootId: string | null; label: string };
    if (input.skill) {
      const found = this.find(await this.known(caller), input.skill);
      if (!found) throw this.nothing(input.skill);
      existing = found;
      place = { scope: found.scope, teamId: found.teamId, projectId: found.projectId, userId: found.userId, rootId: found.rootId, label: found.scope === 'workspace' ? 'the workspace' : found.scope === 'personal' ? 'your Private' : (found.teamName ?? 'its teamspace') };
      if (!input.instructions && !input.patch && !input.description && !input.files && !input.title) throw new ToolError('Send what changes: patch, instructions, description, title or files.');
    } else {
      if (!input.title || !input.description || input.instructions === undefined) throw new ToolError('A new skill needs title, description ("Use this when…") and instructions.');
      place = await this.placeFrom(caller, input, run);
    }
    if (run?.writeScope && place.scope !== 'personal') {
      const inside = existing ? existing.path : null;
      if (!inside || !(inside === run.writeScope.path || inside.startsWith(`${run.writeScope.path}/`))) throw new ToolError(`This run can only change files in ${run.writeScope.path}.`);
    }

    // The audience rule: a run's change may stay its person's own.
    let keptFor: { hidden: boolean; shareTo: SkillPlace } | null = null;
    if (run && place.scope !== 'personal') {
      const allowed = await this.audience(run, place);
      if (!allowed.ok) {
        if (existing) throw new ToolError(`This run can't change ${existing.where}'s ${existing.title} skill: people there can't read everything it drew on. Save your version as a new skill with scope personal.`);
        keptFor = { hidden: allowed.hidden, shareTo: { scope: place.scope, teamId: place.teamId ?? null, projectId: place.projectId ?? null } };
        place = { scope: 'personal', userId: caller.actor.userId, rootId: await this.storage.personRoot(workspaceId, caller.actor.userId), label: 'your Private' };
      }
    }

    // A member can't change the workspace's own: it becomes a suggestion for its owners and admins.
    const memberAsksForWorkspace = place.scope === 'workspace' && !(await this.reader.isAdmin({ workspaceId, userId: caller.actor.userId }));
    const mode = await this.modeOf(workspaceId, place);
    const before = existing ? (await this.writer.skillText(workspaceId, existing).catch(() => null))?.text ?? null : null;
    const after = existing && before !== null ? this.writer.edited(before, existing, input) : null;

    if (place.scope !== 'personal' && (mode === 'ask' || memberAsksForWorkspace)) {
      const change = await this.recordChange({
        workspaceId,
        skill: existing,
        kind: existing ? 'improved' : 'made',
        status: 'pending',
        place,
        title: existing?.title ?? input.title!,
        name: existing?.name ?? null,
        reason: input.reason,
        by,
        run,
        detail: { input: input as unknown as Record<string, unknown>, before, after: after ?? undefined },
        asks: 'ask_first',
      });
      return json({
        status: 'asks',
        approvalId: change,
        message: `${place.label} asks first for skills: a person who can edit it decides (Add or Not now). Carry on; don't wait for it.`,
      });
    }

    // R7: a run that read the outside world asks before it changes or makes a shared skill.
    if (run && place.scope !== 'personal') {
      const outside = await this.readOutside(run);
      if (outside) {
        const what = existing ? `change ${existing.where}'s ${existing.title} skill` : `make the ${input.title} skill for ${place.label}`;
        const held = await this.approvals.hold({
          run: { id: run.id, workspaceId: run.workspaceId, startedBy: run.startedBy, agentName: run.agent.name, harness: run.agent.harness },
          tool: 'save_skill',
          args: { ...input, ...(after ? { diff: { before, after } } : {}) } as unknown as Record<string, unknown>,
          signal: caller.signal,
          card: {
            title: `${run.agent.name} wants to ${what}`.slice(0, 120),
            details: `${run.agent.name} wants to ${what} after ${outside}. ${input.reason}`.slice(0, 500),
          },
        });
        if (held) return held;
      }
    }

    try {
      const author = { by, files: place.scope === 'personal' ? await this.storage.as(caller.actor, workspaceId, caller.agent) : files };
      const write = existing
        ? await this.writer.edit(workspaceId, existing, { title: input.title, description: input.description, instructions: input.instructions, patch: input.patch, files: input.files, baseVersion: input.baseVersion ?? null, reason: input.reason }, author)
        : await this.writer.create(workspaceId, place, { title: input.title!, description: input.description!, instructions: input.instructions!, files: input.files }, author, { kind: 'agent', runId: run?.id ?? null });
      await this.recordChange({
        workspaceId,
        skill: { id: write.skillId },
        kind: existing ? 'improved' : 'made',
        status: keptFor ? 'saved_for_person' : 'saved',
        place,
        title: write.title,
        name: write.name,
        reason: input.reason,
        by,
        run,
        previousVersion: write.previousVersion,
        version: write.version,
        shareTo: keptFor && !keptFor.hidden ? keptFor.shareTo : null,
        detail: { files: write.files },
        asks: null,
      });
      const saved = await this.reader.one({ workspaceId, userId: caller.actor.userId }, write.skillId);
      const held = saved?.state === 'held' ? heldReason({ status: 'held', findings: (await this.findings(write.skillId)) as ScanFinding[] }) : null;
      const skill = { name: saved?.name ?? write.name, title: write.title, path: saved?.path ?? null, url: saved ? this.skills.url(slug, saved) : null, state: saved?.state ?? 'on' };
      if (keptFor) {
        return json({
          status: 'saved_for_person',
          skill,
          version: write.version,
          message: keptFor.hidden
            ? `Saved in your person's Private: it drew on things only they may see, so it stays theirs.`
            : `Saved in your person's Private: not everyone who can open ${this.labelOf(keptFor.shareTo)} could read this chat. They can share it from the skill's line.`,
        });
      }
      return json({
        status: 'saved',
        skill,
        version: write.version,
        ...(held ? { message: `Saved, held for a look: ${held}. A person turns it on from its page.` } : {}),
      });
    } catch (error) {
      if (error instanceof AppError) throw new ToolError(error.message);
      throw error;
    }
  }

  private labelOf(place: SkillPlace): string {
    return place.scope === 'workspace' ? 'the workspace' : 'that teamspace';
  }

  private async findings(skillId: string): Promise<ScanFinding[]> {
    const rows: Array<{ findings: ScanFinding[] | null }> = await this.db.query(`SELECT "scan"->'findings' AS "findings" FROM "skill_sources" WHERE "skill_id" = $1`, [skillId]);
    return rows[0]?.findings ?? [];
  }

  /** One line of `skill_changes`: the chat line, Recently changed, or Ask first's card. Returns its id. */
  private async recordChange(input: {
    workspaceId: string;
    skill: { id: string } | null;
    kind: 'made' | 'improved' | 'deleted';
    status: 'saved' | 'saved_for_person' | 'pending';
    place: SkillPlace;
    title: string;
    name: string | null;
    reason: string | null;
    by: { userId: string | null; name: string; agent: { id: string; name: string } | null };
    run: Run | null;
    previousVersion?: number | null;
    version?: number | null;
    shareTo?: SkillPlace | null;
    detail?: Record<string, unknown> | null;
    asks: string | null;
  }): Promise<string> {
    const rows: Array<{ id: string }> = await this.db.query(
      `INSERT INTO "skill_changes" ("workspace_id", "skill_id", "kind", "status", "scope", "team_id", "project_id", "title", "name", "share_to", "previous_version", "version",
         "reason", "by", "run_id", "chat_id", "task_id", "detail", "asks", "expires_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20) RETURNING "id"`,
      [
        input.workspaceId,
        input.skill?.id ?? null,
        input.kind,
        input.status,
        input.place.scope,
        input.place.teamId ?? null,
        input.place.projectId ?? null,
        input.title,
        input.name,
        input.shareTo ? JSON.stringify({ scope: input.shareTo.scope, teamId: input.shareTo.teamId ?? null, projectId: input.shareTo.projectId ?? null }) : null,
        input.previousVersion ?? null,
        input.version ?? null,
        input.reason,
        JSON.stringify(input.by),
        input.run?.id ?? null,
        input.run?.chatId ?? null,
        input.run?.taskId ?? null,
        input.detail ? JSON.stringify(input.detail) : null,
        input.asks,
        input.status === 'pending' ? new Date(Date.now() + MODE_ASK_DAYS * 86_400_000) : null,
      ],
    );
    return rows[0]!.id;
  }

  // --- delete_skill --------------------------------------------------------------------------------

  async remove(caller: SkillCaller, input: { skill: string; reason: string }): Promise<unknown> {
    if (!caller.saves) throw new ToolError("Agents can't delete skills in this workspace (Settings › Skills).");
    const workspaceId = this.workspaceOf(caller);
    const run = caller.run ? await caller.run() : null;
    const skill = this.find(await this.known(caller), input.skill);
    if (!skill) throw this.nothing(input.skill);
    if (skill.scope === 'workspace' && !(await this.reader.isAdmin({ workspaceId, userId: caller.actor.userId }))) {
      throw new ToolError("Only owners and admins delete the workspace's own skills.");
    }
    if (run?.writeScope && !(skill.path === run.writeScope.path || skill.path.startsWith(`${run.writeScope.path}/`))) throw new ToolError(`This run can only change files in ${run.writeScope.path}.`);
    const by = { userId: caller.actor.userId, name: displayName(caller.actor), agent: { id: caller.agent.id, name: caller.agent.name } };
    try {
      const files = skill.scope === 'personal' ? await this.storage.as(caller.actor, workspaceId, caller.agent) : await caller.storage();
      await this.writer.remove(workspaceId, skill, { by, files });
    } catch (error) {
      if (error instanceof AppError) throw new ToolError(error.message);
      throw error;
    }
    await this.recordChange({
      workspaceId,
      skill: { id: skill.id },
      kind: 'deleted',
      status: 'saved',
      place: { scope: skill.scope, teamId: skill.teamId, projectId: skill.projectId },
      title: skill.title,
      name: skill.name,
      reason: input.reason,
      by,
      run,
      version: skill.version,
      asks: null,
    });
    return { status: 'deleted', note: `The ${skill.title} skill's folder is in Files' trash: a person can restore it there.` };
  }

  // --- Ask first: Add ------------------------------------------------------------------------------

  /** A person adds an Ask first card: the change is made as them, and its line says so. */
  async applyChange(actor: Actor, workspaceId: string, changeId: string): Promise<{ skillId: string }> {
    if (actor.apiKey || actor.run) throw new AppError('forbidden', 'Suggestions are decided signed in, in Otterflo.', 403);
    if (!isUuid(changeId)) throw new AppError('not_found', "That suggestion isn't waiting any more.", 404);
    const rows: Array<{ id: string; skill_id: string | null; kind: string; scope: SkillScope; team_id: string | null; project_id: string | null; title: string; reason: string | null; detail: { input?: SaveSkillInput } | null; by: { userId: string | null; name: string; agent: { id: string; name: string } | null } | null }> =
      await this.db.query(`SELECT * FROM "skill_changes" WHERE "id" = $1 AND "workspace_id" = $2 AND "status" = 'pending' AND ("expires_at" IS NULL OR "expires_at" > now())`, [changeId, workspaceId]);
    const row = rows[0];
    if (!row?.detail?.input) throw new AppError('not_found', "That suggestion isn't waiting any more.", 404);
    const reader = { workspaceId, userId: actor.userId };
    const allowed = row.scope === 'workspace' ? await this.reader.isAdmin(reader) : await this.canEditTeam(reader, row.team_id);
    if (!allowed) throw new AppError('forbidden', "You can't decide that suggestion.", 403);
    const input = row.detail.input;
    const author = await this.skills.author(actor, workspaceId);
    let write;
    if (row.skill_id) {
      const skill = await this.reader.one(reader, row.skill_id);
      if (!skill) throw new AppError('not_found', 'That skill is gone.', 404);
      write = await this.writer.edit(workspaceId, skill, { title: input.title, description: input.description, instructions: input.instructions, patch: input.patch, files: input.files, reason: input.reason }, author);
    } else {
      write = await this.writer.create(
        workspaceId,
        { scope: row.scope, teamId: row.team_id, projectId: row.project_id },
        { title: input.title!, description: input.description!, instructions: input.instructions!, files: input.files },
        author,
        { kind: 'agent' },
      );
    }
    await this.db.query(
      `UPDATE "skill_changes" SET "status" = 'added', "skill_id" = $2, "previous_version" = $3, "version" = $4, "decided_by" = $5, "decided_at" = now() WHERE "id" = $1`,
      [changeId, write.skillId, write.previousVersion, write.version, JSON.stringify({ userId: actor.userId, name: displayName(actor) })],
    );
    return { skillId: write.skillId };
  }

  private async canEditTeam(reader: { workspaceId: string; userId: string }, teamId: string | null): Promise<boolean> {
    if (!teamId) return false;
    const rows: Array<{ root_id: string }> = await this.db.query(`SELECT "root_id" FROM "teams" WHERE "id" = $1`, [teamId]);
    return !!rows[0] && this.reader.canEdit(reader, { scope: 'team', rootId: rows[0].root_id, userId: null });
  }

  /** The rules a key's or a connection's call follows (a run's come with the run). */
  async callerRules(caller: SkillCaller) {
    if (caller.run) return this.runs.rulesFor(await caller.run());
    return this.runs.rulesFor({ workspaceId: this.workspaceOf(caller), startedBy: caller.actor.userId, mode: caller.actor.connection?.mode ?? DEFAULT_RUN_MODE });
  }
}

const json = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });
