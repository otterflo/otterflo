import { describe, expect, it } from 'vitest';
import {
  chatUrl,
  compactId,
  databaseUrl,
  fileSlugText,
  fileUrl,
  inboxUrl,
  inviteUrl,
  linksFrom,
  pluginAccountUrl,
  projectUrl,
  readableSlug,
  routineUrl,
  slugWithId,
  tableUrl,
  taskUrl,
  workspaceLinks,
  workspaceUrl,
} from '../app-links.js';

const ID = '4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b';
const COMPACT = '4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b';
const WEB = 'https://app.otterflo.test';

// The same examples as the web app's twin (apps/web/src/lib/links.ts, contracts/web-addresses.md).
describe('readableSlug', () => {
  it('passes the shared examples', () => {
    expect(readableSlug('Launch plan')).toBe('launch-plan');
    expect(readableSlug('Café Acme!')).toBe('cafe-acme');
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
    expect(workspaceUrl(WEB, 'acme')).toBe(`${WEB}/w/acme`);
    expect(workspaceUrl(`${WEB}/`, 'acme', '/settings/members')).toBe(`${WEB}/w/acme/settings/members`);
    expect(workspaceUrl(WEB, 'acme', 'chats')).toBe(`${WEB}/w/acme/chats`);
    expect(inboxUrl(WEB, 'acme-hq')).toBe(`${WEB}/w/acme-hq/inbox`);
  });

  it('builds item pages with a readable part', () => {
    expect(fileUrl(WEB, 'acme', { id: ID, name: 'Launch plan.md' })).toBe(`${WEB}/w/acme/files/launch-plan-${COMPACT}`);
    expect(fileUrl(WEB, 'acme', { id: ID, name: '東京.md' })).toBe(`${WEB}/w/acme/files/${COMPACT}`);
    expect(chatUrl(WEB, 'acme', { id: ID, title: 'Q4 renewals' })).toBe(`${WEB}/w/acme/chats/q4-renewals-${COMPACT}`);
    expect(chatUrl(WEB, 'acme', { id: ID, title: null })).toBe(`${WEB}/w/acme/chats/${COMPACT}`);
    expect(taskUrl(WEB, 'acme', { id: 'MKT-12', title: 'Draft launch emails' })).toBe(`${WEB}/w/acme/tasks/MKT-12/draft-launch-emails`);
    expect(taskUrl(WEB, 'acme', { id: 'MKT-12', title: '' })).toBe(`${WEB}/w/acme/tasks/MKT-12`);
    expect(taskUrl(WEB, 'acme', { id: 'MKT-12', title: '!!!' })).toBe(`${WEB}/w/acme/tasks/MKT-12`);
    expect(projectUrl(WEB, 'acme', { id: ID, name: 'Spring launch' })).toBe(`${WEB}/w/acme/projects/spring-launch-${COMPACT}`);
  });

  it("builds routines', databases', tables' and app accounts' pages as the web app's links do (apps/web/src/lib/links.ts)", () => {
    expect(routineUrl(WEB, 'acme', { id: ID, name: 'Weekly digest' })).toBe(`${WEB}/w/acme/routines/weekly-digest-${COMPACT}`);
    expect(databaseUrl(WEB, 'acme', { id: ID, name: 'Prod database' })).toBe(`${WEB}/w/acme/plugins/prod-database-${COMPACT}`);
    expect(tableUrl(WEB, 'acme', { id: ID, name: 'Prod database' }, 'public.contacts')).toBe(`${WEB}/w/acme/tables/prod-database-${COMPACT}/public.contacts`);
    expect(pluginAccountUrl(WEB, 'acme', { id: ID, handle: 'hello@acme.example' })).toBe(`${WEB}/w/acme/settings/plugins/accounts/hello-acme-example-${COMPACT}`);
  });

  it("binds one workspace's links, for the MCP tools' url fields", async () => {
    const links = workspaceLinks(WEB, 'acme');
    expect(links.file({ id: ID, name: 'Social posts' })).toBe(`${WEB}/w/acme/files/social-posts-${COMPACT}`);
    expect(links.task({ id: 'MKT-1', title: 'Find 10 social media videos' })).toBe(`${WEB}/w/acme/tasks/MKT-1/find-10-social-media-videos`);
    expect(links.project({ id: ID, name: 'Spring launch' })).toBe(`${WEB}/w/acme/projects/spring-launch-${COMPACT}`);
    expect(links.chat({ id: ID, title: 'Q4 renewals' })).toBe(`${WEB}/w/acme/chats/q4-renewals-${COMPACT}`);
    expect(links.routine({ id: ID, name: 'Weekly digest' })).toBe(`${WEB}/w/acme/routines/weekly-digest-${COMPACT}`);
    expect(links.database({ id: ID, name: 'Prod' })).toBe(`${WEB}/w/acme/plugins/prod-${COMPACT}`);
    expect(links.table({ id: ID, name: 'Prod' }, 'sales.orders')).toBe(`${WEB}/w/acme/tables/prod-${COMPACT}/sales.orders`);
    expect(links.pluginAccount({ id: ID, handle: '@acme' })).toBe(`${WEB}/w/acme/settings/plugins/accounts/acme-${COMPACT}`);
    // A source that fails, or none, gives no links: tools then answer without url.
    expect(await linksFrom(async () => links)).toBe(links);
    expect(await linksFrom(() => Promise.reject(new Error('No workspace.')))).toBeNull();
    expect(await linksFrom(undefined)).toBeNull();
  });

  it('encodes each segment', () => {
    expect(workspaceUrl(WEB, 'a/b')).toBe(`${WEB}/w/a%2Fb`);
    expect(taskUrl(WEB, 'acme', { id: 'MKT 1/2', title: 'x' })).toBe(`${WEB}/w/acme/tasks/MKT%201%2F2/x`);
  });

  it('builds invitation links without a workspace', () => {
    expect(inviteUrl(WEB, ID)).toBe(`${WEB}/invite/${ID}`);
    expect(inviteUrl(`${WEB}/`, ID)).toBe(`${WEB}/invite/${ID}`);
  });
});
