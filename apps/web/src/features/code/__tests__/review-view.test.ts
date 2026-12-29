import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ALEX, BRANCH_SET, COMMITS, SAM, TURN_INFO, TURN_SET, UNDO_CONFLICT, UNDO_DONE } from "@/features/github/changes/fixtures";
import { NOW } from "@/features/github/pull/fixtures";
import type { ReviewViewProps } from "../review-view";

vi.mock("@/lib/api", () => ({ api: {} }));
const { ReviewView } = await import("../review-view");
const { branchCommit } = await import("../review-reads");

const nothing = () => undefined;
const reading = <T,>(data: T | null, error: string | null = null) => ({ data, error, retry: nothing });
const props: ReviewViewProps = {
  scope: "all",
  onScope: nothing,
  withTurns: true,
  layout: "unified",
  onLayout: nothing,
  files: reading({ files: BRANCH_SET.files, moreFiles: 0, viewed: BRANCH_SET.viewer.viewed, newToYou: new Set(BRANCH_SET.viewer.newToYou) }),
  active: null,
  onActive: nothing,
  turns: reading([
    { ...TURN_INFO, runId: "run-3", title: "", person: SAM },
    { ...TURN_INFO, person: ALEX },
    { ...TURN_INFO, runId: "run-0", undo: UNDO_DONE },
    { ...TURN_INFO, runId: "run-00", undo: UNDO_CONFLICT },
  ]),
  turn: { runId: TURN_INFO.runId, turn: TURN_INFO.turn },
  onTurn: nothing,
  commits: reading({ list: COMMITS.map(branchCommit), total: 12 }),
  commit: COMMITS[1]!.sha,
  onCommit: nothing,
  viewerId: ALEX.userId,
  now: NOW,
  onToggleViewed: nothing,
};
const render = (more: Partial<ReviewViewProps> = {}) => renderToStaticMarkup(createElement(ReviewView, { ...props, ...more })).replaceAll("<!-- -->", "");
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replace(/\s+/g, " ");

describe("the review page", () => {
  it("counts what was viewed, and only the files that are", () => {
    expect(words(render())).toContain("1 of 6 viewed");
    expect(words(render({ onToggleViewed: undefined }))).toContain("6 files");
    expect(words(render({ onToggleViewed: undefined, files: reading({ files: BRANCH_SET.files, moreFiles: 40 }) }))).toMatch(/46 files.*40 more files on GitHub, not shown here\./);
  });

  it("has no turns for someone who can't open the conversation", () => {
    expect(words(render())).toContain("All changes By turn Commits");
    expect(words(render({ withTurns: false }))).toContain("All changes Commits");
  });

  it("names a turn by what was asked, says for whom, and what became of it", () => {
    const text = words(render({ scope: "turns", files: reading({ files: TURN_SET.files, moreFiles: 0 }) }));
    expect(text).toMatch(/A turn .*Otterflo for Sam/);
    expect(text).toContain("Otterflo for you");
    expect(text).toContain("Undone · reverted in");
    expect(text).toContain("Couldn't undo");
  });

  it("shows whose commit it is, whether it is on GitHub, and how many older ones there are", () => {
    const html = render({ scope: "commits", commits: reading({ list: COMMITS.map(branchCommit).map((commit, index) => ({ ...commit, pushed: index > 0 })), total: 12 }) });
    const text = words(html);
    expect(text).toContain(`${COMMITS[0]!.sha.slice(0, 7)} · Sam · not on GitHub yet`);
    expect(text).toContain("And 9 older commits");
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  });

  it("says that nothing was kept, that nothing is there, and why something couldn't be read", () => {
    expect(words(render({ scope: "turns", turns: reading([]), files: reading(null) }))).toContain("No turns kept for this branch");
    expect(words(render({ scope: "commits", commits: reading({ list: [], total: 0 }), files: reading(null) }))).toContain("No commits on this branch yet");
    expect(words(render({ files: reading({ files: [], moreFiles: 0 }) }))).toContain("No file is different from what is there already.");
    const failed = words(render({ files: reading(null, "GitHub didn't answer in time.") }));
    expect(failed).toContain("GitHub didn't answer in time.");
    expect(failed).toContain("Try again");
    expect(words(render({ files: { data: null, error: "This commit is shown once it is on GitHub.", retry: null } }))).not.toContain("Try again");
    expect(render({ files: reading(null) })).toContain('aria-label="Loading the code"');
  });
});
