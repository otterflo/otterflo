import { describe, expect, it } from 'vitest';
import { ownAccountSentence, sharedWriteDetails, sharedWriteOf, type WriteContext } from '../shared-writes.js';

const CHAT = '0193f2aa-0000-4000-8000-000000000001';
const privateChat: WriteContext = { chatId: CHAT, chatShared: false, taskId: null };
const sharedChat: WriteContext = { chatId: CHAT, chatShared: true, taskId: null };
const taskRun: WriteContext = { chatId: null, chatShared: false, taskId: 'SAL-7' };
const name = (provider: string) => ({ notion: 'Notion', gmail: 'Gmail' })[provider] ?? provider;

describe('writes where others read, once a run used its person’s own account', () => {
  it('asks before team files, comments and designs, and never before the person’s own Private', () => {
    expect(sharedWriteOf('write_file', { path: '/Sales/archive/sam.md', content: 'x' }, taskRun)).toBe('Saving /Sales/archive/sam.md would show it to everyone who can open Sales.');
    expect(sharedWriteOf('restore_version', { path: '/Sales/plan.md', version: 2 }, privateChat)).toContain('everyone who can open Sales');
    expect(sharedWriteOf('convert_document', { path: '/Private/notes.md', outputPath: '/Sales/notes.pdf' }, privateChat)).toContain('/Sales/notes.pdf');
    expect(sharedWriteOf('convert_document', { path: '/Private/notes.md' }, privateChat)).toBeNull();
    expect(sharedWriteOf('add_comment', { path: '/Sales/Pitch.design', text: 'x' }, taskRun)).toBe('Commenting on /Sales/Pitch.design would show it to everyone who can open Sales.');
    expect(sharedWriteOf('design_set_text', { path: '/Sales/Pitch.design', artboard: 'a', oid: 'o', text: 'x' }, taskRun)).toContain('Sales');
    for (const path of ['/Private/inbox digest.md', 'Private/x.md', '/My files/old.md', '/private/case.md']) expect(sharedWriteOf('write_file', { path }, taskRun), path).toBeNull();
    // A path the call doesn't give: it counts as where others read.
    expect(sharedWriteOf('write_file', {}, taskRun)).toBe('It would write where others can read it.');
  });

  it('asks before a chat’s files only while others read the chat', () => {
    const path = `/Chat files ${CHAT}/summary.md`;
    expect(sharedWriteOf('write_file', { path }, privateChat)).toBeNull();
    expect(sharedWriteOf('write_file', { path }, sharedChat)).toContain('the people who read it');
    expect(sharedWriteOf('write_file', { path: '/Chat files 0193f2aa-0000-4000-8000-000000000009/x.md' }, privateChat)).not.toBeNull();
  });

  it('asks before tasks and their words, posts others read, Guides, memories, skills, routines, agents and GitHub', () => {
    expect(sharedWriteOf('create_task', { team: 'Sales', title: 'Follow up' }, taskRun)).toBe('Making a task in Sales would show it to everyone who can see the task.');
    expect(sharedWriteOf('update_task', { id: 'SAL-7', comment: 'Globex wants a refund' }, taskRun)).toBe('Changing SAL-7 would show it to everyone who can see the task.');
    expect(sharedWriteOf('update_task', { id: 'SAL-7', status: 'done' }, taskRun)).toBeNull();
    expect(sharedWriteOf('reply_comment', { comment: 'c1', text: 'x' }, taskRun)).not.toBeNull();
    expect(sharedWriteOf('post_message', { text: 'x' }, taskRun)).toBe('Posting on SAL-7 would show it to everyone who can see the task.');
    expect(sharedWriteOf('post_message', { text: 'x' }, sharedChat)).toBe("Posting in this chat would show it to the chat's other readers.");
    expect(sharedWriteOf('post_message', { text: 'x' }, privateChat)).toBeNull();
    expect(sharedWriteOf('update_instructions', { scope: 'team', team: 'Sales', content: 'x' }, taskRun)).toContain("team's Guide");
    expect(sharedWriteOf('update_instructions', { scope: 'workspace', content: 'x' }, taskRun)).toContain("workspace's Guide");
    expect(sharedWriteOf('update_instructions', { scope: 'personal', content: 'x' }, taskRun)).toBeNull();
    // Memory keeps such a fact its person's alone and hidden by itself, whatever scope it names: no card.
    expect(sharedWriteOf('remember', { scope: 'team', team: 'Sales', text: 'x' }, taskRun)).toBeNull();
    expect(sharedWriteOf('save_skill', { title: 't', description: 'd', instructions: 'i', scope: 'team' }, taskRun)).not.toBeNull();
    expect(sharedWriteOf('save_skill', { skill: 'launch-email', instructions: 'i' }, taskRun)).not.toBeNull();
    expect(sharedWriteOf('save_skill', { title: 't', description: 'd', instructions: 'i', scope: 'personal' }, taskRun)).toBeNull();
    expect(sharedWriteOf('create_routine', { name: 'n' }, taskRun)).not.toBeNull();
    expect(sharedWriteOf('update_routine', { id: 'r', instruction: 'x' }, taskRun)).not.toBeNull();
    expect(sharedWriteOf('update_routine', { id: 'r', state: 'paused' }, taskRun)).toBeNull();
    expect(sharedWriteOf('start_helpers', { helpers: [] }, taskRun)).not.toBeNull();
    expect(sharedWriteOf('message_helper', { helper: 'h', text: 'x' }, taskRun)).not.toBeNull();
    expect(sharedWriteOf('open_pull_request', { repo: 'acme/app' }, taskRun)).toContain('GitHub');
    expect(sharedWriteOf('comment_on_pull_request', { repo: 'acme/app', body: 'x' }, taskRun)).toContain('GitHub');
  });

  it('leaves reads, the person’s own cards and changes that carry nothing alone', () => {
    for (const tool of ['read_file', 'list_files', 'search', 'recall', 'run_plugin_api', 'get_plugin_result', 'change_plugin_rules', 'ask_person', 'close_card', 'resolve_comment', 'update_chat', 'stop_helper', 'watch_pull_request', 'use_skill', 'delete_skill', 'delete_chat']) {
      expect(sharedWriteOf(tool, { path: '/Sales/x.md' }, taskRun), tool).toBeNull();
    }
  });

  it('says whose account the run read, and keeps the card within its length', () => {
    expect(ownAccountSentence([{ provider: 'notion', handle: 'sam@acme.example', owner: 'Sam Taylor' }], name)).toBe("This run read Sam Taylor's own Notion (sam@acme.example).");
    expect(
      ownAccountSentence(
        [
          { provider: 'gmail', handle: 'sam@acme.example', owner: 'Sam Taylor' },
          { provider: 'notion', handle: 'sam@acme.example', owner: 'Sam Taylor' },
        ],
        name,
      ),
    ).toBe("This run read Sam Taylor's own Gmail (sam@acme.example) and Notion (sam@acme.example).");
    expect(ownAccountSentence([{ provider: null, handle: null, owner: null }], name)).toBe("This run read its person's own account, since removed.");
    const long = sharedWriteDetails("This run read Sam Taylor's own Notion (sam@acme.example).", `Saving /Sales/${'x'.repeat(300)}.md would show it to everyone who can open Sales.`);
    expect(long.length).toBeLessThanOrEqual(240);
    expect(long.endsWith('…')).toBe(true);
  });

  it("asks before an image goes where others read: saveTo, a task's folder, a shared chat's files (contracts/model-routing.md, \"Images\")", () => {
    expect(sharedWriteOf('generate_image', { prompt: 'x', saveTo: '/Sales/deck/cover.png' }, privateChat)).toBe('Saving /Sales/deck/cover.png would show it to everyone who can open Sales.');
    expect(sharedWriteOf('generate_image', { prompt: 'x', saveTo: '/Private/cover.png' }, privateChat)).toBeNull();
    // Without saveTo: the run's own place.
    expect(sharedWriteOf('generate_image', { prompt: 'x' }, privateChat)).toBeNull();
    expect(sharedWriteOf('generate_image', { prompt: 'x' }, sharedChat)).toBe("Saving an image in this chat's files would show it to the people who read the chat.");
    expect(sharedWriteOf('generate_image', { prompt: 'x' }, taskRun)).toBe("Saving an image in the task's folder would show it to everyone who can open it.");
  });

  it('asks before an image goes into a design others read, wherever the image itself is saved', () => {
    // Saved in Sam's Private, added to a design in Marketing: the design is where others read it.
    expect(sharedWriteOf('generate_image', { prompt: 'x', saveTo: '/Private/cover.png', designId: '/Marketing/Spring launch/Social posts' }, privateChat)).toBe(
      'Adding it to /Marketing/Spring launch/Social posts would show it to everyone who can open Marketing.',
    );
    expect(sharedWriteOf('generate_image', { prompt: 'x', designId: '/Marketing/Spring launch/Social posts' }, privateChat)).toBe(
      'Adding it to /Marketing/Spring launch/Social posts would show it to everyone who can open Marketing.',
    );
    // Both: each, in one card.
    expect(sharedWriteOf('generate_image', { prompt: 'x', designId: '/Marketing/Social posts' }, taskRun)).toBe(
      "Saving an image in the task's folder would show it to everyone who can open it. Adding it to /Marketing/Social posts would show it to everyone who can open Marketing.",
    );
    // A design named by its id: where it is isn't known, so it counts as where others read.
    expect(sharedWriteOf('generate_image', { prompt: 'x', saveTo: '/Private/cover.png', designId: '4f0e2a77-1b2c-4d3e-8f90-123456789abc' }, privateChat)).toBe(
      'Adding it to a design would show it to everyone who can open the design.',
    );
    // A design in Sam's own Private stays his.
    expect(sharedWriteOf('generate_image', { prompt: 'x', saveTo: '/Private/cover.png', designId: '/Private/Moodboard' }, privateChat)).toBeNull();
    // design_add_asset on the same design asks the same way.
    expect(sharedWriteOf('design_add_asset', { path: '/Marketing/Spring launch/Social posts' }, privateChat)).toBe(
      'Saving /Marketing/Spring launch/Social posts would show it to everyone who can open Marketing.',
    );
  });
});
