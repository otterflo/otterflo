import { Injectable, Logger } from '@nestjs/common';
import { type AgentDefinition, agentsWith, findAgentWith } from '@otterflo/agent-registry';
import { RedisService } from '../../redis/services/redis.service.js';
import { AGENTS_AVAILABLE_KEY, SANDBOX_REPORT_PREFIX } from '../../runs/lib/run-events.js';

/** What the agent workers report now: the harnesses they can run, and whether any runs sandboxes. */
export interface WorkerReport {
  harnesses: Set<string>;
  /** Some worker has a sandbox provider (Docker) that answers. */
  sandboxes: boolean;
}

/**
 * Which agents this server can run now. The built-in agent always; a verified coding agent only
 * while an agent worker reports that it can run it: its sandbox provider is set up and the
 * agent's image is on the machine. Workers refresh their report every 30 seconds, and a report
 * lapses after 90.
 */
@Injectable()
export class AgentAvailabilityService {
  private readonly logger = new Logger(AgentAvailabilityService.name);

  constructor(private readonly redis: RedisService) {}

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
    return findAgentWith(id, await this.harnesses());
  }

  /** Every agent, with `available` as this server has it now. */
  async list(): Promise<AgentDefinition[]> {
    return agentsWith(await this.harnesses());
  }
}
