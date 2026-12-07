import { describe, expect, it } from 'vitest';
import { reports, reportText } from '../report-posts.js';

const CHAT_LEAD = { kind: 'chat', chatId: 'd4000000-0000-4000-8000-000000000001', going: true, chatDeleted: false };

describe('whether a helper run is reported in its lead chat', () => {
  it("reports a run of a chat lead's agent while the lead goes, waiting for it or not", () => {
    expect(reports({ lead: CHAT_LEAD, stoppedBy: null, cascade: false })).toBe(true);
    // Stopped by the person, or by its lead with stop_helper: the lead reads it, so it's reported.
    expect(reports({ lead: CHAT_LEAD, stoppedBy: { kind: 'person', name: 'Alex Morgan' }, cascade: false })).toBe(true);
    expect(reports({ lead: CHAT_LEAD, stoppedBy: { kind: 'lead', name: 'Claude Code' }, cascade: false })).toBe(true);
  });

  it('reports nothing for a task lead, a lead that ended, or a deleted chat', () => {
    expect(reports({ lead: { ...CHAT_LEAD, kind: 'task', chatId: null }, stoppedBy: null, cascade: false })).toBe(false);
    expect(reports({ lead: { ...CHAT_LEAD, going: false }, stoppedBy: null, cascade: false })).toBe(false);
    expect(reports({ lead: { ...CHAT_LEAD, chatDeleted: true }, stoppedBy: null, cascade: false })).toBe(false);
    expect(reports({ lead: null, stoppedBy: null, cascade: false })).toBe(false);
  });

  it("reports nothing a lead's own stop or end cascaded: nobody waits for it", () => {
    expect(reports({ lead: CHAT_LEAD, stoppedBy: { kind: 'person', name: 'Alex Morgan' }, cascade: true })).toBe(false);
    expect(reports({ lead: CHAT_LEAD, stoppedBy: { kind: 'lead_ended', name: 'Claude Code' }, cascade: false })).toBe(false);
  });
});

describe("a report's words", () => {
  it('says what the run said: its summary, else its error', () => {
    expect(reportText({ status: 'finished', summary: '  Built the table.  ', error: null, stoppedBy: null })).toBe('Built the table.');
    expect(reportText({ status: 'failed', summary: null, error: 'The copy deck is missing.', stoppedBy: null })).toBe('The copy deck is missing.');
    expect(reportText({ status: 'finished', summary: 'x'.repeat(9_000), error: null, stoppedBy: null })).toBe(`${'x'.repeat(7_999)}…`);
  });

  it('says who stopped a run that said nothing, else how it ended', () => {
    expect(reportText({ status: 'stopped', summary: null, error: null, stoppedBy: { kind: 'person', name: 'Alex Morgan' } })).toBe('Stopped by Alex Morgan.');
    expect(reportText({ status: 'stopped', summary: '', error: null, stoppedBy: { kind: 'lead', name: 'Claude Code' } })).toBe('Stopped by Claude Code.');
    expect(reportText({ status: 'stopped', summary: null, error: null, stoppedBy: { kind: 'budget', name: 'Its budget' } })).toBe('Stopped.');
    expect(reportText({ status: 'stopped', summary: null, error: null, stoppedBy: null })).toBe('Stopped.');
    expect(reportText({ status: 'failed', summary: null, error: '  ', stoppedBy: null })).toBe('Failed.');
    expect(reportText({ status: 'finished', summary: null, error: null, stoppedBy: null })).toBe('Finished.');
  });
});
