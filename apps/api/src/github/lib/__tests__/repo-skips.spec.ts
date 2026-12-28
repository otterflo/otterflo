import { describe, expect, it } from 'vitest';
import { REPO_SKIP_REASONS, repoList, repoSkipNote, repoSkipNotice, unnamedRepoNotice } from '../repo-skips.js';

describe('repos a run would have had but got none of', () => {
  it('names the repos briefly', () => {
    expect(repoList(['acme/app'])).toBe('acme/app');
    expect(repoList(['acme/app', 'acme/web'])).toBe('acme/app and acme/web');
    expect(repoList(['acme/app', 'acme/web', 'acme/lib'])).toBe('acme/app, acme/web and acme/lib');
    expect(repoList(['acme/app', 'acme/web', 'acme/lib', 'acme/docs'])).toBe('acme/app, acme/web and 2 more');
  });

  it('tells the person why, with Plugins › GitHub', () => {
    expect(repoSkipNotice({ reason: 'github_not_connected', repos: ['acme/app'] })).toEqual({
      kind: 'repos',
      reason: 'github_not_connected',
      text: "No repo checkouts in this run: GitHub isn't connected to this workspace. An owner or admin installs the GitHub app in Plugins › GitHub.",
      link: 'plugins_github',
    });
    expect(repoSkipNotice({ reason: 'github_not_set_up', repos: ['acme/app'] }).text).toBe("No repo checkouts in this run: GitHub isn't set up on this server.");
    expect(repoSkipNotice({ reason: 'github_suspended', repos: ['acme/app'], account: 'acme' }).text).toBe(
      'No repo checkouts in this run: the GitHub app is suspended on acme. An owner of that account can unsuspend it on GitHub.',
    );
    expect(repoSkipNotice({ reason: 'git_proxy_no_public_address', repos: ['acme/app'], runner: 'Build server' }).text).toBe(
      "No repo checkouts in this run: Build server can't reach this Otterflo server's git proxy, which has no public address. Its operator sets GIT_PROXY_PUBLIC_URL.",
    );
    expect(repoSkipNotice({ reason: 'no_service_token', repos: ['acme/app'] }).text).toContain('AGENTS_SERVICE_TOKEN');
    expect(repoSkipNotice({ reason: 'repos_removed', repos: ['acme/web'], partial: true }).text).toBe(
      "No checkout of acme/web in this run: it isn't shared with the GitHub app any more. An owner or admin can share it again on GitHub.",
    );
  });

  it("says why without a name or a count, for a reader who can't open the repos", () => {
    const named = { repos: ['acme/ledger', 'acme/payroll'], account: 'acme', runner: 'Build server' };
    for (const reason of REPO_SKIP_REASONS) {
      const unnamed = unnamedRepoNotice({ ...repoSkipNotice({ reason, ...named }) })!;
      expect(unnamed).toMatchObject({ kind: 'repos', reason, link: 'plugins_github' });
      expect(unnamed.text).not.toMatch(/acme|ledger|payroll|Build server|\d/);
      // One repo or several: the words are the same.
      expect(unnamedRepoNotice({ ...repoSkipNotice({ reason, repos: ['acme/ledger'] }) })).toEqual(unnamed);
    }
    expect(unnamedRepoNotice({ kind: 'repos', reason: 'repos_removed' })!.text).toBe(
      "No checkout of some repos in this run: they aren't shared with the GitHub app any more. An owner or admin can share them again on GitHub.",
    );
    expect(unnamedRepoNotice({ kind: 'repos', reason: 'github_suspended' })!.text).toBe(
      'No repo checkouts in this run: the GitHub app is suspended. An owner of the account it is installed on can unsuspend it on GitHub.',
    );
    // Not a notice this file writes: nothing to say.
    expect(unnamedRepoNotice({ kind: 'repos', reason: 'something_new' })).toBeNull();
    expect(unnamedRepoNotice({ kind: 'files', reason: 'repos_removed' })).toBeNull();
  });

  it('tells the agent, so it can say why it changed no code', () => {
    expect(repoSkipNote({ reason: 'github_not_set_up', repos: ['acme/app', 'acme/web'] })).toBe(
      "The GitHub repos acme/app and acme/web aren't checked out in this run: GitHub isn't set up on this server. If the work needs them, tell the person, who can fix it in Plugins › GitHub.",
    );
    expect(repoSkipNote({ reason: 'repos_removed', repos: ['acme/web'], partial: true })).toMatch(/^The GitHub repo acme\/web isn't checked out in this run: it isn't shared/);
  });
});
