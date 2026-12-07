import { describe, expect, it } from 'vitest';
import type { MessageReport } from '../../entities/chat-message.entity.js';
import { reportFor } from '../message-reports.js';

const REPORT: MessageReport = {
  helper: 'DEV-13',
  runId: 'c3000000-0000-4000-8000-000000000001',
  status: 'finished',
  task: { id: 'DEV-13', title: 'Pricing table component', team: 'Engineering' },
};

describe("a message's report", () => {
  it('shows the whole report to a reader who may see it', () => {
    expect(reportFor(REPORT, false)).toEqual(REPORT);
  });

  it("gives a reader it is hidden from only the agent's team, as a hidden agent row does", () => {
    expect(reportFor(REPORT, true)).toEqual({ hidden: true, team: 'Engineering' });
  });

  it('is null on every other message', () => {
    expect(reportFor(null, false)).toBeNull();
    expect(reportFor(undefined, true)).toBeNull();
  });
});
