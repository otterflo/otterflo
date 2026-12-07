import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { AgentDefinition } from '@otterflo/agent-registry';
import { AgentAvailabilityService } from '../../agent-settings/services/agent-availability.service.js';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { macAgentOf } from '../../runners/lib/runner-types.js';
import { turnedOffMessage } from '../../runs/lib/agents-catalog.js';
import type { SandboxTimeState } from '../../sandbox-time/lib/sandbox-time.js';
import { SandboxTimeService } from '../../sandbox-time/services/sandbox-time.service.js';
import { billingOf, kindAllowed, kindOffMessage, type OrderPlace, parseWhere, type Place, type RunLocationSettings, sameWhere } from '../lib/places.js';
import { busyKey, RUNNER_PLACE_COLUMNS, runnerKindSql, runnerPlace, type RunnerPlaceRow, SERVER_HARNESSES } from '../lib/runner-rows.js';
import { MACHINE_SIGNED_OUT, type MachineOffReason, offNotice, onlyClaudeCode } from '../../machines/lib/machine-types.js';

/** Who the places are for. */
export interface PlaceAsker {
  workspaceId: string;
  workspaceName: string;
  userId: string;
  role: 'owner' | 'admin' | 'member';
  /**
   * A start the person makes themselves, signed in. A routine's, an API key's or an agent's start
   * never reaches a personal place (contracts/run-locations.md, "Guards").
   */
  personal: boolean;
}

/** The places, and whether Otterflo's sandbox time costs now (the workspace's included time is used up, overage on). */
export interface PlacesNow {
  places: Place[];
  overage: boolean;
  sandbox: SandboxTimeState;
}

export const CLOUD_NAME = 'Otterflo cloud';
/** A person's cloud machine, as screens name it. */
export const MACHINE_NAME = 'Your cloud machine';
const CLAUDE_CODE = 'claude-code';

interface MachinePlaceRow {
  signIn: string;
  offSince: Date | string | null;
  offReason: MachineOffReason | null;
}

/**
 * Every place a person could send a run to, each with its state now (contracts/run-locations.md,
 * "A person's run order", Place): their own Macs and servers, the team servers open to them, their
 * cloud machine (contracts/agent-runs.md, "A person's cloud machine") once they set one up, and
 * Otterflo cloud.
 */
@Injectable()
export class PlacesService {
  private readonly logger = new Logger(PlacesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly availability: AgentAvailabilityService,
    private readonly agentSettings: AgentSettingsService,
    private readonly sandboxTime: SandboxTimeService,
    private readonly redis: RedisService,
  ) {}

  /** For the picker: every place the asker may name, by kind (Macs, servers, team servers, cloud), each by name. */
  async all(asker: PlaceAsker, settings: RunLocationSettings, agentId: string | null): Promise<PlacesNow> {
    const rows = await this.runnerRows(asker, null);
    const machine = (await this.machineOf(asker)) ? [{ where: 'machine' }] : [];
    const order = [...rows.map((row) => ({ where: `${row.kind === 'workspace' ? 'runner' : row.kind}:${row.id}` })), ...machine, { where: 'cloud' }];
    return this.fill(asker, settings, order, agentId, rows);
  }

  /**
   * An order's places, filled in, in order. A place that stopped existing (a Mac turned off, a
   * server removed, a team server closed to members) drops out; one whose kind the workspace turned
   * off stays, `off`, so the picker can gray it.
   */
  async fill(asker: PlaceAsker, settings: RunLocationSettings, order: readonly OrderPlace[], agentId: string | null, known?: RunnerPlaceRow[]): Promise<PlacesNow> {
    const ids = order.map((place) => parseWhere(place.where)?.id).filter((id): id is string => !!id);
    const rows = known ?? (ids.length ? await this.runnerRows(asker, ids) : []);
    const busy = await this.busyOf(rows.map((row) => row.id));
    const agent = agentId ? await this.agent(asker.workspaceId, agentId) : null;
    // The workspace's sandbox time and the asker's own (the alpha's spend guard), and when spent, why, in whose words.
    const sandbox = await this.sandboxTime.state(asker.workspaceId, asker.userId);
    const spent = sandbox === 'spent' ? await this.sandboxTime.spentMessage(asker.workspaceId, await this.sandboxTime.standing(asker.workspaceId, asker.userId)) : null;
    const places: Place[] = [];
    for (const entry of order) {
      const parsed = parseWhere(entry.where);
      if (!parsed) continue;
      if (parsed.kind === 'machine') {
        const place = await this.machinePlace(asker, settings, agent);
        if (place) places.push(place);
        continue;
      }
      if (parsed.kind === 'cloud') {
        places.push(this.cloudPlace(agent, sandbox, agentId, spent));
        continue;
      }
      const row = rows.find((candidate) => sameWhere(candidate.id, parsed.id));
      if (!row || (row.kind === 'workspace' ? 'runner' : row.kind) !== parsed.kind) continue;
      const off = kindAllowed(settings.allow, parsed.kind) ? null : kindOffMessage(asker.workspaceName, parsed.kind);
      places.push(runnerPlace(row, agent ? { name: agent.name, harness: agent.harness ?? '', runnable: this.runnableOn(parsed.kind, agent, row) } : null, { busy: busy.has(row.id), off }));
    }
    return { places, overage: sandbox === 'overage', sandbox };
  }

  /** The person's cloud machine in the workspace that isn't gone, for their own starts only. */
  private async machineOf(asker: PlaceAsker): Promise<MachinePlaceRow | null> {
    if (!asker.personal) return null;
    const rows: MachinePlaceRow[] = await this.dataSource.query(
      `SELECT "sign_in" AS "signIn", "off_since" AS "offSince", "off_reason" AS "offReason" FROM "machines" WHERE "workspace_id" = $1 AND "user_id" = $2 AND "state" <> 'gone' LIMIT 1`,
      [asker.workspaceId, asker.userId],
    );
    return rows[0] ?? null;
  }

  /**
   * "Your cloud machine": Claude Code on the person's own Claude plan, on Otterflo's sandbox time.
   * Signed out, it says so (the picker opens the sign-in); off, it gives its notice.
   */
  private async machinePlace(asker: PlaceAsker, settings: RunLocationSettings, agent: (AgentDefinition & { turnedOff: boolean }) | null): Promise<Place | null> {
    const machine = await this.machineOf(asker);
    if (!machine) return null;
    const base = { where: 'machine', kind: 'machine' as const, name: MACHINE_NAME, billing: billingOf('machine') };
    if (!kindAllowed(settings.allow, 'machine')) return { ...base, state: 'off', agents: [], reason: kindOffMessage(asker.workspaceName, 'machine') };
    const off = offNotice({ offReason: machine.offReason, offSince: machine.offSince ? new Date(machine.offSince) : null });
    if (off) return { ...base, state: 'unavailable', agents: [], reason: off.message };
    if (agent && (agent.harness !== CLAUDE_CODE || agent.turnedOff)) {
      return { ...base, state: 'unavailable', agents: [], reason: agent.turnedOff ? turnedOffMessage(agent.name) : onlyClaudeCode(agent.name) };
    }
    if (machine.signIn !== 'signed_in') return { ...base, state: 'signed_out', agents: [CLAUDE_CODE], reason: MACHINE_SIGNED_OUT };
    return { ...base, state: 'ready', agents: [CLAUDE_CODE], reason: null };
  }

  /** The agent, as this workspace has it: turned off agents can't run anywhere. */
  private async agent(workspaceId: string, agentId: string): Promise<(AgentDefinition & { turnedOff: boolean }) | null> {
    const found = this.availability.agentsFor({ harnesses: await this.availability.harnesses() }).find((entry) => entry.id === agentId);
    if (!found) return null;
    const settings = await this.agentSettings.resolved(workspaceId);
    return { ...found, turnedOff: settings.disabledAgents.includes(found.id) };
  }

  /**
   * Whether a runner can run the agent: a Mac or a server only the person's own CLIs (Claude Code,
   * Codex), which need no verification for the cloud; a team server what its images hold, verified.
   */
  private runnableOn(kind: Place['kind'], agent: AgentDefinition & { turnedOff: boolean }, row: RunnerPlaceRow): boolean {
    if (agent.turnedOff || !agent.harness) return false;
    if (kind === 'mac') return !!macAgentOf(agent.harness);
    if (kind === 'server') return SERVER_HARNESSES.includes(agent.harness);
    const harnesses = new Set(row.serves && typeof row.serves === 'object' ? ((row.serves as { agents?: string[] }).agents ?? []) : []);
    const onRunner = this.availability.agentsFor({ harnesses }).find((entry) => entry.id === agent.id);
    return !!onRunner && onRunner.available && harnesses.has(agent.harness);
  }

  private cloudPlace(agent: (AgentDefinition & { turnedOff: boolean }) | null, sandbox: SandboxTimeState, agentId: string | null, spent: string | null): Place {
    const billing = billingOf('cloud', { sandboxTime: sandbox !== 'off' });
    const base = { where: 'cloud', kind: 'cloud' as const, name: CLOUD_NAME, billing };
    if (agentId && !agent) return { ...base, state: 'unavailable', agents: [], reason: `There is no agent "${agentId}".` };
    if (agent?.turnedOff) return { ...base, state: 'unavailable', agents: [], reason: turnedOffMessage(agent.name) };
    if (agent && (!agent.available || !agent.harness)) return { ...base, state: 'unavailable', agents: [], reason: `${agent.name} can't start in ${CLOUD_NAME} right now.` };
    if (sandbox === 'spent') return { ...base, state: 'unavailable', agents: agent?.harness ? [agent.harness] : [], reason: spent ?? "Otterflo cloud's time is used up." };
    return { ...base, state: 'ready', agents: agent?.harness ? [agent.harness] : [], reason: null };
  }

  /**
   * The runners the asker may name: for a person's own start, their own Macs and servers; team
   * servers for owners and admins, and for members those open to them. `ids` narrows to those.
   */
  private async runnerRows(asker: PlaceAsker, ids: string[] | null): Promise<RunnerPlaceRow[]> {
    const admin = asker.role === 'owner' || asker.role === 'admin';
    return this.dataSource.query(
      `SELECT ${RUNNER_PLACE_COLUMNS('n')} FROM "runners" n
       WHERE n."workspace_id" = $1 AND n."revoked_at" IS NULL AND ($4::uuid[] IS NULL OR n."id" = ANY($4::uuid[]))
         AND ((${runnerKindSql('n')} IN ('mac', 'server') AND n."personal_user_id" = $2 AND $3::boolean)
           OR (${runnerKindSql('n')} = 'workspace' AND n."personal_user_id" IS NULL AND ($5::boolean OR n."members")))
       ORDER BY CASE ${runnerKindSql('n')} WHEN 'mac' THEN 0 WHEN 'server' THEN 1 ELSE 2 END, lower(n."name")`,
      [asker.workspaceId, asker.userId, asker.personal, ids, admin],
    );
  }

  /** The runners whose last work poll said they are at their concurrency. Nobody is busy while Redis can't say. */
  private async busyOf(runnerIds: string[]): Promise<Set<string>> {
    if (!runnerIds.length) return new Set();
    try {
      const flags = await this.redis.client.mget(...runnerIds.map(busyKey));
      return new Set(runnerIds.filter((_, index) => flags[index] !== null));
    } catch (error) {
      this.logger.warn(`Could not read which runners are busy: ${String(error)}`);
      return new Set();
    }
  }
}
