import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PullPageTab } from "@/features/files/page-tabs";
import { ApiError } from "@/lib/http/errors";
import { PullApiContext, type PullApi } from "./api";
import { DraftsProvider, PullScope, type Drafts } from "./context";
import { DescriptionCard } from "./conversation-tab";
import { DraftBox, ReviewThreadView } from "./files-tab";
import { ReviewChangesPanel } from "./header";
import { MergeBox } from "./merge-box";
import { PullPage } from "./pull-page";
import {
  BODY_G4,
  createFakePullApi,
  fakeState,
  MERGE_STATES,
  NOW,
  PAGE_G3,
  PAGE_G4,
  THREAD_LINE_39,
  THREAD_RESOLVED,
  THREADS_G3,
  VIEWER_THROUGH_APP,
  WHERE,
} from "./fixtures";
import type { PullPage as PullPageShape } from "./types";

/**
 * The pull request page on fixtures, for review (`/dev/github-pull`, development only): G3, G4 and
 * the side frames "G3 · Review changes menu" and "G4 · Merge box · Other states"
 * (contracts/pull-request-review.md, "Tests stream R writes"). The pages answer from memory
 * (./fixtures.ts), so their buttons work.
 */

function Frame({ id, title, note, children, className }: { id: string; title: string; note?: string; children: ReactNode; className?: string }) {
  return (
    <section data-shot={id} className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      </div>
      <div className={className ?? "overflow-hidden rounded-xl border border-border bg-background"}>{children}</div>
    </section>
  );
}

/** A whole page on its own routes, its tabs switching in place. */
function LivePage({ page, threads, initialTab, path = null, workspaceId }: { page: PullPageShape; threads?: Parameters<typeof fakeState>[1]; initialTab: PullPageTab; path?: string | null; workspaceId: string }) {
  const [api] = useState(() => createFakePullApi(fakeState(page, threads)));
  const [tab, setTab] = useState<PullPageTab>(initialTab);
  return (
    <PullApiContext.Provider value={api}>
      <div className="flex h-[860px]">
        <PullPage workspaceId={workspaceId} mountId={WHERE.mountId} number={WHERE.number} tab={tab} path={path} onTab={setTab} returnTo="/dev/github-pull" repo="acme/api" now={NOW} />
      </div>
    </PullApiContext.Provider>
  );
}

/** One part of the page on G4's routes. */
function Part({ page, id, children, drafts }: { page: PullPageShape; id: string; children: ReactNode; drafts?: Drafts }) {
  const [api] = useState(() => createFakePullApi(fakeState(page)));
  const scope = <PullScope value={{ api, where: { ...WHERE, workspaceId: `ws_${id}` }, page, now: NOW }}>{children}</PullScope>;
  return <PullApiContext.Provider value={api}>{drafts ? <DraftsProvider drafts={drafts}>{scope}</DraftsProvider> : scope}</PullApiContext.Provider>;
}

const ONE_DRAFT: Drafts = {
  list: [{ id: "d1", anchor: { path: "src/middleware/rate-limit.ts", side: "RIGHT", line: 42 }, commitId: PAGE_G3.headSha, body: "Return the JSON body from a helper?", saved: true }],
  count: 1,
  start: () => "",
  change: () => undefined,
  discard: async () => undefined,
  flush: async () => undefined,
  submitted: () => undefined,
};

/** A page that isn't there: "acme/api has no pull request #999." */
const MISSING: PullApi = {
  ...createFakePullApi(fakeState(PAGE_G4)),
  page: () => Promise.reject(new ApiError("api", 404, "not_found", "acme/api has no pull request #999.")),
};
const UNAVAILABLE: PullApi = {
  ...createFakePullApi(fakeState(PAGE_G4)),
  page: () => Promise.reject(new ApiError("api", 503, "unavailable", "GitHub isn't connected for acme/api right now. An owner can connect it again in Plugins › GitHub.")),
};

export function GithubPullGallery() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchInterval: false, refetchOnWindowFocus: false } } }));
  return (
    <QueryClientProvider client={client}>
      <div className="min-h-svh bg-muted/40 px-8 py-8">
        <div className="mx-auto flex max-w-[1180px] flex-col gap-10">
          <h1 className="text-lg font-semibold">Pull request page: every state</h1>

          <Frame id="g3" title="G3 · Pull request · Review in Otterflo" note="Files tab: lint failing, Sam's thread, a draft on line 42">
            <LivePage page={PAGE_G3} threads={structuredClone({ ...THREADS_G3, threads: [THREAD_LINE_39] })} initialTab="files" path="src/middleware/rate-limit.ts" workspaceId="ws_g3" />
          </Frame>

          <Frame id="g4" title="G4 · Pull request · Merge and details" note="Conversation tab: ready to merge (the arrow opens the method menu)">
            <LivePage page={PAGE_G4} initialTab="conversation" workspaceId="ws_g4" />
          </Frame>

          <div className="grid grid-cols-[360px_1fr] gap-8">
            <Frame id="g3-review-menu" title="G3 · Review changes menu" note="open from G3" className="w-[360px] overflow-hidden rounded-xl border border-foreground/10 bg-popover shadow-popover">
              <Part page={PAGE_G3} id="menu" drafts={ONE_DRAFT}>
                <ReviewChangesPanel initial={{ choice: "approve", body: "Rounding fix looks right. Ship it once lint is green." }} />
              </Part>
            </Frame>
            <Frame
              id="g3-review-menu-app"
              title="Review changes without a GitHub account"
              note="Approve and Request changes need one"
              className="w-[360px] overflow-hidden rounded-xl border border-foreground/10 bg-popover shadow-popover"
            >
              <Part page={{ ...PAGE_G3, viewer: VIEWER_THROUGH_APP }} id="menu-app">
                <ReviewChangesPanel />
              </Part>
            </Frame>
          </div>

          <Frame id="g4-merge-states" title="G4 · Merge box · Other states" note="Same place as on G4, in every state" className="flex flex-col gap-6">
            {MERGE_STATES.map((one) => (
              <div key={one.id} data-shot={`merge-${one.id}`} className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold text-foreground">{one.title}</h3>
                <Part page={one.page} id={`merge-${one.id}`}>
                  <MergeBox />
                </Part>
              </div>
            ))}
          </Frame>

          <Frame id="threads" title="Threads and drafts" note="a resolved thread folds; the draft's line for each actor" className="flex flex-col gap-4">
            <Part page={PAGE_G3} id="thread-resolved">
              <ReviewThreadView thread={THREAD_RESOLVED} />
            </Part>
            <Part page={PAGE_G3} id="draft-person">
              <DraftBox draft={{ id: "d-person", anchor: { path: "src/middleware/rate-limit.ts", side: "RIGHT", line: 42 }, commitId: PAGE_G3.headSha, body: "", saved: false }} autoFocus={false} />
            </Part>
            <Part page={{ ...PAGE_G3, viewer: VIEWER_THROUGH_APP }} id="draft-app">
              <DraftBox
                draft={{ id: "d-app", anchor: { path: "src/middleware/rate-limit.ts", side: "RIGHT", line: 42, startLine: 40, startSide: "RIGHT" }, commitId: PAGE_G3.headSha, body: "", saved: false }}
                autoFocus={false}
              />
            </Part>
          </Frame>

          <Frame id="rewrite" title="Rewrite with AI's preview" note="Use it, Try again, Cancel" className="flex flex-col">
            <Part page={PAGE_G4} id="rewrite">
              <DescriptionCard
                initialMode={{
                  kind: "preview",
                  rewrite: { body: `${BODY_G4.split("\n")[0]}\n\n**Changes**\n\n- Set \`Retry-After\` from the bucket's reset time, rounded up`, model: { provider: "anthropic", id: "fast" }, usage: { inputTokens: 4200, outputTokens: 120, costCents: 1 } },
                }}
              />
            </Part>
          </Frame>

          <div className="grid grid-cols-2 gap-8">
            <Frame id="missing" title="A pull request the repo doesn't have">
              <PullApiContext.Provider value={MISSING}>
                <div className="flex h-48">
                  <PullPage workspaceId="ws_missing" mountId={WHERE.mountId} number={999} tab="conversation" path={null} onTab={() => undefined} returnTo="/" repo="acme/api" now={NOW} />
                </div>
              </PullApiContext.Provider>
            </Frame>
            <Frame id="unavailable" title="GitHub out of reach">
              <PullApiContext.Provider value={UNAVAILABLE}>
                <div className="flex h-48">
                  <PullPage workspaceId="ws_unavailable" mountId={WHERE.mountId} number={318} tab="conversation" path={null} onTab={() => undefined} returnTo="/" repo="acme/api" now={NOW} />
                </div>
              </PullApiContext.Provider>
            </Frame>
          </div>
        </div>
      </div>
    </QueryClientProvider>
  );
}
