import { describe, expect, it } from 'vitest';
import {
  chatUrl,
  compactId,
  fileSlugText,
  fileUrl,
  inboxUrl,
  inviteUrl,
  projectUrl,
  readableSlug,
  slugWithId,
  taskUrl,
  workspaceUrl,
} from '../app-links.js';

const ID = '4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b';
const COMPACT = '4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b';
const WEB = 'https://app.otterflo.test';

// The same examples as the web app's twin (apps/web/src/lib/links.ts, contracts/web-addresses.md).
describe('readableSlug', () => {
  it('passes the shared examples', () => {
    expect(readableSlug('Launch plan')).toBe('launch-plan');
    expect(readableSlug('Café Northwind!')).toBe('cafe-northwind');
    expect(readableSlug('  Q4 — renewals  ')).toBe('q4-renewals');
    expect(readableSlug('Ünïcödé')).toBe('unicode');
    expect(readableSlug('東京')).toBe('');
    expect(readableSlug('---')).toBe('');
    expect(readableSlug('a'.repeat(70))).toBe('a'.repeat(60));
    const words = readableSlug('word '.repeat(15));
    expect(words).toBe('word-'.repeat(12).slice(0, -1));
    expect(words).toHaveLength(59);
  });

  it('takes nothing for no text', () => {
    expect(readableSlug('')).toBe('');
    expect(readableSlug(null)).toBe('');
    expect(readableSlug(undefined)).toBe('');
  });
});

describe('ids in addresses', () => {
  it('drops the dashes of a UUID and lowercases it', () => {
    expect(compactId(ID)).toBe(COMPACT);
    expect(compactId(ID.toUpperCase())).toBe(COMPACT);
  });

  it('puts the readable part before the id, or the id alone', () => {
    expect(slugWithId('Launch plan', ID)).toBe(`launch-plan-${COMPACT}`);
    expect(slugWithId('', ID)).toBe(COMPACT);
    expect(slugWithId('東京', ID)).toBe(COMPACT);
    expect(slugWithId(null, ID)).toBe(COMPACT);
  });

  it("makes a file's text from its name without a final .md", () => {
    expect(fileSlugText('Notes.MD')).toBe('Notes');
    expect(fileSlugText('Launch plan.md')).toBe('Launch plan');
    expect(fileSlugText('Report.pdf')).toBe('Report.pdf');
    expect(readableSlug(fileSlugText('Report.pdf'))).toBe('report-pdf');
    expect(fileSlugText('notes.md.md')).toBe('notes.md');
  });
});

describe('links into the app', () => {
  it('builds workspace pages from WEB_URL', () => {
    expect(workspaceUrl(WEB, 'fernway')).toBe(`${WEB}/w/fernway`);
    expect(workspaceUrl(`${WEB}/`, 'fernway', '/settings/members')).toBe(`${WEB}/w/fernway/settings/members`);
    expect(workspaceUrl(WEB, 'fernway', 'chats')).toBe(`${WEB}/w/fernway/chats`);
    expect(inboxUrl(WEB, 'fernway-hq')).toBe(`${WEB}/w/fernway-hq/inbox`);
  });

  it('builds item pages with a readable part', () => {
    expect(fileUrl(WEB, 'fernway', { id: ID, name: 'Launch plan.md' })).toBe(`${WEB}/w/fernway/files/launch-plan-${COMPACT}`);
    expect(fileUrl(WEB, 'fernway', { id: ID, name: '東京.md' })).toBe(`${WEB}/w/fernway/files/${COMPACT}`);
    expect(chatUrl(WEB, 'fernway', { id: ID, title: 'Q4 renewals' })).toBe(`${WEB}/w/fernway/chats/q4-renewals-${COMPACT}`);
    expect(chatUrl(WEB, 'fernway', { id: ID, title: null })).toBe(`${WEB}/w/fernway/chats/${COMPACT}`);
    expect(taskUrl(WEB, 'fernway', { id: 'MKT-12', title: 'Draft launch emails' })).toBe(`${WEB}/w/fernway/tasks/MKT-12/draft-launch-emails`);
    expect(taskUrl(WEB, 'fernway', { id: 'MKT-12', title: '' })).toBe(`${WEB}/w/fernway/tasks/MKT-12`);
    expect(taskUrl(WEB, 'fernway', { id: 'MKT-12', title: '!!!' })).toBe(`${WEB}/w/fernway/tasks/MKT-12`);
    expect(projectUrl(WEB, 'fernway', { id: ID, name: 'Spring launch' })).toBe(`${WEB}/w/fernway/projects/spring-launch-${COMPACT}`);
  });

  it('encodes each segment', () => {
    expect(workspaceUrl(WEB, 'a/b')).toBe(`${WEB}/w/a%2Fb`);
    expect(taskUrl(WEB, 'fernway', { id: 'MKT 1/2', title: 'x' })).toBe(`${WEB}/w/fernway/tasks/MKT%201%2F2/x`);
  });

  it('builds invitation links without a workspace', () => {
    expect(inviteUrl(WEB, ID)).toBe(`${WEB}/invite/${ID}`);
    expect(inviteUrl(`${WEB}/`, ID)).toBe(`${WEB}/invite/${ID}`);
  });
});
