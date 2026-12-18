/**
 * Git parity, steps 2 to 4, while they are built (contracts/git-changes.md, github-accounts.md and
 * pull-request-review.md): the changes and pull request tabs, the pull request page's addresses and
 * Settings › Connected accounts open in development only, as the dev galleries do, so production
 * never shows a half-built page. Each stream gates its own way in (G1's card, the Code tab, the
 * connect bar) with it too. The lead turns it on when the three ship.
 */
export function gitPreview(): boolean {
  return import.meta.env.DEV;
}
