import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { chatUrl, fileUrl, taskUrl, workspaceUrl } from '../../common/lib/app-links.js';
import { AppError } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { ToolError } from '../../mcp/lib/paths.js';
import type { RunTeam } from '../../mcp/lib/run-scope.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { RunStorageService } from '../../runs/services/run-storage.service.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { answerQuery } from '../../search-answers/lib/answer-query.js';
import { bestPassage } from '../../search-answers/lib/passages.js';
import { hitPattern } from '../../search/lib/query.js';
import { readerScope, type RunReach, ScopeError } from '../../search/lib/scope.js';
import { runTitle } from '../../search/services/search-index.service.js';
import { SearchQueryService } from '../../search/services/search-query.service.js';
import type { RootAccess } from '../../sharing/lib/hidden-parts.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { folderKey } from '../../tasks/lib/task-paths.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import type { Evidence } from '../lib/audience.js';
import { isFactKind } from '../lib/memory-limits.js';
import type { MemoryScope, SourceRef } from '../lib/memory-scope.js';
import { type MemoryToolset, RECALL_DEFAULT_LIMIT, type RecallInput, type RememberInput } from '../lib/memory-tools.js';
import { NEVER_STORE_MESSAGES, neverStore } from '../lib/never-store.js';
import { MemoryAudienceService } from './memory-audience.service.js';
import { type MemoryFactRow, MemoryIndexService, type MemoryReader } from './memory-index.service.js';
import { MemorySettingsService } from './memory-settings.service.js';
import { type SaveResult, MemoryWriterService } from './memory-writer.service.js';
import { OwnAccountUsesService } from '../../sharing/services/own-account-uses.service.js';

/** One MCP request's caller: a key's or a connection's person, or a run's, with its agent. */
export interface MemoryCaller {
  actor: Actor;
  agent: ActingAgent;
  /** A run token's run. */
  run: (() => Promise<Run>) | null;
  /** A task run's team: its reach. */
  team: () => Promise<RunTeam | null>;
}

/** What a caller reaches (contracts/memory.md, "Which scopes a run reads"). */
interface Reach {
  workspaceId: string;
  slug: string;
  workspaceName: string;
  person: { userId: string; name: string };
  run: Run | null;
  kind: 'task' | 'chat' | 'local';
  /** What the person can open now. */
  access: RootAccess;
  /** The share roots the caller reaches: a task run's team folder, a shared chat's common ones; null for all of the person's. */
  roots: ReadonlySet<string> | null;
  /** Personal memories: only where only the person reads (a private chat, a local session). */
  personal: boolean;
  /** A task run's team and project. */
  task: { rootId: string; teamId: string; teamName: string; projectId: string | null; taskId: string } | null;
}

interface TeamRow {
  id: string;
  name: string;
  key: string;
  root_id: string;
  is_general: boolean;
}

/** A memory as the tools show it. */
interface ToolMemory {
  id: string;
  text: string;
  scope: MemoryScope;
  where: string;
  kind: string;
  since: string;
  until: string | null;
  confirmedBy: string[];
  source?: { title: string; url: string | null } | null;
  url: string;
}

const tooFar = (place: string, where: string) => new ToolError(`This run works in ${where}, so it can't remember things for ${place}.`, 'scope_outside');

/**
 * remember and recall for one caller (contracts/memory.md, "MCP tools"). remember names its scope,
 * which must be in the caller's reach; the save itself (Never stored, the audience rule, dedupe,
 * the tombstones, Learn about me, the mode, the note) is MemoryWriterService's. recall searches
 * memories through the index's reader function and history through search, as the person within
 * the caller's reach, and records what it returned for hidden parts (`recall.used`). No model call.
 */
@Injectable()
export class MemoryToolsService {
  private readonly logger = new Logger(MemoryToolsService.name);
  private readonly webUrl: string;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly index: MemoryIndexService,
    private readonly writer: MemoryWriterService,
    private readonly settings: MemorySettingsService,
    private readonly audience: MemoryAudienceService,
    private readonly shareRoots: ShareRootsService,
    private readonly runStorage: RunStorageService,
    private readonly streams: RunStreamsService,
    private readonly queries: SearchQueryService,
    private readonly tasks: TasksService,
    private readonly ownAccounts: OwnAccountUsesService,
    @InjectEnv() env: Env,
  ) {
    this.webUrl = env.WEB_URL;
  }

  /** Whether the tools are listed at all: memory on for this server and workspace. */
  async listed(workspaceId: string): Promise<boolean> {
    return this.settings.enabled(workspaceId).catch(() => false);
  }

  for(caller: MemoryCaller): MemoryToolset {
    return {
      remember: (input) => this.remember(caller, input),
      recall: (input) => this.recall(caller, input),
    };
  }

  // --- reach -----------------------------------------------------------------------------------

  private async reach(caller: MemoryCaller): Promise<Reach> {
    const workspaceId = caller.actor.apiKey!.workspaceId;
    const rows: Array<{ slug: string; name: string }> = await this.db.query(`SELECT "slug", "name" FROM "workspaces" WHERE "id" = $1`, [workspaceId]);
    if (!rows[0]) throw new ToolError('This workspace was not found.');
    const run = caller.run ? await caller.run() : null;
    const person = { userId: caller.actor.userId, name: displayName(caller.actor) };
    const access = await this.shareRoots.accessOf(workspaceId, person.userId);
    const base = { workspaceId, slug: rows[0].slug, workspaceName: rows[0].name, person, run, access };
    if (!run) return { ...base, kind: 'local', roots: null, personal: true, task: null };
    if (run.kind === 'task') {
      const team = await caller.team();
      if (!team || !run.taskId) throw new ToolError(`${run.taskId ?? 'This task'}'s file was not found, so this run has no place to remember things for.`);
      const folder = await this.tasks.folderOf(workspaceId, run.taskId);
      let projectId: string | null = null;
      if (folder?.kind === 'project') {
        const projects: Array<{ id: string }> = await this.db.query(`SELECT "id" FROM "project_index" WHERE "workspace_id" = $1 AND "root_id" = $2 AND "folder_key" = $3 LIMIT 1`, [
          workspaceId,
          team.rootId,
          folderKey(folder.path),
        ]);
        projectId = projects[0]?.id ?? null;
      }
      return { ...base, kind: 'task', roots: new Set([team.rootId]), personal: false, task: { rootId: team.rootId, teamId: team.id, teamName: team.name, projectId, taskId: run.taskId } };
    }
    // A chat run (a fix run reads nothing of memory): a shared chat's reach is what every reader can open.
    if (run.kind !== 'chat') throw new ToolError("A fix run doesn't remember or recall: it repairs one file.");
    const narrowing = await this.runStorage.narrowingFor(run);
    const shared = narrowing?.shared ?? false;
    return { ...base, kind: 'chat', roots: narrowing?.roots ? new Set(narrowing.roots) : null, personal: !shared, task: null };
  }

  /** Whether the caller reaches a share root: the person opens it, within the run's narrowing. */
  private reaches(reach: Reach, rootId: string): boolean {
    const opens = reach.access.all || reach.access.roots.has(rootId);
    return opens && (reach.roots === null || reach.roots.has(rootId));
  }

  private where(reach: Reach): string {
    if (reach.task) return reach.task.teamName;
    return reach.kind === 'chat' ? 'this chat' : 'this session';
  }

  private async teams(workspaceId: string): Promise<TeamRow[]> {
    return this.db.query(`SELECT "id", "name", "key", "root_id", "is_general" FROM "teams" WHERE "workspace_id" = $1 ORDER BY "is_general" DESC, lower("name"), "id"`, [workspaceId]);
  }

  /** A team by name, key or id, among the workspace's. */
  private named(teams: TeamRow[], given: string): TeamRow | null {
    const wanted = given.trim().replace(/^\/+|\/+$/g, '');
    return teams.find((team) => team.id === wanted || team.name.normalize('NFC').toLowerCase() === wanted.normalize('NFC').toLowerCase() || team.key.toLowerCase() === wanted.toLowerCase()) ?? null;
  }

  /** The scope remember names, checked against the caller's reach. */
  private async scopeOf(reach: Reach, input: RememberInput): Promise<{ scope: MemoryScope; teamId: string | null; projectId: string | null; name: string }> {
    if (input.scope === 'workspace') return { scope: 'workspace', teamId: null, projectId: null, name: reach.workspaceName };
    if (input.scope === 'personal') {
      if (!reach.personal) {
        throw new ToolError(
          reach.kind === 'task'
            ? `A task run's work is ${reach.task!.teamName}'s: remember it for ${reach.task!.teamName}, or not at all.`
            : 'Other people read this chat, so this run keeps nothing for your person alone. Remember it for a team folder they all open, or not at all.',
          'scope_outside',
        );
      }
      return { scope: 'personal', teamId: null, projectId: null, name: 'you' };
    }
    const teams = await this.teams(reach.workspaceId);
    let team: TeamRow | null = input.team ? this.named(teams, input.team) : null;
    if (input.team && !team) throw new ToolError(`No team folder "${input.team}" in this workspace. Use its name, such as ${teams[0]?.name ?? 'General'}.`);
    if (!team && reach.task) team = teams.find((candidate) => candidate.id === reach.task!.teamId) ?? null;
    if (input.scope === 'project') {
      const project = await this.projectOf(reach, team, input.project ?? null);
      if (!this.reaches(reach, project.rootId) || (reach.task && reach.task.projectId !== project.id)) throw tooFar(project.name, this.where(reach));
      const owner = teams.find((candidate) => candidate.root_id === project.rootId);
      if (!owner) throw new ToolError(`${project.name} isn't in a team folder.`);
      return { scope: 'project', teamId: owner.id, projectId: project.id, name: project.name };
    }
    if (!team) throw new ToolError('Name the team folder: team.');
    if (!this.reaches(reach, team.root_id)) throw tooFar(team.name, this.where(reach));
    return { scope: 'team', teamId: team.id, projectId: null, name: team.name };
  }

  /** A project by id, its folder's path or its name (within `team` when given); a task run's own when none is named. */
  private async projectOf(reach: Reach, team: TeamRow | null, given: string | null): Promise<{ id: string; name: string; rootId: string }> {
    if (!given) {
      if (reach.task?.projectId) {
        const rows: Array<{ id: string; name: string; root_id: string }> = await this.db.query(`SELECT "id", "name", "root_id" FROM "project_index" WHERE "id" = $1`, [reach.task.projectId]);
        if (rows[0]) return { id: rows[0].id, name: rows[0].name, rootId: rows[0].root_id };
      }
      throw new ToolError('Name the project: project (its name, id or folder path).');
    }
    const value = given.trim();
    const rows: Array<{ id: string; name: string; root_id: string }> = await this.db.query(
      `SELECT "id", "name", "root_id" FROM "project_index"
       WHERE "workspace_id" = $1 AND ($2::uuid IS NULL OR "root_id" = $2::uuid)
         AND (("id"::text = $3) OR "folder_key" = $4 OR lower("name") = lower($3))
       ORDER BY "path" LIMIT 3`,
      [reach.workspaceId, team?.root_id ?? null, value, folderKey(`/${value.replace(/^\/+|\/+$/g, '')}`)],
    );
    const found = rows.filter((row) => this.reaches(reach, row.root_id));
    if (!found.length) throw new ToolError(`No project "${given}" this run reaches.`);
    if (found.length > 1 && !found.some((row) => row.id === value)) throw new ToolError(`More than one project is called "${given}": name its team folder too, or use its folder's path.`);
    const row = found.find((candidate) => candidate.id === value) ?? found[0]!;
    return { id: row.id, name: row.name, rootId: row.root_id };
  }

  // --- evidence --------------------------------------------------------------------------------

  /**
   * What a save from this caller was learned from (contracts/memory.md, "The audience rule"): a
   * local session's or an API key's conversation is its person's alone; a run's, its chat's
   * readers or its task's folder, with everything the run used before the call.
   */
  private async evidence(reach: Reach): Promise<Evidence> {
    const run = reach.run;
    if (!run) return { said: { kind: 'person' }, roots: [], chats: [], personalOnly: false };
    const used: Array<{ roots: string[]; sources: string[]; plugins: string[]; chats: string[] | null }> = await this.db.query(
      `SELECT "roots", "sources", "plugins", "chats" FROM "run_roots" WHERE "run_id" = $1`,
      [run.id],
    );
    const roots = [...new Set(used.flatMap((row) => row.roots ?? []))];
    const accounts = [...new Set(used.flatMap((row) => row.plugins ?? []))];
    const calls: unknown[] = await this.db.query(`SELECT 1 FROM "run_source_calls" WHERE "run_id" = $1 LIMIT 1`, [run.id]).catch(() => []);
    // A data source look, or a file in the person's own Private: only they may see it.
    const looked = used.some((row) => (row.sources ?? []).length > 0) || calls.length > 0;
    const people: Array<{ root_id: string }> = roots.length ? await this.db.query(`SELECT "root_id" FROM "person_roots" WHERE "root_id" = ANY($1::uuid[])`, [roots]) : [];
    // Someone's own app account (Each person included): theirs alone. A workspace account a chat
    // run used: not every reader may use it, so it keeps a save personal.
    const owned: Array<{ owner_kind: string }> = accounts.length ? await this.db.query(`SELECT "owner_kind" FROM "plugin_accounts" WHERE "id" = ANY($1::uuid[])`, [accounts]).catch(() => []) : [];
    // Also from the plugin calls themselves, written as each is made, and the turns the run carries
    // on from (sharing/services/own-account-uses.service.ts): a save right after a call, before
    // its step is recorded, stays personal too.
    const ownAccount = owned.some((row) => row.owner_kind === 'person') || (await this.ownAccounts.ofRun(run.id)).length > 0;
    const personalOnly = looked || people.length > 0 || ownAccount;
    const restricted = run.kind === 'chat' && owned.length > 0;
    if (run.kind === 'task') {
      return { said: { kind: 'task', rootId: reach.task!.rootId }, roots, chats: [], personalOnly, restricted };
    }
    const chatIds = [...new Set(used.flatMap((row) => row.chats ?? []))];
    if (run.chatId) {
      const quoted: Array<{ chat: string }> = await this.db.query(
        `SELECT DISTINCT unnest("source_chats") AS "chat" FROM "chat_messages" WHERE "chat_id" = $1`,
        [run.chatId],
      );
      for (const row of quoted) if (!chatIds.includes(row.chat)) chatIds.push(row.chat);
    }
    const chats = await Promise.all(chatIds.map((chatId) => this.audience.chatReaders(chatId)));
    const readers = run.chatId ? await this.audience.chatReaders(run.chatId) : [reach.person.userId];
    return { said: { kind: 'chat', readers }, roots, chats, personalOnly, restricted };
  }

  // --- remember --------------------------------------------------------------------------------

  private async remember(caller: MemoryCaller, input: RememberInput): Promise<unknown> {
    const reach = await this.reach(caller);
    if (!(await this.settings.enabled(reach.workspaceId))) throw new ToolError('Memory is off in this workspace.');
    const text = input.text.replace(/\s+/g, ' ').trim();
    // Never stored: refused with its reason before anything else.
    const refused = neverStore(text, { secrets: await this.index.secretsOf(reach.workspaceId), categories: true });
    if (refused) throw new AppError('memory_refused', NEVER_STORE_MESSAGES[refused], 400, { reason: refused });
    const scope = await this.scopeOf(reach, input);
    if (input.replaces) await this.checkReplaces(reach, scope, input.replaces);
    const run = reach.run;
    const result = await this.writer.save(
      { text, kind: isFactKind(input.kind) ? input.kind : null, since: input.since ?? null, scope: scope.scope, teamId: scope.teamId, projectId: scope.projectId, replaces: input.replaces ?? null },
      {
        workspaceId: reach.workspaceId,
        person: reach.person,
        agent: caller.agent,
        from: 'remember',
        runId: run?.id ?? null,
        chatId: run?.kind === 'chat' ? (run.chatId ?? null) : null,
        taskId: run?.kind === 'task' ? (run.taskId ?? null) : null,
        source: run ? `run:${run.id}` : null,
        evidence: await this.evidence(reach),
        reason: input.reason ?? null,
      },
    );
    return this.answer(reach, scope.name, result);
  }

  /** `replaces` must be a current memory in that scope the caller can open. */
  private async checkReplaces(reach: Reach, scope: { scope: MemoryScope; teamId: string | null; projectId: string | null; name: string }, memoryId: string): Promise<void> {
    const fact = await this.index.fact(this.reader(reach), memoryId);
    const sameScope =
      fact &&
      fact.scope === scope.scope &&
      (scope.scope !== 'team' || fact.team_id === scope.teamId) &&
      (scope.scope !== 'project' || fact.project_id === scope.projectId) &&
      (scope.scope !== 'personal' || fact.user_id === reach.person.userId);
    if (!fact || !sameScope || fact.section !== 'current') {
      throw new ToolError(`${memoryId} isn't a current memory of ${scope.scope === 'personal' ? 'yours' : scope.name}. recall finds the ids.`);
    }
  }

  private async answer(reach: Reach, place: string, result: SaveResult): Promise<unknown> {
    switch (result.status) {
      case 'saved':
        return { status: 'saved', memory: await this.memoryById(reach, result.memoryId) };
      case 'known':
        return { status: 'known', memory: await this.memoryById(reach, result.memoryId) };
      case 'suggested':
        return { status: 'suggested', suggestionId: result.suggestionId, message: `${result.target.name} asks first: someone there adds it or not. Carry on.` };
      case 'saved_for_person': {
        const why = result.hidden
          ? 'it came from something only they can see'
          : reach.kind === 'local'
            ? 'this conversation is theirs alone'
            : reach.kind === 'chat' && reach.personal
              ? 'this chat is private'
              : `not everyone in ${result.wanted.name} could read where it was learned`;
        const share = result.hidden || !result.shareTo ? '' : ` ${firstName(reach.person.name)} can share it with ${result.wanted.name}.`;
        return { status: 'saved_for_person', memory: await this.memoryById(reach, result.memoryId), message: `Saved for ${reach.person.name} only: ${why}.${share}` };
      }
      case 'dropped':
        throw this.dropped(result.reason, place, reach);
    }
  }

  private dropped(reason: Extract<SaveResult, { status: 'dropped' }>['reason'], place: string, reach: Reach): Error {
    switch (reason) {
      case 'secret':
      case 'category':
        return new AppError('memory_refused', NEVER_STORE_MESSAGES[reason], 400, { reason });
      case 'too_long':
        return new AppError('memory_refused', 'Keep a memory to one sentence of at most 280 characters.', 400, { reason: 'too_long' });
      case 'full':
        return new AppError('memory_full', `${place === 'you' ? 'Your' : `${place}'s`} memory is full. Forget something first, or move old facts to Past.`, 409);
      case 'forgotten':
        return new ToolError(`Someone forgot that in ${place === 'you' ? 'your memory' : `${place}'s memory`}, so Otterflo won't remember it again. Carry on.`);
      case 'declined':
        return new ToolError(`Someone said Not now to that for ${place}, so Otterflo won't suggest it again. Carry on.`);
      case 'pending':
        return new ToolError(`That already waits for someone's Add in ${place}. Carry on.`);
      case 'learn_off':
        return new ToolError(`${reach.person.name} turned off Learn about me, so Otterflo keeps nothing about them unless they add it. Carry on.`);
      case 'off':
        return new ToolError('Memory is off in this workspace.');
    }
  }

  // --- recall ----------------------------------------------------------------------------------

  private reader(reach: Reach): MemoryReader {
    return { workspaceId: reach.workspaceId, userId: reach.person.userId, access: reach.access };
  }

  private async recall(caller: MemoryCaller, input: RecallInput): Promise<unknown> {
    const reach = await this.reach(caller);
    if (!(await this.settings.enabled(reach.workspaceId))) throw new ToolError('Memory is off in this workspace.');
    const query = answerQuery(input.query);
    if (!query) throw new ToolError('Recall with at least one word: letters or digits.');
    const kinds = new Set(input.in?.length ? input.in : ['memories', 'history']);
    const limit = input.limit ?? RECALL_DEFAULT_LIMIT;
    let team: TeamRow | null = null;
    if (input.team) {
      team = this.named(await this.teams(reach.workspaceId), input.team);
      if (!team) throw new ToolError(`No team folder "${input.team}" in this workspace.`);
      if (!this.reaches(reach, team.root_id)) throw tooFar(team.name, this.where(reach));
    }

    const memories = kinds.has('memories') ? await this.recallMemories(reach, input, query.tsquery, team, limit) : [];
    const history = kinds.has('history') ? await this.recallHistory(reach, input, query, team, limit) : [];

    // What it returned counts as used from here on (contracts/memory.md, "Hidden parts"): the share
    // roots of its memories and history, the chats its messages came from, and the person's own root
    // for a hidden memory. The call fails when that can't be recorded.
    if (reach.run && (reach.run.kind === 'chat' || reach.run.kind === 'task')) {
      const roots = new Set<string>([...memories.flatMap((m) => (m.root ? [m.root] : [])), ...history.flatMap((h) => (h.root ? [h.root] : []))]);
      const chats = [...new Set(history.flatMap((h) => (h.chatId ? [h.chatId] : [])))];
      if (roots.size || chats.length) {
        try {
          await this.streams.appendEvent(reach.run.id, 'recall.used', { roots: [...roots], chats });
        } catch (error) {
          this.logger.warn(`Run ${reach.run.id}: what its recall returned wasn't recorded: ${error instanceof Error ? error.message : String(error)}`);
          throw new ToolError('Otterflo could not record what recall found just now. Try again.');
        }
      }
    }
    return {
      memories: memories.map((m) => m.memory),
      history: history.map((h) => h.item),
      note: 'Link what you use with its url.',
    };
  }

  private async recallMemories(reach: Reach, input: RecallInput, tsquery: string, team: TeamRow | null, limit: number): Promise<Array<{ memory: ToolMemory; root: string | null }>> {
    const rows = await this.index.facts(this.reader(reach), {
      tsquery,
      section: input.past ? 'both' : 'current',
      forAgents: true,
      personal: reach.personal,
      scopes: input.scope ? [input.scope] : undefined,
      limit: 200,
    });
    const kept = rows.filter((row) => {
      if (row.scope === 'personal') return reach.personal && row.user_id === reach.person.userId;
      if (row.scope === 'workspace') return !team;
      if (!row.root_id || !this.reaches(reach, row.root_id)) return false;
      return !team || row.root_id === team.root_id;
    });
    const picked = kept.slice(0, limit);
    const places = await this.places(reach.workspaceId, picked);
    return Promise.all(
      picked.map(async (row) => ({
        memory: await this.toolMemory(reach, row, places),
        // A hidden memory hides what follows as the person's own files do; another personal one counts as nothing.
        root: row.scope === 'personal' ? (row.hidden ? row.root_id : null) : row.root_id,
      })),
    );
  }

  private async recallHistory(
    reach: Reach,
    input: RecallInput,
    query: NonNullable<ReturnType<typeof answerQuery>>,
    team: TeamRow | null,
    limit: number,
  ): Promise<Array<{ item: Record<string, unknown>; root: string | null; chatId: string | null }>> {
    if (input.scope && input.scope !== 'team' && input.scope !== 'project' && input.scope !== 'workspace') return [];
    // A shared chat's history is what every reader can open: its narrowing on top of the person's access.
    const access: RootAccess = reach.roots && reach.kind === 'chat' ? { all: false, roots: new Set([...reach.roots].filter((root) => this.reaches(reach, root))) } : reach.access;
    const run: RunReach | null = reach.task
      ? { kind: 'task', rootId: reach.task.rootId, teamName: reach.task.teamName }
      : reach.run
        ? { kind: 'chat', chatId: reach.run.chatId ?? null }
        : null;
    let scope;
    try {
      scope = readerScope({ userId: reach.person.userId, access, team: team ? { rootId: team.root_id, name: team.name } : null, run });
    } catch (error) {
      if (error instanceof ScopeError) throw new ToolError(error.message);
      throw error;
    }
    // A task run's summary is found as its task in search; recall shows runs as their own results,
    // so a task and its runs come back side by side, each list as search ranks it.
    const kinds = scope.documentKinds;
    const [others, runs] = await Promise.all([
      this.queries.withText(reach.workspaceId, { ...scope, documentKinds: kinds.filter((kind) => kind !== 'run') }, query, limit),
      kinds.includes('run') ? this.queries.withText(reach.workspaceId, { ...scope, documentKinds: ['run'] }, query, limit) : Promise.resolve([]),
    ]);
    const found = interleave(others, runs).slice(0, limit);
    const pattern = hitPattern(query);
    const runIds = found.flatMap((result) => (result.runId && isUuid(result.runId) ? [result.runId] : []));
    const agents: Array<{ id: string; agent: { name?: string } | null }> = runIds.length ? await this.db.query(`SELECT "id", "agent" FROM "runs" WHERE "id" = ANY($1::uuid[])`, [runIds]) : [];
    const agentOf = new Map(agents.map((row) => [row.id, row.agent?.name ?? null]));
    return found.map(({ hit, text, rootId, runId }) => {
      const title = runId && hit.taskId ? runTitle(agentOf.get(runId) ?? null, hit.taskId) : hit.kind === 'chat' ? (hit.title ?? 'New chat') : (hit.title ?? hit.path?.split('/').pop() ?? 'Untitled');
      const url =
        hit.kind === 'chat' && hit.chatId
          ? chatUrl(this.webUrl, reach.slug, { id: hit.chatId, title: hit.title })
          : hit.kind === 'task' && hit.taskId
            ? taskUrl(this.webUrl, reach.slug, { id: hit.taskId, title: hit.title })
            : hit.nodeId
              ? fileUrl(this.webUrl, reach.slug, { id: hit.nodeId, name: hit.title ?? '' })
              : null;
      const item: Record<string, unknown> = {
        kind: runId ? 'run' : hit.kind,
        title,
        ...(hit.path ? { path: hit.path } : {}),
        ...(hit.taskId ? { taskId: hit.taskId } : {}),
        passage: bestPassage(text || title, pattern),
        updatedAt: hit.updatedAt,
        url,
      };
      return { item, root: rootId, chatId: hit.kind === 'chat' ? hit.chatId : null };
    });
  }

  // --- views -----------------------------------------------------------------------------------

  /** Team and project names, for `where`. */
  private async places(workspaceId: string, rows: MemoryFactRow[]): Promise<{ teams: Map<string, string>; projects: Map<string, string> }> {
    const teamIds = [...new Set(rows.flatMap((row) => (row.team_id ? [row.team_id] : [])))];
    const projectIds = [...new Set(rows.flatMap((row) => (row.project_id ? [row.project_id] : [])))];
    const [teams, projects] = await Promise.all([
      teamIds.length ? (this.db.query(`SELECT "id", "name" FROM "teams" WHERE "id" = ANY($1::uuid[])`, [teamIds]) as Promise<Array<{ id: string; name: string }>>) : [],
      projectIds.length
        ? (this.db.query(`SELECT "id", "name" FROM "project_index" WHERE "workspace_id" = $1 AND "id" = ANY($2::uuid[])`, [workspaceId, projectIds]) as Promise<Array<{ id: string; name: string }>>)
        : [],
    ]);
    return { teams: new Map(teams.map((row) => [row.id, row.name])), projects: new Map(projects.map((row) => [row.id, row.name])) };
  }

  private async memoryById(reach: Reach, memoryId: string): Promise<ToolMemory | null> {
    const row = await this.index.fact(this.reader(reach), memoryId);
    if (!row || row.secret) return null;
    return this.toolMemory(reach, row, await this.places(reach.workspaceId, [row]));
  }

  private async toolMemory(reach: Reach, row: MemoryFactRow, places: { teams: Map<string, string>; projects: Map<string, string> }): Promise<ToolMemory> {
    const team = row.team_id ? (places.teams.get(row.team_id) ?? 'a team folder') : null;
    const where =
      row.scope === 'workspace'
        ? reach.workspaceName
        : row.scope === 'personal'
          ? 'Just for you'
          : row.scope === 'project'
            ? `${team} · ${row.project_id ? (places.projects.get(row.project_id) ?? 'a project') : 'a project'}`
            : team!;
    return {
      id: row.memory_id,
      text: row.text,
      scope: row.scope,
      where,
      kind: row.kind,
      since: row.since,
      until: row.until,
      confirmedBy: row.confirmed_by,
      source: await this.sourceFor(reach, row.source, row.hidden),
      url: workspaceUrl(this.webUrl, reach.slug, `/guide#memory-${row.memory_id}`),
    };
  }

  /** A memory's source as this caller's person may see it (contracts/memory.md, "Sources"); closed ones name nothing. */
  private async sourceFor(reach: Reach, source: SourceRef | null, hidden: boolean): Promise<{ title: string; url: string | null } | null> {
    if (!source) return null;
    if (hidden && source.type !== 'person') return { title: 'From something only you can see', url: null };
    const closed = { chat: 'From a chat', run: "From an agent's run", task: 'From a task', comment: 'From a comment', file: 'From a file', person: 'Added by a person' } as const;
    try {
      if (source.type === 'person') {
        // Only the workspace's members are named: a line typed with someone else's id names no one (security review 2026-12-08).
        const rows: Array<{ name: string | null; email: string }> = isUuid(source.id)
          ? await this.db.query(`SELECT u."name", u."email" FROM "users" u JOIN "workspace_members" m ON m."user_id" = u."id" AND m."workspace_id" = $2 WHERE u."id" = $1`, [source.id, reach.workspaceId])
          : [];
        return { title: `Added by ${rows[0]?.name?.trim() || rows[0]?.email || 'a former member'}`, url: null };
      }
      if (source.type === 'chat' && isUuid(source.id)) {
        const readers = await this.audience.chatReaders(source.id);
        if (!readers.includes(reach.person.userId)) return { title: closed.chat, url: null };
        const rows: Array<{ title: string | null }> = await this.db.query(`SELECT "title" FROM "chats" WHERE "id" = $1 AND "deleted_at" IS NULL`, [source.id]);
        if (!rows[0]) return { title: closed.chat, url: null };
        return { title: `From ${rows[0].title ?? 'a chat'}`, url: chatUrl(this.webUrl, reach.slug, { id: source.id, title: rows[0].title }) };
      }
      if (source.type === 'run' && isUuid(source.id)) {
        const rows: Array<{ task_id: string | null; chat_id: string | null; agent: { name?: string } | null }> = await this.db.query(
          `SELECT "task_id", "chat_id", "agent" FROM "runs" WHERE "id" = $1 AND "workspace_id" = $2`,
          [source.id, reach.workspaceId],
        );
        const run = rows[0];
        if (run?.task_id) {
          const folder = await this.tasks.folderOf(reach.workspaceId, run.task_id);
          if (folder && (reach.access.all || reach.access.roots.has(folder.rootId))) {
            return { title: `From ${runTitle(run.agent?.name ?? null, run.task_id)}`, url: taskUrl(this.webUrl, reach.slug, { id: run.task_id, title: null }) };
          }
        } else if (run?.chat_id && (await this.audience.chatReaders(run.chat_id)).includes(reach.person.userId)) {
          return { title: `From ${run.agent?.name ?? 'an agent'}'s run`, url: chatUrl(this.webUrl, reach.slug, { id: run.chat_id, title: null }) };
        }
        return { title: closed.run, url: null };
      }
      if (source.type === 'task') {
        const folder = await this.tasks.folderOf(reach.workspaceId, source.id);
        if (folder && (reach.access.all || reach.access.roots.has(folder.rootId))) return { title: `From ${source.id}`, url: taskUrl(this.webUrl, reach.slug, { id: source.id, title: null }) };
        return { title: closed.task, url: null };
      }
      return { title: closed[source.type], url: null };
    } catch {
      return { title: closed[source.type], url: null };
    }
  }
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** Two ranked lists as one: the first of each, then the second of each, and so on. */
function interleave<T>(a: readonly T[], b: readonly T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i]!);
    if (i < b.length) out.push(b[i]!);
  }
  return out;
}
