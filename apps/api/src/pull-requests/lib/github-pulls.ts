// The pull request page's REST calls to GitHub (contracts/pull-request-review.md, "GitHub calls"),
// each with the permissions an App token for it needs. They go through stream A's GithubCalls, as
// the person or the App. Framework-free.
import type { GithubRequest } from '../../github/lib/github-calls.js';

const repoPath = (repo: string) => `/repos/${repo.split('/').map(encodeURIComponent).join('/')}`;
const pullPath = (repo: string, number: number) => `${repoPath(repo)}/pulls/${number}`;

export const githubPulls = {
  pull: (repo: string, number: number): GithubRequest => ({ method: 'GET', path: pullPath(repo, number), permissions: { pull_requests: 'read' } }),
  files: (repo: string, number: number, page: number): GithubRequest => ({
    method: 'GET',
    path: `${pullPath(repo, number)}/files`,
    query: { per_page: 100, page },
    permissions: { pull_requests: 'read' },
  }),
  commits: (repo: string, number: number, page: number): GithubRequest => ({
    method: 'GET',
    path: `${pullPath(repo, number)}/commits`,
    query: { per_page: 100, page },
    permissions: { pull_requests: 'read' },
  }),
  commit: (repo: string, sha: string): GithubRequest => ({ method: 'GET', path: `${repoPath(repo)}/commits/${encodeURIComponent(sha)}`, permissions: { contents: 'read' } }),
  update: (repo: string, number: number, body: { title?: string; body?: string; state?: 'open' | 'closed' }): GithubRequest => ({
    method: 'PATCH',
    path: pullPath(repo, number),
    body,
    permissions: { pull_requests: 'write' },
  }),
  lineComment: (
    repo: string,
    number: number,
    body: { body: string; commit_id: string; path: string; line: number; side: 'LEFT' | 'RIGHT'; start_line?: number; start_side?: 'LEFT' | 'RIGHT' },
  ): GithubRequest => ({ method: 'POST', path: `${pullPath(repo, number)}/comments`, body, permissions: { pull_requests: 'write' } }),
  reply: (repo: string, number: number, commentId: string, body: string): GithubRequest => ({
    method: 'POST',
    path: `${pullPath(repo, number)}/comments/${encodeURIComponent(commentId)}/replies`,
    body: { body },
    permissions: { pull_requests: 'write' },
  }),
  review: (
    repo: string,
    number: number,
    body: { commit_id: string; body: string; event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'; comments: Array<Record<string, unknown>> },
  ): GithubRequest => ({ method: 'POST', path: `${pullPath(repo, number)}/reviews`, body, permissions: { pull_requests: 'write' } }),
  requestReviewers: (repo: string, number: number, logins: string[]): GithubRequest => ({
    method: 'POST',
    path: `${pullPath(repo, number)}/requested_reviewers`,
    body: { reviewers: logins },
    permissions: { pull_requests: 'write' },
  }),
  removeReviewers: (repo: string, number: number, logins: string[]): GithubRequest => ({
    method: 'DELETE',
    path: `${pullPath(repo, number)}/requested_reviewers`,
    body: { reviewers: logins },
    permissions: { pull_requests: 'write' },
  }),
  merge: (repo: string, number: number, body: { sha: string; merge_method: string; commit_title?: string; commit_message?: string }): GithubRequest => ({
    method: 'PUT',
    path: `${pullPath(repo, number)}/merge`,
    body,
    // Workflows too, so a merge that changes them goes through (step 1's fallback where an install hasn't accepted it).
    permissions: { contents: 'write', workflows: 'write' },
  }),
  /** `base...head`: what `head` has that `base` doesn't (`ahead_by`, `commits`). */
  compare: (repo: string, base: string, head: string): GithubRequest => ({
    method: 'GET',
    path: `${repoPath(repo)}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`,
    permissions: { contents: 'read' },
  }),
  issueComment: (repo: string, number: number, body: string): GithubRequest => ({
    method: 'POST',
    path: `${repoPath(repo)}/issues/${number}/comments`,
    body: { body },
    permissions: { pull_requests: 'write' },
  }),
};
