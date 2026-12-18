// The pull request page's GraphQL operations (contracts/pull-request-review.md, "GitHub calls"):
// each one exact text, sent with its `operationName`. Otterflo Cloud allows them by the SHA-256 of
// that text (apps/connect/src/github/lib/graphql-allowlist.ts there), so a change to any of them
// is a change to the cloud's list too: `lib/__tests__/graphql-operations.spec.ts` pins the hashes.
// Repos are named by `owner` and `name`, or by node ids of that repo. Framework-free.
import { createHash } from 'node:crypto';
import type { GraphqlOperation } from '../../github/lib/github-calls.js';
import { REPO_PULL_REQUEST_COUNTS, REPO_PULL_REQUESTS } from './pull-list-operation.js';

const PERSON = `login avatarUrl ... on User { name databaseId } ... on Bot { databaseId }`;

/** The pull request, its merge state, reviews and requests, counts and the repo's merge settings. */
export const PULL_REQUEST_PAGE: GraphqlOperation = {
  name: 'PullRequestPage',
  query: `query PullRequestPage($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner
    mergeCommitAllowed
    squashMergeAllowed
    rebaseMergeAllowed
    autoMergeAllowed
    pullRequest(number: $number) {
      id
      number
      url
      title
      body
      state
      isDraft
      locked
      createdAt
      updatedAt
      mergedAt
      mergedBy { ${PERSON} }
      author { ${PERSON} }
      headRefName
      baseRefName
      headRefOid
      baseRefOid
      isCrossRepository
      mergeStateStatus
      mergeable
      reviewDecision
      additions
      deletions
      changedFiles
      commits { totalCount }
      autoMergeRequest { mergeMethod enabledAt enabledBy { ${PERSON} } }
      reviewRequests(first: 50) { nodes { requestedReviewer { __typename ... on User { login name avatarUrl databaseId } ... on Bot { login avatarUrl } ... on Team { slug name } } } }
      latestReviews(first: 50) { nodes { id state submittedAt author { ${PERSON} } } }
    }
  }
}`,
  permissions: { pull_requests: 'read', metadata: 'read' },
  personOnly: false,
};

/** Every review thread with its comments, 100 at a time (comments 100 at a time). */
export const PULL_REQUEST_THREADS: GraphqlOperation = {
  name: 'PullRequestThreads',
  query: `query PullRequestThreads($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          path
          line
          startLine
          originalLine
          originalStartLine
          diffSide
          startDiffSide
          isResolved
          isOutdated
          viewerCanReply
          viewerCanResolve
          viewerCanUnresolve
          resolvedBy { ${PERSON} }
          comments(first: 100) {
            nodes {
              id
              databaseId
              body
              createdAt
              updatedAt
              url
              author { ${PERSON} }
              pullRequestReview { databaseId state }
            }
          }
        }
      }
    }
  }
}`,
  permissions: { pull_requests: 'read' },
  personOnly: false,
};

/** The timeline's items of the kinds the page shows, 50 at a time, oldest first. */
export const PULL_REQUEST_TIMELINE: GraphqlOperation = {
  name: 'PullRequestTimeline',
  query: `query PullRequestTimeline($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      createdAt
      author { ${PERSON} }
      timelineItems(first: 50, after: $after, itemTypes: [PULL_REQUEST_COMMIT, HEAD_REF_FORCE_PUSHED_EVENT, ISSUE_COMMENT, PULL_REQUEST_REVIEW, REVIEW_REQUESTED_EVENT, READY_FOR_REVIEW_EVENT, CONVERT_TO_DRAFT_EVENT, AUTO_MERGE_ENABLED_EVENT, MERGED_EVENT, CLOSED_EVENT, REOPENED_EVENT]) {
        pageInfo { hasNextPage endCursor }
        nodes {
          __typename
          ... on PullRequestCommit { commit { oid messageHeadline committedDate author { name user { ${PERSON} } } } }
          ... on HeadRefForcePushedEvent { createdAt actor { ${PERSON} } }
          ... on IssueComment { databaseId createdAt body author { ${PERSON} } }
          ... on PullRequestReview { databaseId state submittedAt createdAt body author { ${PERSON} } }
          ... on ReviewRequestedEvent { createdAt actor { ${PERSON} } requestedReviewer { __typename ... on User { login name avatarUrl } ... on Team { slug name } } }
          ... on ReadyForReviewEvent { createdAt actor { ${PERSON} } }
          ... on ConvertToDraftEvent { createdAt actor { ${PERSON} } }
          ... on AutoMergeEnabledEvent { createdAt actor { ${PERSON} } }
          ... on MergedEvent { createdAt actor { ${PERSON} } }
          ... on ClosedEvent { createdAt actor { ${PERSON} } }
          ... on ReopenedEvent { createdAt actor { ${PERSON} } }
        }
      }
    }
  }
}`,
  permissions: { pull_requests: 'read' },
  personOnly: false,
};

/** The check runs and commit statuses on the head, with whether each is required. */
export const PULL_REQUEST_CHECKS: GraphqlOperation = {
  name: 'PullRequestChecks',
  query: `query PullRequestChecks($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      headRefOid
      commits(last: 1) {
        nodes {
          commit {
            oid
            statusCheckRollup {
              contexts(first: 100) {
                nodes {
                  __typename
                  ... on CheckRun { databaseId name status conclusion detailsUrl startedAt completedAt title summary isRequired(pullRequestNumber: $number) checkSuite { app { slug } } annotations { totalCount } }
                  ... on StatusContext { id context state targetUrl description createdAt isRequired(pullRequestNumber: $number) }
                }
              }
            }
          }
        }
      }
    }
  }
}`,
  permissions: { checks: 'read', statuses: 'read' },
  personOnly: false,
};

/** Who may be asked to review: `assignableUsers(query:)`, 20. */
export const ASSIGNABLE_USERS: GraphqlOperation = {
  name: 'AssignableUsers',
  query: `query AssignableUsers($owner: String!, $name: String!, $query: String) {
  repository(owner: $owner, name: $name) {
    assignableUsers(first: 20, query: $query) { nodes { login name avatarUrl databaseId } }
  }
}`,
  permissions: { metadata: 'read', pull_requests: 'read' },
  personOnly: false,
};

/** The viewer's own viewed marks on GitHub. */
export const VIEWER_FILES: GraphqlOperation = {
  name: 'ViewerFiles',
  query: `query ViewerFiles($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      files(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { path viewerViewedState }
      }
    }
  }
}`,
  permissions: {},
  personOnly: true,
};

export const MARK_FILE_AS_VIEWED: GraphqlOperation = {
  name: 'MarkFileAsViewed',
  query: `mutation MarkFileAsViewed($pullRequestId: ID!, $path: String!) {
  markFileAsViewed(input: { pullRequestId: $pullRequestId, path: $path }) { clientMutationId }
}`,
  permissions: {},
  personOnly: true,
};

export const UNMARK_FILE_AS_VIEWED: GraphqlOperation = {
  name: 'UnmarkFileAsViewed',
  query: `mutation UnmarkFileAsViewed($pullRequestId: ID!, $path: String!) {
  unmarkFileAsViewed(input: { pullRequestId: $pullRequestId, path: $path }) { clientMutationId }
}`,
  permissions: {},
  personOnly: true,
};

export const RESOLVE_REVIEW_THREAD: GraphqlOperation = {
  name: 'ResolveReviewThread',
  query: `mutation ResolveReviewThread($threadId: ID!) {
  resolveReviewThread(input: { threadId: $threadId }) { thread { id isResolved resolvedBy { ${PERSON} } } }
}`,
  permissions: { pull_requests: 'write' },
  personOnly: false,
};

export const UNRESOLVE_REVIEW_THREAD: GraphqlOperation = {
  name: 'UnresolveReviewThread',
  query: `mutation UnresolveReviewThread($threadId: ID!) {
  unresolveReviewThread(input: { threadId: $threadId }) { thread { id isResolved } }
}`,
  permissions: { pull_requests: 'write' },
  personOnly: false,
};

export const ENABLE_AUTO_MERGE: GraphqlOperation = {
  name: 'EnablePullRequestAutoMerge',
  query: `mutation EnablePullRequestAutoMerge($pullRequestId: ID!, $mergeMethod: PullRequestMergeMethod!, $expectedHeadOid: GitObjectID!) {
  enablePullRequestAutoMerge(input: { pullRequestId: $pullRequestId, mergeMethod: $mergeMethod, expectedHeadOid: $expectedHeadOid }) {
    pullRequest { id autoMergeRequest { mergeMethod enabledAt enabledBy { ${PERSON} } } }
  }
}`,
  permissions: { pull_requests: 'write', contents: 'write' },
  personOnly: false,
};

export const DISABLE_AUTO_MERGE: GraphqlOperation = {
  name: 'DisablePullRequestAutoMerge',
  query: `mutation DisablePullRequestAutoMerge($pullRequestId: ID!) {
  disablePullRequestAutoMerge(input: { pullRequestId: $pullRequestId }) { pullRequest { id autoMergeRequest { mergeMethod } } }
}`,
  permissions: { pull_requests: 'write', contents: 'write' },
  personOnly: false,
};

export const UPDATE_PULL_REQUEST_BRANCH: GraphqlOperation = {
  name: 'UpdatePullRequestBranch',
  query: `mutation UpdatePullRequestBranch($pullRequestId: ID!, $expectedHeadOid: GitObjectID!, $updateMethod: PullRequestBranchUpdateMethod!) {
  updatePullRequestBranch(input: { pullRequestId: $pullRequestId, expectedHeadOid: $expectedHeadOid, updateMethod: $updateMethod }) { pullRequest { id headRefOid } }
}`,
  permissions: { pull_requests: 'write', contents: 'write', workflows: 'write' },
  personOnly: false,
};

/** Every operation, in the order the cloud's list keeps them. */
export const GRAPHQL_OPERATIONS: readonly GraphqlOperation[] = [
  PULL_REQUEST_PAGE,
  PULL_REQUEST_THREADS,
  PULL_REQUEST_TIMELINE,
  PULL_REQUEST_CHECKS,
  ASSIGNABLE_USERS,
  VIEWER_FILES,
  MARK_FILE_AS_VIEWED,
  UNMARK_FILE_AS_VIEWED,
  RESOLVE_REVIEW_THREAD,
  UNRESOLVE_REVIEW_THREAD,
  ENABLE_AUTO_MERGE,
  DISABLE_AUTO_MERGE,
  UPDATE_PULL_REQUEST_BRANCH,
  // The repo page's list and its quick views' counts (contracts/github.md, "The repo page"): ./pull-list-operation.ts.
  REPO_PULL_REQUESTS,
  REPO_PULL_REQUEST_COUNTS,
];

/** The SHA-256 of an operation's exact text, as Otterflo Cloud allows it. */
export function operationHash(operation: Pick<GraphqlOperation, 'query'>): string {
  return createHash('sha256').update(operation.query, 'utf8').digest('hex');
}

/**
 * What the cloud's list holds for each operation: its name, hash, token permissions, those an
 * installation may not have accepted yet (`optional`), and whether people may use it.
 */
export function allowlistEntries(): Array<{
  name: string;
  sha256: string;
  permissions: GraphqlOperation['permissions'];
  optional: NonNullable<GraphqlOperation['optional']>;
  person: 'allowed' | 'only';
}> {
  return GRAPHQL_OPERATIONS.map((operation) => ({
    name: operation.name,
    sha256: operationHash(operation),
    permissions: operation.permissions,
    optional: operation.optional ?? [],
    person: operation.personOnly ? 'only' : 'allowed',
  }));
}
