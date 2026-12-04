import { describe, expect, it } from 'vitest';
import { workspaceLinks } from '../../../common/lib/app-links.js';
import { forAgent } from '../search-tools.js';
import type { SearchHit } from '../search-query.service.js';

const WEB = 'https://app.acme.example';
const links = workspaceLinks(WEB, 'acme');
const NODE = '4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b';
const COMPACT = '4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b';

const hit = (fields: Partial<SearchHit>): SearchHit => ({
  kind: 'file',
  title: null,
  path: null,
  nodeId: null,
  taskId: null,
  chatId: null,
  messageId: null,
  commentId: null,
  teamId: null,
  teamName: null,
  status: null,
  matchedIn: 'title',
  snippet: [],
  updatedAt: '2026-12-03T10:00:00.000Z',
  ...fields,
});

describe("search's results for agents", () => {
  it("give each result its page in the app: a task's, a chat's or a file's", () => {
    const task = forAgent(hit({ kind: 'task', title: 'Find 10 social media videos', taskId: 'MKT-1', nodeId: NODE, path: '/Marketing/tasks/MKT-1 Find 10 social media videos.md' }), links);
    expect(task).toMatchObject({ kind: 'task', taskId: 'MKT-1', url: `${WEB}/w/acme/tasks/MKT-1/find-10-social-media-videos` });
    const chat = forAgent(hit({ kind: 'chat', title: 'Q4 renewals', chatId: NODE, messageId: 'm1', matchedIn: 'message' }), links);
    expect(chat.url).toBe(`${WEB}/w/acme/chats/q4-renewals-${COMPACT}`);
    // A file's address comes from its name, the last part of its path.
    const file = forAgent(hit({ kind: 'file', title: 'Launch plan', nodeId: NODE, path: '/Marketing/campaigns/Launch plan.md' }), links);
    expect(file.url).toBe(`${WEB}/w/acme/files/launch-plan-${COMPACT}`);
    // A task file without an ID opens as the file it is.
    const loose = forAgent(hit({ kind: 'task', title: 'Notes', nodeId: NODE, path: '/Marketing/tasks/Notes.md' }), links);
    expect(loose.url).toBe(`${WEB}/w/acme/files/notes-${COMPACT}`);
  });

  it('leave url out without links, and when a result has nothing to open', () => {
    expect(forAgent(hit({ kind: 'task', title: 'x', taskId: 'MKT-1' }))).not.toHaveProperty('url');
    expect(forAgent(hit({ kind: 'chat', title: 'x' }), links)).not.toHaveProperty('url');
    expect(forAgent(hit({ kind: 'file', title: 'x' }), links)).not.toHaveProperty('url');
  });
});
