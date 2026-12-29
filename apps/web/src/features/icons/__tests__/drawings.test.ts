import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Search01Icon } from "@otterflo/ui/lib/icons";
import { KindMark } from "@/features/design/kinds/kind-icon";
import type { NodeRole } from "@/features/files/display-name";
import { DesignIcon, FileIcon, FolderIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { FILE_EXTENSIONS } from "@/features/files/file-icon-kind";
import { NodeIcon } from "@/features/files/node-icon";
import { RepoFolderIcon } from "@/features/github/github-bits";
import { MemoryIcon } from "@/features/memory/memory-icon";
import { SkillIcon } from "@/features/skills/skill-icon";
import { DatabaseTile } from "@/features/sources/source-bits";
import { ProjectIcon, ProjectsIcon, TasksIcon } from "@/features/tasks/work-icons";
// The app's own registry brings every screen with it: imported here, with the file, so loading it
// never counts against a test's time limit.
import { activities } from "@/shell/registry";
import { AnyIcon } from "../any-icon";
import { FILE_DRAWINGS, menuIcon, type MenuSection } from "../drawings";

/** The colorful icon an element draws, by name; null for any other icon. */
const nameOf = (html: string) => /^<svg [^>]*data-slot="color-icon" data-name="([^"]+)"/.exec(html)?.[1] ?? null;
const fileIcon = (name: string, mediaType?: string) => nameOf(renderToStaticMarkup(createElement(FileIcon, { name, mediaType })));

describe("files", () => {
  it("have an icon for every kind", () => {
    for (const [kind, [extension]] of Object.entries(FILE_EXTENSIONS)) {
      // A task and a project are roles, not extensions.
      if (kind === "task" || kind === "project") continue;
      expect(fileIcon(`Sample.${extension ?? "unlisted"}`), kind).toBe(FILE_DRAWINGS[kind as keyof typeof FILE_DRAWINGS]);
    }
  });

  it("have the one people expect", () => {
    const files = ["roadmap.md", "Brief.docx", "Budget.xlsx", "leads.csv", "Pitch.pptx", "Lease.pdf", "photo.jpg", "logo.svg", "demo.mp4", "call.mp3", "main.rs", "index.html", "orders.sqlite", "data.json", "site.zip", "bracket.step", "hello.eml", "unlisted"];
    expect(Object.fromEntries(files.map((name) => [name, fileIcon(name)]))).toEqual({
      "roadmap.md": "doc",
      "Brief.docx": "doc",
      "Budget.xlsx": "sheets",
      "leads.csv": "sheets",
      "Pitch.pptx": "slides",
      "Lease.pdf": "pdf",
      "photo.jpg": "image",
      "logo.svg": "image",
      "demo.mp4": "video",
      "call.mp3": "audio",
      "main.rs": "code",
      "index.html": "code",
      "orders.sqlite": "database",
      "data.json": "data",
      "site.zip": "zip",
      "bracket.step": "cad",
      "hello.eml": "mail",
      unlisted: "file",
    });
    expect(fileIcon("Brief", "application/pdf")).toBe("pdf");
  });
});

describe("folders and what they hold", () => {
  it("have the icon of their role", () => {
    const roles: Record<NodeRole, string> = {
      folder: "folder",
      tasks: "tasks",
      projects: "project",
      projectFolder: "project",
      project: "project",
      design: "designs",
      skill: "skill",
      memory: "memory",
      task: "tasks",
      page: "doc",
      file: "sheets",
    };
    const icon = (role: NodeRole) => nameOf(renderToStaticMarkup(createElement(NodeIcon, { role, name: role === "file" ? "Budget.xlsx" : "Plan.md" })));
    expect(Object.fromEntries(Object.keys(roles).map((role) => [role, icon(role as NodeRole)]))).toEqual(roles);
  });

  it("have it where a screen names the icon itself", () => {
    const draw = (element: ReactElement) => nameOf(renderToStaticMarkup(element));
    expect(draw(createElement(KindMark, { kind: { id: "cad" } }))).toBe("cad");
    expect(draw(createElement(KindMark, { kind: { id: "pcb" } }))).toBe("pcb");
    // HTML, and while its design.json is read or names a kind this app doesn't know.
    for (const kind of [{ id: "ui" }, null, { id: "unknown", name: "poster" }] as const) expect(draw(createElement(KindMark, { kind }))).toBe("designs");
    expect(draw(createElement(DesignIcon))).toBe("designs");
    expect(draw(createElement(SkillIcon))).toBe("skill");
    expect(draw(createElement(MemoryIcon))).toBe("memory");
    expect(draw(createElement(TasksIcon))).toBe("tasks");
    expect(draw(createElement(ProjectsIcon))).toBe("project");
    expect(draw(createElement(ProjectIcon))).toBe("project");
    expect(draw(createElement(RepoFolderIcon))).toBe("repo");
    expect(draw(createElement(DatabaseTile))).toBe("database");
    expect(draw(createElement(TeamFolderSquare, { team: { icon: "code", color: "saffron" } }))).toBe("rocket");
  });
});

describe("an icon's size", () => {
  /** Its size, and how many of the drawing's units fill it. */
  const sizeOf = (element: ReactElement) => {
    const [, units, width, height] = /^<svg viewBox="\S+ \S+ (\S+) \S+" .*?style="width:([\d.]+)px;height:([\d.]+)px"/.exec(renderToStaticMarkup(element))!;
    expect(width).toBe(height);
    return [Number(width), Number(units)];
  };

  it("is a row's, or the one the caller's classes or size say", () => {
    const team = { icon: "code", color: "violet" } as const;
    expect(sizeOf(createElement(FileIcon, { name: "Plan.md" }))).toEqual([16, 18.96]);
    expect(sizeOf(createElement(FileIcon, { name: "Plan.md", className: "size-7" }))).toEqual([28, 24.22]);
    expect(sizeOf(createElement(NodeIcon, { name: "Campaigns", role: "folder", className: "size-3.5" }))).toEqual([14, 22.4]);
    expect(sizeOf(createElement(ProjectIcon, { size: "xs" }))).toEqual([14, 22.4]);
    expect(sizeOf(createElement(DatabaseTile, { size: 28 }))).toEqual([28, 24.22]);
    expect(sizeOf(createElement(TeamFolderSquare, { team, size: 14 }))).toEqual([14, 22.4]);
    expect(sizeOf(createElement(TeamFolderSquare, { team, size: 24, className: "size-[28px]" }))).toEqual([28, 24.22]);
  });

  it("leaves the caller's classes on it, and the icon decorative", () => {
    const html = renderToStaticMarkup(createElement(FolderIcon, { className: "size-3.5 opacity-60" }));
    expect(html).toContain('class="shrink-0 overflow-visible size-3.5 opacity-60"');
    expect(html).toContain('aria-hidden="true"');
  });
});

describe("a list with icons of both kinds", () => {
  it("draws a name in color and any other icon as the thin line it is", () => {
    const thing = renderToStaticMarkup(createElement(AnyIcon, { icon: "routines", className: "size-3.5 text-muted-foreground" }));
    expect(nameOf(thing)).toBe("routines");
    expect(thing).toContain("width:14px;height:14px");
    const action = renderToStaticMarkup(createElement(AnyIcon, { icon: Search01Icon, strokeWidth: 1.75, className: "size-3.5 text-muted-foreground" }));
    expect(nameOf(action)).toBeNull();
    expect(action).toContain('stroke="currentColor"');
    expect(action).toContain('stroke-width="1.75"');
    expect(action).toContain('class="shrink-0 size-3.5 text-muted-foreground"');
  });
});

describe("the left menu", () => {
  /** Every section: one added to the type has to be added here too, or the type check fails. */
  const sections = Object.keys({
    files: true,
    inbox: true,
    chats: true,
    tasks: true,
    design: true,
    code: true,
    apps: true,
    routines: true,
    history: true,
    plugins: true,
  } satisfies Record<MenuSection, true>) as MenuSection[];

  it("has an icon of its own for each section", () => {
    expect(sections.map(menuIcon)).toEqual(["home", "inbox", "chats", "tasks", "designs", "code", "apps", "routines", "history", "plugins"]);
  });

  it("covers every section the app has, under its own id", () => {
    const ids = activities.map((activity) => activity.id).filter((id) => id !== "settings");
    expect(ids.filter((id) => !(sections as string[]).includes(id))).toEqual([]);
  });
});
