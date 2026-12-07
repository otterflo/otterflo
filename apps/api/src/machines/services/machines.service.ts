import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, MoreThan, Not, type Repository } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError, conflict, forbidden, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { ACTIVE_RUN_STATUSES, type RunPlanHelper } from '../../runs/lib/run-types.js';
import { type PlanLeadRun, planPassHolds } from '../../swarms/lib/plans.js';
import { AGENTS_AVAILABLE_KEY, RUN_CONTROL_STREAM, RUN_EVENTS_STREAM } from '../../runs/lib/run-events.js';
import { SessionsService } from '../../sessions/services/sessions.service.js';
import { OperatorListsService } from '../../workspaces/services/operator-lists.service.js';
import { SuspensionGate } from '../../workspaces/services/suspension-gate.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { MachineDto } from '../dto/machines.dto.js';
import { Machine } from '../entities/machine.entity.js';
import {
  changesOf,
  CLAUDE_CODE_TURNED_OFF,
  CLAUDE_CODE_UNAVAILABLE,
  ENDED_RUN,
  expiresAt,
  MACHINE_MODEL,
  MACHINES_ARE_STARTED_BY_PEOPLE,
  MACHINE_SIGNED_OUT,
  NO_MACHINE,
  onlyClaudeCode,
  ROUTINES_NEVER_ON_A_PLAN,
  MACHINE_CONTROL_STREAM,
  MACHINE_GONE,
  type MachineControl,
  type MachineEndReason,
  type MachineOffReason,
  type MachineReport,
  type MachineSignIn,
  MACHINES_OFF,
  MACHINES_REPORT,
  maySignIn,
  offNotice,
  offStep,
  ONLY_YOU,
  RUNS_GOING,
  SIGNED_IN,
  TERMINAL_ENDED,
  TERMINAL_OPEN,
} from '../lib/machine-types.js';
import { MachineTerminalRoutesService, type TerminalPlace } from './machine-terminal-routes.service.js';
import { MachineTerminalsService } from './machine-terminals.service.js';

const CLAUDE_CODE = 'claude-code';
const MAX_STREAM_LENGTH = 10_000;

/**
 * People's cloud machines (contracts/agent-runs.md, "A person's cloud machine"): one per person per
 * workspace, seen and used by that person only, from Otterflo itself (never with an API key or by
 * an agent). The runner holds each machine; this service keeps what the person sees, tells the
 * runner what to do on `otterflo:machine-control` (ids only), and relays the sign-in terminal.
 */
@Injectable()
export class MachinesService {
  private readonly logger = new Logger(MachinesService.name);

  constructor(
    @InjectRepository(Machine) private readonly machines: Repository<Machine>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly redis: RedisService,
    private readonly access: WorkspaceAccessService,
    // MACHINES_WORKSPACES: which workspaces get machines while MACHINES is on.
    private readonly lists: OperatorListsService,
    // A suspended workspace's machines are off, and it sets none up (contracts/product-api.md, "Suspended workspaces").
    private readonly suspensions: SuspensionGate,
    private readonly agentSettings: AgentSettingsService,
    private readonly terminals: MachineTerminalsService,
    private readonly routes: MachineTerminalRoutesService,
    private readonly sessions: SessionsService,
    @InjectEnv() private readonly env: Env,
  ) {
    this.terminals.setSignInReader(async (machineId) => {
      const machine = await this.machines.findOne({ where: { id: machineId } });
      return machine?.signIn ?? 'signed_out';
    });
  }

  /** `GET /v1/workspaces/:id/machines/mine`: the caller's machine there that isn't gone, or null. */
  async mine(actor: Actor, workspaceId: string): Promise<{ machine: MachineDto | null; offered: boolean }> {
    this.requirePerson(actor);
    await this.access.membership(actor, workspaceId);
    // The one that went, within its retention, so the card can say why and offer a new one.
    const machine = (await this.liveOf(workspaceId, actor.userId)) ?? (await this.lastGoneOf(workspaceId, actor.userId));
    return { machine: machine ? await this.toDto(machine, displayName(actor)) : null, offered: await this.lists.machinesFor(workspaceId) };
  }

  private lastGoneOf(workspaceId: string, userId: string): Promise<Machine | null> {
    const since = new Date(Date.now() - this.env.MACHINE_RETENTION_DAYS * 24 * 60 * 60_000);
    return this.machines.findOne({ where: { workspaceId, userId, state: 'gone', endedAt: MoreThan(since) }, order: { endedAt: 'DESC' } });
  }

  /** `POST /v1/workspaces/:id/machines/mine`: sets the caller's machine up, or answers the one they have. */
  async createMine(actor: Actor, workspaceId: string): Promise<{ machine: MachineDto; created: boolean }> {
    this.requirePerson(actor);
    await this.access.membership(actor, workspaceId);
    const known = await this.liveOf(workspaceId, actor.userId);
    if (known) return { machine: await this.toDto(known, displayName(actor)), created: false };
    await this.suspensions.refuse(workspaceId);
    if (!(await this.lists.machinesFor(workspaceId))) throw new AppError('machines_off', MACHINES_OFF, 400);
    if ((await this.agentSettings.disabledAgents(workspaceId)).includes(CLAUDE_CODE)) {
      throw new AppError('claude_code_unavailable', CLAUDE_CODE_TURNED_OFF, 400);
    }
    if (!(await this.runnersTakeMachines())) throw new AppError('claude_code_unavailable', CLAUDE_CODE_UNAVAILABLE, 400);
    let machine: Machine;
    try {
      machine = await this.machines.save(this.machines.create({ workspaceId, userId: actor.userId, state: 'creating', signIn: 'signed_out' }));
    } catch (error) {
      // Two at once: the other one won.
      const other = (error as { code?: string }).code === '23505' ? await this.liveOf(workspaceId, actor.userId) : null;
      if (other) return { machine: await this.toDto(other, displayName(actor)), created: false };
      throw error;
    }
    try {
      await this.control(machine.id, 'create');
    } catch (error) {
      await this.machines.delete({ id: machine.id });
      throw error;
    }
    return { machine: await this.toDto(machine, displayName(actor)), created: true };
  }

  /** `POST /v1/machines/:machineId/sign-in`: Claude Code's own sign-in, in a terminal, for 10 minutes. */
  async signIn(actor: Actor, machineId: string): Promise<{ terminal: { id: string; expiresAt: Date } }> {
    const machine = await this.own(actor, machineId);
    if (machine.state === 'gone') throw conflict(MACHINE_GONE);
    const off = offNotice(machine);
    if (off) throw conflict(off.message);
    // Open on any API instance: the one holding it is asked, so one that stopped doesn't block a new sign-in.
    const open = await this.routes.openOf(machine.id, true);
    if (open) throw new AppError('terminal_open', TERMINAL_OPEN, 409, { terminalId: open.id });
    if (!maySignIn(machine)) throw new AppError('signed_in', SIGNED_IN, 409);
    const terminal = await this.routes.open(machine.id, actor.userId);
    try {
      await this.control(machine.id, 'terminal.open', { terminalId: terminal.id, apiInstance: this.routes.address });
    } catch (error) {
      this.terminals.closeByPerson(terminal.id);
      throw error;
    }
    await this.machines.update({ id: machine.id }, { lastUsedAt: new Date() });
    return { terminal };
  }

  /**
   * The person's own terminal on their machine, for its stream, keystrokes and close: on this API
   * instance or the one holding it ("Several API instances"). 404 otherwise.
   */
  async terminalOf(actor: Actor, machineId: string, terminalId: string): Promise<TerminalPlace> {
    const machine = await this.own(actor, machineId);
    const terminal = isUuid(terminalId) ? await this.routes.place(machine.id, terminalId, actor.userId) : null;
    if (!terminal) throw notFound('Sign-in not found.');
    return terminal;
  }

  /** `POST …/terminals/:terminalId/input`: `409` once it ended. */
  async input(actor: Actor, machineId: string, terminalId: string, input: { data?: string; cols?: number; rows?: number }): Promise<void> {
    const terminal = await this.terminalOf(actor, machineId, terminalId);
    if (!terminal.here) return this.routes.input(terminal, input);
    if (terminal.ended || !this.terminals.input(terminal.id, input)) throw conflict(TERMINAL_ENDED);
  }

  /** `DELETE …/terminals/:terminalId`: the sign-in stops, as Ctrl-C would. */
  async closeTerminal(actor: Actor, machineId: string, terminalId: string): Promise<void> {
    const terminal = await this.terminalOf(actor, machineId, terminalId);
    if (terminal.here && terminal.ended) return;
    if (terminal.here) this.terminals.closeByPerson(terminal.id);
    else await this.routes.close(terminal);
    // The input stream carries the close; the control stream too, for a runner that lost it.
    await this.control(machineId, 'terminal.close', { terminalId: terminal.id }).catch(() => undefined);
  }

  /** `POST /v1/machines/:machineId/sign-out`: Claude Code's own `claude auth logout` in the machine. */
  async signOut(actor: Actor, machineId: string): Promise<MachineDto> {
    const machine = await this.own(actor, machineId);
    if (machine.state === 'gone') throw conflict(MACHINE_GONE);
    if ((await this.runsOn(machine.id)).length) throw conflict(RUNS_GOING);
    await this.control(machine.id, 'sign-out');
    return this.toDto(machine, displayName(actor));
  }

  /** `DELETE /v1/machines/:machineId`: Forget this machine. The runner signs it out, then deletes it. */
  async forget(actor: Actor, machineId: string): Promise<MachineDto> {
    const machine = await this.own(actor, machineId);
    if (machine.state !== 'gone') await this.end(machine, 'forgotten');
    return this.toDto(machine, displayName(actor));
  }

  /**
   * Forgets a machine for a reason of Otterflo's own: its person left the workspace
   * (`access_lost`), or the workspace or the server turned machines off (`turned_off`).
   */
  async forgetFor(machineId: string, reason: Exclude<MachineEndReason, 'forgotten' | 'sandbox_lost'>): Promise<void> {
    const machine = await this.machines.findOne({ where: { id: machineId } });
    if (machine && machine.state !== 'gone') await this.end(machine, reason);
  }

  /**
   * Every minute, on one API instance at a time ("Turned off"):
   * - forgets, with a sign-out first, the machines of people who left their workspace (`access_lost`);
   * - turns off the machines of a workspace that turned Claude Code off, or of a server that stopped
   *   offering machines: they pause and take no runs, and their person sees when they go;
   * - turns them back on as they were when that ends, and forgets those still off after 7 days
   *   (`turned_off`).
   * An accidental change of a setting never wipes anyone's sign-in at once.
   */
  async sweep(now = new Date(), workspaceId?: string): Promise<{ accessLost: number; turnedOff: number; turnedOn: number; forgotten: number }> {
    const left: Array<{ id: string }> = await this.dataSource.query(
      `SELECT "m"."id" FROM "machines" "m" LEFT JOIN "workspace_members" "wm" ON "wm"."workspace_id" = "m"."workspace_id" AND "wm"."user_id" = "m"."user_id"
       WHERE "m"."state" <> 'gone' AND "wm"."user_id" IS NULL`,
    );
    for (const { id } of left) await this.forgetFor(id, 'access_lost');
    const gone = new Set(left.map((row) => row.id));
    // One workspace's alone when it is suspended or resumed (SuspensionsService), at once.
    const live = await this.machines.find({
      where: { state: Not('gone'), ...(workspaceId ? { workspaceId } : {}) },
      select: { id: true, workspaceId: true, offSince: true, offReason: true },
    });
    const counts = { accessLost: left.length, turnedOff: 0, turnedOn: 0, forgotten: 0 };
    const offIn = new Map<string, MachineOffReason | null>();
    for (const machine of live) {
      if (gone.has(machine.id)) continue;
      if (!offIn.has(machine.workspaceId)) offIn.set(machine.workspaceId, await this.offReasonOf(machine.workspaceId));
      const step = offStep(machine, offIn.get(machine.workspaceId) ?? null, now.getTime());
      if (step.kind === 'off') {
        if (!machine.offSince) counts.turnedOff += 1;
        await this.machines.update({ id: machine.id, state: Not('gone') }, { offSince: machine.offSince ?? now, offReason: step.reason });
      } else if (step.kind === 'on') {
        counts.turnedOn += 1;
        await this.machines.update({ id: machine.id }, { offSince: null, offReason: null });
      } else if (step.kind === 'forget') {
        counts.forgotten += 1;
        await this.forgetFor(machine.id, 'turned_off');
      }
    }
    return counts;
  }

  /** Why a workspace's machines are off now: a suspension, the server's `MACHINES`, then the workspace's Claude Code switch. */
  private async offReasonOf(workspaceId: string): Promise<MachineOffReason | null> {
    if (await this.suspensions.isSuspended(workspaceId)) return 'suspended';
    if (!(await this.lists.machinesFor(workspaceId))) return 'server';
    return (await this.agentSettings.disabledAgents(workspaceId)).includes(CLAUDE_CODE) ? 'workspace' : null;
  }

  /** `POST /internal/machines/:machineId/state`: what the runner says became of the machine. */
  async report(machineId: string, report: MachineReport): Promise<void> {
    const machine = isUuid(machineId) ? await this.machines.findOne({ where: { id: machineId } }) : null;
    if (!machine) throw notFound('Machine not found.');
    const changes = changesOf(machine, report);
    if (changes && Object.keys(changes).length) {
      // A gone machine stays gone, also against a report that crossed its end.
      await this.machines.update({ id: machine.id, state: Not('gone') }, changes);
    }
    // The runner reports to whichever API instance; the machine's terminal hears it wherever it is.
    if (changes?.state === 'gone') await this.routes.machineGone(machine.id);
    else await this.routes.reported(machine.id, report);
  }

  /**
   * Checks 1 to 6 of a run sent to the person's own cloud machine ("Which runs"), in order, before
   * anything is saved: never a routine's, only from the person themselves signed in, a server that
   * offers machines, Claude Code, their machine there that isn't gone or off, signed in. The
   * workspace's switch for the agent and its `maxRunMode` stay the runs' own checks. Returns what
   * the run is made with. Check 2's one exception: a helper on the person's plan (`planHelper`), from
   * a card they answered, for a lead they started themselves on this machine and that still goes
   * there (contracts/agent-swarms.md, "Plans").
   */
  async forRun(
    startedBy: Pick<Actor, 'userId' | 'apiKey' | 'run'>,
    workspaceId: string,
    agent: { harness?: string | null; name: string },
    options: { routine: boolean; planHelper?: RunPlanHelper | null },
  ): Promise<{ machine: Machine; sandbox: { kind: 'machine'; machineId: string }; model: typeof MACHINE_MODEL }> {
    if (options.routine) throw forbidden(ROUTINES_NEVER_ON_A_PLAN);
    if ((startedBy.apiKey || startedBy.run) && !(await this.planHelperPasses(options.planHelper, startedBy, workspaceId))) throw forbidden(MACHINES_ARE_STARTED_BY_PEOPLE);
    if (!(await this.lists.machinesFor(workspaceId))) throw new AppError('machines_off', MACHINES_OFF, 400);
    if (agent.harness !== CLAUDE_CODE) throw invalid(onlyClaudeCode(agent.name));
    const machine = await this.liveOf(workspaceId, startedBy.userId);
    if (!machine) throw new AppError('no_machine', NO_MACHINE, 400);
    const off = offNotice(machine);
    if (off) throw conflict(off.message);
    if (machine.signIn !== 'signed_in') throw new AppError('machine_signed_out', MACHINE_SIGNED_OUT, 400);
    return { machine, sandbox: { kind: 'machine', machineId: machine.id }, model: MACHINE_MODEL };
  }

  /** Whether a helper's start passes check 2 as a plan helper: its lead, read now, is the person's own start on their machine. */
  private async planHelperPasses(pass: RunPlanHelper | null | undefined, startedBy: Pick<Actor, 'userId' | 'run'>, workspaceId: string): Promise<boolean> {
    if (!pass || !isUuid(pass.leadRunId)) return false;
    const [machine, rows] = await Promise.all([
      this.liveOf(workspaceId, startedBy.userId),
      this.dataSource.query(`SELECT "started_by", "status", "parent_run_id", "routine_id", "sandbox", "runner_id" FROM "runs" WHERE "id" = $1`, [pass.leadRunId]) as Promise<
        Array<{ started_by: string; status: string; parent_run_id: string | null; routine_id: string | null; sandbox: PlanLeadRun['sandbox']; runner_id: string | null }>
      >,
    ]);
    const row = rows[0];
    if (!machine || !row) return false;
    const lead: PlanLeadRun = { startedBy: row.started_by, status: row.status, parentRunId: row.parent_run_id, routineId: row.routine_id, sandbox: row.sandbox, runnerId: row.runner_id };
    return planPassHolds(pass, { userId: startedBy.userId, run: startedBy.run ?? null }, lead, { kind: 'machine', id: machine.id });
  }

  /** A run on a machine started or ended: the machine counts as used now. */
  async touch(machineId: string): Promise<void> {
    if (isUuid(machineId)) await this.machines.update({ id: machineId, state: Not('gone') }, { lastUsedAt: new Date() });
  }

  /** The person's machine in a workspace that isn't gone, for a run's start. */
  liveOf(workspaceId: string, userId: string): Promise<Machine | null> {
    if (!isUuid(workspaceId) || !isUuid(userId)) return Promise.resolve(null);
    return this.machines.findOne({ where: { workspaceId, userId, state: Not('gone') } });
  }

  /** The runs going on a machine now. */
  async runsOn(machineId: string): Promise<string[]> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT "id" FROM "runs" WHERE "sandbox" ->> 'kind' = 'machine' AND "sandbox" ->> 'machineId' = $1 AND "status" = ANY($2) ORDER BY "created_at"`,
      [machineId, [...ACTIVE_RUN_STATUSES]],
    );
    return rows.map((row) => row.id);
  }

  async toDto(machine: Machine, name: string): Promise<MachineDto> {
    const signIn: MachineSignIn = machine.state !== 'gone' && (await this.routes.openOf(machine.id)) ? 'signing_in' : machine.signIn;
    return {
      id: machine.id,
      workspaceId: machine.workspaceId,
      person: { userId: machine.userId, name },
      state: machine.state,
      signIn,
      account: machine.signIn === 'signed_in' ? machine.account : null,
      claudeCodeVersion: machine.claudeCodeVersion,
      runs: machine.state === 'gone' ? [] : await this.runsOn(machine.id),
      lastUsedAt: machine.lastUsedAt,
      expiresAt: expiresAt(machine, this.env.MACHINE_RETENTION_DAYS),
      createdAt: machine.createdAt,
      off: machine.state === 'gone' ? null : offNotice(machine),
      endedAt: machine.endedAt,
      endReason: machine.endReason,
    };
  }

  /** Signed in, from Otterflo itself: never an API key or an agent's run token. */
  private requirePerson(actor: Actor): void {
    if (actor.apiKey || actor.run) throw forbidden(ONLY_YOU);
  }

  /** The caller's own machine, in a workspace they are still in: 404 for anyone else's. */
  private async own(actor: Actor, machineId: string): Promise<Machine> {
    this.requirePerson(actor);
    const machine = isUuid(machineId) ? await this.machines.findOne({ where: { id: machineId } }) : null;
    if (!machine || machine.userId !== actor.userId) throw notFound('Machine not found.');
    await this.access.membership(actor, machine.workspaceId).catch(() => {
      throw notFound('Machine not found.');
    });
    return machine;
  }

  private async end(machine: Machine, reason: MachineEndReason): Promise<void> {
    const now = new Date();
    const ended = await this.machines.update({ id: machine.id, state: Not('gone') }, { state: 'gone', endedAt: now, endReason: reason });
    Object.assign(machine, { state: 'gone', endedAt: now, endReason: reason });
    if (!ended.affected) return;
    await this.routes.machineGone(machine.id);
    // Its runs end first, then its sessions (its boxes go with the machine).
    await this.endRunsOn(machine.id, ENDED_RUN[reason]);
    await this.sessions.endMachine(machine.id);
    await this.control(machine.id, 'forget').catch((error: unknown) => {
      // The runner's sweep forgets it after the retention anyway; say so in the log.
      this.logger.warn(`Machine ${machine.id}: could not tell the runner to forget it: ${String(error)}`);
    });
  }

  /**
   * Ends the runs going on a machine that goes: each fails with `message` in its own stream, so it
   * is stored in order, and the runner holding it stops its agent.
   */
  private async endRunsOn(machineId: string, message: string): Promise<void> {
    for (const runId of await this.runsOn(machineId)) {
      try {
        await this.redis.client.xadd(RUN_EVENTS_STREAM, 'MAXLEN', '~', 100_000, '*', 'runId', runId, 'type', 'run.failed', 'data', JSON.stringify({ error: message }));
        await this.redis.client.xadd(RUN_CONTROL_STREAM, 'MAXLEN', '~', 100_000, '*', 'runId', runId, 'type', 'stop');
      } catch (error) {
        this.logger.warn(`Machine ${machineId}: could not end its run ${runId}: ${String(error)}`);
      }
    }
  }

  /** Whether a runner runs machines and can start Claude Code now (both in its last report). */
  private async runnersTakeMachines(): Promise<boolean> {
    try {
      const reported = await this.redis.client.hgetall(AGENTS_AVAILABLE_KEY);
      const now = Date.now();
      const live = (field: string) => Number(reported[field]) > now;
      return Object.keys(reported).some((field) => {
        const [what, runner] = field.split('|');
        return what === MACHINES_REPORT && !!runner && live(field) && live(`${CLAUDE_CODE}|${runner}`);
      });
    } catch {
      return false;
    }
  }

  private async control(machineId: string, type: MachineControl, extra: Record<string, string> = {}): Promise<void> {
    const fields = Object.entries({ machineId, type, ...extra }).flat();
    try {
      await this.redis.client.xadd(MACHINE_CONTROL_STREAM, 'MAXLEN', '~', MAX_STREAM_LENGTH, '*', ...fields);
    } catch {
      throw unavailable("Your cloud machine can't be reached right now. Try again in a moment.");
    }
  }
}
