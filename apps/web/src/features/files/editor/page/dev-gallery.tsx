import { useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { cn } from "@otterflo/ui/lib/utils";
import type { TreeNode } from "@/lib/tree/tree-state";
import { COLOR_THEMES, themeAttribute, type ColorTheme } from "@/lib/theme/color-theme";
import { HomeGalleryProviders } from "@/features/files/home/dev-gallery";
import { diffTextHunks } from "../../diff";
import type { ReviewControls } from "../file-body";
import type { AgentReview } from "../use-review";
import PageEditor, { PAGE_SURFACE } from "./page-editor";
import { ReviewLayer } from "./review-layer";
import "./page.css";

/*
 * Development only (`/dev/documents`, router.tsx's devRoutes): an agent's change in a page (First
 * Light, "File + chat"), in the real page editor with no backend: for the person the agent worked
 * for (Keep, Rewind and "1 of 3" under the current passage) and for anyone else ("Suggested by
 * Otterflo"), light and dark, in a 500px pane and in each color theme. Then every document block
 * at its real size from page.css (Paper "Document components · spec"), the page's own markup
 * without an editor.
 */

const noop = () => {};
const OTTERFLO = { id: "otterflo", name: "Otterflo" };
const ALEX = { userId: "u-alex", name: "Alex Morgan" };

const BEFORE = `# Holiday drop brief

Hearth & Co. · goes live December 12

## What we're launching

Six stoneware pieces and two candles, shot in the Portland studio. The drop leads with the long-dinner set.

Our pieces are good for dinners. The captions should sell the set and mention the price.

## Timeline

1. Captions to Sam Taylor by Tuesday
2. Carousel and stories go out on Friday
3. Gift guide email on the 14th

| Post | Owner |
| --- | --- |
| Holiday carousel | Sam Taylor |
| Gift guide email | Alex Morgan |
`;

const AFTER = `# Holiday drop brief

Hearth & Co. · goes live December 12

## What we're launching

Six stoneware pieces and two candles, shot in the Portland studio. The drop leads with the long-dinner set.

Slow nights, warm hands. Every piece is made for long dinners and the people around them, so the captions should feel like an invitation, never a sale.

## Timeline

1. Captions to Sam Taylor by Tuesday
2. Carousel and stories scheduled Thursday 9 AM
3. Gift guide email on the 14th

| Post | Owner |
| --- | --- |
| Holiday carousel | Sam Taylor |
| Gift guide email | Dana Brooks |
`;

const NODE: TreeNode = {
  id: "n-brief",
  parentId: "r-hearth",
  rootId: "r-hearth",
  kind: "file",
  name: "Holiday drop brief.md",
  path: "/Hearth & Co./Holiday drop/Holiday drop brief.md",
  size: AFTER.length,
  version: 4,
  mediaType: "text/markdown",
  updatedAt: new Date().toISOString(),
  updatedBy: { ...ALEX, agent: OTTERFLO },
};

/** The agent's change, as useAgentReview reads it from storage. */
function sampleReview(mine: boolean): AgentReview {
  const hunks = diffTextHunks(BEFORE, AFTER);
  return {
    changes: {
      agent: OTTERFLO,
      userId: ALEX.userId,
      userName: ALEX.name,
      versions: [{ nodeId: NODE.id, version: 4, size: AFTER.length, contentHash: "sample", createdAt: new Date().toISOString(), createdBy: { ...ALEX, agent: OTTERFLO } }],
      baseVersion: 3,
      latestVersion: 4,
    },
    hunks,
    sheet: null,
    count: hunks.length,
    mine,
  };
}

/** The real page editor with an agent's change; Keep and Rewind settle it, Reset brings it back. */
function ReviewSample({ mine = true, mode = "light", theme = "otterflo", width = 860, height = 640 }: { mine?: boolean; mode?: "light" | "dark"; theme?: ColorTheme; width?: number; height?: number }) {
  const [state, setState] = useState<"waiting" | "kept" | "rewound">("waiting");
  const review = useMemo(() => sampleReview(mine), [mine]);
  const controls: ReviewControls = { keep: () => setState("kept"), rewind: () => setState("rewound"), keeping: false, rewinding: false };
  return (
    <div data-theme={themeAttribute(theme)} className={cn(mode, "flex flex-col overflow-hidden rounded-lg border border-border bg-background text-foreground")} style={{ width, height }}>
      {state !== "waiting" ? (
        <div className="flex h-9 shrink-0 items-center gap-2 border-b border-border px-4 text-xs text-muted-foreground">
          {state === "kept" ? "Kept" : "Rewound"}
          <Button size="sm" variant="ghost" onClick={() => setState("waiting")}>
            Reset
          </Button>
        </div>
      ) : null}
      <ShortcutScope className="flex min-h-0 flex-1 flex-col">
        <PageEditor
          key={state}
          node={NODE}
          value={state === "rewound" ? BEFORE : AFTER}
          onChange={noop}
          onSaveNow={noop}
          editable
          review={state === "waiting" ? review : null}
          reviewing={state === "waiting"}
          reviewControls={controls}
          onOpenSource={noop}
        />
      </ShortcutScope>
    </div>
  );
}

/** The sample page's markup (also the shell gallery's doc, routes/dev/shell-gallery.tsx), its changes drawn by the review layer. */
export function Page({ dark = false, framed = true }: { dark?: boolean; framed?: boolean }) {
  const surface = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const review = useMemo(() => sampleReview(true), []);
  // The row goes under the current passage; a table row's under its table.
  const row = (hunk: number) => (hunk === current ? { "data-review-row": String(hunk) } : {});
  return (
    <div className={cn(framed && (dark ? "dark" : "light"), framed && "rounded-lg border border-border", "bg-background text-foreground")}>
      {/* A scope for the row's keys, as the editor panel is. */}
      <ShortcutScope className="otterflo-page @container/page">
        <div ref={surface} className={cn(PAGE_SURFACE, "pb-12")}>
          <div className="page-prose">
            <h1>Holiday drop brief</h1>
            <p>
              The holiday drop goes live on <strong>December 12</strong>. Keep the voice <em>slow and cozy</em>, pull lines from the{" "}
              <a href="#caption-bank">caption bank</a>, and tag every post with <code>#slownights</code>.
            </p>
            <h2>What we're launching</h2>
            <p>Six stoneware pieces and two candles, shot in the Portland studio. The drop leads with the long-dinner set.</p>
            <p className="page-agent-change" data-hunk-index="0" {...row(0)}>
              Slow nights, warm hands. Every piece is made for long dinners and the people around them, so the captions should feel like an
              invitation, never a sale.
            </p>
            <h3>Timeline and owners</h3>
            <ol>
              <li>
                <p>Captions to Sam Taylor by Tuesday</p>
              </li>
              <li className="page-agent-change" data-hunk-index="1" {...row(1)}>
                <p>Carousel and stories scheduled Thursday 9 AM</p>
              </li>
              <li>
                <p>Gift guide email on the 14th</p>
              </li>
            </ol>
            <h4>Notes for Sam</h4>
            <ul>
              <li>
                <p>Six carousel captions</p>
              </li>
              <li>
                <p>Three story frames</p>
              </li>
            </ul>
            <blockquote>
              <p>"Gifts that stay on the table." Sam wants this as the closing line on every slide.</p>
            </blockquote>
            {(
              [
                ["note", "Captions go through Sam before Thursday."],
                ["tip", "Lines under 90 characters fit on one slide."],
                ["important", "The cover photo needs Dana Brooks's sign-off."],
                ["warning", "Prices change on December 1."],
                ["caution", "Don't post the draft price list."],
              ] as const
            ).map(([kind, text]) => (
              <div key={kind} className="page-callout" data-callout={kind}>
                <p>{text}</p>
              </div>
            ))}
            <div className="page-code">
              <pre>
                <code>{'{\n  "campaign": "holiday-drop",\n  "goesLive": "2026-12-12T09:00:00-05:00"\n}'}</code>
              </pre>
            </div>
            <div className="tableWrapper" {...row(2)}>
              <table>
                <tbody>
                  <tr>
                    <th>
                      <p>Post</p>
                    </th>
                    <th>
                      <p>Owner</p>
                    </th>
                  </tr>
                  <tr>
                    <td>
                      <p>Holiday carousel</p>
                    </td>
                    <td>
                      <p>Sam Taylor</p>
                    </td>
                  </tr>
                  <tr className="page-agent-change" data-hunk-index="2">
                    <td>
                      <p>Gift guide email</p>
                    </td>
                    <td>
                      <p>Dana Brooks</p>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>
              <span className="page-image">
                <span className="page-image-img block h-40 w-72 bg-[linear-gradient(135deg,#f3e6d6,#d9c1a5)]" />
                <span className="page-image-caption">Cover photo by Sam Taylor, shot in the Portland studio.</span>
              </span>
            </p>
          </div>
          <ReviewLayer
            surface={surface}
            review={review}
            controls={{ keep: noop, rewind: noop, keeping: false, rewinding: false }}
            current={current}
            count={3}
            onStep={(direction) => setCurrent((index) => (index + direction + 3) % 3)}
          />
        </div>
      </ShortcutScope>
    </div>
  );
}

function Column({ title, children, shot }: { title: string; children: ReactNode; shot?: string }) {
  return (
    <div data-shot={shot} className="flex min-w-0 flex-col gap-2">
      <span className="text-xs text-muted-foreground">{title}</span>
      {children}
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} data-shot={id} className="flex flex-col gap-3">
      <h2 className="text-md font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function DocumentsGallery() {
  return (
    <HomeGalleryProviders>
      <div className="flex min-h-svh flex-col gap-10 bg-muted/40 px-8 py-8">
        <Section id="review" title="An agent's change in a page">
          <div className="flex flex-wrap items-start gap-6">
            <Column title="For Alex, who asked: Keep, Rewind and 1 of 3 under the current passage" shot="review-mine">
              <ReviewSample />
            </Column>
            <Column title="For anyone else: suggested, no buttons" shot="review-others">
              <ReviewSample mine={false} />
            </Column>
          </div>
          <div className="flex flex-wrap items-start gap-6">
            <Column title="Dark" shot="review-dark">
              <ReviewSample mode="dark" />
            </Column>
            <Column title="Dark, anyone else" shot="review-dark-others">
              <ReviewSample mode="dark" mine={false} />
            </Column>
            <Column title="The 500px file panel beside a chat" shot="review-narrow">
              <ReviewSample width={500} />
            </Column>
          </div>
        </Section>
        <Section id="review-themes" title="In each color theme">
          {COLOR_THEMES.filter((theme) => theme.id !== "otterflo").map((theme) => (
            <div key={theme.id} className="flex flex-wrap items-start gap-6">
              <Column title={`${theme.name}, light`}>
                <ReviewSample theme={theme.id} width={620} height={460} />
              </Column>
              <Column title={`${theme.name}, dark`}>
                <ReviewSample theme={theme.id} mode="dark" width={620} height={460} />
              </Column>
            </div>
          ))}
        </Section>
        <Section id="blocks" title="Every block, light and dark">
          <div className="flex gap-6">
            <div className="min-w-0 flex-1">
              <Page />
            </div>
            <div className="min-w-0 flex-1">
              <Page dark />
            </div>
          </div>
        </Section>
      </div>
    </HomeGalleryProviders>
  );
}
