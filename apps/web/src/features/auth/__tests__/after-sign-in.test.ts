import { describe, expect, it } from "vitest";
import type { WorkspaceSummary } from "@/lib/api/types";
import { afterSignIn, headedFor } from "../after-sign-in";

const nobody = { workspaces: [] };
const member = { workspaces: [{ id: "w1", name: "Acme", slug: "acme", role: "member" } as WorkspaceSummary] };

describe("where somebody goes once they are signed in", () => {
  it("goes on to where they were headed", () => {
    expect(afterSignIn(member, "/w/acme/tasks/MKT-12?view=list")).toBe("/w/acme/tasks/MKT-12?view=list");
    expect(afterSignIn(member, "/runner")).toBe("/runner");
    expect(afterSignIn(member, undefined)).toBe("/");
  });

  it("has somebody without a workspace make one", () => {
    expect(afterSignIn(nobody, undefined)).toBe("/onboarding");
    expect(afterSignIn(nobody, "/")).toBe("/onboarding");
    expect(afterSignIn(nobody, "/tasks/MKT-12")).toBe("/onboarding");
  });

  it("keeps an invitation, and a workspace they can ask to join", () => {
    expect(afterSignIn(nobody, "/invite/abc123")).toBe("/invite/abc123");
    expect(afterSignIn(nobody, "/w/acme")).toBe("/w/acme");
    expect(afterSignIn(nobody, "/w/acme/General/Plan.md")).toBe("/w/acme/General/Plan.md");
  });
});

describe("what somebody without an account was headed for", () => {
  it("is an invitation, or a workspace by its address", () => {
    expect(headedFor("/invite/abc123")).toEqual({ kind: "invitation" });
    expect(headedFor("/w/acme")).toEqual({ kind: "workspace", slug: "acme" });
    expect(headedFor("/w/acme/tasks/MKT-12?view=list")).toEqual({ kind: "workspace", slug: "acme" });
    expect(headedFor("/w/acme?chat=1#top")).toEqual({ kind: "workspace", slug: "acme" });
  });

  it("is neither for any other page", () => {
    for (const path of [undefined, "", "/", "/w", "/w/", "/w/?next=1", "/invite", "/invite/", "/workspaces", "/workspaces/new", "/welcome/w/acme"]) {
      expect(headedFor(path), String(path)).toBeNull();
    }
  });
});
