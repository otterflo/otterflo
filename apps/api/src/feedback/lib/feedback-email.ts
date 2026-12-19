// The email a person's feedback becomes, for the deployment's inbox (contracts/product-api.md, "Feedback (hosted)").
// Framework-free.
import type { MailAttachment } from '../../mail/services/mail.service.js';
import { type FeedbackKind, type ScreenshotType, screenshotFileName } from './feedback-input.js';

export interface FeedbackEmailInput {
  id: string;
  kind: FeedbackKind;
  message: string;
  person: { name: string; email: string };
  workspace: { id: string; name: string; slug: string } | null;
  page: string | null;
  appVersion: string | null;
  consoleNote: string | null;
  screenshot: { type: ScreenshotType; bytes: Buffer } | null;
  createdAt: Date;
}

export interface FeedbackEmail {
  subject: string;
  text: string;
  html: string;
  attachments: MailAttachment[];
}

const KIND_LABEL: Record<FeedbackKind, string> = { feedback: 'Feedback', bug: 'Bug report', support: 'Support request', app_request: 'App request' };

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** One line, for a header: names can't break the subject. */
const oneLine = (value: string) => value.replace(/[\r\n\t]+/g, ' ').trim();

export function feedbackEmail(input: FeedbackEmailInput): FeedbackEmail {
  const who = oneLine(input.person.name) || input.person.email;
  const subject = `${KIND_LABEL[input.kind]} from ${who}${input.workspace ? ` (${oneLine(input.workspace.name)})` : ''}`;
  const facts: Array<[string, string]> = [
    ['From', `${who} <${input.person.email}>`],
    ['Workspace', input.workspace ? `${oneLine(input.workspace.name)} (${input.workspace.slug}, ${input.workspace.id})` : 'None'],
    ['Page', input.page ?? 'Unknown'],
    ['App version', input.appVersion ?? 'Unknown'],
    ['Sent', input.createdAt.toISOString()],
    ['Feedback', input.id],
  ];
  const text = [
    input.message,
    '',
    ...facts.map(([label, value]) => `${label}: ${value}`),
    ...(input.consoleNote ? ['', 'Console note:', input.consoleNote] : []),
    ...(input.screenshot ? ['', `Screenshot: attached (${screenshotFileName(input.screenshot.type)})`] : []),
    '',
    `Reply to this email to answer ${who}.`,
  ].join('\n');
  const html = [
    '<div style="font-family: Inter, system-ui, sans-serif; font-size: 15px; line-height: 1.5; color: #1d1d1f">',
    `<p style="white-space: pre-wrap">${escapeHtml(input.message)}</p>`,
    '<table style="font-size: 13px; color: #3a3a3c; border-collapse: collapse">',
    ...facts.map(([label, value]) => `<tr><td style="padding: 2px 12px 2px 0; color: #6e6e73">${escapeHtml(label)}</td><td>${escapeHtml(value)}</td></tr>`),
    '</table>',
    ...(input.consoleNote
      ? ['<p style="color: #6e6e73; margin-bottom: 4px">Console note</p>', `<pre style="font-size: 12px; white-space: pre-wrap; background: #f5f5f7; padding: 8px">${escapeHtml(input.consoleNote)}</pre>`]
      : []),
    ...(input.screenshot ? [`<p style="color: #6e6e73">Screenshot attached (${screenshotFileName(input.screenshot.type)}).</p>`] : []),
    `<p style="color: #6e6e73">Reply to this email to answer ${escapeHtml(who)}.</p>`,
    '</div>',
  ].join('\n');
  const attachments: MailAttachment[] = input.screenshot
    ? [{ filename: screenshotFileName(input.screenshot.type), content: input.screenshot.bytes, contentType: input.screenshot.type }]
    : [];
  return { subject, text, html, attachments };
}
