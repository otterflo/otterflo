import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { alex, FakeLog, riley, sam } from "@/features/changes/__tests__/fake-log";
import { fileTextQuery } from "@/features/files/content";
import type { StorageClient } from "@/lib/storage/client";
import { getNode, loadTree, type TreeState } from "@/lib/tree/tree-state";
import { changedRows, rowWords, thingOfRow } from "../changed";
import { useOwnTitle } from "../own-title";

const STORAGE = {} as StorageClient;

/** What the rows of a log are called, the newest first, once these versions were read: `{ "plan 3": "# Launch plan" }`. */
function namesOf(log: FakeLog, texts: Record<string, string> = {}, { storage = STORAGE, state = log.tree() }: { storage?: StorageClient | null; state?: TreeState } = {}) {
  const client = new QueryClient();
  for (const [version, text] of Object.entries(texts)) {
    const [nodeId, number] = version.split(" ");
    client.setQueryData(fileTextQuery(STORAGE, "ws-acme", nodeId!, Number(number)).queryKey, { text, mediaType: "text/markdown", version: Number(number), contentHash: null });
  }
  return changedRows({ ...log.home(), comments: [] }, state, alex.userId).map((row) => {
    let own: ReturnType<typeof useOwnTitle> = { title: null, read: false };
    const Row = () => {
      own = useOwnTitle(thingOfRow(row), { storage, workspaceId: "ws-acme", state });
      return null;
    };
    renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Row)));
    const { title, name } = rowWords(row, own.title);
    return { title, name, read: own.read };
  });
}

describe("what a row is called", () => {
  const page = () => new FakeLog().had("plan", "Marketing", "roadmap.md", 2).save(riley, "plan");

  it("is a page's first heading, and its name until that is read or when it has none", () => {
    expect(namesOf(page())).toEqual([{ title: "roadmap.md", name: null, read: false }]);
    expect(namesOf(page(), { "plan 3": "# What we ship in January\n\nThree things." })).toEqual([{ title: "What we ship in January", name: "roadmap.md", read: true }]);
    expect(namesOf(page(), { "plan 3": "Just a line." })).toEqual([{ title: "roadmap.md", name: null, read: true }]);
    // One that says the name again stands alone.
    expect(namesOf(page(), { "plan 3": "# Roadmap" })).toEqual([{ title: "Roadmap", name: null, read: true }]);
  });

  it("is the title each of two people left it with", () => {
    const texts = { "plan 3": "# What we ship in January", "plan 4": "# What we ship this winter" };
    expect(namesOf(page().later(60).save(sam, "plan"), texts).map(({ title }) => title)).toEqual(["What we ship this winter", "What we ship in January"]);
  });

  it("is a skill's title and a project's name, from the text or from their folder", () => {
    const skill = new FakeLog().hadFolder("launch", "Marketing", "launch-email").had("page", "launch", "SKILL.md").had("sample", "launch", "sample.md").save(riley, "sample");
    expect(namesOf(skill, { "page 1": "---\ntitle: Launch emails\n---\n# How" })).toEqual([{ title: "Launch emails", name: "launch-email", read: true }]);
    expect(namesOf(skill, { "page 1": "# How we write them" })).toEqual([{ title: "launch-email", name: null, read: true }]);
    const project = new FakeLog().hadFolder("spring", "Marketing", "Spring launch").had("project", "spring", "project.md").save(riley, "project");
    expect(namesOf(project, { "project 2": "---\nname: Spring\n---\n# Notes" })).toEqual([{ title: "Spring", name: "project.md", read: true }]);
    expect(namesOf(project, { "project 2": "# Notes" })).toEqual([{ title: "Spring launch", name: "project.md", read: true }]);
  });

  it("is a task's title from its name, over its key, and nothing is read for it", () => {
    const task = new FakeLog().hadFolder("tasks", "Marketing").had("task", "tasks", "MKT-7 Pick a date.md").save(riley, "task");
    expect(namesOf(task, { "task 2": "# Why\n\nThe hall is free on two days." })).toEqual([{ title: "Pick a date", name: "MKT-7", read: true }]);
  });

  it("is never read for a design, for what Otterflo remembers, or for a folder", () => {
    const log = new FakeLog().hadFolder("social", "Marketing", "Social posts").had("manifest", "social", "design.json").had("memory", "Marketing", "MEMORY.md").hadFolder("old", "Marketing", "Old drafts");
    log.save(riley, "manifest").later(1).save(riley, "memory").later(1).rename(riley, "old", "Drafts");
    expect(namesOf(log, { "manifest 2": "# No", "memory 2": "# No" })).toEqual([
      { title: "Drafts", name: null, read: true },
      { title: "Marketing memory", name: "MEMORY.md", read: true },
      { title: "Social posts", name: null, read: true },
    ]);
  });

  it("stays the name where nothing is read: a very long page, one that isn't in the tree, and before there is a connection", () => {
    const long = page();
    const state = long.tree();
    const isLong = loadTree(state, { full: false, cursor: "9", removed: [], nodes: [{ ...getNode(state, "plan")!, size: 1024 * 1024 + 1 }] });
    const heading = { "plan 3": "# What we ship in January" };
    const name = [{ title: "roadmap.md", name: null, read: true }];
    expect(namesOf(long, heading, { state: isLong })).toEqual(name);
    expect(namesOf(long, heading, { storage: null })).toEqual(name);
    expect(namesOf(page().remove(riley, "plan"), heading)).toEqual(name);
  });
});
