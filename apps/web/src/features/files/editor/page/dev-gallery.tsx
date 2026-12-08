import type { ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { KeepRewindPill } from "./agent-change-pill";
import { PAGE_SURFACE } from "./page-editor";
import "./page.css";

/*
 * Every document block at its real size from page.css, light and dark, with an agent's change
 * waiting for Keep or Rewind (Paper "Document components · spec"). The page's own markup, without
 * an editor, so it renders with no workspace (dev only: router.tsx's devRoutes).
 */

const noop = () => {};

/** The sample page (also the shell gallery's doc, routes/dev/shell-gallery.tsx). */
export function Page({ dark = false, framed = true }: { dark?: boolean; framed?: boolean }) {
  return (
    <div className={cn(framed && (dark ? "dark" : "light"), framed && "rounded-lg border border-border", "bg-background text-foreground")}>
      <div className="otterflo-page @container/page">
        <div className={cn(PAGE_SURFACE, "pb-12")}>
          <div className="page-prose">
            <h1>Holiday drop brief</h1>
            <p>
              The holiday drop goes live on <strong>December 12</strong>. Keep the voice <em>slow and cozy</em>, pull lines from the{" "}
              <a href="#caption-bank">caption bank</a>, and tag every post with <code>#slownights</code>.
            </p>
            <h2>What we're launching</h2>
            <p>Six stoneware pieces and two candles, shot in the Portland studio. The drop leads with the long-dinner set.</p>
            <p className="page-agent-change" data-hunk-index="0">
              Slow nights, warm hands. Every piece is made for long dinners and the people around them, so the captions should feel like an
              invitation, never a sale.
            </p>
            <KeepRewindPill place={null} meta="Otterflo · just now" controls={{ keep: noop, rewind: noop, keeping: false, rewinding: false }} />
            <h3>Timeline and owners</h3>
            <ol>
              <li>
                <p>Captions to Sam Taylor by Tuesday</p>
              </li>
              <li className="page-agent-change" data-hunk-index="1">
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
        </div>
      </div>
    </div>
  );
}

function Column({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <span className="text-xs text-muted-foreground">{title}</span>
      {children}
    </div>
  );
}

export function DocumentsGallery() {
  return (
    <div className="min-h-svh bg-muted/40 px-8 py-8">
      <div className="flex gap-6">
        <Column title="Light">
          <Page />
        </Column>
        <Column title="Dark">
          <Page dark />
        </Column>
      </div>
    </div>
  );
}
