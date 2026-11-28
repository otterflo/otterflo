import { describe, expect, it } from 'vitest';
import { actionSummary, buildCard, ruleLabel } from '../cards.js';

const facts = {
  provider: 'gmail',
  providerName: 'Gmail',
  accountName: 'hello@acme.example',
  agentName: 'Claude Code',
  api: { sku: 'gmail.send', title: 'Send an email' },
  ability: 'send' as const,
  roles: { to: 'recipients', cc: 'cc', bcc: 'bcc', subject: 'subject', text: 'body' },
};

describe('write cards (W125)', () => {
  it('shows one email to three people as one card, every address shown (default 5)', () => {
    const inputs = ['Riley', 'Jamie', 'Morgan'].map((name, n) => ({
      to: [`${name.toLowerCase()}@${['northwind', 'brightside', 'harbor'][n]}.example`],
      subject: 'Your Acme trial: a quick setup call?',
      text: `Hi ${name}, thanks for trying Acme this week.\nWant 15 minutes on Thursday?`,
    }));
    const card = buildCard({ ...facts, inputs });
    expect(card.title).toBe('Send this email to 3 people?');
    expect(card.details).toBe('Claude Code would send it through Gmail · hello@acme.example.');
    expect(card.preview).toMatchObject({
      kind: 'email',
      to: ['riley@northwind.example', 'jamie@brightside.example', 'morgan@harbor.example'],
      subject: 'Your Acme trial: a quick setup call?',
      messages: 3,
      paths: { to: 'to', subject: 'subject', body: 'text' },
    });
    expect(card.notes).toEqual(['3 separate emails', 'first names filled in']);
  });

  it('names the one recipient of a single email', () => {
    expect(buildCard({ ...facts, inputs: [{ to: 'riley@northwind.example', subject: 'Hi', text: 'Hello' }] }).title).toBe('Send this email to riley@northwind.example?');
  });

  it('shows a post as it will appear, with its media and audience', () => {
    const card = buildCard({
      ...facts,
      provider: 'linkedin',
      providerName: 'LinkedIn',
      accountName: 'Acme',
      api: { sku: 'linkedin.create_post', title: 'Post to LinkedIn' },
      ability: 'post',
      roles: { text: 'text', media: 'media', visibility: 'visibility' },
      inputs: [{ text: 'Checkout is twice as fast this month.', media: [{ url: 'https://acme.example/release.png', alt: 'November release' }], visibility: 'public' }],
    });
    expect(card.title).toBe('Post to LinkedIn as Acme?');
    expect(card.preview).toMatchObject({ kind: 'post', as: 'Acme', text: 'Checkout is twice as fast this month.', visibility: 'public' });
    expect(card.notes).toEqual(['Text and 1 image · public']);
  });

  it('shows a chat post as a message to its channel', () => {
    const card = buildCard({ ...facts, provider: 'slack', providerName: 'Slack', accountName: 'Acme', api: { sku: 'slack.post_message', title: 'Post in a channel' }, ability: 'post', roles: { channel: 'channel', text: 'text' }, inputs: [{ channel: '#support', text: 'On it.' }] });
    expect(card.title).toBe('Send a message in #support?');
    expect(card.preview).toEqual({ kind: 'message', to: '#support', text: 'On it.', paths: { to: 'channel', text: 'text' } });
  });

  it('shows an API without input roles as fields, whatever it does', () => {
    const card = buildCard({ ...facts, roles: null, inputs: [{ to: 'riley@northwind.example', subject: 'Hi' }] });
    expect(card.preview.kind).toBe('fields');
  });

  it('shows anything else as fields', () => {
    const card = buildCard({ ...facts, provider: 'google-ads', providerName: 'Google Ads', accountName: 'Acme', api: { sku: 'google-ads.update_campaign_budget', title: 'Change a campaign budget' }, ability: 'spend', roles: { campaignId: 'target', amountMicros: 'amount' }, inputs: [{ campaignId: '42', amountMicros: 5_000_000 }] });
    expect(card.title).toBe('Change a campaign budget as Acme?');
    expect(card.preview).toEqual({ kind: 'fields', rows: [{ label: 'campaignId', value: '42' }, { label: 'amountMicros', value: '5000000' }], paths: { campaignId: 'campaignId', amountMicros: 'amountMicros' } });
  });

  it('says which rule asked', () => {
    expect(ruleLabel('send', 'account')).toBe('sending email asks a person');
    expect(ruleLabel('spend', 'account')).toBe('spend changes always ask');
    expect(ruleLabel('read', 'tool')).toBe('every plugin call asks');
  });
});

describe('action summaries (W122)', () => {
  it('reads like the board: past tense when it ran', () => {
    const base = { provider: 'gmail', providerName: 'Gmail', apiTitle: 'Send an email', items: 0 };
    expect(actionSummary({ ...base, ability: 'send', sku: 'gmail.reply', inputs: [{ to: 'riley@northwind.example' }], ran: true })).toBe('Sent a reply to riley@northwind.example');
    expect(actionSummary({ ...base, ability: 'read', sku: 'gmail.search', inputs: [{}], ran: true, items: 14 })).toBe('Read 14 emails');
    expect(actionSummary({ ...base, ability: 'draft', sku: 'gmail.create_draft', inputs: [{}, {}, {}], ran: true })).toBe('Drafted 3 emails');
    expect(actionSummary({ ...base, ability: 'send', sku: 'gmail.send', inputs: [{ to: ['a@acme.example', 'b@acme.example'] }], ran: false })).toBe('Send an email to a@acme.example and 1 more');
  });
});
