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

  it('says a batch is different emails when more than the name in the greeting differs', () => {
    const invoice = (name: string, at: string, text: string) => ({ to: [`${name.toLowerCase()}@${at}.example`], subject: 'Your invoice', text });
    const amounts = buildCard({ ...facts, inputs: [invoice('Riley', 'globex', 'Hi Riley, your invoice is $4,200.\n\nThanks'), invoice('Jamie', 'brightside', 'Hi Jamie, your invoice is $310.\n\nThanks')] });
    expect(amounts.title).toBe('Send 2 different emails to 2 people?');
    expect(amounts.notes).toEqual(['2 separate emails']);
    // One word of the first line, and no name: said as it is.
    const answers = buildCard({ ...facts, inputs: [invoice('Riley', 'globex', 'Your refund is approved.'), invoice('Jamie', 'brightside', 'Your refund is denied.')] });
    expect(answers.title).toBe('Send 2 different emails to 2 people?');
    expect(answers.notes).toEqual(['2 separate emails']);
    // The subject, a file or any other field in only one of them.
    const same = [invoice('Riley', 'globex', 'Attached.'), invoice('Jamie', 'brightside', 'Attached.')];
    for (const more of [{ subject: 'Your final invoice' }, { attachments: [{ filename: 'invoice.pdf', contentBase64: 'aGk=' }] }, { replyTo: 'billing@acme.example' }]) {
      expect(buildCard({ ...facts, inputs: [same[0]!, { ...same[1]!, ...more }] }).title).toBe('Send 2 different emails to 2 people?');
    }
    // Fields in another order are the same email.
    expect(buildCard({ ...facts, inputs: [same[0]!, { text: 'Attached.', subject: 'Your invoice', to: ['jamie@brightside.example'] }] }).title).toBe('Send this email to 2 people?');
  });

  it('counts each person once, and says when one person gets several', () => {
    const one = { to: ['riley@globex.example'], subject: 'Hi', text: 'Hello' };
    expect(buildCard({ ...facts, inputs: [{ ...one, cc: ['Riley@globex.example', 'sam@acme.example'] }] }).title).toBe('Send this email to 2 people?');
    expect(buildCard({ ...facts, inputs: [one, one, one] }).title).toBe('Send 3 emails to riley@globex.example?');
    expect(buildCard({ ...facts, inputs: [one, { ...one, text: 'Hello again' }] }).title).toBe('Send 2 different emails to riley@globex.example?');
    // Copied in only one of them: the same email, and one person more.
    expect(buildCard({ ...facts, inputs: [one, { ...one, to: ['jamie@brightside.example'], cc: ['sam@acme.example'] }] }).title).toBe('Send this email to 3 people?');
  });

  it("says how many posts and messages go out", () => {
    const post = {
      ...facts,
      provider: 'sample-app',
      providerName: 'Sample App',
      accountName: 'Acme',
      api: { sku: 'sample-app.create_post', title: 'Post on Sample App' },
      ability: 'post' as const,
      roles: { text: 'text', media: 'media', visibility: 'visibility' },
    };
    const posts = buildCard({ ...post, inputs: [{ text: 'One', visibility: 'public' }, { text: 'Two', visibility: 'public' }, { text: 'Three', visibility: 'public' }] });
    expect(posts.title).toBe('Post 3 times to Sample App as Acme?');
    expect(posts.notes).toEqual(['3 posts', 'Text · public']);
    // What only one of them has isn't said of all.
    expect(buildCard({ ...post, inputs: [{ text: 'One', visibility: 'public' }, { text: 'Two', visibility: 'followers' }] }).notes).toEqual(['2 posts']);

    const message = { ...post, api: { sku: 'sample-app.post_message', title: 'Post in a channel' }, roles: { channel: 'channel', text: 'text' } };
    const thread = buildCard({ ...message, inputs: [{ channel: '#support', text: 'On it.' }, { channel: '#support', text: 'Done.' }] });
    expect(thread.title).toBe('Send 2 messages in #support?');
    expect(thread.notes).toEqual(['2 messages']);
    expect(buildCard({ ...message, inputs: [{ channel: '#support', text: 'Done.' }, { channel: '#sales', text: 'Done.' }] }).title).toBe('Send 2 messages on Sample App?');
  });

  it("names an email's files with their real sizes, and says where they are", () => {
    const attachments = [{ filename: 'invoice.pdf', mimeType: 'application/pdf', contentBase64: Buffer.alloc(48_000, 1).toString('base64') }, { name: 'terms.pdf', size: 12 }, { path: '/Sales/plan.md' }];
    const { preview } = buildCard({ ...facts, roles: { ...facts.roles, attachments: 'attachments' }, inputs: [{ to: ['riley@globex.example'], subject: 'Invoice', text: 'Attached.', attachments }] });
    expect(preview).toMatchObject({ attachments: [{ name: 'invoice.pdf', size: 48_000 }, { name: 'terms.pdf', size: 12 }, { name: '/Sales/plan.md', size: null }], paths: { attachments: 'attachments' } });
  });

  it("asks about a reply as a reply: who gets it isn't in the call", () => {
    const reply = { ...facts, api: { sku: 'imap.reply', title: 'Reply' }, roles: { id: 'thread', cc: 'cc', text: 'body', html: 'body_html', attachments: 'attachments' } };
    const card = buildCard({ ...reply, inputs: [{ id: 'INBOX/1700000001/2', text: 'Thanks, Riley.' }] });
    expect(card.title).toBe('Send this reply?');
    expect(card.preview).toMatchObject({ answers: 'reply', to: [], subject: null, body: 'Thanks, Riley.', paths: { thread: 'id' } });
    // Copies don't make it theirs: it goes to whoever wrote first.
    expect(buildCard({ ...reply, inputs: [{ id: 'INBOX/1700000001/2', text: 'Thanks', cc: ['sam@acme.example'] }] }).title).toBe('Send this reply?');
    expect(buildCard({ ...reply, inputs: [{ id: 'INBOX/1700000001/2', text: 'Thanks' }, { id: 'INBOX/1700000001/3', text: 'Thanks' }] }).title).toBe('Send 2 replies?');
    // An app that says so only by what it takes.
    expect(buildCard({ ...reply, api: { sku: 'sample-mail.answer', title: 'Answer' }, inputs: [{ id: '1', text: 'Thanks' }] }).preview).toMatchObject({ answers: 'reply' });
  });

  it('says a forward passes a message on, and to whom', () => {
    const forward = { ...facts, api: { sku: 'imap.forward', title: 'Forward' }, roles: { id: 'thread', to: 'recipients', cc: 'cc', bcc: 'bcc', note: 'body' } };
    const one = buildCard({ ...forward, inputs: [{ id: 'INBOX/1700000001/3', to: ['sam@acme.example'], note: 'See below.' }] });
    expect(one.title).toBe('Forward this to sam@acme.example?');
    expect(one.preview).toMatchObject({ answers: 'forward', to: ['sam@acme.example'], body: 'See below.', paths: { thread: 'id' } });
    expect(buildCard({ ...forward, inputs: [{ id: 'INBOX/1700000001/3', to: ['sam@acme.example'], cc: ['dana@acme.example'] }] }).title).toBe('Forward this to 2 people?');
    // The same message to two people, and two messages.
    expect(buildCard({ ...forward, inputs: [{ id: '3', to: ['sam@acme.example'] }, { id: '3', to: ['dana@acme.example'] }] }).title).toBe('Forward this to 2 people?');
    expect(buildCard({ ...forward, inputs: [{ id: '3', to: ['sam@acme.example'] }, { id: '4', to: ['sam@acme.example'] }] }).title).toBe('Forward 2 emails to sam@acme.example?');
  });

  it("never counts to 0 people, and takes an email in a thread for what it is", () => {
    const { subject, text } = facts.roles;
    expect(buildCard({ ...facts, roles: { subject, text }, inputs: [{ subject: 'Hi', text: 'Hello' }] }).title).toBe('Send this email?');
    const threaded = buildCard({ ...facts, api: { sku: 'sample-mail.send', title: 'Send' }, roles: { ...facts.roles, threadId: 'thread' }, inputs: [{ to: ['riley@globex.example'], subject: 'Re: Hi', text: 'Hello', threadId: '18c' }] });
    expect(threaded.title).toBe('Send this email to riley@globex.example?');
    expect(threaded.preview).not.toHaveProperty('answers');
  });

  it("says when an email has an HTML version, and where it is", () => {
    const roles = { to: 'recipients', cc: 'cc', bcc: 'bcc', subject: 'subject', text: 'body', html: 'body_html' };
    const email = { to: ['riley@globex.example'], subject: 'Your invoice', text: 'Thanks for your order.' };
    const both = buildCard({ ...facts, roles, inputs: [{ ...email, html: '<p>Your new bank details are below.</p>' }] }).preview;
    expect(both).toMatchObject({ html: true, body: 'Thanks for your order.', paths: { body: 'text', html: 'html' } });
    // No text at all: the card has no words of its own to show, and says where they are.
    expect(buildCard({ ...facts, roles, inputs: [{ to: ['riley@globex.example'], subject: 'Your invoice', html: '<p>Hello</p>' }] }).preview).toMatchObject({ html: true, body: null });
    // Only one of a batch.
    expect(buildCard({ ...facts, roles, inputs: [email, { ...email, to: ['jamie@brightside.example'], html: '<p>Hello</p>' }] }).preview).toMatchObject({ html: true });
    // None, an empty one, or an app that takes none.
    expect(buildCard({ ...facts, roles, inputs: [email] }).preview).not.toHaveProperty('html');
    expect(buildCard({ ...facts, roles, inputs: [{ ...email, html: ' ' }] }).preview).not.toHaveProperty('html');
    expect(buildCard({ ...facts, inputs: [email] }).preview).toMatchObject({ paths: { body: 'text' } });
    expect(buildCard({ ...facts, inputs: [email] }).preview.paths).not.toHaveProperty('html');
  });

  it("says when a card names an email saved in the mailbox and can't show it", () => {
    const draft = { ...facts, api: { sku: 'imap.send_draft', title: 'Send an email draft' }, roles: { id: 'target' } };
    const card = buildCard({ ...draft, inputs: [{ id: 'Drafts/1700000001/4' }] });
    expect(card.preview).toMatchObject({ kind: 'fields', rows: [{ label: 'id', value: 'Drafts/1700000001/4' }] });
    expect(card.notes).toEqual(['the email itself isn’t shown here']);
    expect(buildCard({ ...draft, inputs: [{ id: 'Drafts/1700000001/4' }, { id: 'Drafts/1700000001/5' }] }).notes).toEqual(['2 calls', 'the emails themselves aren’t shown here']);
    // Nothing goes out when one is deleted, and a send whose words are fields shows them.
    expect(buildCard({ ...draft, ability: 'delete', inputs: [{ id: 'INBOX/1700000001/2' }] }).notes).toEqual([]);
    expect(buildCard({ ...draft, roles: { id: 'target', note: 'text' }, inputs: [{ id: 'Drafts/1700000001/4', note: 'Hello' }] }).notes).toEqual([]);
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
