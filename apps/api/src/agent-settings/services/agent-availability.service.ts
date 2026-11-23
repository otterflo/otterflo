import { Injectable, Logger } from '@nestjs/common';
import { type AgentDefinition, agentsWith, findAgentWith } from '@otterflo/agent-registry';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { AGENTS_AVAILABLE_KEY, SANDBOX_REPORT_PREFIX } from '../../runs/lib/run-events.js';

/** What the agent workers report now: the harnesses they can run, and whether any runs sandboxes. */
export interface WorkerReport {
  harnesses: Set<string>;
  /** Some worker has a sandbox provider (Docker) that answers. */
  sandboxes: boolean;
}

/**
 * The coding agents DEV_VERIFIED_AGENTS treats as verified: none in production, whatever it says,
 * so the setting can only ever change a development or test server.
 */
export function devVerifiedAgents(env: Pick<Env, 'NODE_ENV' | 'DEV_VERIFIED_AGENTS'>): string[] {
  return env.NODE_ENV === 'production' ? [] : [...new Set(env.DEV_VERIFIED_AGENTS ?? [])];
}

/**
 * Which agents this server can run now. The built-in agent always; a verified coding agent only
 * while an agent worker reports that it can run it: its sandbox provider is set up and the
 * agent's image is on the machine. Workers refresh their report every 30 seconds, and a report
 * lapses after 90. Outside production, DEV_VERIFIED_AGENTS can treat a coding agent as verified
 * (Codex, to try it end to end).
 */
@Injectable()
export class AgentAvailabilityService {
  private readonly logger = new Logger(AgentAvailabilityService.name);
  /** Coding agents treated as verified on this server (DEV_VERIFIED_AGENTS, never in production). */
  readonly devVerified: readonly string[];

  constructor(
    private readonly redis: RedisService,
    @InjectEnv() env: Env,
  ) {
    this.devVerified = devVerifiedAgents(env);
    if (env.NODE_ENV === 'production' && env.DEV_VERIFIED_AGENTS?.length) {
      this.logger.warn('DEV_VERIFIED_AGENTS is ignored in production: only the registry says which agents are verified.');
    } else if (this.devVerified.length) {
      this.logger.warn(`DEV_VERIFIED_AGENTS: treating ${this.devVerified.join(', ')} as verified. Development only.`);
    }
  }

  /** What the workers report now. Empty when Redis can't be read. */
  async report(): Promise<WorkerReport> {
    try {
      // `<harness id>|<worker>` → until when (ms since the epoch) that worker can run it, and
      // `sandbox:<provider>|<worker>` while that worker can start sandboxes.
      const reported = await this.redis.client.hgetall(AGENTS_AVAILABLE_KEY);
      const now = Date.now();
      const current = Object.entries(reported)
        .filter(([, until]) => Number(until) > now)
        .map(([field]) => field.split('|')[0]!);
      return {
        harnesses: new Set(current.filter((name) => !name.startsWith(SANDBOX_REPORT_PREFIX))),
        sandboxes: current.some((name) => name.startsWith(SANDBOX_REPORT_PREFIX)),
      };
    } catch (error) {
      this.logger.warn(`Could not read which agents the workers can run: ${String(error)}`);
      return { harnesses: new Set(), sandboxes: false };
    }
  }

  /** Harness ids an agent worker can run now. */
  async harnesses(): Promise<Set<string>> {
    return (await this.report()).harnesses;
  }

  /** The agent with this id, with `available` as this server has it now. */
  async find(id: string): Promise<AgentDefinition | undefined> {
    return findAgentWith(id, await this.harnesses(), { verified: this.devVerified });
  }

  /** Every agent, with `available` as this server has it now. */
  async list(): Promise<AgentDefinition[]> {
    return this.agentsFor(await this.report());
  }

  /** Every agent, with `available` as a report has it. */
  agentsFor(report: Pick<WorkerReport, 'harnesses'>): AgentDefinition[] {
    return agentsWith(report.harnesses, { verified: this.devVerified });
  }
}
