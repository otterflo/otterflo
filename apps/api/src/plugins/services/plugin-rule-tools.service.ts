import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { ASK_WORDS, IS_ASK } from '../../chats/lib/last-message.js';
import { sentSignedIn } from '../../chats/lib/queued-messages.js';
import type { ChatMessage } from '../../chats/entities/chat-message.entity.js';
import { linksFrom } from '../../common/lib/app-links.js';
import { nameInQuotes, seenLine } from '../../common/lib/quoted-text.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { type CallRules, offUnder } from '../../mcp/lib/tool-gate.js';
import type { PolicyTools } from '../../plugin-policy/lib/policy.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { type ActionNotice, accountRuleNotice } from '../../runs/lib/action-notices.js';
import { settleRule } from '../lib/abilities.js';
import type { ConnectApi } from '../lib/connect-client.js';
import { CHANGE_PLUGIN_RULES, type ChangePluginRulesInput, type PluginRuleToolset } from '../lib/plugin-rule-tool.js';
import { errorResult, json } from '../lib/plugin-tools.js';
import type { AskedRules } from '../lib/rule-changes.js';
import { lineLabel, loggedTools } from '../lib/rule-log.js';
import { planRules, readChanges, readsAsAnother, ruleCard, type RulePlan, stillAsks } from '../lib/rule-plan.js';
import { type AccountRow, PluginAccountsService } from './plugin-accounts.service.js';
import { type PluginCaller, PluginCallsService } from './plugin-calls.service.js';

/** What a call would do, as the gate looked: its card is made from this, and it's saved only while this is so. */
interface Look {
  account: AccountRow;
  policy: PolicyTools;
  apis: ConnectApi[];
  asked: AskedRules;
  plan: RulePlan;
  /** Its person is asked first. */
  asks: boolean;
}

/** The tool, and the gate's part for it. */
export interface PluginRuleCalls extends PluginRuleToolset {
  /** How a call is ruled: at once, on a card of Otterflo's own words, or refused before anyone is asked. Null for every other tool. */
  rule: CallRules;
  /** Hears each rule a call changed, once that is saved: the run's chat shows it (contracts/agent-runs.md, "Events"). */
  onDone: ActionNotice | null;
}

/**
 * change_plugin_rules (contracts/plugins.md, "Asked for in a chat"): a person asks an agent in their
 * chat to change what agents may do with one of their app accounts. An agent never gives itself more:
 * a looser rule needs its person's yes to a card that names every change, whatever the mode or the
 * tool's rule. It is saved as that person, and only while the account is as the card had it.
 */
@Injectable()
export class PluginRuleToolsService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly calls: PluginCallsService,
    private readonly accounts: PluginAccountsService,
  ) {}

  /**
   * Whether a run has the tool: one its person started with a message of their own, signed in. Not a
   * routine's, a task's, a subagent's or one kept to a folder: nobody sits in front of those. Nor one
   * an API key or an agent started, or words Otterflo wrote in the person's name, such as "Ask Otterflo to fix".
   * Messages that waited for another run start one together: each of them counts.
   */
  async offered(run: Run): Promise<boolean> {
    if (run.kind !== 'chat' || !run.messageId || run.routineId || run.taskId || run.parentRunId || run.swarmId || run.writeScope || run.fixesCheck) return false;
    const starts: Array<Pick<ChatMessage, 'authorUserId' | 'authorAgent' | 'sentWith'> & { isAsk: boolean }> = await this.db.query(
      `SELECT m."author_user_id" AS "authorUserId", m."author_agent" AS "authorAgent", m."sent_with" AS "sentWith", ${IS_ASK} AS "isAsk" FROM "chat_messages" m
        WHERE m."id" = $1 OR m."started_run_id" = (SELECT f."started_run_id" FROM "chat_messages" f WHERE f."id" = $1)`,
      [run.messageId, ...ASK_WORDS],
    );
    return starts.length > 0 && starts.every((start) => !start.isAsk && start.authorUserId === run.startedBy && sentSignedIn(start));
  }

  /**
   * The tool for one request of such a run. `answeredFor`: the card its person allowed this very call
   * on, by its arguments.
   */
  for(caller: PluginCaller & { run: () => Promise<Run> }, answeredFor: (args: object) => { by: string } | null): PluginRuleCalls {
    const looks = new WeakMap<object, Look>();
    const url = async (account: AccountRow) => (await linksFrom(caller.links))?.pluginAccount(account) ?? null;
    /** Where a person makes a change no card can ask for. */
    const byHand = async (account: AccountRow) => {
      const page = await url(account);
      return `Your person can change it on the account's page${page ? `: ${page}` : ' in Plugins.'}`;
    };

    const look = async (input: ChangePluginRulesInput): Promise<Look> => {
      const { account, reach, policy } = await this.calls.accountFor(caller, input.plugin);
      const name = nameInQuotes(account.name);
      if (!this.accounts.manages(account, reach)) throw new ToolError(await this.whoCan(account));
      const apis = await this.accounts.apisOf(account);
      if (!apis.length) throw new ToolError(`Otterflo can't read what ${name} can do right now, so nothing was changed. Try again in a little while.`);
      const asked = readChanges(input.changes, { name: account.name, provider: account.provider, policy }, apis);
      const plan = planRules(account.provider, { rules: account.rules, api_rules: account.api_rules, policy }, asked, apis);
      if (plan.unsaid.length) {
        const tools = plan.unsaid.map((tool) => nameInQuotes(seenLine(tool.title) || tool.api, 120)).join(', ');
        throw new ToolError(`With that, agents could do something with ${tools} that they can't do now and that no line of a card would say, so nothing was changed. ${await byHand(account)}`);
      }
      const asks = plan.looser || ((await caller.strict?.()) ?? false) || ((await caller.askChanges?.()) ?? false);
      if (asks && plan.changes.length) {
        // Every account its person sees, not just those this run can use: they read the card, and may think of any of them.
        const seen = await this.accounts.seenBy(account.workspace_id, reach.userId, reach.role);
        if (readsAsAnother(account, seen.filter((other) => other.id !== account.id))) {
          throw new ToolError(`On a card ${name} reads the same as another account, so nobody could tell which one a yes is for, and nothing was changed. One of them needs another name first. ${await byHand(account)}`);
        }
      }
      return { account, policy, apis, asked, plan, asks };
    };

    const answer = async ({ account, policy, apis, asked }: Look, { after, changes }: RulePlan) => {
      const [strict, asksFirst, page] = await Promise.all([caller.strict?.(), caller.askChanges?.(), url(account)]);
      return json({
        account: { id: account.id, name: account.name, provider: account.provider, ...(page ? { url: page } : {}) },
        changed: changes.map(({ ability, api, label, from, to }) => ({ id: api ?? ability, label: lineLabel(label), from, to })),
        stillAsks: stillAsks({
          account: { ...after, policy },
          asked,
          tools: loggedTools(apis),
          plugins: settleRule(await caller.toolRule(), strict ?? false),
          asksFirst: asksFirst ?? false,
          strict: strict ?? false,
        }),
      });
    };

    const calls: PluginRuleCalls = {
      onDone: null,
      rule: async (tool, args, rules) => {
        if (tool !== CHANGE_PLUGIN_RULES) return null;
        if (offUnder(rules, tool)) return { rule: 'off' };
        try {
          const found = await look(args as unknown as ChangePluginRulesInput);
          const { account, plan, apis } = found;
          // It is so already: there is nothing to ask and nothing to save.
          if (!plan.changes.length) return { refusal: await answer(found, plan) };
          looks.set(args, found);
          if (!found.asks) return { rule: 'allowed' };
          const card = ruleCard(account, plan.changes, loggedTools(apis));
          if (!card) {
            throw new ToolError(plan.changes.length > 1 ? 'That is more than one card can say, so nothing was changed. Ask for fewer changes at a time.' : `No card has room for that, so nothing was changed. ${await byHand(account)}`);
          }
          return plan.looser ? { alwaysAsk: true, card } : { rule: 'ask', card };
        } catch (error) {
          // A call that can't be looked at is refused here: never a card made of the agent's own words.
          return { refusal: errorResult(error) };
        }
      },
      change: async (input) => {
        const run = await caller.run();
        const found = looks.get(input);
        looks.delete(input);
        if (!found || (found.asks && answeredFor(input)?.by !== run.startedBy)) throw new ToolError('Nobody said yes to this, so nothing was changed.');
        // What gives agents more is the person's own change, made with their yes. Anything else is the run's.
        const actor = found.plan.looser ? await this.person(run.startedBy, caller.workspaceId) : caller.actor;
        const done = actor && (await this.accounts.changeRules(actor, found, found.asked, { runId: run.id, card: found.asks }));
        if (!done) {
          throw new ToolError(`${nameInQuotes(found.account.name)} was changed in the meantime, so nothing was changed now. See its rules with list_plugins, and ask again if it's still wanted.`);
        }
        for (const _ of done.changes) calls.onDone?.(accountRuleNotice(found.account.id));
        return answer(found, done);
      },
    };
    return calls;
  }

  /** The person of a run, as they act signed in; null when they aren't in the workspace any more. */
  private async person(userId: string, workspaceId: string): Promise<Actor | null> {
    const rows: Array<{ id: string; name: string; email: string; image: string | null }> = await this.db.query(
      `SELECT u."id", u."name", u."email", u."image" FROM "users" u JOIN "workspace_members" m ON m."user_id" = u."id" AND m."workspace_id" = $2 WHERE u."id" = $1`,
      [userId, workspaceId],
    );
    const found = rows[0];
    return found ? { userId: found.id, name: found.name, email: found.email, image: found.image, apiKey: null, activeWorkspaceId: workspaceId } : null;
  }

  /** What an agent hears when its person only uses an account: who can change it, by name. */
  private async whoCan(account: AccountRow): Promise<string> {
    const rows: Array<{ name: string }> = await this.db.query(
      `SELECT u."name" FROM "workspace_members" m JOIN "users" u ON u."id" = m."user_id"
        WHERE m."workspace_id" = $1 AND m."role" IN ('owner', 'admin') AND trim(u."name") <> ''
        ORDER BY m."role" = 'owner' DESC, lower(u."name"), u."id" LIMIT 1`,
      [account.workspace_id],
    );
    return `Only owners and admins can change ${nameInQuotes(account.name)}.${rows[0] ? ` ${nameInQuotes(rows[0].name)} is one.` : ''}`;
  }
}
