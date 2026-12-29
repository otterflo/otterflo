import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import type { Run } from '../../../runs/entities/run.entity.js';
import type { ConnectApi } from '../../lib/connect-client.js';
import { CHANGE_PLUGIN_RULES, type ChangePluginRulesInput } from '../../lib/plugin-rule-tool.js';
import type { AccountRow, PluginAccountsService } from '../plugin-accounts.service.js';
import type { PluginCallsService } from '../plugin-calls.service.js';
import { PluginRuleToolsService } from '../plugin-rule-tools.service.js';

const account = { id: 'account-1', workspace_id: 'ws', provider: 'slack', name: 'Acme Slack', rules: {}, api_rules: {} } as unknown as AccountRow;
const apis = [{ api: 'slack.messages.create', title: 'Post a message', ability: 'post', writes: 'always' }] as unknown as ConnectApi[];
const run = { id: 'run-1', startedBy: 'alex' } as Run;
/** The run itself: it acts with its token, as a key does. */
const itself = { userId: 'alex', apiKey: { id: 'run:run-1', name: 'Otterflo', workspaceId: 'ws' } } as Actor;

describe('change_plugin_rules, once its call goes through the gate (contracts/plugins.md, "Asked for in a chat")', () => {
  const saved = {
    after: { rules: { post: 'allowed' }, api_rules: {} },
    changes: [{ ability: 'post', api: null, label: 'Post and reply', from: 'ask', to: 'allowed' }],
    looser: true,
    unsaid: [],
  };
  const changeRules = vi.fn(async () => saved);
  /** The tool for one request of Alex's run, over fakes. `answeredFor`: who said yes to a call's card. */
  const tool = (answeredFor: (args: object) => { by: string } | null) =>
    new PluginRuleToolsService(
      { query: async () => [{ id: 'alex', name: 'Alex Morgan', email: 'alex@acme.example', image: null }] } as unknown as DataSource,
      { accountFor: async () => ({ account, reach: {}, policy: {} }) } as unknown as PluginCallsService,
      { manages: () => true, apisOf: async () => apis, seenBy: async () => [account], changeRules } as unknown as PluginAccountsService,
    ).for(
      { actor: itself, workspaceId: 'ws', agent: { id: 'otterflo', name: 'Otterflo' }, run: async () => run, toolRule: async () => 'allowed', held: null, signal: new AbortController().signal },
      answeredFor,
    );
  const asks = (): ChangePluginRulesInput & Record<string, unknown> => ({ plugin: 'Acme Slack', changes: [{ ability: 'post', rule: 'allowed' }] });

  it('gives agents more only with its person’s own yes to that very call, and once', async () => {
    const nobody = 'Nobody said yes to this, so nothing was changed.';
    const call = asks();
    // No answer, someone else's yes, and Alex's yes to another call with the same words.
    for (const answeredFor of [() => null, () => ({ by: 'sam' }), (args: object) => (args === call ? null : { by: 'alex' })]) {
      const calls = tool(answeredFor);
      expect(await calls.rule(CHANGE_PLUGIN_RULES, call, {})).toMatchObject({ alwaysAsk: true, card: { title: 'Change what agents may do in “Acme Slack”?' } });
      await expect(calls.change(call)).rejects.toThrow(nobody);
    }
    // One the gate didn't look at has no card.
    await expect(tool(() => ({ by: 'alex' })).change(call)).rejects.toThrow(nobody);
    expect(changeRules).not.toHaveBeenCalled();

    const calls = tool(() => ({ by: 'alex' }));
    await calls.rule(CHANGE_PLUGIN_RULES, call, {});
    expect(await calls.change(call)).not.toHaveProperty('isError');
    await expect(calls.change(call)).rejects.toThrow(nobody);
    expect(changeRules).toHaveBeenCalledTimes(1);
    // As the person who said yes, not as their run.
    expect(changeRules).toHaveBeenCalledWith(expect.objectContaining({ userId: 'alex', apiKey: null }), expect.anything(), expect.anything(), { runId: 'run-1', card: true });
  });
});
