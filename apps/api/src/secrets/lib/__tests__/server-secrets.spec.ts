import { describe, expect, it } from 'vitest';
import { maskSecrets, serverRefusal } from '../server-secrets.js';

describe('secrets on a server', () => {
  const team = { personal: false, plan: false };
  const personal = { personal: true, plan: true };

  it('sends to team servers by default, to personal ones only with all, and to none with none', () => {
    expect(serverRefusal('STRIPE_SECRET_KEY', team, 'team', 'Acme')).toBeNull();
    expect(serverRefusal('STRIPE_SECRET_KEY', personal, 'team', 'Acme')).toBe("Acme doesn't send secrets to personal servers");
    expect(serverRefusal('STRIPE_SECRET_KEY', personal, 'all', 'Acme')).toBeNull();
    expect(serverRefusal('STRIPE_SECRET_KEY', team, 'none', 'Acme')).toBe("Acme doesn't send secrets to servers");
  });

  it('never sends a model or plan credential to a plan run', () => {
    expect(serverRefusal('ANTHROPIC_API_KEY', personal, 'all', 'Acme')).toBe('a model or plan credential never goes to a plan run');
    expect(serverRefusal('OPENAI_API_KEY', team, 'team', 'Acme')).toBeNull();
  });

  it('masks each value and its escaped form, longest first, in strings and keys', () => {
    const secrets = [
      { name: 'STRIPE_SECRET_KEY', value: 'rk_live_abcdefgh' },
      { name: 'LONGER', value: 'rk_live_abcdefgh_and_more' },
      { name: 'QUOTED', value: 'pass"word12' },
      { name: 'SHORT', value: 'abc' },
    ];
    expect(
      maskSecrets(
        { text: 'key rk_live_abcdefgh_and_more then rk_live_abcdefgh', input: { 'rk_live_abcdefgh': ['x pass\\"word12 y', 'abc'] }, n: 3 },
        secrets,
      ),
    ).toEqual({
      text: 'key [secret: LONGER] then [secret: STRIPE_SECRET_KEY]',
      input: { '[secret: STRIPE_SECRET_KEY]': ['x [secret: QUOTED] y', 'abc'] },
      n: 3,
    });
    expect(maskSecrets({ a: 1 }, [])).toEqual({ a: 1 });
  });
});
