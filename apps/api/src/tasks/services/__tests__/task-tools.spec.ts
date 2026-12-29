import { describe, expect, it } from 'vitest';
import type { Actor } from '../../../auth/lib/actor.js';
import { workspaceLinks } from '../../../common/lib/app-links.js';
import { notFound } from '../../../common/lib/errors.js';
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

describe('the task tools name people as contracts/tasks-api.md, "People by name", says', () => {
  /** The tools over fakes that keep what they were asked, in order. */
  function asked(options: { member?: boolean } = {}) {
    const calls: Array<[string, unknown]> = [];
    const task = detail('MKT-1', 'Draft launch emails');
    const tasks = {
      page: async (_actor: unknown, _ws: unknown, query: { assignee?: string }) => (calls.push(['page', query.assignee]), { tasks: [], total: 0 }),
      create: async (_acting: unknown, _ws: unknown, input: { assignee?: string | null; reviewer?: string | null }) => (calls.push(['create', [input.assignee, input.reviewer]]), task),
      update: async (_acting: unknown, _id: unknown, input: object) => (calls.push(['update', input]), task),
      get: async () => task,
    } as unknown as TasksService;
    const access = {
      scope: async () => {
        calls.push(['scope', null]);
        if (options.member === false) throw notFound('Workspace not found.');
        return {};
      },
      reachableTeams: () => [team],
      people: async () => (calls.push(['people', null]), [{ id: 'u1', name: 'Alex Morgan' }, { id: 'u2', name: 'Sam Taylor' }]),
    } as unknown as TaskAccessService;
    const set = new TaskTools(tasks, { list: async () => [] } as unknown as ProjectsService, access, actor, agent, WS);
    return { set, calls, of: (name: string) => calls.filter(([call]) => call === name) };
  }

  it('reads the people once for both fields, and only for a name', async () => {
    const both = asked();
    await both.set.create({ team: 'Marketing', title: 'x', assignee: 'Sam', reviewer: 'alex' });
    expect(both.of('people')).toHaveLength(1);
    expect(both.of('create')).toEqual([['create', ['user:u2', 'user:u1']]]);

    const ids = asked();
    await ids.set.create({ team: 'Marketing', title: 'x', assignee: ' me ', reviewer: 'user:u2' });
    await ids.set.create({ team: 'Marketing', title: 'x', assignee: 'agent:codex', reviewer: null });
    await ids.set.list({ assignee: 'user:u2' });
    await ids.set.list({});
    expect(ids.of('people')).toEqual([]);
    expect([...ids.of('create'), ...ids.of('page')]).toEqual([
      ['create', ['agent:claude-code', 'user:u2']],
      ['create', ['agent:codex', null]],
      ['page', 'user:u2'],
      ['page', undefined],
    ]);
  });

  it('takes "none" for nobody: the tasks without an assignee in list_tasks, and null where a task is changed', async () => {
    const { set, of } = asked();
    await set.list({ assignee: 'none' });
    await set.update({ id: 'MKT-1', assignee: 'None', reviewer: 'none' });
    await set.update({ id: 'MKT-1', reviewer: null });
    expect(of('page')).toEqual([['page', 'none']]);
    expect(of('update')).toEqual([
      ['update', { assignee: null, reviewer: null, baseVersion: undefined }],
      ['update', { reviewer: null, baseVersion: undefined }],
    ]);
  });

  it("names nobody to an agent whose person isn't in the workspace any more", async () => {
    const { set, of } = asked({ member: false });
    await expect(set.list({ assignee: 'Sam' })).rejects.toThrow('Workspace not found.');
    expect(of('people')).toEqual([]);
  });

  it('says who an agent works for without their email', async () => {
    const running = { ...summary('MKT-1', 'x'), running: { runId: 'r1', agentName: 'Otterflo', startedFor: 'sam@acme.example', startedAt: new Date() } };
    const tasks = { page: async () => ({ tasks: [running], total: 1 }) } as unknown as TasksService;
    const access = { scope: async () => ({}), reachableTeams: () => [team] } as unknown as TaskAccessService;
    const listed = await new TaskTools(tasks, { list: async () => [] } as unknown as ProjectsService, access, actor, agent, WS).list({});
    expect(listed.tasks[0]!.running).toBe('Otterflo for someone without a name');
  });

  it("says of a run whose person left who they were, without their email, and keeps every other error's words", async () => {
    const activityWith = async (error: string) => {
      const run = { status: 'failed', error, summary: null, changedFiles: [] };
      const tasks = {
        get: async () => detail('MKT-1', 'x'),
        activity: async () => [{ type: 'run', at: new Date(), by: { name: 'sam@acme.example', agent: null }, run }],
      } as unknown as TasksService;
      const access = { scope: async () => ({}), reachableTeams: () => [team] } as unknown as TaskAccessService;
      return (await new TaskTools(tasks, { list: async () => [] } as unknown as ProjectsService, access, actor, agent, WS).get({ id: 'MKT-1' })).recentActivity[0]!;
    };
    const left = "is no longer a member of this workspace, so the run can't act for them.";
    expect(await activityWith(`The run could not start: sam@acme.example ${left}`)).toMatchObject({
      by: 'someone without a name',
      text: `Agent run, failed. The run could not start: someone without a name ${left}`,
    });
    expect((await activityWith(`Sam Taylor (sam@acme.example) ${left}`)).text).toBe(`Agent run, failed. Sam Taylor ${left}`);
    const git = 'The agent said: git@github.com:acme/site.git: permission denied.';
    expect((await activityWith(git)).text).toBe(`Agent run, failed. ${git}`);
  });
});

describe('what an agent did to a task', () => {
  it('is told with an Undo, and not told when the task was like that already', async () => {
    let saved = 3;
    const tasks = {
      get: async () => ({ ...detail('MKT-1', 'Launch post'), version: 3 }),
      update: async () => ({ ...detail('MKT-1', 'Launch post'), status: 'done', version: saved }),
      activity: async () => [],
    } as unknown as TasksService;
    const access = { scope: async () => ({}), reachableTeams: () => [team] } as unknown as TaskAccessService;
    const set = new TaskTools(tasks, { list: async () => [] } as unknown as ProjectsService, access, actor, agent, WS);
    const done: unknown[] = [];
    set.onDone = (notice) => done.push(notice);
    await set.update({ id: 'MKT-1', status: 'done' });
    expect(done).toEqual([]);
    saved = 4;
    await set.update({ id: 'MKT-1', status: 'done' });
    expect(done).toEqual([expect.objectContaining({ undo: expect.objectContaining({ version: 3 }) })]);
  });
});
