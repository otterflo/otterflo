import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import {
  cleanValue,
  createBody,
  editBody,
  emptyForm,
  errorField,
  folderOptions,
  formFor,
  formProblems,
  lastUsedLabel,
  nameProblem,
  normalizeName,
  pathParts,
  savedLine,
  scopeText,
  secretKind,
  tasksLabel,
  useChips,
  usesSummary,
  valueProblem,
} from "../format";
import type { Secret } from "../types";

const NOW = new Date(2026, 10, 27, 14, 30);
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

function secret(partial: Partial<Secret> = {}): Secret {
  return {
    id: "secret-1",
    workspaceId: "ws-1",
    name: "STRIPE_SECRET_KEY",
    scope: { kind: "repo", path: "/Development/web", teamId: "team-dev", mountId: "mount-web", repo: "acme/web" },
    uses: ["tasks_that_change_it", "fixing_failed_checks"],
    routines: null,
    createdBy: { userId: "u-alex", name: "Alex Morgan" },
    updatedBy: { userId: "u-alex", name: "Alex Morgan" },
    createdAt: new Date(2026, 10, 26, 9).toISOString(),
    updatedAt: new Date(2026, 10, 26, 9).toISOString(),
    lastUsedAt: ago(12),
    ...partial,
  };
}

describe("names", () => {
  it("are typed in capitals, with spaces, dashes and dots as _", () => {
    expect(normalizeName("stripe secret-key.live")).toBe("STRIPE_SECRET_KEY_LIVE");
  });

  it("take capitals, digits and _, starting with a letter", () => {
    expect(nameProblem("STRIPE_SECRET_KEY")).toBeNull();
    expect(nameProblem("")).toMatch(/Give it a name/);
    expect(nameProblem("1PASSWORD")).toMatch(/starting with a letter/);
    expect(nameProblem("ÉTÉ")).toMatch(/capital letters/);
    expect(nameProblem("A".repeat(129))).toMatch(/at most 128/);
  });

  it("refuse the names the runner and the agents set (contracts/secrets.md, Names)", () => {
    expect(nameProblem("PATH")).toMatch(/set by Otterflo and the agents/);
    expect(nameProblem("NODE_OPTIONS")).toMatch(/set by Otterflo/);
    expect(nameProblem("ANTHROPIC_API_KEY")).toBe("Names starting with ANTHROPIC_ are set by Otterflo and the agents.");
    expect(nameProblem("OTTERFLO_TOKEN")).toMatch(/OTTERFLO_/);
    expect(nameProblem("LD_PRELOAD")).toMatch(/LD_/);
    expect(nameProblem("GITHUB_TOKEN")).toBeNull();
  });
});

describe("values", () => {
  it("are 8 to 16,384 characters, without a NUL; a line break at the end is dropped", () => {
    expect(valueProblem("")).toBe("Paste the value.");
    expect(valueProblem("short")).toMatch(/at least 8 characters/);
    expect(valueProblem("sk_test_4eC39HqLyjWDarjtT1zdp7dc")).toBeNull();
    expect(valueProblem("abc\0defghij")).toMatch(/NUL/);
    expect(valueProblem("x".repeat(16_385))).toMatch(/at most 16,384/);
    expect(cleanValue("sk_test_4eC39HqLyjWDarjtT1zdp7dc\n")).toBe("sk_test_4eC39HqLyjWDarjtT1zdp7dc");
    expect(cleanValue("line one\nline two")).toBe("line one\nline two");
    expect(valueProblem("1234567\n")).toMatch(/at least 8/);
  });
});

describe("times", () => {
  it("says when a run last got it, as W117a does", () => {
    expect(lastUsedLabel(null, NOW)).toBe("Not yet");
    expect(lastUsedLabel(ago(0.5), NOW)).toBe("Just now");
    expect(lastUsedLabel(ago(12), NOW)).toBe("12 min ago");
    expect(lastUsedLabel(new Date(2026, 10, 27, 2, 0).toISOString(), NOW)).toBe("Today, 2:00 AM");
    expect(lastUsedLabel(new Date(2026, 10, 26, 18, 0).toISOString(), NOW)).toBe("Yesterday");
    expect(lastUsedLabel(new Date(2026, 10, 3, 18, 0).toISOString(), NOW)).toBe("Nov 3");
    expect(lastUsedLabel(new Date(2025, 10, 3, 18, 0).toISOString(), NOW)).toBe("Nov 3, 2025");
  });

  it("says who saved the value, and when", () => {
    expect(savedLine(secret(), NOW)).toBe("Alex Morgan · Nov 26");
    expect(savedLine(secret({ updatedAt: ago(0.2) }), NOW)).toBe("Alex Morgan · just now");
    expect(savedLine(secret({ updatedBy: null, createdBy: { userId: "u-sam", name: "Sam Taylor" } }), NOW)).toBe("Sam Taylor · Nov 26");
    expect(savedLine(secret({ updatedBy: null, createdBy: null }), NOW)).toBe("Former member · Nov 26");
  });
});

describe("where it works", () => {
  it("draws a path as its gray lead and its last name", () => {
    expect(pathParts("/Development/web")).toEqual({ lead: "Development /", last: "web" });
    expect(pathParts("/Marketing")).toEqual({ lead: "", last: "Marketing" });
    expect(pathParts("/Marketing/projects/Spring launch")).toEqual({ lead: "Marketing / … /", last: "Spring launch" });
  });

  it("names it in one line", () => {
    expect(scopeText({ kind: "workspace", path: null })).toBe("Whole workspace");
    expect(scopeText(secret().scope)).toBe("Development / web");
    expect(scopeText({ kind: "repo", path: null, teamId: "t", mountId: "m", repo: "acme/web" })).toBe("acme/web, no longer in Files");
  });

  it("names the tasks row by the scope", () => {
    expect(tasksLabel("repo")).toBe("Tasks that change this repo");
    expect(tasksLabel("folder")).toBe("Tasks that change this folder");
    expect(tasksLabel("workspace")).toBe("Tasks");
  });

  it("offers team folders and project folders, by path, once each", () => {
    const teams = [
      { id: "t-mkt", name: "Marketing" },
      { id: "t-dev", name: "Development" },
    ];
    const projects = [
      { teamId: "t-mkt", path: "/Marketing/Spring launch" },
      { teamId: null, path: "/Loose" },
      { teamId: "t-dev", path: "/development" },
    ];
    expect(folderOptions(teams, projects)).toEqual([
      { path: "/Development", teamId: "t-dev" },
      { path: "/Marketing", teamId: "t-mkt" },
      { path: "/Marketing/Spring launch", teamId: "t-mkt" },
    ]);
  });
});

describe("which runs", () => {
  it("shows W117a's chips", () => {
    expect(useChips(secret())).toEqual([{ label: "Tasks" }, { label: "Check fixes" }]);
    expect(useChips(secret({ uses: ["tasks_that_change_it", "fixing_failed_checks", "routines", "chats"] }))).toEqual([{ label: "All runs" }]);
    expect(useChips(secret({ uses: ["routines"], routines: [{ id: "r1", name: "Nightly import" }] }))).toEqual([
      { label: "Nightly import", routine: true },
    ]);
    expect(useChips(secret({ uses: ["routines"] }))).toEqual([{ label: "Routines", routine: true }]);
    expect(useChips(secret({ uses: ["chats"] }))).toEqual([{ label: "Chats" }, { label: "asks first", asks: true }]);
    // Every kind, but routines picked one by one: not "All runs".
    expect(useChips(secret({ uses: ["tasks_that_change_it", "fixing_failed_checks", "routines", "chats"], routines: [{ id: "r1", name: "Nightly import" }] })).map((chip) => chip.label)).toEqual([
      "Tasks",
      "Check fixes",
      "Nightly import",
      "Chats",
      "asks first",
    ]);
  });

  it("sums them up on W117c's Runs row", () => {
    expect(usesSummary(secret())).toBe("Tasks, fixing checks");
    expect(usesSummary(secret({ uses: ["tasks_that_change_it", "fixing_failed_checks", "routines", "chats"] }))).toBe("All runs");
    expect(usesSummary(secret({ uses: ["routines", "chats"], routines: [{ id: "r1", name: "Nightly import" }] }))).toBe("Nightly import, chats (asks first)");
  });

  it("picks the row's tile by the name", () => {
    expect(secretKind("STRIPE_SECRET_KEY")).toBe("key");
    expect(secretKind("SENDGRID_API_KEY")).toBe("key");
    expect(secretKind("ORDERS_DB_URL")).toBe("database");
    expect(secretKind("DATABASE_URL")).toBe("database");
    expect(secretKind("SLACK_WEBHOOK_URL")).toBe("link");
    expect(secretKind("STATUS_PAGE_URL")).toBe("link");
  });
});

describe("the form", () => {
  it("starts on the whole workspace, for tasks and check fixes (W117b)", () => {
    expect(emptyForm()).toEqual({
      name: "",
      value: "",
      scope: "workspace",
      folderPath: null,
      mountId: null,
      uses: ["tasks_that_change_it", "fixing_failed_checks"],
      routineIds: null,
    });
  });

  it("says what is missing before anything is sent", () => {
    const all = { name: true, value: true, scope: true, uses: true };
    expect(formProblems(emptyForm(), all)).toEqual({ name: expect.stringMatching(/Give it a name/), value: "Paste the value." });
    expect(formProblems({ ...emptyForm(), name: "A", value: "x".repeat(8), scope: "repo" }, all)).toEqual({ scope: "Pick a repo." });
    expect(formProblems({ ...emptyForm(), name: "A", value: "x".repeat(8), scope: "folder", uses: [] }, all)).toEqual({
      scope: "Pick a folder.",
      uses: "Pick at least one kind of run.",
    });
    // Changing where it works never asks for a value.
    expect(formProblems({ ...emptyForm(), scope: "repo", mountId: "m" }, { scope: true, uses: true })).toEqual({});
  });

  it("posts the name, the value without its last line break, the scope and the runs", () => {
    const form = {
      ...emptyForm(),
      name: "STRIPE_SECRET_KEY",
      value: "sk_test_4eC39HqLyjWDarjtT1zdp7dc\n",
      scope: "repo" as const,
      mountId: "mount-web",
      uses: ["chats", "tasks_that_change_it"] as Secret["uses"],
    };
    expect(createBody(form)).toEqual({
      name: "STRIPE_SECRET_KEY",
      value: "sk_test_4eC39HqLyjWDarjtT1zdp7dc",
      scope: { kind: "repo", mountId: "mount-web" },
      uses: ["tasks_that_change_it", "chats"],
    });
    expect(createBody({ ...form, scope: "folder", folderPath: "/Marketing", uses: ["routines"], routineIds: ["r1"] })).toMatchObject({
      scope: { kind: "folder", path: "/Marketing" },
      uses: ["routines"],
      routineIds: ["r1"],
    });
    expect(createBody({ ...form, scope: "workspace" }).scope).toEqual({ kind: "workspace" });
  });

  it("changes only what changed (W117c's Change)", () => {
    const saved = secret();
    const form = formFor(saved);
    expect(form).toMatchObject({ scope: "repo", mountId: "mount-web", uses: ["tasks_that_change_it", "fixing_failed_checks"], value: "" });
    expect(editBody(form, saved)).toEqual({});
    expect(editBody({ ...form, scope: "workspace" }, saved)).toEqual({ scope: { kind: "workspace" } });
    expect(editBody({ ...form, uses: ["chats"] }, saved)).toEqual({ uses: ["chats"], routineIds: null });
    expect(editBody({ ...form, uses: ["routines"], routineIds: ["r1"] }, saved)).toEqual({ uses: ["routines"], routineIds: ["r1"] });
    // Picking every routine again after naming some.
    const named = secret({ uses: ["routines"], routines: [{ id: "r1", name: "Nightly import" }] });
    expect(editBody({ ...formFor(named), routineIds: null }, named)).toEqual({ uses: ["routines"], routineIds: null });
  });

  it("puts the API's refusals under their field: a taken name under Name", () => {
    expect(errorField(new ApiError("api", 409, "conflict", "STRIPE_SECRET_KEY is already set for /Development/web."))).toBe("name");
    expect(errorField(new ApiError("api", 400, "invalid", "Marketing2 isn't a team folder in this workspace."))).toBe("scope");
    expect(errorField(new ApiError("api", 400, "invalid", "A value is at least 8 characters."))).toBe("value");
    expect(errorField(new ApiError("api", 400, "invalid", "That routine isn't in this workspace."))).toBe("uses");
    expect(errorField(new ApiError("api", 400, "invalid", "PATH is a reserved name."))).toBe("name");
    expect(errorField(new ApiError("api", 400, "invalid", "Folder names can't contain control characters."))).toBe("scope");
    expect(errorField(new ApiError("api", 403, "forbidden", "Only owners and admins change secrets."))).toBe("form");
    expect(errorField(new Error("offline"))).toBe("form");
  });
});
