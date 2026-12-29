import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ReactNode } from "react";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import type { TreeNode } from "@/lib/tree/tree-state";
import { changedStretches, type LastChange } from "@/features/changes/last-change";
import { lastChangeKey } from "@/features/changes/use-last-change";
import { HomeGalleryProviders } from "@/features/files/home/dev-gallery";
import { fileTextQuery } from "../../content";
import { ChangedBars } from "./changed-bars";
import PageEditor, { PAGE_SURFACE } from "./page-editor";
import "./page.css";

/*
 * Development only (`/dev/documents`, router.tsx's devRoutes): the bars beside what changed last in a
 * page, in the real page editor with no backend: light, dark, to read only, and in a pane beside a
 * chat. Then every block of a page at its real size from page.css, the page's own markup without an
 * editor.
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
   - Subject line from Dana
   - Photos from the studio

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
   - Subject line from Dana
   - Photos from the studio, in both sizes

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

const CHANGE: LastChange = {
  by: { ...ALEX, agent: OTTERFLO },
  at: new Date().toISOString(),
  version: NODE.version!,
  before: NODE.version! - 1,
  hunks: changedStretches(BEFORE, AFTER),
  sheet: null,
};

/** The real page editor with what an agent changed last, as the app reads it from the file's versions. */
function PageSample({ mode = "light", width = 860, height = 720, editable = true }: { mode?: "light" | "dark"; width?: number; height?: number; editable?: boolean }) {
  const queryClient = useQueryClient();
  const { workspace } = useActiveWorkspace();
  const [text, setText] = useState(AFTER);
  useState(() => {
    queryClient.setQueryData(lastChangeKey(workspace.id, NODE.id, CHANGE.version), CHANGE);
    const { queryKey } = fileTextQuery(null as unknown as StorageClient, workspace.id, NODE.id, CHANGE.version);
    queryClient.setQueryData(queryKey, { text: AFTER, version: CHANGE.version, mediaType: "text/markdown", contentHash: "sample" });
  });
  return (
    <div className={cn(mode, "flex flex-col overflow-hidden rounded-lg border border-border bg-background text-foreground")} style={{ width, height }}>
      <ShortcutScope className="flex min-h-0 flex-1 flex-col">
        <PageEditor node={NODE} value={text} onChange={setText} onSaveNow={noop} editable={editable} onOpenSource={noop} />
      </ShortcutScope>
    </div>
  );
}

/** The sample page's markup (also the shell gallery's doc, routes/dev/shell-gallery.tsx), with the bars beside what changed. */
export function Page({ dark = false, framed = true }: { dark?: boolean; framed?: boolean }) {
  const surface = useRef<HTMLDivElement>(null);
  return (
    <div className={cn(framed && (dark ? "dark" : "light"), framed && "rounded-lg border border-border", "bg-background text-foreground")}>
      <div className="otterflo-page @container/page">
        <div ref={surface} className={cn(PAGE_SURFACE, "pb-12")}>
          <div className="page-prose">
            <h1>Holiday drop brief</h1>
            <p>
              The holiday drop goes live on <strong>December 12</strong>. Keep the voice <em>slow and cozy</em>, pull lines from the{" "}
              <a href="#caption-bank">caption bank</a>, and tag every post with <code>#slownights</code>.
            </p>
            <h2>What we're launching</h2>
            <p>Six stoneware pieces and two candles, shot in the Portland studio. The drop leads with the long-dinner set.</p>
            <p data-hunk-index="0">
              Slow nights, warm hands. Every piece is made for long dinners and the people around them, so the captions should feel like an
              invitation, never a sale.
            </p>
            <h3>Timeline and owners</h3>
            <ol>
              <li>
                <p>Captions to Sam Taylor by Tuesday</p>
              </li>
              <li data-hunk-index="1">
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
            <div className="tableWrapper">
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
                  <tr data-hunk-index="2">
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
          <ChangedBars surface={surface} label="Changed by Otterflo at 8:49 AM" />
        </div>
      </div>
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
        <Section id="changed" title="What changed last in a page">
          <div className="flex flex-wrap items-start gap-6">
            <Column title="A bar beside each block an agent changed, until the page is written in" shot="changed-light">
              <PageSample />
            </Column>
            <Column title="Dark, to read only" shot="changed-dark">
              <PageSample mode="dark" editable={false} />
            </Column>
            <Column title="Beside a chat" shot="changed-narrow">
              <PageSample width={500} />
            </Column>
            <Column title="In the narrowest pane" shot="changed-narrowest">
              <PageSample width={360} mode="dark" />
            </Column>
          </div>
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
