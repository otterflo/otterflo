import { describe, expect, it } from "vitest";
import {
  at,
  chatParam,
  compactId,
  expandId,
  fileParam,
  fileSlugText,
  idFromSlug,
  legacyTarget,
  onRoutinesPage,
  pathIn,
  readableSlug,
  safePath,
  slugWithId,
  urlIn,
  withWorkspaceSlug,
  workspaceRelativePath,
  workspaceSlugOf,
  workspaceUrlPrefix,
} from "@/lib/links";

const ID = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const HEX = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";

describe("readable slugs", () => {
  // The same examples as the API's (apps/api/src/common/lib/__tests__/app-links.spec.ts).
  it("matches the API's examples", () => {
    expect(readableSlug("Launch plan")).toBe("launch-plan");
    expect(readableSlug("Café Northwind!")).toBe("cafe-northwind");
    expect(readableSlug("  Q4 — renewals  ")).toBe("q4-renewals");
    expect(readableSlug("Ünïcödé")).toBe("unicode");
    expect(readableSlug("東京")).toBe("");
    expect(readableSlug("---")).toBe("");
    expect(readableSlug("a".repeat(70))).toBe("a".repeat(60));
    expect(readableSlug("word ".repeat(15))).toBe("word-".repeat(12).slice(0, -1));
    expect(readableSlug(null)).toBe("");
  });

  it("puts the id after the readable part, or alone", () => {
    expect(slugWithId("Launch plan", ID)).toBe(`launch-plan-${HEX}`);
    expect(slugWithId("", ID)).toBe(HEX);
    expect(slugWithId("東京", ID)).toBe(HEX);
    expect(slugWithId(null, ID)).toBe(HEX);
    expect(fileSlugText("Notes.MD")).toBe("Notes");
    expect(fileSlugText("Report.pdf")).toBe("Report.pdf");
    expect(fileParam({ id: ID, name: "Launch plan.md" })).toBe(`launch-plan-${HEX}`);
    expect(fileParam({ id: ID, name: "Report.pdf" })).toBe(`report-pdf-${HEX}`);
    expect(chatParam({ id: ID, title: null })).toBe(HEX);
    expect(chatParam({ id: ID, title: "Q4 renewals" })).toBe(`q4-renewals-${HEX}`);
  });

  it("reads only the id, never the readable part", () => {
    expect(idFromSlug(`launch-plan-${HEX}`)).toBe(ID);
    expect(idFromSlug(`renamed-since-${HEX}`)).toBe(ID);
    expect(idFromSlug(HEX)).toBe(ID);
    expect(idFromSlug(HEX.toUpperCase())).toBe(ID);
    // Old links carried the UUID with its dashes.
    expect(idFromSlug(ID)).toBe(ID);
    expect(idFromSlug(`plan-${ID}`)).toBeNull();
    expect(idFromSlug("launch-plan")).toBeNull();
    expect(idFromSlug(`x${HEX}`)).toBeNull();
    expect(idFromSlug(`${HEX}0`)).toBeNull();
    expect(idFromSlug("")).toBeNull();
    expect(idFromSlug(undefined)).toBeNull();
  });

  it("compacts and expands ids", () => {
    expect(compactId(ID)).toBe(HEX);
    expect(compactId(ID.toUpperCase())).toBe(HEX);
    expect(compactId("MKT-12")).toBe("MKT-12");
    expect(expandId(HEX)).toBe(ID);
    expect(expandId("nope")).toBeNull();
  });
});

describe("targets", () => {
  it("builds every page's address in a workspace", () => {
    expect(pathIn("fernway", at.home())).toBe("/w/fernway");
    expect(pathIn("fernway", at.file({ id: ID, name: "Launch plan.md" }))).toBe(`/w/fernway/files/launch-plan-${HEX}`);
    expect(pathIn("fernway", at.chat({ id: ID, title: "Q4 renewals" }))).toBe(`/w/fernway/chats/q4-renewals-${HEX}`);
    expect(pathIn("fernway", at.chat({ id: ID }))).toBe(`/w/fernway/chats/${HEX}`);
    expect(pathIn("fernway", at.task({ id: "MKT-12", title: "Draft launch emails" }))).toBe("/w/fernway/tasks/MKT-12/draft-launch-emails");
    expect(pathIn("fernway", at.task({ id: "MKT-12" }))).toBe("/w/fernway/tasks/MKT-12");
    expect(pathIn("fernway", at.task({ id: "MKT-12", title: "東京" }))).toBe("/w/fernway/tasks/MKT-12");
    expect(pathIn("fernway", at.project({ id: ID, name: "Spring launch" }))).toBe(`/w/fernway/projects/spring-launch-${HEX}`);
    expect(pathIn("fernway", at.team({ id: ID, name: "Marketing" }))).toBe(`/w/fernway/tasks/teams/marketing-${HEX}`);
    expect(pathIn("fernway", at.teamProjects({ id: ID, name: "Marketing" }))).toBe(`/w/fernway/tasks/teams/marketing-${HEX}/projects`);
    expect(pathIn("fernway", at.connection({ id: ID, name: "Larkspur" }))).toBe(`/w/fernway/connections/larkspur-${HEX}`);
    expect(pathIn("fernway", at.table({ id: ID, name: "Larkspur" }, "public.contacts"))).toBe(`/w/fernway/tables/larkspur-${HEX}/public.contacts`);
    expect(pathIn("fernway", at.settings("members"))).toBe("/w/fernway/settings/members");
    expect(pathIn("fernway", at.settings())).toBe("/w/fernway/settings");
    expect(pathIn("fernway", at.activity("/"))).toBe("/w/fernway");
    expect(pathIn("fernway", at.activity("/inbox"))).toBe("/w/fernway/inbox");
    expect(pathIn("fernway", at.routines())).toBe("/w/fernway/routines");
    expect(pathIn("fernway", at.routine({ id: ID, name: "Morning brief" }))).toBe(`/w/fernway/routines/morning-brief-${HEX}`);
    expect(pathIn("fernway", at.teamRoutines({ id: ID, name: "Sales" }))).toBe(`/w/fernway/routines/teams/sales-${HEX}`);
  });

  it("encodes what it puts in", () => {
    expect(pathIn("fernway", at.table({ id: ID }, "sales data.q 1"))).toBe(`/w/fernway/tables/${HEX}/sales%20data.q%201`);
    expect(urlIn("fernway", at.inbox(), "http://app.otterflo.localhost:4300")).toBe("http://app.otterflo.localhost:4300/w/fernway/inbox");
    expect(workspaceUrlPrefix("http://app.otterflo.localhost:4300")).toBe("app.otterflo.localhost:4300/w/");
    expect(workspaceUrlPrefix("https://app.otterflo.com")).toBe("app.otterflo.com/w/");
  });

  it("reads and swaps the workspace in a path", () => {
    expect(withWorkspaceSlug("/w/fernway/tasks/MKT-1?view=list", "fernway-hq")).toBe("/w/fernway-hq/tasks/MKT-1?view=list");
    expect(withWorkspaceSlug("/w/Fernway", "fernway")).toBe("/w/fernway");
    expect(workspaceSlugOf("/w/fernway/inbox")).toBe("fernway");
    expect(workspaceSlugOf("/sign-in")).toBeNull();
    expect(workspaceRelativePath("/w/fernway/tasks/MKT-1")).toBe("/tasks/MKT-1");
    expect(workspaceRelativePath("/w/fernway")).toBe("/");
    expect(onRoutinesPage("/w/fernway/routines")).toBe(true);
    expect(onRoutinesPage(`/w/fernway/routines/morning-brief-${HEX}`)).toBe(true);
    expect(onRoutinesPage("/w/fernway/routines-old")).toBe(false);
    expect(onRoutinesPage("/w/fernway/tasks")).toBe(false);
  });
});

describe("old links", () => {
  it("maps each old form into the workspace", () => {
    expect(legacyTarget("/", "")).toBe("");
    expect(legacyTarget("/", `?file=${ID}`)).toBe(`/files/${HEX}`);
    expect(legacyTarget("/", `?file=${ID}&chat=${ID}`)).toBe(`/files/${HEX}?chat=${ID}`);
    expect(legacyTarget("/", `?chat=${ID}`)).toBe(`?chat=${ID}`);
    expect(legacyTarget("/", `?file=table:${ID}:public.contacts`)).toBe(`/tables/${HEX}/public.contacts`);
    expect(legacyTarget("/chats", "")).toBe("/chats");
    expect(legacyTarget(`/chats/${ID}`, "")).toBe(`/chats/${HEX}`);
    expect(legacyTarget("/tasks", "")).toBe("/tasks");
    expect(legacyTarget("/tasks/MKT-12", "")).toBe("/tasks/MKT-12");
    expect(legacyTarget(`/tasks/projects/${ID}`, "?tab=files")).toBe(`/projects/${HEX}?tab=files`);
    expect(legacyTarget(`/tasks/teams/${ID}`, "?view=list")).toBe(`/tasks/teams/${HEX}?view=list`);
    expect(legacyTarget(`/tasks/teams/${ID}/projects`, "")).toBe(`/tasks/teams/${HEX}/projects`);
    expect(legacyTarget(`/connections/${ID}`, "?tab=masking")).toBe(`/connections/${HEX}?tab=masking`);
    expect(legacyTarget("/search", "?q=launch")).toBe("/search?q=launch");
    expect(legacyTarget("/inbox", "")).toBe("/inbox");
    expect(legacyTarget("/settings/members", "")).toBe("/settings/members");
    // Monitors was the placeholder Routines replaced.
    expect(legacyTarget("/monitors", "")).toBe("/routines");
    expect(legacyTarget("/routines/paused", "")).toBe("/routines/paused");
  });

  it("leaves other paths alone", () => {
    expect(legacyTarget("/sign-in", "")).toBeNull();
    expect(legacyTarget("/nowhere", "")).toBeNull();
    expect(legacyTarget("/w/fernway", "")).toBeNull();
  });

  it("only follows paths inside the app", () => {
    expect(safePath("/tasks/MKT-1")).toBe("/tasks/MKT-1");
    expect(safePath("//evil.example")).toBeUndefined();
    expect(safePath("/\\evil.example")).toBeUndefined();
    expect(safePath("https://evil.example")).toBeUndefined();
    expect(safePath(3)).toBeUndefined();
  });
});
