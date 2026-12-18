import { useState, type ReactNode } from "react";
import { RunGroupGallery } from "@/features/tasks/dev-run-groups";
import { ChatBranches } from "./chat-branches";
import { ChangesGallery } from "./changes/dev-gallery";
import { withWatch } from "./api";
import { CodeCard } from "./task-code";
import type { ChatBranch, TaskBranch, Watch } from "./types";

/*
 * Development only (`/dev/github`, registered only in dev builds): a chat's branch strip, the
 * task's Code card with its watch row, running several tasks at once, and what agents changed
 * (G1's card and panel, G2's Code tab: ./changes/dev-gallery.tsx), in every state, with
 * made-up data, for review and screenshots. The screens themselves read the API (contracts/github.md,
 * "Repo work in every conversation").
 */

const NOW = new Date();
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString();
const PULL = { number: 482, url: "https://github.com/acme/web/pull/482", title: "Add CSV export to orders", state: "open" as const, draft: false };
const ON: Watch = { on: true, stoppedReason: null, wakes: 0 };

const branch = (overrides: Partial<ChatBranch>): ChatBranch => ({
  mountId: "m1",
  repo: "acme/web",
  path: "/Development/web",
  branch: "otterflo/chat-3f9a12bc-csv-export",
  baseBranch: "main",
  ahead: 3,
  behind: 0,
  pushedSha: "d".repeat(40),
  pushedAt: minutesAgo(4),
  pullRequest: null,
  watch: { on: false, stoppedReason: null, wakes: 0 },
  ...overrides,
});

const STRIPS: Array<{ id: string; title: string; branches: ChatBranch[]; canAct?: boolean; opening?: string }> = [
  { id: "strip-pushed", title: "Pushed, no pull request yet", branches: [branch({})] },
  { id: "strip-head-checks", title: "Pushed, checks running on the head", branches: [branch({ headChecks: "pending" })] },
  { id: "strip-waiting", title: "Not pushed, waiting for your OK", branches: [branch({ pushedAt: null, pushedSha: null, ahead: null, waitingPush: true })] },
  { id: "strip-opening", title: "Opening the pull request", branches: [branch({})], opening: "m1" },
  { id: "strip-read-only", title: "Someone who only reads the chat", branches: [branch({}), branch({ mountId: "m2", repo: "acme/api", path: "/Development/api", pullRequest: { ...PULL, number: 77, title: "Export endpoint", checks: "passing" }, watch: ON })], canAct: false },
  { id: "strip-open", title: "Open, a check failing, watching", branches: [branch({ pullRequest: { ...PULL, checks: "failing" }, watch: ON })] },
  { id: "strip-draft", title: "Draft, checks running", branches: [branch({ pullRequest: { ...PULL, draft: true, checks: "pending" }, watch: ON })] },
  { id: "strip-no-progress", title: "Stopped after 10 wakes without new commits", branches: [branch({ pullRequest: { ...PULL, checks: "failing" }, watch: { on: false, stoppedReason: "no_progress", wakes: 10 } })] },
  { id: "strip-merged", title: "Merged", branches: [branch({ ahead: 0, pullRequest: { ...PULL, state: "merged", checks: "passing" }, watch: { on: false, stoppedReason: "merged", wakes: 1 } })] },
  { id: "strip-closed", title: "Closed without merging", branches: [branch({ pullRequest: { ...PULL, state: "closed", checks: null }, watch: { on: false, stoppedReason: "closed", wakes: 0 } })] },
  { id: "strip-turned-off", title: "Turned off", branches: [branch({ pullRequest: { ...PULL, checks: "passing" }, watch: { on: false, stoppedReason: "turned_off", wakes: 0 } })] },
  { id: "strip-no-access", title: "No access to the repo's folder", branches: [branch({ pullRequest: { ...PULL, checks: "passing" }, watch: { on: false, stoppedReason: "no_access", wakes: 2 } })] },
];

const TASK_BRANCH: TaskBranch = {
  mountId: "m1",
  repo: "acme/web",
  path: "/Development/web",
  branch: "otterflo/ENG-12-csv-export",
  baseBranch: "main",
  pushedSha: "d".repeat(40),
  pushedAt: minutesAgo(4),
  pullRequest: { ...PULL, headSha: "d".repeat(40), mergedAt: null },
  commitsAhead: 3,
  checks: [
    { name: "tests", status: "completed", conclusion: "success", url: null },
    { name: "lint", status: "completed", conclusion: "success", url: null },
  ],
  watch: ON,
};

function Section({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section data-shot={id} className="flex flex-col gap-3 rounded-xl border border-border bg-background p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** A strip whose switch flips, as the page's optimistic update does. */
function LiveStrip({ branches, canAct = true, opening }: { branches: ChatBranch[]; canAct?: boolean; opening?: string }) {
  const [rows, setRows] = useState(branches);
  return (
    <ChatBranches
      branches={rows}
      canAct={canAct}
      opening={opening ?? null}
      onOpen={() => undefined}
      onWatch={(mountId, on) => setRows((before) => withWatch(before, mountId, { on, stoppedReason: on ? null : "turned_off", wakes: 0 }) ?? before)}
    />
  );
}

export function GithubGallery() {
  const [task, setTask] = useState<TaskBranch[]>([TASK_BRANCH]);
  return (
    <div className="min-h-svh bg-muted/40 px-8 py-8">
      <div className="mx-auto flex max-w-[760px] flex-col gap-6">
        <h1 className="text-lg font-semibold">Repo work: every state</h1>
        {STRIPS.map((one) => (
          <Section key={one.id} id={one.id} title={`A chat's branches: ${one.title}`}>
            <LiveStrip branches={one.branches} canAct={one.canAct} opening={one.opening} />
          </Section>
        ))}
        <Section id="code-card-watch" title="The task's Code card, with its watch">
          <CodeCard
            branches={task}
            live={null}
            now={NOW}
            watching={{
              canChange: true,
              pending: null,
              onChange: (mountId, on) => setTask((before) => withWatch(before, mountId, { on, stoppedReason: on ? null : "turned_off", wakes: 0 }) ?? before),
            }}
          />
        </Section>
        <RunGroupGallery />
      </div>
      {/* What agents changed (contracts/git-changes.md): boards G1 and G2, wider than the column above. */}
      <div className="mx-auto mt-6 flex max-w-[1180px] flex-col gap-6">
        <h1 className="text-lg font-semibold">What agents changed</h1>
        <ChangesGallery />
      </div>
    </div>
  );
}
