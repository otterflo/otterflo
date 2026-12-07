import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { workspaceLinks } from '../../../common/lib/app-links.js';
import type { TaskDto, TaskSummaryDto } from '../../dto/tasks.dto.js';
import type { ProjectsService } from '../projects.service.js';
import type { TaskAccessService } from '../task-access.service.js';
import { TaskTools } from '../task-tools.js';
import type { TasksService } from '../tasks.service.js';

const WS = '0b9c6c1e-5a8d-4f5e-9b51-2d1f0c8e7a41';
const WEB = 'https://app.acme.example';
const actor = { userId: 'u1', name: 'Alex Morgan', email: 'alex@acme.example' } as Actor;
const agent = { id: 'claude-code', name: 'Claude Code' };
const team = { id: 'team-1', name: 'Marketing', key: 'MKT', rootId: 'root-1' };

const summary = (id: string | null, title: string): TaskSummaryDto =>
  ({
    id,
    title,
    status: 'todo',
    priority: 'none',
    assignee: null,
    reviewer: null,
    labels: [],
    due: null,
    design: null,
    teamId: team.id,
    projectId: null,
    path: `/Marketing/tasks/${id ?? 'notes'} ${title}.md`,
    error: id ? null : 'No ID.',
    running: null,
  }) as unknown as TaskSummaryDto;

const detail = (id: string, title: string): TaskDto =>
  ({
    ...summary(id, title),
    version: 3,
    description: 'Ideas for the spring launch.',
    startedBy: null,
    createdBy: { name: 'Alex Morgan', agent: null },
    updatedBy: { name: 'Sam Taylor', agent: null },
    updatedAt: '2026-12-03T10:00:00.000Z',
  }) as unknown as TaskDto;

/** The task tools over fakes, with the workspace `acme`'s links or none. */
function tools(withLinks: boolean) {
  const task = detail('MKT-1', 'Find 10 social media videos for marketing inspiration');
  const tasks = {
    page: async () => ({ tasks: [summary('MKT-1', task.title), summary(null, 'Loose notes')], total: 2 }),
    get: async () => task,
    activity: async () => [],
    create: async () => detail('MKT-2', 'Draft launch emails'),
    update: async () => ({ ...task, status: 'in_progress' }),
    addComment: async () => ({ id: 'c1', createdAt: '2026-12-03T10:00:00.000Z' }),
  } as unknown as TasksService;
  const projects = { list: async () => [] } as unknown as ProjectsService;
  const access = { scope: async () => ({}), reachableTeams: () => [team] } as unknown as TaskAccessService;
  return new TaskTools(tasks, projects, access, actor, agent, WS, withLinks ? async () => workspaceLinks(WEB, 'acme') : undefined);
}

const MKT_1 = `${WEB}/w/acme/tasks/MKT-1/find-10-social-media-videos-for-marketing-inspiration`;

describe('the task tools give each task its page in the app', () => {
  it('list_tasks: every task with an ID has its url; a file without one has none', async () => {
    const listed = await tools(true).list({});
    expect(listed.tasks.map((task) => [task.id, task.url])).toEqual([
      ['MKT-1', MKT_1],
      [null, undefined],
    ]);
  });

  it('get_task, create_task and update_task answer with the url too', async () => {
    const set = tools(true);
    expect((await set.get({ id: 'MKT-1' })).url).toBe(MKT_1);
    expect((await set.create({ team: 'Marketing', title: 'Draft launch emails' })).url).toBe(`${WEB}/w/acme/tasks/MKT-2/draft-launch-emails`);
    const updated = await set.update({ id: 'MKT-1', status: 'in_progress', comment: 'Started.' });
    expect(updated.url).toBe(MKT_1);
    // The other fields stay as they were.
    expect(updated).toMatchObject({ id: 'MKT-1', status: 'in_progress', team: 'Marketing', path: '/Marketing/tasks/MKT-1 Find 10 social media videos for marketing inspiration.md' });
  });

  it('leaves url out when the server has no links, and when they fail', async () => {
    expect((await tools(false).get({ id: 'MKT-1' })).url).toBeUndefined();
    const failing = new TaskTools(
      { get: async () => detail('MKT-1', 'x'), activity: async () => [] } as unknown as TasksService,
      { list: async () => [] } as unknown as ProjectsService,
      { scope: async () => ({}), reachableTeams: () => [team] } as unknown as TaskAccessService,
      actor,
      agent,
      WS,
      () => Promise.reject(new Error('No workspace.')),
    );
    expect(await failing.get({ id: 'MKT-1' })).not.toHaveProperty('url');
  });
});
