import { describe, expect, it } from 'vitest';
import { mergeParts, partsOf } from '../pull-parts.js';

describe('which parts a webhook changes (contracts/pull-request-review.md, "Webhooks")', () => {
  it('maps each event to the parts the page reads again', () => {
    expect(partsOf('pull_request_review', 'submitted')).toEqual(['reviews', 'timeline', 'merge']);
    expect(partsOf('pull_request_review_comment', 'created')).toEqual(['threads', 'timeline']);
    expect(partsOf('pull_request_review_thread', 'resolved')).toEqual(['threads']);
    expect(partsOf('check_run', 'completed')).toEqual(['checks', 'merge']);
    expect(partsOf('status', null)).toEqual(['checks', 'merge']);
    expect(partsOf('push', null)).toEqual(['header', 'files', 'timeline', 'merge']);
    expect(partsOf('push', null, { base: true })).toEqual(['merge']);
    expect(partsOf('pull_request', 'edited')).toEqual(['header']);
    expect(partsOf('pull_request', 'review_requested')).toEqual(['reviews', 'timeline']);
    expect(partsOf('pull_request', 'auto_merge_enabled')).toEqual(['header', 'reviews', 'timeline', 'merge']);
    expect(partsOf('issue_comment', 'created')).toEqual(['timeline']);
    expect(partsOf('workflow_job', 'queued')).toEqual([]);
  });

  it('merges parts in the page order, once each', () => {
    expect(mergeParts(['timeline', 'threads'], ['merge', 'threads'])).toEqual(['threads', 'timeline', 'merge']);
  });
});
