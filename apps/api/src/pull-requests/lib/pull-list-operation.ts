// The repo page's one GitHub call a page (contracts/github.md, "The repo page"): a page of a
// search with each row's checks and review, the Open and Closed counts, each quick view's count, and
// Yours' pull requests that Otterflo opened, read by number. One exact text, as every operation
// Otterflo Cloud allows by its SHA-256 (./graphql-operations.ts lists it with the others).
// Framework-free.
import type { GraphqlOperation } from '../../github/lib/github-calls.js';
import { MINE_LOOKUPS } from './pull-list.js';

/** A row's fields: the list's lanes, from the pull request and its head commit's rollup. */
const ROW_FRAGMENT = `fragment PullRow on PullRequest {
  number
  title
  url
  state
  isDraft
  createdAt
  updatedAt
  headRefName
  baseRefName
  totalCommentsCount
  author { __typename login avatarUrl ... on User { name } }
  reviewDecision
  latestOpinionatedReviews(first: 10, writersOnly: true) { nodes { state } }
  reviewRequests(first: 1) { totalCount }
  commits(last: 1) {
    nodes {
      commit {
        statusCheckRollup {
          state
          contexts(first: 1) {
            checkRunCountsByState { state count }
            statusContextCountsByState { state count }
          }
        }
      }
    }
  }
}`;

const lookups = Array.from({ length: MINE_LOOKUPS }, (_, index) => index);

export const REPO_PULL_REQUESTS: GraphqlOperation = {
  name: 'RepoPullRequests',
  query: `query RepoPullRequests($owner: String!, $name: String!, $rows: String!, $withRows: Boolean!, $first: Int, $after: String, $last: Int, $before: String, $open: String!, $closed: String!, $review: String!, $withReview: Boolean!, $mine: String!, $withMine: Boolean!, $agents: String!, $withAgents: Boolean!, $failing: String!, ${lookups.map((index) => `$p${index}: Int!, $h${index}: Boolean!`).join(', ')}) {
  rows: search(query: $rows, type: ISSUE, first: $first, after: $after, last: $last, before: $before) @include(if: $withRows) {
    issueCount
    pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
    nodes { ...PullRow }
  }
  open: search(query: $open, type: ISSUE, first: 1) { issueCount }
  closed: search(query: $closed, type: ISSUE, first: 1) { issueCount }
  review: search(query: $review, type: ISSUE, first: 1) @include(if: $withReview) { issueCount }
  mine: search(query: $mine, type: ISSUE, first: 1) @include(if: $withMine) { issueCount }
  agents: search(query: $agents, type: ISSUE, first: 1) @include(if: $withAgents) { issueCount }
  failing: search(query: $failing, type: ISSUE, first: 1) { issueCount }
  repository(owner: $owner, name: $name) {
${lookups.map((index) => `    p${index}: pullRequest(number: $p${index}) @include(if: $h${index}) { ...PullRow }`).join('\n')}
  }
}

${ROW_FRAGMENT}`,
  permissions: { pull_requests: 'read', checks: 'read', statuses: 'read', metadata: 'read' },
  personOnly: false,
};

/** The variables that carry a search's text, each naming exactly one repo (the cloud checks them). */
export const SEARCH_VARIABLES = ['rows', 'open', 'closed', 'review', 'mine', 'agents', 'failing'] as const;

/**
 * Whether each search the operation is given stays in one repo, as Otterflo Cloud checks it: its
 * text has `is:pr` and exactly one `repo:` qualifier, the repo `Otterflo-Repo` names. An empty
 * text (a search left out) passes.
 */
export function searchesStayIn(variables: Record<string, unknown>, repo: string): boolean {
  return SEARCH_VARIABLES.every((name) => {
    const text = variables[name];
    if (text === undefined || text === '') return true;
    if (typeof text !== 'string') return false;
    const words = text.split(/\s+/);
    const repos = words.filter((word) => /^repo:/i.test(word));
    return words.includes('is:pr') && repos.length === 1 && repos[0]!.slice(5).toLowerCase() === repo.toLowerCase();
  });
}

/** The pull requests to read by number for Yours, as the operation's `p0`…`p19` and `h0`…`h19`. */
export function lookupVariables(numbers: readonly number[]): Record<string, number | boolean> {
  const vars: Record<string, number | boolean> = {};
  for (const index of lookups) {
    const number = numbers[index];
    vars[`p${index}`] = number ?? 0;
    vars[`h${index}`] = number !== undefined;
  }
  return vars;
}
