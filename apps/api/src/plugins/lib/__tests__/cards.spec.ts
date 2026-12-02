import { describe, expect, it } from 'vitest';
import { actionSummary, buildCard, ruleLabel } from '../cards.js';

const facts = {
  provider: 'imap',
  providerName: 'Email (IMAP)',
  accountName: 'hello@acme.example',
  agentName: 'Claude Code',
  api: { sku: 'imap.send', title: 'Send an email' },
  ability: 'send' as const,
  roles: { to: 'recipients', cc: 'cc', bcc: 'bcc', subject: 'subject', text: 'body' },
};

describe('write cards (W125)', () => {
  it('shows one email to three people as one card, every address shown (default 5)', () => {
    const inputs = ['Riley', 'Jamie', 'Morgan'].map((name, n) => ({
      to: [`${name.toLowerCase()}@${['globex', 'brightside', 'harbor'][n]}.example`],
      subject: 'Your Acme trial: a quick setup call?',
      text: `Hi ${name}, thanks for trying Acme this week.\nWant 15 minutes on Thursday?`,
    }));
    const card = buildCard({ ...facts, inputs });
    expect(card.title).toBe('Send this email to 3 people?');
    expect(card.details).toBe('Claude Code would send it through Email (IMAP) · hello@acme.example.');
    expect(card.preview).toMatchObject({
      kind: 'email',
      to: ['riley@globex.example', 'jamie@brightside.example', 'morgan@harbor.example'],
      subject: 'Your Acme trial: a quick setup call?',
      messages: 3,
      paths: { to: 'to', subject: 'subject', body: 'text' },
    });
    expect(card.notes).toEqual(['3 separate emails', 'first names filled in']);
  });

  it('names the one recipient of a single email', () => {
    expect(buildCard({ ...facts, inputs: [{ to: 'riley@globex.example', subject: 'Hi', text: 'Hello' }] }).title).toBe('Send this email to riley@globex.example?');
  });

  it('shows a post as it will appear, with its media and audience', () => {
    const card = buildCard({
      ...facts,
      provider: 'sample-app',
      providerName: 'Sample App',
      accountName: 'Acme',
      api: { sku: 'sample-app.create_post', title: 'Post on Sample App' },
      ability: 'post',
      roles: { text: 'text', media: 'media', visibility: 'visibility' },
      inputs: [{ text: 'Checkout is twice as fast this month.', media: [{ url: 'https://acme.example/release.png', alt: 'November release' }], visibility: 'public' }],
    });
    expect(card.title).toBe('Post to Sample App as Acme?');
    expect(card.preview).toMatchObject({ kind: 'post', as: 'Acme', text: 'Checkout is twice as fast this month.', visibility: 'public' });
    expect(card.notes).toEqual(['Text and 1 image · public']);
  });

  it('shows a chat post as a message to its channel', () => {
    const card = buildCard({ ...facts, provider: 'sample-app', providerName: 'Sample App', accountName: 'Acme', api: { sku: 'sample-app.post_message', title: 'Post in a channel' }, ability: 'post', roles: { channel: 'channel', text: 'text' }, inputs: [{ channel: '#support', text: 'On it.' }] });
    expect(card.title).toBe('Send a message in #support?');
    expect(card.preview).toEqual({ kind: 'message', to: '#support', text: 'On it.', paths: { to: 'channel', text: 'text' } });
  });

  it('shows an API without input roles as fields, whatever it does', () => {
    const card = buildCard({ ...facts, roles: null, inputs: [{ to: 'riley@globex.example', subject: 'Hi' }] });
    expect(card.preview.kind).toBe('fields');
  });

  it('shows anything else as fields', () => {
    const card = buildCard({ ...facts, provider: 'sample-app', providerName: 'Sample App', accountName: 'Acme', api: { sku: 'sample-app.update_budget', title: 'Change a budget' }, ability: 'spend', roles: { budgetId: 'target', amountMicros: 'amount' }, inputs: [{ budgetId: '42', amountMicros: 5_000_000 }] });
    expect(card.title).toBe('Change a budget as Acme?');
    expect(card.preview).toEqual({ kind: 'fields', rows: [{ label: 'budgetId', value: '42' }, { label: 'amountMicros', value: '5000000' }], paths: { budgetId: 'budgetId', amountMicros: 'amountMicros' } });
  });

  it('says which rule asked', () => {
    expect(ruleLabel('send', 'account')).toBe('sending email asks a person');
    expect(ruleLabel('spend', 'account')).toBe('spend changes always ask');
    expect(ruleLabel('read', 'tool')).toBe('every plugin call asks');
  });
});

describe('action summaries (W122)', () => {
  it('reads like the board: past tense when it ran', () => {
    const base = { provider: 'imap', providerName: 'Email (IMAP)', apiTitle: 'Send an email', items: 0 };
    expect(actionSummary({ ...base, ability: 'send', sku: 'imap.reply', inputs: [{ to: 'riley@globex.example' }], ran: true })).toBe('Sent a reply to riley@globex.example');
    expect(actionSummary({ ...base, ability: 'read', sku: 'imap.search', inputs: [{}], ran: true, items: 14 })).toBe('Read 14 emails');
    expect(actionSummary({ ...base, ability: 'draft', sku: 'imap.create_draft', inputs: [{}, {}, {}], ran: true })).toBe('Drafted 3 emails');
    expect(actionSummary({ ...base, ability: 'send', sku: 'imap.send', inputs: [{ to: ['a@acme.example', 'b@acme.example'] }], ran: false })).toBe('Send an email to a@acme.example and 1 more');
    // Anything but mail reads as its API's title.
    expect(actionSummary({ provider: 'notion', providerName: 'Notion', apiTitle: 'Search Notion', items: 3, ability: 'read', sku: 'notion.search', inputs: [{}], ran: true })).toBe('Search Notion');
    expect(actionSummary({ provider: 'notion', providerName: 'Notion', apiTitle: 'Create a page', items: 0, ability: 'change', sku: 'notion.pages.create', inputs: [{}, {}], ran: true })).toBe('Create a page (2 times)');
  });
});
