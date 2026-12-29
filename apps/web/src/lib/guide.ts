/**
 * The user guide (`docs/guide` in the repository): where Help › Docs and the app's "How …" links
 * go. It is Markdown in the open-source repository, so GitHub shows it as pages; a build can send
 * Help › Docs somewhere else with `VITE_HELP_DOCS_URL` (shell/help-menu.tsx).
 */

const GUIDE = "https://github.com/otterflo/otterflo/blob/main/docs/guide";

/** The guide's pages, by their file names in `docs/guide` (a test checks each one is there). */
export const GUIDE_PAGES = [
  "getting-started",
  "home-and-teamspaces",
  "side-panel",
  "inbox",
  "guide",
  "memory",
  "skills",
  "files-and-chats",
  "history",
  "tasks",
  "designs",
  "icons-and-designs",
  "cad-and-pcb",
  "images",
  "sharing",
  "teamspace-plugins",
  "lookups",
  "routines",
  "agent-rules",
  "connect-claude-code",
  "github",
  "github-account",
  "code",
  "desktop-app",
  "runner",
] as const;

export type GuidePage = (typeof GUIDE_PAGES)[number];

/** The guide's front page, or one of its pages. */
export function guideUrl(page?: GuidePage): string {
  return page ? `${GUIDE}/${page}.md` : `${GUIDE}/README.md`;
}
