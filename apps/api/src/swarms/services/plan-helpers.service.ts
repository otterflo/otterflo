import { Injectable } from '@nestjs/common';
import { findAgent } from '@otterflo/agent-registry';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { offNotice } from '../../machines/lib/machine-types.js';
import { MachinesService } from '../../machines/services/machines.service.js';
import { billingOf } from '../../run-locations/lib/places.js';
import { MACHINE_NAME } from '../../run-locations/services/places.service.js';
import { RunOrdersService } from '../../run-locations/services/run-orders.service.js';
import { macAccountsOf, macAgentOf, macPlanFor, servesOf } from '../../runners/lib/runner-types.js';
import { RunnersService } from '../../runners/services/runners.service.js';
import type { Run } from '../../runs/entities/run.entity.js';
import type { HelperCaller } from '../lib/helper-caller.js';
import { helperError } from '../lib/helper-errors.js';
import { type HelperPlan, type PlanSpot, planLeadProblem, planSpotOf, planWarning, sessionsAtOnce } from '../lib/plans.js';
import type { HelperPlace, HelpersEstimate } from '../lib/swarm-types.js';

/** A lead, as the plan checks read it: whom it acts for, and its run (a local agent has none). */
export interface PlanLead {
  workspaceId: string;
  personId: string;
  run: Run | null;
}

/** A helper's agent, as the plan checks read it. */
export interface PlanAgent {
  id: string;
  name: string;
  harness?: string | null;
}

/** A plan helper's place: what the call shows (`place`), and what its row keeps until its person answered (`plan`). */
export interface PlannedOnPlan {
  place: HelperPlace;
  plan: Omit<HelperPlan, 'answeredBy'>;
  harness: string | null;
}

const CLAUDE_CODE = 'claude-code';

/**
 * Agents a run starts on its person's own plan (contracts/agent-swarms.md, "Plans";
 * contracts/run-locations.md, "Agents a run starts on your plan"): the seven checks, at each start.
 *
 * 1. The workspace allows it (`helpers.plans`). 2. The person turned on `helpersOnMyPlan`.
 * 4. The lead runs on their Mac or cloud machine and the helper asked for the lead's place.
 * Without these the helper isn't a plan helper: it goes where any agent's start goes, on keys
 * (`candidate` answers null). 3. The lead is their own start. 5. Its agent is signed in there.
 * 6. The person answered the card themselves (`answeredBy`). These refuse with
 * `plan_not_allowed`, naming the rule. 7. The place's own limit holds: helpers over it wait there,
 * as any run does, and the card's warning counts its sessions at once. The Mac's and the machine's
 * own check 2 check the lead again when each helper's run starts (`RunPlanHelper`).
 */
@Injectable()
export class PlanHelpersService {
  constructor(
    private readonly settings: AgentSettingsService,
    private readonly orders: RunOrdersService,
    private readonly runners: RunnersService,
    private readonly machines: MachinesService,
  ) {}

  /**
   * Checks 1, 2 and 4: the lead's own Mac or cloud machine, for a helper that asked for its lead's
   * place (`where: "lead"`), when the workspace allows plans and the lead's person lets the agents
   * their runs start use their plan. Null: the helper is placed as any agent's start.
   */
  async candidate(lead: PlanLead, where: string): Promise<PlanSpot | null> {
    if (where !== 'lead' || !lead.run) return null;
    const spot = planSpotOf(lead.run);
    if (!spot) return null;
    const settings = await this.settings.helpers(lead.workspaceId);
    if (settings.plans !== 'allowed') return null;
    const order = await this.orders.valueFor(lead.workspaceId, lead.personId);
    return order.helpersOnMyPlan ? spot : null;
  }

  /** Whether that kind of place runs the agent on its person's plan at all: a Mac's agents for tasks, a machine's Claude Code. */
  runsAgent(spot: PlanSpot, agent: PlanAgent): boolean {
    const harness = harnessOf(agent);
    if (spot.kind === 'machine') return harness === CLAUDE_CODE;
    return !!macAgentOf(harness)?.kinds.includes('task');
  }

  /**
   * Checks 3 and 5 for a helper's agent at its lead's place: the plan helper's place, its plan's
   * words, or `plan_not_allowed` naming the rule that refuses it. Call `runsAgent` first.
   */
  async place(lead: PlanLead, spot: PlanSpot, agent: PlanAgent): Promise<PlannedOnPlan> {
    const run = lead.run;
    const problem = run ? planLeadProblem(run, lead.personId, spot) : 'Only a run started by its person can lend them their plan.';
    if (problem) throw helperError('plan_not_allowed', problem, { rule: 'lead' });
    const harness = harnessOf(agent);
    if (spot.kind === 'machine') {
      const machine = await this.machines.liveOf(lead.workspaceId, lead.personId);
      if (!machine || machine.id !== spot.id) throw helperError('plan_not_allowed', "This run's cloud machine is gone, so its helpers can't use the plan there.", { rule: 'place' });
      const off = offNotice(machine);
      if (off) throw helperError('plan_not_allowed', off.message, { rule: 'place' });
      if (machine.signIn !== 'signed_in') {
        throw helperError('plan_not_allowed', `${agent.name} isn't signed in on the cloud machine. Its person signs in there first, or start the helper with where: cloud.`, { rule: 'agent' });
      }
      return { place: { where: 'machine', name: MACHINE_NAME, billing: billingOf('machine') }, plan: { where: 'machine', name: MACHINE_NAME, planName: 'Your Claude plan' }, harness };
    }
    const mac = await this.runners.macOf(lead.workspaceId, spot.id, lead.personId);
    if (!mac) throw helperError('plan_not_allowed', "This run's Mac doesn't run tasks any more, so its helpers can't use the plan there.", { rule: 'place' });
    const accounts = macAccountsOf(mac.serves);
    const account = harness && accounts && Object.hasOwn(accounts, harness) ? accounts[harness] : null;
    const signedIn = !!harness && servesOf(mac.serves).agents.includes(harness) && !!(account?.email || account?.method || account?.plan);
    if (!signedIn) {
      throw helperError('plan_not_allowed', `${agent.name} isn't signed in on ${mac.name}. Its person signs in there first, or start the helper with where: cloud.`, { rule: 'agent' });
    }
    const planName = macPlanFor(harness, accounts);
    return { place: { where: spot.where, name: mac.name, billing: billingOf('mac') }, plan: { where: spot.where, name: mac.name, planName }, harness };
  }

  /**
   * Check 6: the call's own card, answered by the lead's person themselves (the MCP server says so
   * on the caller). Returns who answered; `plan_not_allowed` otherwise, whatever the run's mode.
   */
  answeredBy(lead: PlanLead, caller: HelperCaller): string {
    const answered = caller.kind === 'run' ? caller.answered : null;
    if (!answered || answered.by !== lead.personId) {
      throw helperError(
        'plan_not_allowed',
        "A helper on its person's own plan starts only from a card that person answers themselves. Ask again with start_helpers, or start it with where: cloud.",
        { rule: 'card' },
      );
    }
    return answered.by;
  }

  /**
   * The estimate's `plan` and the card's warning (check 7's sessions at once), for the plan helpers
   * of one call; null when it starts none.
   */
  warning(planned: ReadonlyArray<PlannedOnPlan | null>, spot: PlanSpot | null): { plan: NonNullable<HelpersEstimate['plan']>; words: string } | null {
    const onPlan = planned.filter((item): item is PlannedOnPlan => !!item);
    if (!onPlan.length || !spot) return null;
    const first = onPlan[0]!;
    const atOnce = sessionsAtOnce(spot.kind, onPlan.length);
    const name = first.plan.planName ?? 'Your own plan';
    return { plan: { name, sessionsAtOnce: atOnce }, words: planWarning({ helpers: onPlan.length, planName: name, sessionsAtOnce: atOnce, harness: first.harness }) };
  }
}

/** An agent's harness: its own, else the registry's. */
function harnessOf(agent: PlanAgent): string | null {
  return agent.harness ?? findAgent(agent.id)?.harness ?? null;
}
