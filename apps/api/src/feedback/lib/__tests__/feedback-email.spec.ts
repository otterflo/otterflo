import { describe, expect, it } from 'vitest';
import { feedbackEmail, type FeedbackEmailInput } from '../feedback-email.js';

const base: FeedbackEmailInput = {
  id: '5b0f2c6e-0000-4000-8000-000000000001',
  kind: 'bug',
  message: 'The chat stopped answering after I attached a PDF.\nIt shows a spinner.',
  person: { name: 'Alex Morgan', email: 'alex@acme.example' },
  workspace: { id: '0b9c6c1e-0000-4000-8000-000000000002', name: 'Acme', slug: 'acme' },
  page: '/w/acme/chats/3f1c',
  appVersion: '0.20.0',
  consoleNote: "TypeError: Cannot read properties of undefined (reading 'id')",
  screenshot: { type: 'image/png', bytes: Buffer.from('png bytes') },
  createdAt: new Date('2026-12-06T18:00:00.000Z'),
};

describe('the feedback email', () => {
  it('says what it is, from whom and where, in the subject', () => {
    expect(feedbackEmail(base).subject).toBe('Bug report from Alex Morgan (Acme)');
    expect(feedbackEmail({ ...base, kind: 'feedback', workspace: null }).subject).toBe('Feedback from Alex Morgan');
    expect(feedbackEmail({ ...base, kind: 'support', person: { name: '', email: 'sam@acme.example' } }).subject).toBe('Support request from sam@acme.example (Acme)');
    expect(feedbackEmail({ ...base, person: { name: 'Dana\r\nBcc: x@evil.example', email: 'dana@acme.example' } }).subject).not.toMatch(/[\r\n]/);
  });

  it('carries the message, the facts and the console note, and attaches the screenshot', () => {
    const email = feedbackEmail(base);
    expect(email.text).toContain(base.message);
    for (const fact of ['From: Alex Morgan <alex@acme.example>', 'Workspace: Acme (acme, 0b9c6c1e-0000-4000-8000-000000000002)', 'Page: /w/acme/chats/3f1c', 'App version: 0.20.0', 'Sent: 2026-12-06T18:00:00.000Z', `Feedback: ${base.id}`]) {
      expect(email.text).toContain(fact);
    }
    expect(email.text).toContain("Console note:\nTypeError: Cannot read properties of undefined (reading 'id')");
    expect(email.attachments).toEqual([{ filename: 'screenshot.png', content: base.screenshot!.bytes, contentType: 'image/png' }]);
  });

  it('escapes what people wrote in the HTML part', () => {
    const html = feedbackEmail({ ...base, message: '<script>alert(1)</script>', consoleNote: null, screenshot: null }).html;
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(feedbackEmail({ ...base, consoleNote: null, screenshot: null }).attachments).toEqual([]);
  });
});
