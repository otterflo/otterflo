import { describe, expect, it } from 'vitest';
import type { Approval } from '../../entities/approval.entity.js';
import { toApprovalDto } from '../approval-mapper.js';

const approval = {
  id: '3f8e1c2a-0000-4000-8000-0000000000c1',
  tool: 'write_file',
  title: 'Save plan.md',
  details: 'Otterflo wants to save /General/plan.md.',
  input: { path: '/General/plan.md' },
  status: 'pending',
  decision: null,
  message: null,
  decidedAt: null,
  source: 'mcp',
  expiresAt: null,
  plugin: null,
  card: null,
  createdAt: new Date('2026-12-10T12:00:00Z'),
  runId: '3f8e1c2a-0000-4000-8000-0000000000d1',
  agent: null,
  requestedFor: '3f8e1c2a-0000-4000-8000-0000000000a1',
} as unknown as Approval;
const run = { kind: 'chat' as const, chatId: '3f8e1c2a-0000-4000-8000-0000000000e1', taskId: null, agent: { id: 'otterflo', name: 'Otterflo', harness: 'otterflo' } };

describe("an approval's run (contracts/agent-runs.md, \"Ask\")", () => {
  it("carries the run's permission mode, so a client leaves Always allow off an Ask run's cards", () => {
    expect(toApprovalDto(approval, { ...run, permissionMode: 'ask' }, 'Alex Morgan').run).toEqual({
      kind: 'chat',
      chatId: run.chatId,
      taskId: null,
      agent: { id: 'otterflo', name: 'Otterflo' },
      permissionMode: 'ask',
    });
    expect(toApprovalDto(approval, { ...run, permissionMode: null }, 'Alex Morgan').run?.permissionMode).toBeNull();
    expect(toApprovalDto(approval, run, 'Alex Morgan').run?.permissionMode).toBeNull();
    expect(toApprovalDto(approval, null, 'Alex Morgan').run).toBeNull();
  });
});

describe("a routine's card (contracts/routines.md, \"A routine's own rules\")", () => {
  it('says which routine it would give more, and what of; no other card does', () => {
    const card = { kind: 'routine' as const, routineId: '3f8e1c2a-0000-4000-8000-0000000000f1', raises: ['mode' as const, 'resume' as const] };
    expect(toApprovalDto({ ...approval, card }, run, 'Alex Morgan').routine).toEqual({ id: card.routineId, raises: ['mode', 'resume'] });
    expect(toApprovalDto({ ...approval, card: { ...card, routineId: null } }, run, 'Alex Morgan').routine).toEqual({ id: null, raises: ['mode', 'resume'] });
    expect(toApprovalDto(approval, run, 'Alex Morgan').routine).toBeNull();
  });
});
