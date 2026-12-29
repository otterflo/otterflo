import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { ApprovalCard } from '../../approvals/entities/approval.entity.js';
import type { Actor } from '../../auth/lib/actor.js';
import { linksFrom, type WorkspaceLinks, type WorkspaceLinksSource } from '../../common/lib/app-links.js';
import { AppError } from '../../common/lib/errors.js';
import type { CardText } from '../../mcp/lib/approval-text.js';
import { agentLabel } from '../../mcp/lib/local-session.js';
import type { CallRule } from '../../mcp/lib/tool-gate.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { type ActionNotice, routineNotice } from '../../runs/lib/action-notices.js';
import { modeRank } from '../../runs/lib/run-modes.js';
import { DEFAULT_RUN_MODE, MODE_NAMES, type RunMode } from '../../runs/lib/run-types.js';
import type { RoutineDto, CreateRoutineDto, UpdateRoutineDto } from '../dto/routines.dto.js';
import { type Raise, raiseCard, type RaiseKind, secondCard } from '../lib/routine-raises.js';
import {
  RoutineToolError,
  type RoutineToolset,
  type CreateRoutineInput,
  type TriggerToolInput,
  type UpdateRoutineInput,
} from '../lib/routine-tools.js';
import { byActor, type ChangedBy, type VersionField } from '../lib/routine-versions.js';
import type { TriggerInput } from '../lib/triggers.js';
import { RoutineFoldersService, type TeamFolder } from './routine-folders.service.js';
import { RoutinesService } from './routines.service.js';

/** The team a task run works in (src/mcp/lib/run-scope.ts). */
export interface ToolTeamScope {
  id: string;
  name: string;
}

/** For the agent, when the chat it was asked in became the routine's: so it can say where the runs answer. */
export const ANSWERS_HERE = 'Its runs answer in this chat from now on.';

export const NO_ROUTINES_FROM_ROUTINES = 'This run was started by a routine, so it can\'t create or change routines. Routines can\'t start routines.';

/**
 * A routine an agent makes or changes runs at most in its caller's own mode (contracts/routines.md,
 * "MCP tools"): a run's, a connected agent's, or the default for a key. The workspace's highest
 * mode holds too (RoutinesService). Without it, a run in Auto could make a routine in Full access.
 */
export function aboveCallerMode(routineMode: RunMode, callerMode: RunMode, made: boolean): string | null {
  if (modeRank(routineMode) <= modeRank(callerMode)) return null;
  return made
    ? `You work in ${MODE_NAMES[callerMode]}, so a routine you make can run in ${MODE_NAMES[callerMode]} at most. Pick that or a lower mode.`
    : `This routine runs in ${MODE_NAMES[routineMode]}, more than ${MODE_NAMES[callerMode]}, the mode you work in, so you can only pause it. Lower its mode to ${MODE_NAMES[callerMode]} or less to change it, or ask its owner.`;
}

/** What an agent sees of a routine, with its page in the app (`url`): never a webhook secret. */
export function routineForAgent(dto: RoutineDto, links: WorkspaceLinks | null) {
  return {
    id: dto.id,
    name: dto.name,
    description: dto.description,
    folder: dto.folder.path,
    owner: dto.owner.name,
    agent: dto.agent,
    mode: dto.mode,
    budget: dto.budget,
    instruction: dto.instruction,
    action: dto.action,
    triggers: dto.triggers,
    maxRunsPerDay: dto.limits.maxRunsPerDay,
    // Shown, never changed by agents in v1 (contracts/routines.md, "MCP tools").
    lanes: dto.lanes.map((lane) => ({ name: lane.name, folder: lane.folder?.path ?? null })),
    keeper: dto.keeper ? { name: dto.keeper.name, backup: dto.keeper.backup?.name ?? null, deadline: dto.keeper.deadline } : null,
    state: dto.state,
    pausedReason: dto.pausedReason,
    runsToday: dto.runsToday,
    nextRunAt: dto.nextRunAt,
    lastFiring: dto.lastFiring,
    canEdit: dto.canEdit,
    ...(links ? { url: links.routine(dto) } : {}),
  };
}

/** Triggers agents can't add (a person picks the account, or GitHub's events): only keep one, by its id. */
const BY_PEOPLE: Partial<Record<TriggerToolInput['kind'], string>> = { plugin: 'Plugin', github: 'GitHub' };

const toTrigger = (input: TriggerToolInput): TriggerInput => {
  const kind = BY_PEOPLE[input.kind];
  if (kind && !input.id) {
    throw new RoutineToolError(`${kind} triggers are chosen in the routine's editor, so agents can't add them. Keep one by passing just its id and kind.`);
  }
  return toTriggerInput(input);
};

const toTriggerInput = (input: TriggerToolInput): TriggerInput => ({
  ...(input.id ? { id: input.id } : {}),
  kind: input.kind,
  ...(input.cron !== undefined ? { cron: input.cron } : {}),
  ...(input.timeZone !== undefined ? { timeZone: input.timeZone } : {}),
  ...(input.on !== undefined ? { on: input.on } : {}),
  ...(input.path !== undefined ? { path: input.path } : {}),
  ...(input.status !== undefined ? { status: input.status } : {}),
});

/** The tools, and the gate's part for them. */
export interface RoutineCalls extends RoutineToolset {
  /**
   * A call that gives a routine more than people gave it asks a person, every time and whatever the
   * tool's rule allows, with a card that says what (contracts/routines.md, "A routine's own rules").
   * Null: the call follows the tool's rule.
   */
  rule(tool: string, args: Record<string, unknown>): Promise<CallRule | null>;
  /** Hears which routine a call made or changed, once that is saved: a run's chat shows it (contracts/agent-runs.md, "Events"). */
  onDone: ActionNotice | null;
}

/** What else a call changes, on a raise's card: a field that is raised is on it already. */
const ALSO: Partial<Record<VersionField, { word: string; unless?: RaiseKind[] }>> = {
  name: { word: 'name' },
  description: { word: 'description' },
  folder: { word: 'folder' },
  agent: { word: 'agent' },
  instruction: { word: 'instructions' },
  action: { word: 'action' },
  triggers: { word: 'triggers' },
  mode: { word: 'mode', unless: ['mode'] },
  budget: { word: 'budget', unless: ['cost', 'minutes'] },
  limits: { word: 'runs a day', unless: ['runs'] },
};

const alsoChanged = (fields: readonly VersionField[], raises: readonly Raise[]): string[] =>
  fields.flatMap((field) => {
    const also = ALSO[field];
    return also && !also.unless?.some((kind) => raises.some((raise) => raise.kind === kind)) ? [also.word] : [];
  });

/**
 * The MCP tools' work for one caller: an API key's owner, or a run's person. Routines can't
 * start routines: a run a routine started may list them, not create or change them. A
 * task run works in its task's team only.
 */
@Injectable()
export class RoutineToolsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly routines: RoutinesService,
    private readonly folders: RoutineFoldersService,
  ) {}

  for(
    actor: Actor,
    run: (() => Promise<Run>) | null,
    team: () => Promise<ToolTeamScope | null>,
    links?: WorkspaceLinksSource,
    /** Who calls for the person, as their changes are recorded; without it, the actor's own. */
    agent?: ChangedBy['agent'],
    /** The card a person allowed this very call on, by its arguments; null for a call nobody was asked about. */
    answeredFor?: (args: object) => { approvalId: string } | null,
  ): RoutineCalls {
    const workspaceId = actor.apiKey?.workspaceId ?? actor.activeWorkspaceId ?? '';
    const changedBy = async (): Promise<ChangedBy> => {
      const own = byActor(actor);
      return { ...own, agent: agent ?? own.agent, chatId: run ? ((await run()).chatId ?? null) : null };
    };
    const summary = async (dto: RoutineDto) => routineForAgent(dto, await linksFrom(links));
    const notFromRoutines = async () => {
      if (run && (await run()).routineId) throw new RoutineToolError(NO_ROUTINES_FROM_ROUTINES);
    };
    /** The caller's own mode: its run's, its connection's, or a key's default. */
    const callerMode = async (): Promise<RunMode> => (run ? ((await run()).mode ?? DEFAULT_RUN_MODE) : (actor.connection?.mode ?? DEFAULT_RUN_MODE));
    /** A team the agent named, kept to the run's team for a task run. */
    const teamNamed = async (given: string | undefined): Promise<TeamFolder | null> => {
      const scope = await team();
      const teams = await this.folders.teams(workspaceId);
      if (given === undefined) return scope ? (teams.get(scope.id) ?? null) : null;
      const wanted = given.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
      const found = [...teams.values()].find((t) => t.id === given.trim() || t.name.toLowerCase() === wanted || t.key.toLowerCase() === wanted);
      if (!found) throw new RoutineToolError(`There is no team folder called ${given}. Use list_files with path "/" to see them.`);
      if (scope && found.id !== scope.id) throw new RoutineToolError(`This run works in the ${scope.name} team only. Leave out team, or use ${scope.name}.`);
      return found;
    };
    const projectNamed = async (folder: TeamFolder, given: string): Promise<string> => {
      const rows: Array<{ id: string }> = await this.dataSource.query(
        `SELECT "id" FROM "project_index" WHERE "workspace_id" = $1 AND "root_id" = $2 AND lower("name") = lower($3) LIMIT 1`,
        [workspaceId, folder.rootId, given.trim()],
      );
      if (!rows[0]) throw new RoutineToolError(`There is no project called ${given} in ${folder.name}.`);
      return rows[0].id;
    };
    /** The routine, if this run may touch it: in the run's team for a task run. */
    const inScope = async (id: string) => {
      const dto = await this.routines.get(actor, id);
      const scope = await team();
      if (scope && dto.folder.teamId !== scope.id) throw new RoutineToolError(`No routine ${id} in ${scope.name}, the team this run works in.`);
      return dto;
    };

    /** What create_routine asks for, and the mode it gets when it names none, checked against who calls. */
    const newRoutine = async (input: CreateRoutineInput): Promise<{ body: CreateRoutineDto; defaultMode: RunMode }> => {
      await notFromRoutines();
      const folder = await teamNamed(input.team);
      if (!folder) throw new RoutineToolError('Name the team folder the routine lives in.');
      // With no mode named, the caller's own (the routines service lowers it to the workspace's highest).
      const mine = await callerMode();
      const refused = input.mode ? aboveCallerMode(input.mode, mine, true) : null;
      if (refused) throw new RoutineToolError(refused);
      const body: CreateRoutineDto = {
        name: input.name,
        ...(input.description !== undefined ? { description: input.description } : {}),
        folder: { teamId: folder.id, projectId: input.project ? await projectNamed(folder, input.project) : null },
        ...(input.agent || input.model ? { agent: { id: input.agent ?? '', ...(input.model ? { model: input.model } : {}) } } : {}),
        ...(input.mode ? { mode: input.mode } : {}),
        ...(input.budget ? { budget: input.budget } : {}),
        instruction: input.instruction,
        ...(input.action ? { action: input.action } : {}),
        triggers: input.triggers.map(toTrigger) as CreateRoutineDto['triggers'],
        ...(input.maxRunsPerDay ? { limits: { maxRunsPerDay: input.maxRunsPerDay } } : {}),
      };
      // An agent named only by its model keeps the default agent.
      if (body.agent && !body.agent.id) delete (body.agent as { id?: string }).id;
      return { body, defaultMode: mine };
    };
    /** The routine update_routine names, and the fields it changes, checked against who calls. */
    const changesTo = async (input: UpdateRoutineInput): Promise<{ current: RoutineDto; changes: UpdateRoutineDto }> => {
      await notFromRoutines();
      const current = await inScope(input.id);
      // Pausing is always fine; anything else keeps the routine at most in the caller's own mode.
      const onlyPauses = input.state === 'paused' && Object.entries(input).every(([key, value]) => key === 'id' || key === 'state' || value === undefined);
      if (!onlyPauses) {
        const refused = aboveCallerMode(input.mode ?? current.mode, await callerMode(), false);
        if (refused) throw new RoutineToolError(refused);
      }
      const changes: UpdateRoutineDto = {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.instruction !== undefined ? { instruction: input.instruction } : {}),
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
        ...(input.budget !== undefined ? { budget: input.budget } : {}),
        ...(input.action !== undefined ? { action: input.action } : {}),
        ...(input.triggers !== undefined ? { triggers: input.triggers.map(toTrigger) as UpdateRoutineDto['triggers'] } : {}),
        ...(input.maxRunsPerDay !== undefined ? { limits: { maxRunsPerDay: input.maxRunsPerDay } } : {}),
        ...(input.agent !== undefined || input.model !== undefined
          ? { agent: { id: input.agent ?? current.agent.id, ...(input.model ? { model: input.model } : {}) } }
          : {}),
      };
      if (input.team !== undefined || input.project !== undefined) {
        const folder = (await teamNamed(input.team ?? current.folder.teamId))!;
        const projectId = input.project === null ? null : input.project !== undefined ? await projectNamed(folder, input.project) : input.team === undefined ? current.folder.projectId : null;
        changes.folder = { teamId: folder.id, projectId };
      }
      return { current, changes };
    };
    /** What the person was asked about on the card that let this very call through: nothing when nobody was. */
    const askedAbout = async (input: object): Promise<ReadonlySet<RaiseKind>> => {
      const answered = answeredFor?.(input);
      if (!answered) return new Set();
      const rows: Array<{ raises: RaiseKind[] | null }> = await this.dataSource.query(
        `SELECT "card"->'raises' AS "raises" FROM "approvals" WHERE "id" = $1 AND "card"->>'kind' = 'routine'`,
        [answered.approvalId],
      );
      return new Set(rows[0]?.raises ?? []);
    };
    const label = agentLabel({ name: agent?.name ?? actor.connection?.agent.name ?? 'An agent', device: actor.connection?.device ?? null });
    const asks = (words: CardText, routineId: string | null, raises: readonly Raise[]): CallRule => ({
      alwaysAsk: true,
      card: { ...words, card: { kind: 'routine', routineId, raises: raises.map((raise) => raise.kind) } satisfies ApprovalCard },
    });

    const calls: RoutineCalls = {
      onDone: null,
      rule: async (tool, args) => {
        try {
          if (tool === 'update_routine') {
            const input = args as unknown as UpdateRoutineInput;
            // Most changes can't raise anything: nothing to look up.
            if (input.mode === undefined && input.budget === undefined && input.maxRunsPerDay === undefined && input.state !== 'active') return null;
            const { current, changes } = await changesTo(input);
            const { raises, fields } = await this.routines.raisesOf(actor, current.id, changes, input.state === 'active');
            return raises.length ? asks(raiseCard(label, current.name, raises, alsoChanged(fields, raises)), current.id, raises) : null;
          }
          if (tool === 'create_routine') {
            const { body, defaultMode } = await newRoutine(args as unknown as CreateRoutineInput);
            const { raises, namesakes } = await this.routines.raisesOverNamesakes(actor, workspaceId, body, { defaultMode, teamId: (await team())?.id ?? null });
            return raises.length ? asks(secondCard(label, body.name, raises, namesakes), null, raises) : null;
          }
        } catch (error) {
          // It can't go ahead as it is: the tool says why itself, and nobody is asked.
          if (!(error instanceof AppError || error instanceof RoutineToolError)) throw error;
        }
        return null;
      },
      list: async ({ team: given, project }) => {
        const folder = await teamNamed(given);
        const projectId = folder && project ? await projectNamed(folder, project) : undefined;
        const [list, found] = await Promise.all([
          this.routines.list(actor, workspaceId, { ...(folder ? { teamId: folder.id } : {}), ...(projectId ? { projectId } : {}) }),
          linksFrom(links),
        ]);
        return { routines: list.map((dto) => routineForAgent(dto, found)) };
      },
      create: async (input: CreateRoutineInput) => {
        const { body, defaultMode } = await newRoutine(input);
        const record = run ? await run() : null;
        const askedIn = record?.kind === 'chat' && record.chatId ? { chatId: record.chatId, runId: record.id } : null;
        const created = await this.routines.create(actor, workspaceId, body, { defaultMode, by: await changedBy(), askedIn, asked: await askedAbout(input), onlyTeam: (await team())?.id ?? null });
        calls.onDone?.(routineNotice(created.id, 'created'));
        const here = askedIn !== null && created.action.kind === 'chat' && created.action.chatId === askedIn.chatId;
        return { routine: await summary(created), ...(here ? { note: ANSWERS_HERE } : {}) };
      },
      update: async (input: UpdateRoutineInput) => {
        const { current, changes } = await changesTo(input);
        const by = await changedBy();
        const asked = await askedAbout(input);
        let changed = false;
        const saved = () => (changed = true);
        try {
          let dto = current;
          if (Object.keys(changes).length) dto = await this.routines.update(actor, input.id, changes, { by, asked, saved, resumes: input.state === 'active' });
          if (input.state === 'paused' && dto.state === 'active') dto = await this.routines.pause(actor, input.id, { by, saved });
          if (input.state === 'active' && dto.state === 'paused') dto = await this.routines.resume(actor, input.id, { by, asked, saved });
          return { routine: await summary(dto) };
        } finally {
          // Once for the call, and also when its fields were saved and the rest was refused.
          if (changed) calls.onDone?.(routineNotice(current.id, 'changed'));
        }
      },
    };
    return calls;
  }
}
