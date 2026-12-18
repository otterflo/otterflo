// The repo page's GitHub calls (contracts/github.md, "The repo page"): `RepoPullRequests`, a page
// of rows with the Open and Closed counts, and `RepoPullRequestCounts`, the quick views' counts.
// The list with no filters reads the repo's pull requests and their totals with no search at all;
// a view, a filter or the search box searches. The quick views always search, so they are their
// own call, kept longer. One exact text each, as every operation Otterflo Cloud allows by its
// SHA-256 (./graphql-operations.ts lists them with the others). Framework-free.
import type { GraphqlError, GraphqlOperation } from '../../github/lib/github-calls.js';
import { MINE_LOOKUPS } from './pull-list.js';

/**
 * A row's fields: the list's lanes, from the pull request and its head commit's rollup. Each is one
 * an installation token reads with Pull requests (and Checks and Commit statuses for the rollup):
 * the latest reviews are anyone's (`writersOnly` needs the reviewers' permission levels, which an
 * App's token may be refused), for the review lane of a repo that asks for no review. A field GitHub
 * refuses anyway comes back `null` with its error (`fieldError`), and only that lane is left empty.
 */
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
  latestOpinionatedReviews(first: 10) { nodes { state } }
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
const lookupArguments = lookups.map((index) => `$p${index}: Int!, $h${index}: Boolean!`).join(', ');
const lookupFields = lookups.map((index) => `    p${index}: pullRequest(number: $p${index}) @include(if: $h${index}) { ...PullRow }`).join('\n');

/**
 * Both read the head commit's checks and statuses; an installation that hasn't accepted Checks or
 * Commit statuses yet is minted a token without them, and GitHub answers each rollup `FORBIDDEN`
 * (`fieldError`, `markBlanks`): the rows come without their checks.
 */
const PERMISSIONS: GraphqlOperation['permissions'] = { pull_requests: 'read', checks: 'read', statuses: 'read', metadata: 'read' };
const OPTIONAL: GraphqlOperation['optional'] = ['checks', 'statuses'];

/**
 * A page of rows: from a search (`rows`, `$searched`) for a view, a filter or words, else from the
 * repo's own list in the sort's order (`list`, `$listed`), which costs no search. The Open and Closed
 * counts: searches with the filters (`$counted`), else the repo's totals. Yours' pull requests that
 * Otterflo opened are read by number (`p0`…`p19`).
 */
export const REPO_PULL_REQUESTS: GraphqlOperation = {
  name: 'RepoPullRequests',
  query: `query RepoPullRequests($owner: String!, $name: String!, $searched: Boolean!, $rows: String!, $listed: Boolean!, $states: [PullRequestState!], $orderBy: IssueOrder, $first: Int, $after: String, $last: Int, $before: String, $counted: Boolean!, $open: String!, $closed: String!, ${lookupArguments}) {
  rows: search(query: $rows, type: ISSUE, first: $first, after: $after, last: $last, before: $before) @include(if: $searched) {
    issueCount
    pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
    nodes { ...PullRow }
  }
  open: search(query: $open, type: ISSUE, first: 1) @include(if: $counted) { issueCount }
  closed: search(query: $closed, type: ISSUE, first: 1) @include(if: $counted) { issueCount }
  repository(owner: $owner, name: $name) {
    list: pullRequests(states: $states, orderBy: $orderBy, first: $first, after: $after, last: $last, before: $before) @include(if: $listed) {
      totalCount
      pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
      nodes { ...PullRow }
    }
    openTotal: pullRequests(states: [OPEN]) @skip(if: $counted) { totalCount }
    closedTotal: pullRequests(states: [CLOSED, MERGED]) @skip(if: $counted) { totalCount }
${lookupFields}
  }
}

${ROW_FRAGMENT}`,
  permissions: PERMISSIONS,
  optional: OPTIONAL,
  personOnly: false,
};

/** The quick views' counts: Needs your review, Yours (with Otterflo's, read by number), From agents and Checks failing. */
export const REPO_PULL_REQUEST_COUNTS: GraphqlOperation = {
  name: 'RepoPullRequestCounts',
  query: `query RepoPullRequestCounts($owner: String!, $name: String!, $review: String!, $withReview: Boolean!, $mine: String!, $withMine: Boolean!, $agents: String!, $withAgents: Boolean!, $failing: String!, $withFailing: Boolean!, ${lookupArguments}) {
  review: search(query: $review, type: ISSUE, first: 1) @include(if: $withReview) { issueCount }
  mine: search(query: $mine, type: ISSUE, first: 1) @include(if: $withMine) { issueCount }
  agents: search(query: $agents, type: ISSUE, first: 1) @include(if: $withAgents) { issueCount }
  failing: search(query: $failing, type: ISSUE, first: 1) @include(if: $withFailing) { issueCount }
  repository(owner: $owner, name: $name) {
${lookupFields}
  }
}

${ROW_FRAGMENT}`,
  permissions: PERMISSIONS,
  optional: OPTIONAL,
  personOnly: false,
};

/** Each operation's variables that carry a search's text, each naming exactly one repo (the cloud checks them). */
export const SEARCH_VARIABLES: Record<string, readonly string[]> = {
  [REPO_PULL_REQUESTS.name]: ['rows', 'open', 'closed'],
  [REPO_PULL_REQUEST_COUNTS.name]: ['review', 'mine', 'agents', 'failing'],
};

/**
 * Whether each search an operation is given stays in one repo, as Otterflo Cloud checks it: its
 * text has `is:pr` and exactly one `repo:` qualifier, the repo `Otterflo-Repo` names. An empty
 * text (a search left out) passes.
 */
export function searchesStayIn(operation: string, variables: Record<string, unknown>, repo: string): boolean {
  return (SEARCH_VARIABLES[operation] ?? []).every((name) => {
    const text = variables[name];
    if (text === undefined || text === '') return true;
    if (typeof text !== 'string') return false;
    const words = text.split(/\s+/);
    const repos = words.filter((word) => /^repo:/i.test(word));
    return words.includes('is:pr') && repos.length === 1 && repos[0]!.slice(5).toLowerCase() === repo.toLowerCase();
  });
}

/** The pull requests to read by number for Yours, as the operations' `p0`…`p19` and `h0`…`h19`. */
export function lookupVariables(numbers: readonly number[]): Record<string, number | boolean> {
  const vars: Record<string, number | boolean> = {};
  for (const index of lookups) {
    const number = numbers[index];
    vars[`p${index}`] = number ?? 0;
    vars[`h${index}`] = number !== undefined;
  }
  return vars;
}

/**
 * A GraphQL error at a field (it has a `path`): GitHub answers the rest of the data, with that
 * field `null`. Such errors don't fail the list's calls; the rows themselves missing does
 * (`rowsMissing`).
 */
export const fieldError = (error: GraphqlError): boolean => Array.isArray(error.path) && error.path.length > 0;

/** The part of `RepoPullRequests`' answer the page can't do without, when it is missing: its rows. Null when they are there. */
export function rowsMissing(data: unknown, variables: Record<string, unknown>): string | null {
  const answer = (data ?? {}) as { rows?: unknown; repository?: { list?: unknown } | null };
  if (!answer.repository) return 'repository';
  if (variables.searched && !answer.rows) return 'rows';
  if (variables.listed && !answer.repository.list) return 'repository.list';
  return null;
}

/**
 * Marks each row a field error is in with the field (`blank`), so the row leaves that lane empty
 * rather than guess from what is left (a review lane from the latest reviews alone). Returns whether
 * a rollup was refused: the rows' checks can't be read (Checks or Commit statuses not accepted).
 */
export function markBlanks(data: unknown, errors: readonly GraphqlError[]): { checksOff: boolean } {
  let checksOff = false;
  for (const error of errors) {
    const path = error.path ?? [];
    if (path.includes('statusCheckRollup')) checksOff = true;
    let at: unknown = data;
    let row: { blank?: string[] } | null = null;
    let field: string | null = null;
    for (const step of path) {
      if (!at || typeof at !== 'object') break;
      if (typeof (at as { number?: unknown }).number === 'number') {
        row = at as { blank?: string[] };
        field = String(step);
      }
      at = (at as Record<string | number, unknown>)[step];
    }
    if (row && field) row.blank = [...new Set([...(row.blank ?? []), field])];
  }
  return { checksOff };
}

/** GitHub's errors in a line each, for the logs and the notice's Details: `FORBIDDEN at rows.nodes.0.latestOpinionatedReviews: Resource not accessible by integration`. */
export function errorLines(errors: ReadonlyArray<Pick<GraphqlError, 'type' | 'message' | 'path'>>, max = 5): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const error of errors) {
    const where = error.path?.length ? ` at ${error.path.join('.')}` : '';
    // Rows alike are one line: the same field refused on every row.
    const key = `${error.type ?? ''}${where.replace(/\.\d+(?=\.|$)/g, '.n')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`${error.type ?? 'ERROR'}${where}: ${(error.message ?? '').slice(0, 300)}`);
    if (lines.length >= max) break;
  }
  return lines;
}
