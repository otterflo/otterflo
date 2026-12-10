import { describe, expect, it } from 'vitest';
import { redactInput } from '../redact.js';
import { changedPaths, errorSummary, SANDBOX_TOOLS, sandboxTitle, stepSummary, stepTitle, toolKind } from '../titles.js';

const result = (value: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

describe('steps', () => {
  it('has a title, a kind and a summary for each call', () => {
    expect(stepTitle('write_file', { path: '/General/Q4 plan.md' })).toBe('Save Q4 plan.md');
    expect(stepTitle('search_files', { query: 'launch' })).toBe('Search for "launch"');
    expect([stepTitle('workspace_map', {}), stepTitle('workspace_map', { path: '/Marketing' }), stepTitle('describe_folder', { path: '/Marketing/Spring launch' })]).toEqual([
      'Map the workspace',
      'Map Marketing',
      'Describe Spring launch',
    ]);
    // The document tools (contracts/documents.md).
    expect([
      stepTitle('read_document', { path: '/Finance/Q4 budget.xlsx', sheet: 'Summary' }),
      stepTitle('read_document', { path: '/Finance/deck.pdf', pages: '2-5' }),
      stepTitle('convert_document', { path: '/Finance/update.md', to: 'docx', outputPath: '/Finance/Investor update.docx' }),
    ]).toEqual(['Read Q4 budget.xlsx (Summary)', 'Read deck.pdf (pages 2-5)', 'Save Investor update.docx']);
    expect([toolKind('read_document', true), toolKind('convert_document', false)]).toEqual(['read', 'edit']);
    expect(stepSummary('convert_document', result({ path: '/Finance/update.docx', version: 2, created: false, from: '/Finance/update.md' }))).toBe('Saved version 2');
    expect([stepSummary('read_document', result({ pages: 12 })), stepSummary('read_document', result({ sheets: [{}, {}] })), stepSummary('read_document', result({ format: 'docx' }))]).toEqual([
      '12 pages',
      '2 sheets',
      'Read',
    ]);
    expect(changedPaths({ path: '/Finance/update.md', to: 'docx', outputPath: '/Finance/update.docx' }, result({ path: '/Finance/update.docx', version: 1, from: '/Finance/update.md' }))).toEqual([
      '/Finance/update.docx',
    ]);
    expect(stepTitle('summarize_folder', {}, 'Summarize a folder')).toBe('Summarize a folder');
    expect(stepTitle('summarize_folder', {})).toBe('Summarize folder');
    expect([toolKind('read_file', true), toolKind('search_files', true), toolKind('write_file', false), toolKind('move_file', false), toolKind('delete', false)]).toEqual([
      'read',
      'search',
      'edit',
      'move',
      'delete',
    ]);
    // A tool it doesn't know: read-only by the server's word, else other.
    expect([toolKind('summarize_folder', true), toolKind('send_email', false)]).toEqual(['read', 'other']);
    expect(stepSummary('write_file', result({ path: '/a.md', version: 4 }))).toBe('Saved version 4');
    expect(stepSummary('list_files', result({ entries: [{}, {}] }))).toBe('2 items');
    // A post (a run with posts): its own title, and Posted.
    expect(stepTitle('post_message', { text: 'Done.' }, 'Post a message')).toBe('Post a message');
    expect(stepSummary('post_message', result({ posted: true, count: 2, left: 18 }))).toBe('Posted');
    expect(errorSummary({ isError: true, content: [{ type: 'text', text: 'The person you work for said no.\nMore.' }] })).toBe('The person you work for said no.');
  });

  it('says which workspace paths a call changed', () => {
    expect(changedPaths({ path: '/General/a.md' }, result({ path: '/General/a.md', version: 2 }))).toEqual(['/General/a.md']);
    expect(changedPaths({ from: '/General/a.md', to: '/Finance/a.md' }, result({ from: '/General/a.md', to: '/Finance/a.md' }))).toEqual(['/Finance/a.md']);
    expect(changedPaths({ path: 'relative.md' }, result({}))).toEqual([]);
  });

  it('redacts a call’s input as approval cards do', () => {
    expect(redactInput({ path: '/a.md', password: 'x', nested: { apiKey: 'y' } })).toEqual({ path: '/a.md', password: '[removed]', nested: { apiKey: '[removed]' } });
    // A binary file sent as base64 shows as its size, as the API's cards show it: never its bytes, never cut.
    const file = Buffer.alloc(3 * 1024 * 1024, 7).toString('base64');
    expect(redactInput({ path: '/General/chart.png', contentBase64: file, baseVersion: 2 })).toEqual({ path: '/General/chart.png', contentBase64: '[a binary file of 3.0 MB]', baseVersion: 2 });
    expect(redactInput({ path: '/General/tiny.png', contentBase64: 'iVBORw0KGgo=' })).toEqual({ path: '/General/tiny.png', contentBase64: '[a binary file of 1 KB]' });
    const cut = redactInput({ path: '/a.md', content: 'x'.repeat(70 * 1024) });
    expect(cut.inputTruncated).toBe(true);
    expect(cut.path).toBe('/a.md');
    expect(Buffer.byteLength(JSON.stringify(cut))).toBeLessThanOrEqual(64 * 1024 + 64);
  });

  it('names the sandbox tools, background commands and scripts, with the rule key the runner uses', () => {
    expect(sandboxTitle('bash', { command: 'python3 chart.py\nls' })).toBe('Run python3 chart.py');
    expect(sandboxTitle('bash', { command: 'npm run dev', background: true })).toBe('Running in background: npm run dev');
    const commandOf = (id: unknown) => (id === 'cmd_1' ? 'npm run dev' : null);
    expect(sandboxTitle('command_output', { commandId: 'cmd_1' }, commandOf)).toBe('Checking npm run dev');
    expect(sandboxTitle('stop_command', { commandId: 'cmd_1' }, commandOf)).toBe('Stopping npm run dev');
    expect(sandboxTitle('stop_command', { commandId: 'cmd_9' }, commandOf)).toBe('Stopping a command');
    expect(sandboxTitle('read', { path: '/workspace/Sales/q4.csv' })).toBe('Read q4.csv');
    expect(sandboxTitle('write', { path: 'chart.png' })).toBe('Write chart.png');
    expect(sandboxTitle('grep', { pattern: 'total' })).toBe('Search files for "total"');
    expect(sandboxTitle('codemode', { code: 'return 1' })).toBe('Run a script');
    expect(Object.fromEntries(Object.entries(SANDBOX_TOOLS).map(([tool, { key }]) => [tool, key]))).toEqual({
      bash: 'shell',
      read: 'read',
      edit: 'edit',
      write: 'edit',
      grep: 'grep',
      find: 'glob',
      ls: 'glob',
      command_output: 'shell',
      stop_command: 'shell',
    });
  });
});
