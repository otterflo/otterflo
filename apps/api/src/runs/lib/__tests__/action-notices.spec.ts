import { describe, expect, it } from 'vitest';
import { accountRuleNotice, actionItemOf, cleanActionDone, createdTaskNotice, generatedImageNotice, instructionsNotice, restoredNotice, routineNotice, updatedTaskNotice } from '../action-notices.js';

const NODE = '5f0c2a7e-1b3d-4c5e-8f9a-0b1c2d3e4f5a';
const task = { id: 'DEV-12', title: 'Fix the login page', path: '/Development/tasks/DEV-12.md', nodeId: NODE };

describe('"Done · Undo": a run\'s change, with what takes it back (contracts/agent-runs.md, "Events")', () => {
  it('words a restore, undone by restoring the version it replaced', () => {
    expect(restoredNotice('/Marketing/pricing.md', 12, { nodeId: NODE, version: 15 })).toEqual({
      tool: 'restore_version',
      text: 'Restored pricing.md to version 12',
      path: '/Marketing/pricing.md',
      undo: { kind: 'restore', nodeId: NODE, version: 15 },
    });
    expect(restoredNotice('/Marketing/pricing.md', 1, { nodeId: NODE, version: null }).undo).toBeNull();
  });

  it('words a task made, undone by deleting it, and a task changed, undone by its version before', () => {
    expect(createdTaskNotice(task)).toEqual({ tool: 'create_task', text: 'Created DEV-12 Fix the login page', path: task.path, undo: { kind: 'delete', nodeId: NODE } });
    expect(updatedTaskNotice(task, ['status'], 'in_review', 3)).toEqual({
      tool: 'update_task',
      text: 'Moved DEV-12 to In review',
      path: task.path,
      undo: { kind: 'restore', nodeId: NODE, version: 3 },
    });
    expect(updatedTaskNotice(task, ['status'], 'todo', 3).text).toBe('Moved DEV-12 to To do');
    expect(updatedTaskNotice(task, ['status', 'assignee'], 'done', 3).text).toBe('Updated DEV-12 Fix the login page');
    expect(updatedTaskNotice({ ...task, id: null }, ['title'], undefined, null)).toMatchObject({ text: 'Updated DEV-12.md', undo: null });
  });

  it("words a Guide change: the workspace's restores its layer, a team's its file", () => {
    expect(instructionsNotice({ scope: 'workspace' }, 3)).toEqual({
      tool: 'update_instructions',
      text: "Changed the workspace's Guide",
      path: null,
      undo: { kind: 'instructions', scope: 'workspace', version: 3 },
    });
    expect(instructionsNotice({ scope: 'team', team: 'Marketing', path: '/Marketing/AGENTS.md', nodeId: NODE }, 4)).toMatchObject({
      text: 'Changed the Guide for Marketing',
      undo: { kind: 'restore', nodeId: NODE, version: 4 },
    });
    // The first version has nothing to go back to.
    expect(instructionsNotice({ scope: 'workspace' }, 0).undo).toBeNull();
  });

  it('keeps only what it knows when it stores one', () => {
    const notice = createdTaskNotice(task);
    expect(cleanActionDone({ ...notice, extra: 'x' })).toEqual(notice);
    expect(cleanActionDone({ ...notice, tool: 'delete_chat' })).toBeNull();
    expect(cleanActionDone({ ...notice, text: '  ' })).toBeNull();
    expect(cleanActionDone({ ...notice, undo: { kind: 'delete', nodeId: 'not-a-node' } })).toEqual({ ...notice, undo: null });
    expect(cleanActionDone({ ...notice, undo: { kind: 'restore', nodeId: NODE, version: 0 } })?.undo).toBeNull();
    expect(cleanActionDone({ ...notice, path: 'relative/path.md' })?.path).toBeNull();
  });

  it('says an image generate_image made, undone by deleting it or restoring the version it replaced, with what its preview reads', () => {
    const image = { mediaType: 'image/png', size: 1234, width: 1024, height: 576 };
    const made = generatedImageNotice({ path: '/Marketing/hero.png', nodeId: NODE, created: true, before: null, chatFiles: false, image });
    expect(made).toEqual({ tool: 'generate_image', text: 'Generated hero.png', path: '/Marketing/hero.png', undo: { kind: 'delete', nodeId: NODE }, image: { nodeId: NODE, ...image } });
    expect(generatedImageNotice({ path: '/Marketing/hero.png', nodeId: NODE, created: false, before: 3, chatFiles: false, image }).undo).toEqual({ kind: 'restore', nodeId: NODE, version: 3 });
    // A chat's own files are a private root the workspace's file actions don't reach.
    expect(generatedImageNotice({ path: `/Chat files ${NODE}/Image.png`, nodeId: NODE, created: true, before: null, chatFiles: true, image }).undo).toBeNull();
    // Stored as sent; an image that isn't one is left out, and only generate_image's line has one.
    expect(cleanActionDone({ ...made })).toEqual(made);
    expect(cleanActionDone({ ...made, image: { ...made.image, mediaType: 'text/html' } })).toEqual({ ...made, image: undefined });
    expect(cleanActionDone({ ...made, image: { ...made.image, nodeId: 'x' } })).not.toHaveProperty('image');
    expect(cleanActionDone({ ...createdTaskNotice(task), image: made.image })).not.toHaveProperty('image');
  });

  it('says a routine was made or changed by its id alone: whose it is to see decides who reads its name', () => {
    const id = '0d9f6c1e-7a52-4b43-9d1f-2f6a1b8c3e4d';
    expect(routineNotice(id, 'created')).toEqual({ tool: 'create_routine', text: 'Made a routine', path: null, undo: null, item: { kind: 'routine', id, change: 'created' } });
    const changed = routineNotice(id, 'changed');
    expect(changed).toEqual({ tool: 'update_routine', text: 'Changed a routine', path: null, undo: null, item: { kind: 'routine', id, change: 'changed' } });
    // Stored by its known fields: a name sent with it is dropped.
    expect(cleanActionDone({ ...changed, item: { ...changed.item, name: 'Weekly bug digest' } })).toEqual(changed);
    expect(actionItemOf({ ...changed })).toEqual(changed.item);
    // Without a routine it is no line at all, and a file's line has none.
    for (const item of [undefined, null, 'x', { ...changed.item, id: 'not-an-id' }, { ...changed.item, change: 'deleted' }, { ...changed.item, kind: 'account' }]) {
      expect(cleanActionDone({ ...changed, item })).toBeNull();
    }
    expect(cleanActionDone({ ...createdTaskNotice(task), item: changed.item })).toEqual(createdTaskNotice(task));
    expect(actionItemOf({ ...createdTaskNotice(task), item: changed.item })).toBeNull();
  });

  it('says a rule of an account was changed, and never which account in words', () => {
    const id = '0d9f6c1e-7a52-4b43-9d1f-2f6a1b8c3e4d';
    const line = accountRuleNotice(id);
    expect(line).toEqual({ tool: 'change_plugin_rules', text: 'Changed what agents may do', path: null, undo: null, item: { kind: 'account', id, change: 'changed' } });
    expect(cleanActionDone({ ...line, item: { ...line.item, name: 'Acme Slack' } })).toEqual(line);
    expect(cleanActionDone({ ...line, item: { ...line.item, kind: 'routine' } })).toBeNull();
    expect(cleanActionDone({ ...line, item: undefined })).toBeNull();
  });
});
