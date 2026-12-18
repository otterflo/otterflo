import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { deriveSourceKey, open } from '../../../sources/lib/envelope.js';
import { gitJobAad, gitJobReplyAad, type RevertTurnJob } from '../git-jobs.js';

interface Envelope {
  sealedBy: 'api' | 'runner';
  aad: string;
  plain: string;
  sealed: string;
}

// The envelopes the runner's tests open too (apps/runner/src/git_jobs.rs): a job this API sealed
// and a reply the runner sealed, so the two sides' seals and additional data can't drift apart.
const cases = JSON.parse(readFileSync(new URL('../../../../../runner/src/testdata/git-job-envelopes.json', import.meta.url), 'utf8')) as {
  token: string;
  id: string;
  job: Envelope;
  reply: Envelope;
};

describe('git jobs and replies, sealed as the runner seals them', () => {
  const key = deriveSourceKey(cases.token);

  it('uses the same additional data for a job and its reply', () => {
    expect(gitJobAad(cases.id)).toBe(cases.job.aad);
    expect(gitJobReplyAad(cases.id)).toBe(cases.reply.aad);
  });

  it.each([cases.job, cases.reply])('opens the envelope sealed by the $sealedBy', (envelope) => {
    expect(open(key, envelope.aad, envelope.sealed)?.toString('utf8')).toBe(envelope.plain);
  });

  it('opens each for its own direction only, and the job reads as a revert', () => {
    expect(open(key, gitJobReplyAad(cases.id), cases.job.sealed)).toBeNull();
    expect(open(key, gitJobAad(cases.id), cases.reply.sealed)).toBeNull();
    const job = JSON.parse(cases.job.plain) as RevertTurnJob & { id: string; expiresAt: string };
    expect(job).toMatchObject({ id: cases.id, op: 'revert_turn', upstream: { authorization: 'Basic dGVzdA==' } });
    expect(JSON.parse(cases.reply.plain)).toEqual({ ok: true, result: { state: 'done', sha: '3'.repeat(40), partial: false } });
  });
});
