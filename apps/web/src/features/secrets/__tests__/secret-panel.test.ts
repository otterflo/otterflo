import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SecretPanel } from "../secret-panel";
import type { Secret } from "../types";

const stripe: Secret = {
  id: "s-stripe",
  workspaceId: "ws-1",
  name: "STRIPE_SECRET_KEY",
  scope: { kind: "repo", path: "/Development/web", teamId: "team-dev", mountId: "mount-web", repo: "acme/web" },
  uses: ["tasks_that_change_it", "fixing_failed_checks"],
  routines: null,
  createdBy: { userId: "u-alex", name: "Alex Morgan" },
  updatedBy: { userId: "u-alex", name: "Alex Morgan" },
  createdAt: "2026-11-27T14:00:00.000Z",
  updatedAt: "2026-11-27T14:00:00.000Z",
  lastUsedAt: null,
};

function panel(options: { manage: boolean; justSaved?: boolean; secret?: Secret }): string {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(SecretPanel, {
        secret: options.secret ?? stripe,
        workspaceId: "ws-1",
        manage: options.manage,
        justSaved: options.justSaved ?? false,
        onClose: () => {},
        onChange: () => {},
        onSaved: () => {},
        onDeleted: () => {},
      }),
    ),
  );
}

/** The text of the facts card's rows: label, value, and the link when there is one. */
const facts = (html: string) =>
  [...html.matchAll(/<span class="w-21[^"]*">([^<]+)<\/span><span[^>]*>([^<]+)<\/span>(?:<button[^>]*>([^<]+)<\/button>)?/g)].map(([, label, value, link]) =>
    link ? [label, value, link] : [label, value],
  );

describe("a saved secret (W117c)", () => {
  it("says the value is hidden for good, where it goes and where it never does", () => {
    const html = panel({ manage: true, justSaved: true });
    expect(html).toMatch(/<h2[^>]*>STRIPE_SECRET_KEY<\/h2>/);
    expect(html).toMatch(/role="status"[^>]*>[\s\S]*Saved/);
    expect(html).toContain("The value is hidden for good");
    expect(html).toContain("Nobody can see it again, you included. To change it, put in a new one.");
    expect(html).toContain("Vault");
    expect(html).toContain("The run, while it runs");
    for (const place of ["Files", "Chats", "Logs show ••••", "Commits"]) expect(html).toContain(`</svg>${place}</li>`);
    // Never a value: there is none to show.
    expect(html).not.toContain("sk_");
  });

  it("lets owners and admins replace the value, change where it works and which runs, and delete it", () => {
    const html = panel({ manage: true });
    expect(html).toContain("Replace value");
    expect(facts(html)).toEqual([
      ["Works in", "Development / web", "Change"],
      ["Runs", "Tasks, fixing checks", "Change"],
    ]);
    expect(html).toContain('aria-label="Change where STRIPE_SECRET_KEY works"');
    expect(html).toContain('aria-label="Change which runs get STRIPE_SECRET_KEY"');
    expect(html).toContain("Delete secret");
    // "Saved" only right after a save.
    expect(html).not.toContain('role="status"');
  });

  it("is read only for members", () => {
    const html = panel({ manage: false });
    expect(html).toContain("Nobody can see it again. Owners and admins can put in a new one.");
    expect(html).not.toContain("Replace value");
    expect(facts(html)).toEqual([
      ["Works in", "Development / web"],
      ["Runs", "Tasks, fixing checks"],
    ]);
    expect(html).not.toContain("Delete secret");
  });

  it("names a whole-workspace secret for every run", () => {
    const html = panel({
      manage: true,
      secret: { ...stripe, scope: { kind: "workspace", path: null }, uses: ["tasks_that_change_it", "fixing_failed_checks", "routines", "chats"] },
    });
    expect(facts(html)).toEqual([
      ["Works in", "Whole workspace", "Change"],
      ["Runs", "All runs", "Change"],
    ]);
  });
});
