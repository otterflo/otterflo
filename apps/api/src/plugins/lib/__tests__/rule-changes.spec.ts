import { describe, expect, it } from 'vitest';
import { type AbilityId, PLUGIN_RULES, type PluginRule } from '../abilities.js';
import { type AskedRules, looserAccountRules, looserCalls, namesOtherServers, rulesAsked, widerUse } from '../rule-changes.js';

const APIS = [
  { api: 'app.items', ability: 'read', writes: 'never' as const },
  { api: 'app.request', ability: 'change', writes: 'sometimes' as const },
  { api: 'app.draft', ability: 'draft', writes: 'always' as const },
  { api: 'app.send', ability: 'send', writes: 'always' as const },
  { api: 'app.budget', ability: 'spend', writes: 'always' as const },
];
const looser = (before: { rules?: Record<string, string>; apis?: Record<string, string> }, after: { rules?: Record<string, string>; apis?: Record<string, string> }, apis = APIS) =>
  looserAccountRules({ rules: before.rules ?? {}, api_rules: before.apis ?? {} }, { rules: after.rules ?? {}, api_rules: after.apis ?? {} }, apis);

/** From the strictest to the loosest, and what an ability with no rule counts as. */
const RANK: Record<PluginRule, number> = { off: 0, ask: 1, needs_approval: 2, allowed: 3 };
const UNSET: Array<[AbilityId, PluginRule]> = [
  ['read', 'allowed'],
  ['draft', 'needs_approval'],
  ['send', 'ask'],
  ['change', 'ask'],
];
const CHOICES = [null, ...PLUGIN_RULES];
const one = (key: string, rule: PluginRule | null): Record<string, string> => (rule ? { [key]: rule } : {});

describe("a change of an account's rules", () => {
  it.each(UNSET)('counts %s with no rule as %s, and every pair of rules by their order', (ability, unset) => {
    for (const before of CHOICES) {
      for (const after of CHOICES) {
        const more = RANK[after ?? unset] > RANK[before ?? unset];
        expect(looser({ rules: one(ability, before) }, { rules: one(ability, after) }), `${ability}: ${before} > ${after}`).toBe(more);
      }
    }
  });

  it("counts a tool's own rule the same way, and none as its ability's, but doesn't lose its Ask or Off", () => {
    for (const ability of PLUGIN_RULES) {
      for (const before of CHOICES) {
        for (const after of CHOICES) {
          const more = RANK[after ?? ability] > RANK[before ?? ability] || (after === null && (before === 'ask' || before === 'off'));
          const rules = { send: ability };
          expect(looser({ rules, apis: one('app.send', before) }, { rules, apis: one('app.send', after) }), `send ${ability}, its tool: ${before} > ${after}`).toBe(more);
        }
      }
    }
  });

  it('counts an ability and its tool together by what each of them gets', () => {
    // The ability is stricter and the tool opens beside it.
    expect(looser({ rules: { send: 'ask' }, apis: { 'app.send': 'off' } }, { rules: { send: 'off' }, apis: { 'app.send': 'ask' } })).toBe(true);
    // The tool keeps its Ask, but the next tool of the ability would run.
    expect(looser({ rules: { send: 'ask' } }, { rules: { send: 'allowed' }, apis: { 'app.send': 'ask' } })).toBe(true);
    // One rule stricter and another looser.
    expect(looser({ rules: { send: 'ask', read: 'ask' } }, { rules: { send: 'off', read: 'allowed' } })).toBe(true);
    // Its own Ask or Off goes: its ability holds it for now, and wouldn't once someone opens that.
    expect(looser({ rules: { send: 'ask' }, apis: { 'app.send': 'ask' } }, { rules: { send: 'off' } })).toBe(true);
    expect(looser({ rules: { send: 'off' }, apis: { 'app.send': 'off' } }, { rules: { send: 'off' } })).toBe(true);
    expect(looser({ rules: { send: 'ask' }, apis: { 'app.send': 'needs_approval' } }, { rules: { send: 'ask' } })).toBe(false);
    expect(looser({ apis: { 'app.send': 'allowed' } }, {})).toBe(false);
  });

  it('counts a tool that only sometimes changes something as a change and as a read', () => {
    const rules = { change: 'ask', read: 'off' };
    // As a change it asks either way; a call that only reads was Off and would ask.
    expect(looser({ rules }, { rules, apis: { 'app.request': 'ask' } })).toBe(true);
    expect(looser({ rules }, { rules, apis: { 'app.request': 'off' } })).toBe(false);
  });

  it('passes over a rule that never applies: spend takes Ask and Off only', () => {
    expect(looser({}, { rules: { spend: 'allowed' } })).toBe(false);
    expect(looser({ rules: { spend: 'off' } }, { rules: { spend: 'allowed' } })).toBe(true);
    expect(looser({ rules: { spend: 'off' } }, {})).toBe(true);
  });

  it("counts any change when its provider's tools aren't known, and no change never", () => {
    expect(looser({ rules: { send: 'ask' } }, { rules: { send: 'off' } }, [])).toBe(true);
    expect(looser({ rules: { send: 'ask' }, apis: { 'app.send': 'off' } }, { rules: { send: 'ask' }, apis: { 'app.send': 'off' } }, [])).toBe(false);
  });
});

describe('where an account’s new rules give agents more', () => {
  /** "app.send send: allowed", or "* send: …" for the ability itself; the modes where changes ask apart. */
  const opened = (before: { rules?: Record<string, string>; apis?: Record<string, string> }, after: { rules?: Record<string, string>; apis?: Record<string, string> }, strict = false) =>
    looserCalls({ rules: before.rules ?? {}, api_rules: before.apis ?? {} }, { rules: after.rules ?? {}, api_rules: after.apis ?? {} }, APIS)
      .filter((call) => call.strict === strict)
      .map((call) => `${call.api ?? '*'} ${call.ability}: ${call.rule}`);

  it('names an ability and the tools that follow it', () => {
    expect(opened({}, { rules: { send: 'allowed' } })).toEqual(['* send: allowed', 'app.send send: allowed']);
    expect(opened({}, { rules: { send: 'off' } })).toEqual([]);
    // Allow in Auto runs in Auto, and asks where changes ask.
    expect(opened({}, { rules: { send: 'needs_approval' } })).toEqual(['* send: allowed', 'app.send send: allowed']);
    expect(opened({}, { rules: { send: 'needs_approval' } }, true)).toEqual([]);
    // A draft runs in Auto already: Always allow opens it where changes ask.
    expect(opened({}, { rules: { draft: 'allowed' } })).toEqual([]);
    expect(opened({}, { rules: { draft: 'allowed' } }, true)).toEqual(['* draft: allowed', 'app.draft draft: allowed']);
  });

  it('names a tool that keeps a rule of its own only when that rule gets looser', () => {
    expect(opened({ apis: { 'app.send': 'off' } }, { rules: { send: 'allowed' }, apis: { 'app.send': 'off' } })).toEqual(['* send: allowed']);
    expect(opened({ apis: { 'app.send': 'off' } }, { apis: { 'app.send': 'ask' } })).toEqual(['app.send send: ask']);
  });

  it('names reading apart, for a tool that only sometimes changes something', () => {
    expect(opened({ rules: { read: 'off' } }, {})).toEqual(['* read: allowed', 'app.items read: allowed', 'app.request read: allowed']);
    expect(opened({ rules: { change: 'allowed', read: 'off' } }, { rules: { change: 'allowed', read: 'off' }, apis: { 'app.request': 'ask' } })).toEqual(['app.request read: ask']);
  });
});

describe('the rules after what an agent was asked to change', () => {
  const after = (account: { rules?: Record<string, string>; apis?: Record<string, string> }, asked: { rules?: AskedRules['rules']; apis?: AskedRules['apiRules'] }) => {
    const { rules, api_rules } = rulesAsked({ rules: account.rules ?? {}, api_rules: account.apis ?? {} }, { rules: asked.rules ?? {}, apiRules: asked.apis ?? {} }, APIS);
    return { rules, apis: api_rules };
  };

  it("sets an ability's rule, and not one it has already", () => {
    expect(after({}, { rules: { send: 'allowed' } })).toEqual({ rules: { send: 'allowed' }, apis: {} });
    expect(after({ rules: { send: 'off', read: 'ask' } }, { rules: { send: 'ask' } })).toEqual({ rules: { send: 'ask', read: 'ask' }, apis: {} });
    // As they are with none set: nothing to set.
    expect(after({}, { rules: { read: 'allowed', send: 'ask', draft: 'needs_approval' } })).toEqual({ rules: {}, apis: {} });
  });

  it('leaves every tool nobody named its own rule, also when its ability gets the same one', () => {
    expect(after({ apis: { 'app.send': 'off', 'app.items': 'ask' } }, { rules: { send: 'allowed' } })).toEqual({ rules: { send: 'allowed' }, apis: { 'app.send': 'off', 'app.items': 'ask' } });
    expect(after({ apis: { 'app.send': 'off' } }, { rules: { send: 'off' } })).toEqual({ rules: { send: 'off' }, apis: { 'app.send': 'off' } });
  });

  it('gives a tool a rule of its own, unless it follows its ability to the same one', () => {
    expect(after({}, { apis: { 'app.send': 'off' } })).toEqual({ rules: {}, apis: { 'app.send': 'off' } });
    expect(after({}, { apis: { 'app.send': 'ask' } })).toEqual({ rules: {}, apis: {} });
    // Its ability opens in the same call: Ask first has to be its own then.
    expect(after({}, { rules: { send: 'allowed' }, apis: { 'app.send': 'ask' } })).toEqual({ rules: { send: 'allowed' }, apis: { 'app.send': 'ask' } });
    expect(after({}, { rules: { send: 'allowed' }, apis: { 'app.send': 'allowed' } })).toEqual({ rules: { send: 'allowed' }, apis: {} });
  });

  it('keeps a stricter rule asked for on the tool, so its ability opening later leaves it', () => {
    expect(after({ apis: { 'app.send': 'off' } }, { apis: { 'app.send': 'ask' } })).toEqual({ rules: {}, apis: { 'app.send': 'ask' } });
    expect(after({ rules: { send: 'allowed' }, apis: { 'app.send': 'allowed' } }, { rules: { send: 'ask' }, apis: { 'app.send': 'ask' } })).toEqual({ rules: { send: 'ask' }, apis: { 'app.send': 'ask' } });
    // Opened as far as its ability is: it follows again, and what tightens the ability tightens it too.
    expect(after({ rules: { send: 'allowed' }, apis: { 'app.send': 'off' } }, { apis: { 'app.send': 'allowed' } })).toEqual({ rules: { send: 'allowed' }, apis: {} });
    // It has the rule already: as it is stored.
    expect(after({ rules: { send: 'allowed' }, apis: { 'app.send': 'allowed' } }, { apis: { 'app.send': 'allowed' } })).toEqual({ rules: { send: 'allowed' }, apis: { 'app.send': 'allowed' } });
  });

  it('replaces a stored rule that never held, and touches nothing it was given', () => {
    const account = { rules: { send: 'ask' }, api_rules: { 'app.budget': 'allowed' } };
    expect(rulesAsked(account, { rules: { send: 'off' }, apiRules: { 'app.budget': 'off' } }, APIS)).toEqual({ rules: { send: 'off' }, api_rules: { 'app.budget': 'off' } });
    expect(account).toEqual({ rules: { send: 'ask' }, api_rules: { 'app.budget': 'allowed' } });
  });
});

describe('who may use a plugin', () => {
  const wider = (before: string[], after: string[]) => {
    const entries = (list: string[]) => list.map((path) => ({ teamId: path.split('/')[0]!, subpath: path.split('/').slice(1).join('/') || null }));
    return widerUse(entries(before), entries(after));
  };

  it('grows with a team or a folder that nothing covered', () => {
    expect(wider(['sales'], ['sales', 'marketing'])).toBe(true);
    expect(wider(['sales'], ['marketing'])).toBe(true);
    expect(wider(['sales'], ['general'])).toBe(true);
    expect(wider(['general'], ['general', 'sales'])).toBe(true);
    expect(wider(['sales/Leads'], ['sales'])).toBe(true);
    expect(wider(['sales/Leads'], ['sales/Leads', 'sales/Contracts'])).toBe(true);
    expect(wider(['sales/Leads'], ['sales/Lead'])).toBe(true);
    expect(wider(['sales/Leads'], ['sales/Leads old'])).toBe(true);
    expect(wider(['sales/Leads/2026'], ['sales/Leads'])).toBe(true);
    expect(wider(['sales/Leads'], ['marketing/Leads'])).toBe(true);
    expect(wider([], ['sales'])).toBe(true);
  });

  it("doesn't with the same, fewer, or a folder inside one it had", () => {
    expect(wider(['sales', 'marketing'], ['marketing', 'sales'])).toBe(false);
    expect(wider(['sales', 'marketing'], ['sales'])).toBe(false);
    expect(wider(['sales'], ['sales/Leads', 'sales/Contracts'])).toBe(false);
    expect(wider(['sales/Leads'], ['sales/leads/2026'])).toBe(false);
    expect(wider(['sales'], [])).toBe(false);
  });
});

describe("a mailbox's servers", () => {
  const imap = { host: 'imap.acme.example', port: 993, security: 'tls' as const, username: null };
  const smtp = { host: 'smtp.acme.example', port: 465, security: 'tls' as const, username: null };
  const mail = { email: 'sales@acme.example', displayName: 'Acme Sales', imap, smtp };

  it('are others with another host, port, security or user name', () => {
    for (const change of [{ host: 'imap.other.example' }, { port: 143 }, { security: 'starttls' as const }, { username: 'ceo@acme.example' }]) {
      expect(namesOtherServers(mail, { ...mail, imap: { ...imap, ...change } })).toBe(true);
      expect(namesOtherServers(mail, { ...mail, smtp: { ...smtp, ...change } })).toBe(true);
    }
    expect(namesOtherServers({ ...mail, smtp: null }, mail)).toBe(true);
  });

  it('are the same with another display name, or without the sending one', () => {
    expect(namesOtherServers(mail, { ...mail, displayName: null, imap: { username: null, security: 'tls', port: 993, host: 'imap.acme.example' } })).toBe(false);
    expect(namesOtherServers(mail, { ...mail, smtp: null })).toBe(false);
  });
});
