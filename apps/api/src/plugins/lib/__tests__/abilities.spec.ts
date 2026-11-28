import { describe, expect, it } from 'vitest';
import { abilitiesOf, abilityOfApi, abilityTakes, defaultAbilityRule, groupOf, stricter } from '../abilities.js';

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

  it('gives each API an ability by its SKU; an unknown write is a change, so it asks', () => {
    expect(abilityOfApi('gmail', 'gmail.search', false)).toBe('read');
    expect(abilityOfApi('gmail', 'gmail.send', true)).toBe('send');
    expect(abilityOfApi('gmail', 'gmail.send_draft', true)).toBe('send');
    expect(abilityOfApi('imap', 'imap.reply', true)).toBe('send');
    expect(abilityOfApi('gmail', 'gmail.create_draft', true)).toBe('draft');
    expect(abilityOfApi('imap', 'imap.update_flags', true)).toBe('organize');
    expect(abilityOfApi('gmail', 'gmail.delete_message', true)).toBe('delete');
    expect(abilityOfApi('gmail', 'gmail.create_filter', true)).toBe('change');
    expect(abilityOfApi('linkedin', 'linkedin.create_post', true)).toBe('post');
    expect(abilityOfApi('x', 'x.send_message', true)).toBe('message');
    expect(abilityOfApi('slack', 'slack.post_message', true)).toBe('post');
    expect(abilityOfApi('google-ads', 'google-ads.update_campaign_budget', true)).toBe('spend');
    expect(abilityOfApi('stripe', 'stripe.create_refund', true)).toBe('refund');
    expect(abilityOfApi('google-analytics', 'google-analytics.delete_key_event', true)).toBe('change');
  });

  it('puts providers in W120 groups, and new ones in More', () => {
    expect(groupOf('gmail')).toBe('email');
    expect(groupOf('github')).toBe('dev_and_chat');
    expect(groupOf('postgres')).toBe('files_and_data');
    expect(groupOf('cloudflare')).toBe('more');
  });
});
