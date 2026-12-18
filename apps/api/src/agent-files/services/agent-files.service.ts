import { createHash } from 'node:crypto';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { forbidden, invalid } from '../../common/lib/errors.js';
import { normalizeDevice } from '../../desktop/lib/desktop-sign-in.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { RunContextParts } from '../../runs/services/run-context-parts.js';
import { RunStorageService } from '../../runs/services/run-storage.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { renderMap } from '../../workspace-map/lib/render.js';
import { TOP } from '../../workspace-map/lib/view.js';
import { personIntro, WorkspaceMapService } from '../../workspace-map/services/workspace-map.service.js';
import { primaryRole, WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { type AgentFile, compileAgentFiles, compileGuide } from '../lib/compile.js';
import { type InstructionSet, NO_INSTRUCTIONS } from '../lib/instructions.js';
import { renderYourAccess } from '../lib/your-access.js';
import { AccessFactsService, type FactsPerson } from './access-facts.service.js';
import { AgentFileSections, type SectionName } from './agent-file-sections.service.js';
import { AgentFilesNotifier } from './agent-files-notifier.service.js';
import { InstructionLayers } from './instruction-layers.service.js';
import { MemoryLayers } from './memory-layers.service.js';
import { runShape } from '../../runs/lib/run-types.js';

export type AgentFilesTarget = 'folder' | 'drive';

/** `GET /v1/workspaces/:id/agent-files`. */
export interface AgentFilesAnswer {
  generation: number;
  builtAt: string;
  files: AgentFile[];
  /**
   * What other modules carry beside the files: skills' copies for the root's skills folders
   * (contracts/skills.md, "On a Mac"). Left out when its module can't say, so the app keeps what it has.
   */
  skills?: unknown[];
}

/** A run context's `agentFiles` (contracts/agents-anywhere.md, "In a run"). */
export interface RunAgentFiles {
  files: AgentFile[];
  generation: number;
}

/**
 * What a run's context gets from one pass: its generated files, which coding agents read, and
 * the built-in agent's `guide`, the same instruction sections without the sandbox's parts.
 */
export interface RunFilesAndGuide {
  agentFiles: RunAgentFiles | null;
  guide: string | null;
}

const NOTHING: RunFilesAndGuide = { agentFiles: null, guide: null };

/** The ETag of an answer: the person's generation, and a hash of the files, which the map changes too. */
export function etagOf(answer: Pick<AgentFilesAnswer, 'generation' | 'files' | 'skills'>): string {
  const hash = createHash('sha256');
  for (const file of answer.files) hash.update(file.path).update('\0').update(file.content).update('\0');
  // A skill's copy changes with any of its files' versions, which only the answer's `skills` says.
  if (answer.skills !== undefined) hash.update(JSON.stringify(answer.skills));
  return `"${answer.generation}-${hash.digest('hex').slice(0, 16)}"`;
}

/**
 * The generated files (contracts/agents-anywhere.md, "The generated files"): AGENTS.md with Your
 * access, the instruction layers and the map, CLAUDE.md, and .otterflo/MAP.md when needed, for a
 * person's folder or drive over REST and, by the same code, for a run's sandbox in its context.
 */
@Injectable()
export class AgentFilesService implements OnModuleInit {
  private readonly logger = new Logger(AgentFilesService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly facts: AccessFactsService,
    private readonly maps: WorkspaceMapService,
    private readonly layers: InstructionLayers,
    private readonly memories: MemoryLayers,
    private readonly notifier: AgentFilesNotifier,
    private readonly contextParts: RunContextParts,
    private readonly runs: RunsService,
    private readonly runStorage: RunStorageService,
    private readonly tasks: TasksService,
    private readonly sections: AgentFileSections,
  ) {}

  private sectionFailed(name: SectionName, error: unknown, whose: string): void {
    this.logger.warn(`${whose}: the ${name} section was left out: ${error instanceof Error ? error.message : String(error)}`);
  }

  onModuleInit(): void {
    this.contextParts.setGroup((run, options) => this.forRun(run, options));
  }

  /** A person's files: what they can open, as their session shows it (a desktop session, or a browser's preview). */
  async forPerson(actor: Actor, workspaceId: string, query: { target?: AgentFilesTarget; device?: string }): Promise<AgentFilesAnswer> {
    if (actor.apiKey || actor.run) throw forbidden('Your agent files are read signed in, from the Otterflo app or a browser: not with an API key.');
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    const device = query.device === undefined ? (actor.desktop?.device ?? null) : normalizeDevice(query.device);
    if (device === null && query.device !== undefined) throw invalid('A device name is 1 to 64 characters, with no control characters.');
    const person: FactsPerson = { workspaceId: workspace.id, workspaceName: workspace.name, userId: actor.userId, personName: displayName(actor), role };
    // Storage being down is a 503: the app keeps the files it has.
    const [gathered, view, generation] = await Promise.all([
      this.facts.ofPerson(person),
      this.maps.viewFor(workspace.id, actor.userId),
      this.notifier.generation(workspace.id, actor.userId),
    ]);
    const [instructions, memories] = await Promise.all([
      this.layers.for({ workspaceId: workspace.id, userId: actor.userId, teams: gathered.instructionTeams }),
      this.memories.forPerson({ workspaceId: workspace.id, userId: actor.userId, teams: gathered.instructionTeams }),
    ]);
    const extra = await this.sections.forPerson(
      { workspaceId: workspace.id, workspaceName: workspace.name, userId: actor.userId, personName: person.personName, teams: gathered.instructionTeams },
      (name, error) => this.sectionFailed(name, error, `Agent files of ${actor.userId}`),
    );
    const files = compileAgentFiles({
      workspaceName: workspace.name,
      for: { kind: 'device', personName: person.personName, device, target: query.target ?? 'folder' },
      access: renderYourAccess(gathered.facts),
      instructions,
      map: renderMap(view, TOP, { intro: [personIntro(workspace.name, person.personName, view.map.builtAt)] }),
      memories,
      sections: extra.sections,
    });
    return { generation, builtAt: new Date().toISOString(), files, ...extra.answer };
  }

  /**
   * A run's files, for its person and reach: a task run's is what everyone in its team can open, a
   * shared chat's what every reader can; and its guide, the same instruction layers for the
   * built-in agent, read at the run's start as the files are. Both null when its person left, or a
   * task run has no folder. It never fails the run.
   */
  async forRun(run: Run, options: { remote: boolean }): Promise<RunFilesAndGuide> {
    try {
      const rows: Array<{ name: string; email: string; role: string; workspace: string }> = await this.db.query(
        `SELECT u."name", u."email", m."role", w."name" AS "workspace"
         FROM "workspace_members" m JOIN "users" u ON u."id" = m."user_id" JOIN "workspaces" w ON w."id" = m."workspace_id"
         WHERE m."workspace_id" = $1 AND m."user_id" = $2`,
        [run.workspaceId, run.startedBy],
      );
      const row = rows[0];
      if (!row) return NOTHING;
      const person: FactsPerson = { workspaceId: run.workspaceId, workspaceName: row.workspace, userId: run.startedBy, personName: displayName(row), role: primaryRole(row.role) };
      const folder = run.kind === 'task' && run.taskId ? await this.tasks.folderOf(run.workspaceId, run.taskId) : null;
      if (run.kind === 'task' && !folder) return NOTHING;
      const taskFolder = folder ? { path: folder.path, rootId: folder.rootId } : null;
      // A chat's focus: its team's instructions and memories, and a project's own, as a task run there gets them (contracts/agent-runs.md, "A chat's focus").
      const focus = run.kind === 'chat' ? await this.runs.focusOf(run) : null;
      const [narrowing, rules, generation] = await Promise.all([
        this.runStorage.narrowingFor(run, taskFolder ?? undefined),
        // A run that plans first is told the rules it works by once its plan is approved: these files are written
        // once, at its start, and must not tell it later that what it may do then is off (contracts/agent-runs.md, "Plan first").
        this.runs.rulesOnceApproved(run),
        this.notifier.generation(run.workspaceId, run.startedBy),
      ]);
      const gathered = await this.facts.ofRun(person, { run, folder: taskFolder, focusRootId: focus?.rootId ?? null, narrowing, rules, remote: options.remote });
      const [instructions, map, memories] = await Promise.all([
        this.layers.for({ workspaceId: run.workspaceId, userId: run.startedBy, teams: gathered.instructionTeams }).catch((error: unknown): InstructionSet => {
          this.logger.warn(`Run ${run.id}: its instructions couldn't be read: ${error instanceof Error ? error.message : String(error)}`);
          return NO_INSTRUCTIONS;
        }),
        // The same map as the context's `workspaceMap`; null when it can't be built.
        this.maps.forRun({
          runId: run.id,
          workspaceId: run.workspaceId,
          workspaceName: row.workspace,
          userId: run.startedBy,
          personName: person.personName,
          kind: runShape(run.kind),
          chatId: run.chatId ?? null,
          folder: taskFolder,
          // The built-in agent works in its run's folder in a sandbox too (contracts/builtin-agent.md).
          coding: true,
        }),
        // What Otterflo remembers for this run (contracts/memory.md, "Which scopes a run reads").
        this.memories.forRun({
          workspaceId: run.workspaceId,
          userId: run.startedBy,
          run: { id: run.id, kind: run.kind, chatId: run.chatId ?? null, taskId: run.taskId ?? null, messageId: run.messageId ?? null, instruction: run.instruction },
          teams: gathered.instructionTeams,
          shared: !!narrowing?.shared,
          taskFolder,
          chatProject: focus?.projectIndexId ? { id: focus.projectIndexId } : null,
        }),
      ]);
      const sections = await this.sections.forRun(
        { run, workspaceName: row.workspace, personName: person.personName, teams: gathered.instructionTeams, shared: !!narrowing?.shared, taskFolder, rules },
        (name, error) => this.sectionFailed(name, error, `Run ${run.id}`),
      );
      // "Your access" is the built-in agent's too: its guide starts with it (compileGuide).
      const access = renderYourAccess(gathered.facts);
      const files = compileAgentFiles({
        workspaceName: row.workspace,
        for: { kind: 'run', personName: person.personName, agentName: run.agent.name, run: runShape(run.kind), folder: taskFolder?.path ?? null },
        access,
        instructions,
        map,
        memories,
        sections,
      });
      return { agentFiles: { files, generation }, guide: compileGuide(instructions, memories, sections, access) };
    } catch (error) {
      this.logger.warn(`Agent files for run ${run.id}: ${error instanceof Error ? error.message : String(error)}`);
      return NOTHING;
    }
  }
}
