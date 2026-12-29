import { describe, expect, it } from "vitest";
import {
  at,
  chatParam,
  compactId,
  designParam,
  designSlugText,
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
    expect(readableSlug("Café Acme!")).toBe("cafe-acme");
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
    expect(pathIn("acme", at.home())).toBe("/w/acme");
    expect(pathIn("acme", at.file({ id: ID, name: "Launch plan.md" }))).toBe(`/w/acme/files/launch-plan-${HEX}`);
    expect(pathIn("acme", at.chat({ id: ID, title: "Q4 renewals" }))).toBe(`/w/acme/chats/q4-renewals-${HEX}`);
    expect(pathIn("acme", at.chat({ id: ID }))).toBe(`/w/acme/chats/${HEX}`);
    expect(pathIn("acme", at.task({ id: "MKT-12", title: "Draft launch emails" }))).toBe("/w/acme/tasks/MKT-12/draft-launch-emails");
    expect(pathIn("acme", at.task({ id: "MKT-12" }))).toBe("/w/acme/tasks/MKT-12");
    expect(pathIn("acme", at.task({ id: "MKT-12", title: "東京" }))).toBe("/w/acme/tasks/MKT-12");
    expect(pathIn("acme", at.project({ id: ID, name: "Spring launch" }))).toBe(`/w/acme/projects/spring-launch-${HEX}`);
    expect(pathIn("acme", at.team({ id: ID, name: "Marketing" }))).toBe(`/w/acme/tasks/teams/marketing-${HEX}`);
    expect(pathIn("acme", at.teamProjects({ id: ID, name: "Marketing" }))).toBe(`/w/acme/tasks/teams/marketing-${HEX}/projects`);
    expect(pathIn("acme", at.database({ id: ID, name: "Larkspur" }))).toBe(`/w/acme/plugins/larkspur-${HEX}`);
    expect(pathIn("acme", at.plugins())).toBe("/w/acme/plugins");
    expect(pathIn("acme", at.pluginAccount({ id: ID, handle: "hello@acme.example" }))).toBe(`/w/acme/plugins/accounts/hello-acme-example-${HEX}`);
    expect(pathIn("acme", at.githubPlugin())).toBe("/w/acme/plugins/github");
    expect(pathIn("acme", at.connectPostgres())).toBe("/w/acme/plugins/postgres/new");
    expect(pathIn("acme", at.newCustomPlugin())).toBe("/w/acme/plugins/custom/new");
    expect(pathIn("acme", at.customPlugin({ id: ID, name: "Acme CRM" }))).toBe(`/w/acme/plugins/custom/acme-crm-${HEX}`);
    expect(pathIn("acme", at.settings("plugins"))).toBe("/w/acme/settings/plugins");
    expect(pathIn("acme", at.table({ id: ID, name: "Larkspur" }, "public.contacts"))).toBe(`/w/acme/tables/larkspur-${HEX}/public.contacts`);
    expect(pathIn("acme", at.settings("members"))).toBe("/w/acme/settings/members");
    expect(pathIn("acme", at.settings())).toBe("/w/acme/settings");
    expect(pathIn("acme", at.activity("/"))).toBe("/w/acme");
    expect(pathIn("acme", at.activity("/inbox"))).toBe("/w/acme/inbox");
    expect(pathIn("acme", at.routines())).toBe("/w/acme/routines");
    expect(pathIn("acme", at.routine({ id: ID, name: "Morning brief" }))).toBe(`/w/acme/routines/morning-brief-${HEX}`);
    expect(pathIn("acme", at.teamRoutines({ id: ID, name: "Sales" }))).toBe(`/w/acme/routines/teams/sales-${HEX}`);
    expect(pathIn("acme", at.designs())).toBe("/w/acme/design");
    expect(pathIn("acme", at.code())).toBe("/w/acme/code");
    expect(pathIn("acme", at.changes("open"))).toBe("/w/acme/code/open");
    expect(pathIn("acme", at.changes("merged"))).toBe("/w/acme/code/merged");
    expect(pathIn("acme", at.repositories())).toBe("/w/acme/code/repositories");
    expect(pathIn("acme", at.repo({ id: ID, repo: "acme-api" }))).toBe(`/w/acme/repos/acme-api-${HEX}`);
    expect(pathIn("acme", at.apps())).toBe("/w/acme/apps");
    expect(pathIn("acme", at.history())).toBe("/w/acme/history");
    expect(pathIn("acme", at.design({ id: ID, name: "Social posts" }))).toBe(`/w/acme/design/social-posts-${HEX}`);
    // In Files a design opens at its file address.
    expect(pathIn("acme", at.file({ id: ID, name: "Social posts" }))).toBe(`/w/acme/files/social-posts-${HEX}`);
  });

  it("names a design after its folder, without a legacy .design ending (contracts/web-addresses.md)", () => {
    expect(designSlugText("Social posts.design")).toBe("Social posts");
    expect(designSlugText("Q4.DESIGN")).toBe("Q4");
    expect(designSlugText("Social posts")).toBe("Social posts");
    expect(designParam({ id: ID, name: "social-posts.design" })).toBe(`social-posts-${HEX}`);
    // A design's name keeps a final .md: only files drop it.
    expect(designParam({ id: ID, name: "Notes.md" })).toBe(`notes-md-${HEX}`);
    expect(designParam({ id: ID })).toBe(HEX);
    expect(idFromSlug(designParam({ id: ID, name: "Social posts" }))).toBe(ID);
  });

  it("encodes what it puts in", () => {
    expect(pathIn("acme", at.table({ id: ID }, "sales data.q 1"))).toBe(`/w/acme/tables/${HEX}/sales%20data.q%201`);
    expect(urlIn("acme", at.inbox(), "http://app.otterflo.localhost:4300")).toBe("http://app.otterflo.localhost:4300/w/acme/inbox");
    expect(workspaceUrlPrefix("http://app.otterflo.localhost:4300")).toBe("app.otterflo.localhost:4300/w/");
    expect(workspaceUrlPrefix("https://app.otterflo.com")).toBe("app.otterflo.com/w/");
  });

  it("reads and swaps the workspace in a path", () => {
    expect(withWorkspaceSlug("/w/acme/tasks/MKT-1?view=list", "acme-hq")).toBe("/w/acme-hq/tasks/MKT-1?view=list");
    expect(withWorkspaceSlug("/w/Acme", "acme")).toBe("/w/acme");
    expect(workspaceSlugOf("/w/acme/inbox")).toBe("acme");
    expect(workspaceSlugOf("/sign-in")).toBeNull();
    expect(workspaceRelativePath("/w/acme/tasks/MKT-1")).toBe("/tasks/MKT-1");
    expect(workspaceRelativePath("/w/acme")).toBe("/");
    expect(onRoutinesPage("/w/acme/routines")).toBe(true);
    expect(onRoutinesPage(`/w/acme/routines/morning-brief-${HEX}`)).toBe(true);
    expect(onRoutinesPage("/w/acme/routines-old")).toBe(false);
    expect(onRoutinesPage("/w/acme/tasks")).toBe(false);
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
    // Connections became Plugins (contracts/plugins.md): old links land on Plugins.
    expect(legacyTarget(`/connections/${ID}`, "?tab=masking")).toBe(`/plugins/${HEX}?tab=masking`);
    expect(legacyTarget("/connections", "")).toBe("/plugins");
    expect(legacyTarget("/settings/connections", "?github=connected")).toBe("/settings/plugins?github=connected");
    expect(legacyTarget("/settings/connections/postgres", "")).toBe("/settings/plugins/postgres");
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
    expect(legacyTarget("/w/acme", "")).toBeNull();
  });

  it("only follows paths inside the app", () => {
    expect(safePath("/tasks/MKT-1")).toBe("/tasks/MKT-1");
    expect(safePath("//evil.example")).toBeUndefined();
    expect(safePath("/\\evil.example")).toBeUndefined();
    expect(safePath("https://evil.example")).toBeUndefined();
    expect(safePath(3)).toBeUndefined();
  });
});
