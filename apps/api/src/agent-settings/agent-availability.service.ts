import { Injectable, Logger } from '@nestjs/common';
import { type AgentDefinition, agentsWith, findAgentWith } from '@otterflo/agent-registry';
import { RedisService } from '../redis/redis.module.js';
import { AGENTS_AVAILABLE_KEY } from '../runs/run-events.js';

/**
 * Which agents this server can run now. The built-in agent always; a coding agent only while an
 * agent worker reports that it can run it: its sandbox provider is set up and the agent's image
 * is on the machine. Workers refresh their report every 30 seconds, and a report lapses after 90.
 */
@Injectable()
export class AgentAvailabilityService {
  private readonly logger = new Logger(AgentAvailabilityService.name);

  constructor(private readonly redis: RedisService) {}

  /** Harness ids an agent worker can run now. Empty when Redis can't be read. */
  async harnesses(): Promise<Set<string>> {
    try {
      // `<harness id>|<worker>` → until when (ms since the epoch) that worker can run it.
      const reported = await this.redis.client.hgetall(AGENTS_AVAILABLE_KEY);
      const now = Date.now();
      return new Set(
        Object.entries(reported)
          .filter(([, until]) => Number(until) > now)
          .map(([field]) => field.split('|')[0]!),
      );
    } catch (error) {
      this.logger.warn(`Could not read which agents the workers can run: ${String(error)}`);
      return new Set();
    }
  }

  /** The agent with this id, with `enabled` as this server has it now. */
  async find(id: string): Promise<AgentDefinition | undefined> {
    return findAgentWith(id, await this.harnesses());
  }

  /** Every agent, with `enabled` as this server has it now. */
  async list(): Promise<AgentDefinition[]> {
    return agentsWith(await this.harnesses());
  }
}
