import { Injectable } from '@nestjs/common';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError } from '../../common/lib/errors.js';
import type { RunTeam } from '../../mcp/lib/run-scope.js';
import { PLAN_INSTRUCTIONS_NOTE, planLockedText } from '../../plans/lib/plan-words.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { McpApprovalsService } from '../../mcp/services/mcp-approvals.service.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { RunsService } from '../../runs/services/runs.service.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { ruleForTool } from '../../tool-rules/lib/tool-catalog.js';
import { ToolRulesService } from '../../tool-rules/services/tool-rules.service.js';
import { applyChange, ChangeError, type InstructionChange, type InstructionScope, layerName, limitProblem, staleMessage } from '../lib/instruction-rules.js';
import { type GetInstructionsInput, type InstructionToolset, json, type UpdateInstructionsInput } from '../lib/instruction-tools.js';
import type { InstructionAuthor, LayerState, TeamRef } from '../lib/instruction-types.js';
import { InstructionRequestsService } from './instruction-requests.service.js';
import { InstructionsService } from './instructions.service.js';
import { instructionsNotice } from '../../runs/lib/action-notices.js';
import { teamFilePath } from '../lib/team-file.js';
import { DEFAULT_RUN_MODE } from '../../runs/lib/run-types.js';

export const UPDATE_TOOL = 'update_instructions';

/** One MCP request's caller: a key's owner, or a run's person with the run's agent. */
export interface InstructionCaller {
  actor: Actor;
  agent: ActingAgent;
  /** A run token's run. */
  run: (() => Promise<Run>) | null;
  /** A task run's team: it reaches that team's instructions only. */
  team: () => Promise<RunTeam | null>;
  /** Aborts when the agent hangs up: a held card stops waiting. */
  signal: AbortSignal;
}

type Change = 'now' | 'asks' | 'off';

/** Finds a team by name, key or id, as the task tools read them. */
const named = (teams: TeamRef[], given: string) => {
  const wanted = given.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  return teams.find((team) => team.name.toLowerCase() === wanted || team.key.toLowerCase() === wanted || team.id === given.trim()) ?? null;
};

/**
 * get_instructions and update_instructions for one caller (contracts/agents-anywhere.md,
 * "Instructions"). A person's own layer changes at once whatever the rule says (Off turns the
 * tool off). The workspace's and a team's follow the rule: Allowed applies at once; Ask makes a
 * request in the owners' and admins' Inbox and answers `waiting`, except when the caller's
 * person is one of them: then a run holds for their own card, as any tool under Ask does, and a
 * key's request waits in their own Inbox; Off refuses. A run a routine started changes only its
 * person's own layer.
 */
@Injectable()
export class InstructionToolsService {
  constructor(
    private readonly instructions: InstructionsService,
    private readonly requests: InstructionRequestsService,
    private readonly runs: RunsService,
    private readonly toolRules: ToolRulesService,
    private readonly approvals: McpApprovalsService,
  ) {}

  for(caller: InstructionCaller): InstructionToolset {
    return {
      get: (input) => this.get(caller, input),
      update: (input) => this.update(caller, input),
    };
  }

  private workspaceOf(caller: InstructionCaller): string {
    return caller.actor.apiKey!.workspaceId;
  }

  /**
   * The caller's rules: a run's, with its mode; a key's, its person's. A run that plans first gets the
   * ones once its plan is approved: while it plans, nothing changes at all (`planning`).
   */
  private async rules(caller: InstructionCaller): Promise<Record<string, ToolRuleValue>> {
    // A local session's rules come with its connection's mode (a key's: the default), as the MCP server's gate has them.
    if (caller.run) return this.runs.rulesOnceApproved(await caller.run());
    return this.runs.rulesFor({ workspaceId: this.workspaceOf(caller), startedBy: caller.actor.userId, mode: caller.actor.connection?.mode ?? DEFAULT_RUN_MODE });
  }

  /** A run that plans first and whose plan isn't approved yet (contracts/agent-runs.md, "Plan first"). */
  private async planning(caller: InstructionCaller): Promise<boolean> {
    return caller.run ? (await caller.run()).planStatus === 'planning' : false;
  }

  /** The teams the caller reaches, and their person's role: a task run, its team; else what the person can open. */
  private async reach(caller: InstructionCaller) {
    const workspaceId = this.workspaceOf(caller);
    const [{ role, all, mine }, runTeam] = await Promise.all([this.instructions.teams(workspaceId, caller.actor.userId), caller.team()]);
    if (!role) throw new ToolError("You're no longer a member of this workspace.");
    const kept = runTeam ? all.filter((team) => team.id === runTeam.id) : null;
    return { workspaceId, role, own: kept ?? mine, open: kept ?? (role === 'member' ? mine : all), runTeam };
  }

  /** Whether a run a routine started, or a run kept to one folder, may change shared instructions. */
  private async sharedRefusal(caller: InstructionCaller): Promise<string | null> {
    if (!caller.run) return null;
    const run = await caller.run();
    if (run.routineId) return "A run a routine started can't change a team's or the workspace's instructions. Change your person's own with scope personal.";
    if (run.writeScope) return `This run can only change files in ${run.writeScope.path}.`;
    return null;
  }

  /** How a layer changes for this caller. A member's change to the workspace's own always asks its owners and admins. */
  private changeOf(scope: InstructionScope, rule: ToolRuleValue, refused: boolean, member = false): Change {
    if (rule === 'off') return 'off';
    if (scope === 'personal') return 'now';
    if (refused) return 'off';
    if (scope === 'workspace' && member) return 'asks';
    return rule === 'allowed' ? 'now' : 'asks';
  }

  async get(caller: InstructionCaller, input: GetInstructionsInput): Promise<unknown> {
    const reach = await this.reach(caller);
    const [rules, refused] = await Promise.all([this.rules(caller), this.sharedRefusal(caller)]);
    const rule = ruleForTool(UPDATE_TOOL, rules, false);
    let teams = reach.own;
    if (input.team !== undefined) {
      const team = named(reach.open, input.team);
      if (!team) throw new ToolError(`${input.team} isn't a team ${caller.run ? 'this run' : 'you'} can reach.`);
      teams = [team];
    }
    const wants = (scope: InstructionScope) => (input.scope ? input.scope === scope : input.team === undefined || scope === 'team');
    const layers: Array<LayerState & { change: Change }> = [];
    if (wants('workspace')) layers.push({ ...(await this.instructions.stored(reach.workspaceId, 'workspace', null)), change: this.changeOf('workspace', rule, !!refused, reach.role === 'member') });
    if (wants('team') && teams.length) {
      const { session } = await this.instructions.sessionFor(caller.actor, reach.workspaceId, caller.agent, reach.runTeam ? [reach.runTeam.rootId] : undefined);
      for (const team of teams) {
        const { node: _node, ...layer } = await this.instructions.teamLayer(session, team);
        layers.push({ ...layer, change: this.changeOf('team', rule, !!refused) });
      }
    }
    if (wants('personal')) layers.push({ ...(await this.instructions.stored(reach.workspaceId, 'personal', caller.actor.userId)), change: this.changeOf('personal', rule, false) });
    // While the run plans, `change` is what applies once its plan is approved, so the agent can put instruction changes in its plan.
    return (await this.planning(caller)) ? { layers, note: PLAN_INSTRUCTIONS_NOTE } : { layers };
  }

  async update(caller: InstructionCaller, input: UpdateInstructionsInput): Promise<CallToolResult> {
    // Nothing changes while the run plans, its person's own notes included (contracts/agent-runs.md, "Plan first").
    if (await this.planning(caller)) throw new ToolError(planLockedText(UPDATE_TOOL));
    const change = this.parse(input);
    const reach = await this.reach(caller);
    const rules = await this.rules(caller);
    const rule = ruleForTool(UPDATE_TOOL, rules, false);
    if (rule === 'off') throw new ToolError(`${UPDATE_TOOL} is turned off in your rules, so the instructions didn't change.`);
    if (input.scope !== 'personal') {
      const refused = await this.sharedRefusal(caller);
      if (refused) throw new ToolError(refused);
    }

    // The layer as it is now, and what the change makes of it.
    let team: TeamRef | null = null;
    let session: Awaited<ReturnType<InstructionsService['sessionFor']>> | null = null;
    let current: LayerState & { node?: { id: string; path: string } | null };
    if (input.scope === 'team') {
      if (input.team === undefined) throw new ToolError('Name the team: team: "Marketing".');
      team = named(reach.open, input.team);
      if (!team) throw new ToolError(`${input.team} isn't a team ${caller.run ? 'this run' : 'you'} can reach.`);
      session = await this.instructions.sessionFor(caller.actor, reach.workspaceId, caller.agent, [team.rootId]);
      if (!session.writes(team.rootId)) throw new ToolError(`You can't change the ${team.name} folder, so you can't change its instructions.`);
      current = await this.instructions.teamLayer(session.session, team);
    } else {
      current = await this.instructions.stored(reach.workspaceId, input.scope, input.scope === 'personal' ? caller.actor.userId : null);
    }
    const name = layerName(input.scope, team?.name);
    if (input.baseVersion !== undefined && input.baseVersion !== current.version) throw new ToolError(staleMessage(name, input.baseVersion, current.version));
    let after: string;
    try {
      after = applyChange(current.content, change, name);
    } catch (error) {
      if (error instanceof ChangeError) throw new ToolError(error.message);
      throw error;
    }
    const problem = limitProblem(input.scope, after, name);
    if (problem) throw new ToolError(problem);

    const author: InstructionAuthor & { userId: string } = {
      userId: caller.actor.userId,
      name: displayName(caller.actor),
      agent: { id: caller.agent.id, name: caller.agent.name },
      device: null,
      runId: caller.actor.run?.id ?? null,
      connectionId: null,
    };
    const applyNow = async () => {
      try {
        const applied = await this.instructions.apply(
          { workspaceId: reach.workspaceId, scope: input.scope, team, userId: caller.actor.userId, change, baseVersion: current.version, reason: input.reason, author },
          session?.session,
        );
        // A run's change to a team's or the workspace's Guide says so in the run, with Undo ("Done · Undo").
        if (applied.changed && input.scope !== 'personal' && caller.run) {
          const runId = (await caller.run()).id;
          const layer =
            input.scope === 'workspace'
              ? ({ scope: 'workspace' } as const)
              : ({ scope: 'team', team: team?.name ?? '', path: current.node?.path ?? (team ? teamFilePath(team.name) : null), nodeId: current.node?.id ?? null } as const);
          this.runs.actionDone(runId, instructionsNotice(layer, current.version));
        }
        return json({ status: 'done', version: applied.version, ...(applied.changed ? {} : { note: 'Nothing changed: the text was already that.' }) });
      } catch (error) {
        if (error instanceof AppError) throw new ToolError(error.message);
        throw error;
      }
    };

    // The workspace's own instructions are its owners' and admins': a member's change, whatever their
    // rules say, is a request one of them approves (contracts/agents-anywhere.md, "Instructions").
    const memberAsksForWorkspace = input.scope === 'workspace' && reach.role === 'member';
    if (input.scope === 'personal' || (rule === 'allowed' && !memberAsksForWorkspace)) return applyNow();
    // Ask. The caller's person approves such changes themselves: a run waits for their own card.
    if (reach.role !== 'member' && caller.run) {
      const run = await caller.run();
      const held = await this.approvals.hold({
        run: { id: run.id, workspaceId: run.workspaceId, startedBy: run.startedBy, agentName: run.agent.name, harness: run.agent.harness },
        tool: UPDATE_TOOL,
        args: input as unknown as Record<string, unknown>,
        signal: caller.signal,
      });
      return held ?? applyNow();
    }
    const asked = await this.requests.ask({
      workspaceId: reach.workspaceId,
      scope: input.scope,
      team,
      asker: author,
      change,
      baseVersion: current.version,
      before: current.content,
      after,
      reason: input.reason,
    });
    return json({ status: 'waiting', requestId: asked.id, message: asked.message });
  }

  /** Content or patch, not both, and a reason. */
  private parse(input: UpdateInstructionsInput): InstructionChange {
    const hasContent = typeof input.content === 'string';
    const hasPatch = Array.isArray(input.patch);
    if (hasContent === hasPatch) throw new ToolError('Send content (the whole new text) or patch (replacements), not both and not neither.');
    if (!input.reason?.trim()) throw new ToolError('Say why in reason: one sentence, which the approval and the version show.');
    return hasContent ? { content: input.content! } : { patch: input.patch! };
  }
}
