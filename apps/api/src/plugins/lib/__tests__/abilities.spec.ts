import { describe, expect, it } from 'vitest';
import { abilitiesOf, abilityOf, abilityTakes, defaultAbilityRule, groupOf, stricter } from '../abilities.js';

describe('abilities (contracts/plugins.md, "Rules")', () => {
  it('reads run and changes ask when nothing is set; ads spend only asks or is off', () => {
    expect(defaultAbilityRule('read')).toBe('allowed');
    for (const ability of ['draft', 'send', 'post', 'message', 'organize', 'delete', 'refund', 'spend', 'change'] as const) expect(defaultAbilityRule(ability)).toBe('ask');
    expect(abilityTakes('spend')).toEqual(['ask', 'off']);
    expect(abilityTakes('send')).toEqual(['allowed', 'ask', 'off']);
  });

  it('takes the stricter of two rules', () => {
    expect(stricter('allowed', 'ask')).toBe('ask');
    expect(stricter('off', 'ask')).toBe('off');
    expect(stricter('allowed', 'allowed')).toBe('allowed');
  });

  it("labels each provider's abilities as the boards do, with its headline change", () => {
    expect(abilitiesOf('gmail', 'hello@acme.example')).toEqual({
      abilities: [
        { id: 'read', label: 'Read email and attachments' },
        { id: 'draft', label: 'Write drafts' },
        { id: 'send', label: 'Send email and replies' },
        { id: 'organize', label: 'Archive, label and move' },
        { id: 'delete', label: 'Delete email' },
      ],
      headline: { ability: 'send', label: 'sending' },
    });
    expect(abilitiesOf('linkedin', 'Acme').abilities.map((ability) => ability.label)).toEqual([
      'Read posts, comments and stats',
      'Post and reply as Acme',
      'Delete posts and comments',
      'Send direct messages',
    ]);
    expect(abilitiesOf('google-ads', 'Acme').headline).toEqual({ ability: 'spend', label: 'spend changes' });
    expect(abilitiesOf('stripe', 'Acme').headline).toEqual({ ability: 'refund', label: 'refunds' });
    expect(abilitiesOf('something-new', 'x').abilities.map((ability) => ability.id)).toEqual(['read', 'change']);
  });

  it("takes each API's ability from the connect service; an unknown or mislabeled write is a change, so it asks", () => {
    expect(abilityOf({ ability: 'read', writes: 'never' })).toBe('read');
    expect(abilityOf({ ability: 'send', writes: 'always' })).toBe('send');
    expect(abilityOf({ ability: 'spend', writes: 'always' })).toBe('spend');
    expect(abilityOf({ ability: 'teleport', writes: 'always' })).toBe('change');
    expect(abilityOf({ ability: 'read', writes: 'always' })).toBe('change');
    // A `sometimes` API: the check says whether this input writes.
    expect(abilityOf({ ability: 'change', writes: 'sometimes' }, false)).toBe('read');
    expect(abilityOf({ ability: 'change', writes: 'sometimes' }, true)).toBe('change');
    expect(abilityOf({ ability: 'change', writes: 'sometimes' }, null)).toBe('change');
  });

  it('puts providers in W120 groups, and new ones in More', () => {
    expect(groupOf('gmail')).toBe('email');
    expect(groupOf('github')).toBe('dev_and_chat');
    expect(groupOf('postgres')).toBe('files_and_data');
    expect(groupOf('cloudflare')).toBe('more');
  });
});
