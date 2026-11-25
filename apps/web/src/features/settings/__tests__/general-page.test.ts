import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Links render as plain anchors here: no router is needed to read the note.
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ to, className, children }: { to: string; className?: string; children: ReactNode }) =>
    createElement("a", { href: to, className }, children),
}));

const { LastOwnerNote } = await import("../general-page");

describe("LastOwnerNote", () => {
  it("says why the only owner can't leave, with a link to Members", () => {
    const html = renderToStaticMarkup(createElement(LastOwnerNote, {}));
    expect(html).toContain("You&#x27;re the only owner. Make someone else an owner on");
    expect(html).toMatch(/<a href="\/w\/[^/"]+\/settings\/members"[^>]*>Members<\/a>/);
  });

  it("shows the API's own words when it refused the leave, and still links to Members", () => {
    const message = "You are the only owner. Make someone else an owner before you leave.";
    const html = renderToStaticMarkup(createElement(LastOwnerNote, { message }));
    expect(html).toContain(message);
    expect(html).not.toContain("You&#x27;re the only owner");
    expect(html).toMatch(/<a href="\/w\/[^/"]+\/settings\/members"[^>]*>Open Members<\/a>/);
  });
});
