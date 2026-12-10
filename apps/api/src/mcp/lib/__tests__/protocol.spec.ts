import { describe, expect, it } from 'vitest';
import { CHECK_APPROVAL_TOOL, listsOrCalls, streamsProgress } from '../protocol.js';

const call = (name: string, extra: Record<string, unknown> = {}) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {}, ...extra } });

describe('what a request asks of the MCP server', () => {
  it('reads the on-demand tool sets for a list, a batch, or a call of one of theirs', () => {
    const web = ['web_search', 'web_fetch'];
    expect(listsOrCalls({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, web)).toBe(true);
    expect(listsOrCalls([call('read_file')], web)).toBe(true);
    expect(listsOrCalls(call('web_fetch'), web)).toBe(true);
    expect(listsOrCalls(call('read_file'), web)).toBe(false);
    expect(listsOrCalls({ jsonrpc: '2.0', id: 1, method: 'initialize' }, web)).toBe(false);
    expect(listsOrCalls(null, web)).toBe(false);
  });

  it("reads every on-demand set for check_approval, which runs the card's call through them", () => {
    expect(CHECK_APPROVAL_TOOL).toBe('check_approval');
    for (const names of [['web_search', 'web_fetch'], ['remember', 'recall'], ['save_skill', 'delete_skill'], ['start_helpers']]) {
      expect(listsOrCalls(call('check_approval', { arguments: { approvalId: '7f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f' } }), names)).toBe(true);
    }
  });

  it('streams progress only for a single call that sent a progress token', () => {
    expect(streamsProgress(call('web_fetch', { _meta: { progressToken: 3 } }))).toBe(true);
    expect(streamsProgress(call('web_fetch'))).toBe(false);
    expect(streamsProgress([call('web_fetch', { _meta: { progressToken: 3 } })])).toBe(false);
  });
});
