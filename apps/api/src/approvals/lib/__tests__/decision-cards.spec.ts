import { describe, expect, it } from 'vitest';
import { asksEveryTime } from '../decision-cards.js';

describe('cards that ask every time', () => {
  it("are a forced start's and a whole artboard's: no other card, nor one for layers", () => {
    const artboard = { tool: 'design_delete_nodes', input: { path: '/Marketing/Social posts', artboard: 'Story', oids: ['abc123', 'k3f9x2ab'] }, card: null };
    expect(asksEveryTime(artboard)).toBe(true);
    expect(asksEveryTime({ ...artboard, input: { ...artboard.input, oids: ['abc123'] } })).toBe(false);
    expect(asksEveryTime({ ...artboard, input: {} })).toBe(false);
    expect(asksEveryTime({ tool: 'start_helpers', input: {}, card: { kind: 'start', start: {}, forced: 'plan' } })).toBe(true);
    expect(asksEveryTime({ tool: 'start_helpers', input: {}, card: { kind: 'start', start: {}, forced: null } })).toBe(false);
    expect(asksEveryTime({ tool: 'write_file', input: { path: '/Marketing/plan.md' }, card: null })).toBe(false);
  });

  it("are those that change what agents may do with an app account, too: a yes is for what the card says, not for the next one", () => {
    expect(asksEveryTime({ tool: 'change_plugin_rules', input: { plugin: 'Acme Slack', changes: [{ ability: 'post', rule: 'allowed' }] }, card: null })).toBe(true);
    expect(asksEveryTime({ tool: 'change_plugin_rules', input: {} })).toBe(true);
    expect(asksEveryTime({ tool: 'run_plugin_api', input: { plugin: 'Acme Slack', api: 'slack.post' }, card: null })).toBe(false);
  });
});
