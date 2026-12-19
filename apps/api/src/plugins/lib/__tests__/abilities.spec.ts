import { describe, expect, it } from 'vitest';
import { abilitiesOf, abilitiesWithApis, abilityLabel, abilityOf, abilityTakes, defaultAbilityRule, groupOf, settleRule, stricter } from '../abilities.js';

describe('abilities (contracts/plugins.md, "Rules")', () => {
  it('reads, drafts and organizing run when nothing is set, and other changes ask; ads spend only asks or is off', () => {
    for (const ability of ['read', 'draft', 'organize'] as const) expect(defaultAbilityRule(ability), ability).toBe('allowed');
    for (const ability of ['send', 'post', 'message', 'delete', 'refund', 'spend', 'change'] as const) expect(defaultAbilityRule(ability), ability).toBe('ask');
    // Ask before changes and Accept edits: every change asks, as before Auto.
    expect(defaultAbilityRule('read', true)).toBe('allowed');
    for (const ability of ['draft', 'organize', 'send'] as const) expect(defaultAbilityRule(ability, true), ability).toBe('ask');
    expect(abilityTakes('spend')).toEqual(['ask', 'off']);
    expect(abilityTakes('send')).toEqual(['allowed', 'needs_approval', 'ask', 'off']);
  });

  it('settles Needs approval by mode: it runs in Auto and asks in the modes where changes ask', () => {
    expect(settleRule('needs_approval', false)).toBe('allowed');
    expect(settleRule('needs_approval', true)).toBe('ask');
    for (const strict of [false, true]) {
      expect(settleRule('allowed', strict)).toBe('allowed');
      expect(settleRule('ask', strict)).toBe('ask');
      expect(settleRule('off', strict)).toBe('off');
    }
  });

  it('takes the stricter of two rules', () => {
    expect(stricter('allowed', 'ask')).toBe('ask');
    expect(stricter('off', 'ask')).toBe('off');
    expect(stricter('allowed', 'allowed')).toBe('allowed');
    expect(stricter('needs_approval', 'allowed')).toBe('needs_approval');
    expect(stricter('needs_approval', 'ask')).toBe('ask');
  });

  it("labels each provider's abilities as the boards do, with its headline change", () => {
    expect(abilitiesOf('imap')).toEqual({
      abilities: [
        { id: 'read', label: 'Read email and attachments' },
        { id: 'draft', label: 'Write drafts' },
        { id: 'send', label: 'Send email and replies' },
        { id: 'organize', label: 'Archive, label and move' },
        { id: 'delete', label: 'Delete email' },
      ],
      headline: { ability: 'send', label: 'sending' },
    });
    expect(abilitiesOf('notion')).toEqual({
      abilities: [
        { id: 'read', label: 'Read pages and databases' },
        { id: 'change', label: 'Create and edit pages' },
      ],
      headline: { ability: 'change', label: 'changes' },
    });
    // Any other provider, a removed one among them: the generic words.
    expect(abilitiesOf('something-new')).toEqual({
      abilities: [
        { id: 'read', label: 'Read' },
        { id: 'change', label: 'Make changes' },
      ],
      headline: { ability: 'change', label: 'changes' },
    });
    expect(abilitiesOf('slack').abilities.map((ability) => ability.label)).toEqual(['Read', 'Make changes']);
  });

  it('adds the abilities its APIs carry that its provider does not list, in order, with the generic words', () => {
    expect(abilitiesWithApis('something-new', ['spend', 'read', 'post', 'change'])).toEqual([
      { id: 'read', label: 'Read' },
      { id: 'change', label: 'Make changes' },
      { id: 'post', label: 'Post and reply' },
      { id: 'spend', label: 'Change budgets and spend' },
    ]);
    // A change beyond a provider's own list is "Other changes".
    expect(abilitiesWithApis('imap', ['read', 'send', 'change']).map((ability) => ability.label)).toEqual([
      'Read email and attachments',
      'Write drafts',
      'Send email and replies',
      'Archive, label and move',
      'Delete email',
      'Other changes',
    ]);
    expect(abilityLabel('notion', 'change')).toBe('Create and edit pages');
    expect(abilityLabel('imap', 'change')).toBe('Other changes');
    expect(abilityLabel('something-new', 'refund')).toBe('Refund payments');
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
    expect(groupOf('imap')).toBe('email');
    expect(groupOf('github')).toBe('dev_and_chat');
    expect(groupOf('notion')).toBe('files_and_data');
    expect(groupOf('postgres')).toBe('files_and_data');
    expect(groupOf('cloudflare')).toBe('more');
  });
});
