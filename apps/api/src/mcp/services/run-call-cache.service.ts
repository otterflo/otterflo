import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import type { Run } from '../../runs/entities/run.entity.js';
import type { ActionDone } from '../../runs/lib/action-notices.js';
import { RunsService } from '../../runs/services/runs.service.js';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { RuleChangesService } from '../../tool-rules/services/rule-changes.service.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { type StorageAccess, StorageAccessService } from '../../tokens/services/storage-access.service.js';
import type { RunTeam } from '../lib/run-scope.js';
import { RunScopeService } from './run-scope.service.js';

/**
 * How long the MCP server keeps a run's rules, team and storage access between its calls. A
 * change of rules or of the highest run mode made through this API instance applies to the next
 * call at once; anything else, and changes made through another instance, within this long.
 */
export const RUN_CACHE_MS = 5_000;
/** Runs kept at most; past it, the oldest go first. */
const MAX_RUNS = 5_000;

interface Entry<T> {
  value: Promise<T>;
  until: number;
  /** For rules: the workspace's rule-change counter when they were read. */
  version?: number;
}

/** A small map of entries that lapse, oldest dropped first when it is full. */
class Lapsing<T> {
  private readonly entries = new Map<string, Entry<T>>();

  get(key: string, version?: number): Promise<T> | null {
    const entry = this.entries.get(key);
    if (!entry || entry.until <= Date.now() || entry.version !== version) return null;
    return entry.value;
  }

  set(key: string, value: Promise<T>, version?: number): Promise<T> {
    this.entries.delete(key);
    if (this.entries.size >= MAX_RUNS) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { value, until: Date.now() + RUN_CACHE_MS, version });
    // A failed read is never kept: the next call tries again.
    value.catch(() => {
      if (this.entries.get(key)?.value === value) this.entries.delete(key);
    });
    return value;
  }
}

/**
 * What every MCP call with a run token needs besides the run itself, kept for a few seconds per
 * run so an agent's burst of calls reads it once: the run's rules (with its mode and the
 * workspace's cap), the team a task run works in, and the storage token for its folders.
 */
@Injectable()
export class RunCallCache {
  private readonly rules = new Lapsing<Record<string, ToolRuleValue>>();
  private readonly teams = new Lapsing<RunTeam | null>();
  private readonly storage = new Lapsing<StorageAccess>();

  constructor(
    private readonly runs: RunsService,
    private readonly scopes: RunScopeService,
    private readonly storageAccess: StorageAccessService,
    private readonly changes: RuleChangesService,
  ) {}

  /**
   * The rules the run follows now (RunsService.rulesFor). Kept by the run's plan status too, so an
   * approved plan (contracts/agent-runs.md, "Plan first") applies to the run's next call at once.
   */
  rulesFor(run: Run): Promise<Record<string, ToolRuleValue>> {
    const version = this.changes.version(run.workspaceId);
    const key = `${run.id}:${run.planStatus ?? ''}`;
    return this.rules.get(key, version) ?? this.rules.set(key, this.runs.rulesFor(run), version);
  }

  /**
   * The rules a local session follows now (contracts/agents-anywhere.md, "Rules"): its person's,
   * as a chat run they started in this mode would (RunsService.rulesFor).
   */
  rulesForPerson(workspaceId: string, userId: string, mode: Run['mode']): Promise<Record<string, ToolRuleValue>> {
    const version = this.changes.version(workspaceId);
    const key = `person:${workspaceId}:${userId}:${mode}`;
    return this.rules.get(key, version) ?? this.rules.set(key, this.runs.rulesFor({ workspaceId, startedBy: userId, mode }), version);
  }

  /**
   * Whether a caller in `mode` works in one of the strict modes now (Ask before changes or Accept
   * edits, after the workspace's cap), where plugin abilities that run by default ask instead.
   */
  async isStrict(workspaceId: string, mode: Run['mode'] | null | undefined): Promise<boolean> {
    const now = await this.runs.modeIn(workspaceId, mode);
    return now === 'ask_before_changes' || now === 'accept_edits';
  }

  /** A change the run made, for its "Done · Undo" line (RunsService.actionDone). */
  actionDone(runId: string, notice: ActionDone): void {
    this.runs.actionDone(runId, notice);
  }

  /** The team a task run works in; null for a chat run. */
  teamOf(run: Run): Promise<RunTeam | null> {
    return this.teams.get(run.id) ?? this.teams.set(run.id, this.scopes.teamOf(run));
  }

  /** A storage token for the run's person and agent, kept to `onlyRoots` when given (a task run's team folder). */
  storageFor(run: Run, actor: Actor, agent: ActingAgent, onlyRoots?: string[]): Promise<StorageAccess> {
    const key = `${run.id}:${(onlyRoots ?? ['*']).join(',')}`;
    // A run kept to one folder writes its share root only (contracts/onboarding.md).
    const writeRoots = run.writeScope ? [run.writeScope.rootId] : undefined;
    return (
      this.storage.get(key) ??
      this.storage.set(key, this.storageAccess.issue(actor, run.workspaceId, agent, { ...(onlyRoots ? { onlyRoots } : {}), ...(writeRoots ? { writeRoots } : {}) }))
    );
  }
}
