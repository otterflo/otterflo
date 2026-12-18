import { describe, expect, it } from 'vitest';
import { allowlistEntries, GRAPHQL_OPERATIONS, operationHash } from '../graphql-operations.js';

// Otterflo Cloud allows these operations by the SHA-256 of their exact text, with the permissions an
// installation may not have accepted yet (apps/connect/src/github/lib/graphql-allowlist.ts there): a
// change here is a change there too.
describe("the pull request page's GraphQL operations", () => {
  it('keeps each text, and so its hash, stable', () => {
    expect(allowlistEntries().map((entry) => [entry.name, entry.sha256, entry.person, ...(entry.optional.length ? [entry.optional] : [])])).toEqual([
      ['PullRequestPage', 'c5ee816bfa51e8ba40894704ee57735cd04d01a7f72032a539367c91fb87333c', 'allowed'],
      ['PullRequestThreads', '29f759784d7c033170763a9e7531463b55a3a368a23cfb3bd8234ad6015385e4', 'allowed'],
      ['PullRequestTimeline', '8e9dd0e72c153d66c9f760db9ed8b03bac48fb38a1953c8178d7f041f9e25a7b', 'allowed'],
      ['PullRequestChecks', 'a3b6003f7bd1d9ce4b8080a28d45552c6e3161659f96e46b34a45d271c1b96b4', 'allowed'],
      ['AssignableUsers', '7a9646d633aabd87cc67daac98a88883f863483076fcf7e685686ca51c74035d', 'allowed'],
      ['ViewerFiles', 'c84ac0f461530156fdc468fc470248d089a27a54f348416b9ff52f513bea9831', 'only'],
      ['MarkFileAsViewed', '82c29e70bda1e8447eac32e91ac28872f3b5e6b9e42a0c9492771a6651c9ca67', 'only'],
      ['UnmarkFileAsViewed', '385f013c2d24da7950ad1073078048b60341fabaf35b40c34933f87de0222007', 'only'],
      ['ResolveReviewThread', '7376d076c3c2f8a9a746c9f2873ce778d28405c9c5ea7000b90434f2a11ba013', 'allowed'],
      ['UnresolveReviewThread', '57707c9b36a5d48b2fe0caf0178ddb185401fa349a2afb690ce087d18cd154a2', 'allowed'],
      ['EnablePullRequestAutoMerge', '0bce27564caa7f84a13f88ffed5c52b5ee1c00ad20a4de284a3915ce11c8c417', 'allowed'],
      ['DisablePullRequestAutoMerge', '7aa8f9c168547e4cd97f1abc99282e75596e6645ecdbfce57651f8adae484ccb', 'allowed'],
      ['UpdatePullRequestBranch', '803ac8e978a2ee6b03c66c4e212128cc8bcc0e440f7d37411fb1094f53817735', 'allowed'],
      // The repo page's list and its quick views' counts: an installation without Checks or Commit statuses lists without the rows' checks.
      ['RepoPullRequests', '2419b8beb93e5482be8a26c553d5c84ab790ca54d26277b3c7fa6d4f00fed1db', 'allowed', ['checks', 'statuses']],
      ['RepoPullRequestCounts', '535d4961b5aede5cbac173e2dfb7981362b250d9f19a0d68225b5e83e0c97fe2', 'allowed', ['checks', 'statuses']],
    ]);
  });

  it('declares each operation under its own name, so the cloud can name a body without operationName', () => {
    for (const operation of GRAPHQL_OPERATIONS) {
      expect(/^\s*(?:query|mutation)\s+(\w+)/.exec(operation.query)?.[1]).toBe(operation.name);
      expect(operationHash(operation)).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});
