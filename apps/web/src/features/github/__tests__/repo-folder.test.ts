import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Dialog } from "@otterflo/ui/components/dialog";
import { describe, expect, it, vi } from "vitest";
import type { StorageNode } from "@/lib/storage/types";
import { emptyTree, loadTree, type TreeState } from "@/lib/tree/tree-state";
import { smallDom } from "@/test/small-dom";
import { codeTabId } from "../format";
import { tokenize } from "../highlight";
import { dropLabel, intoRepoTask, RepoDropForm } from "../repo-drop-dialog";
import { repoFolders, viewedRef } from "../repo-folders";
import type { RepoMount } from "../types";

/* Repositories among the folders of Files, and what happens to a document that is dropped on one. */

vi.mock("@/shell/use-open-item", () => ({ useOpenItem: () => ({ href: () => "#", open: () => undefined }) }));

const author = { id: "u1", name: "Alex Morgan", agent: null } as unknown as StorageNode["updatedBy"];
const node = (id: string, parentId: string | null, name: string, path: string): StorageNode => ({
  id,
  parentId,
  rootId: "dev",
  kind: "folder",
  name,
  path,
  updatedAt: "2026-11-25T10:00:00Z",
  updatedBy: author,
});
const tree: TreeState = loadTree(emptyTree, {
  full: true,
  cursor: "1",
  removed: [],
  nodes: [
    node("dev", null, "Development", "/Development"),
    node("web", "dev", "web", "/Development/web"),
    node("tasks", "dev", "Tasks", "/Development/Tasks"),
  ],
});

const mount: RepoMount = {
  id: "m1",
  teamId: "t-dev",
  path: "/Development/web",
  name: "web",
  repo: "acme/web",
  defaultBranch: "main",
  status: "connected",
  createdBy: { userId: "u1", name: "Alex Morgan" },
  createdAt: "2026-11-20T10:00:00Z",
};
const render = (element: ReactElement) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, element));

describe("repo folders in the tree", () => {
  it("finds the repo a folder is, or is inside, by path", () => {
    const folders = repoFolders(tree, [mount]);
    expect(folders.mountOf(tree.nodes.get("web"))?.repo).toBe("acme/web");
    expect(folders.mountOf(tree.nodes.get("tasks"))).toBeNull();
    expect(folders.containing("web")?.folder.id).toBe("web");
    expect(folders.containing("dev")).toBeNull();
    expect(repoFolders(tree, []).containing("web")).toBeNull();
  });

  it("knows the branch a repo's open code tab shows", () => {
    expect(viewedRef(codeTabId("m1", "otterflo/ENG-12-csv-export", "src/csv.ts"), mount)).toBe("otterflo/ENG-12-csv-export");
    expect(viewedRef(codeTabId("m2", "main", "a.ts"), mount)).toBeNull();
    expect(viewedRef("web", mount)).toBeNull();
  });
});

describe("a document dropped on a repo", () => {
  const drop = {
    workspaceId: "ws_1",
    mount,
    folderName: "web",
    besideName: "Development",
    label: "Q4 roadmap.md",
    putBeside: async () => true,
  };

  it("asks, with beside the repo picked", () => {
    // Its title and description belong to a dialog: the form renders inside one.
    const dom = smallDom(render(createElement(Dialog, { open: true }, createElement(RepoDropForm, { drop, onDone: () => undefined }))));
    expect(dom.textContent).toContain("web is a code repo");
    expect(dom.textContent).toContain("Git keeps everything inside it. Where should Q4 roadmap.md go?");
    expect(dom.querySelectorAll("[role=radio]").map((choice) => [choice.getAttribute("aria-checked"), choice.textContent])).toEqual([
      ["true", "Put it beside the repo, in DevelopmentVersionsSaved right away"],
      ["false", "Add it to the repoNew taskNew branchPull request"],
    ]);
    expect(dom.querySelector("[type=submit]")?.textContent).toBe("Put in Development");
  });

  it("names what was dropped, and the task that adds it to the repo", () => {
    expect(dropLabel(["Q4 roadmap.md"])).toBe("Q4 roadmap.md");
    expect(dropLabel(["a.md", "b.md", "c.md"])).toBe("3 files");
    const task = intoRepoTask(drop);
    expect(task.title).toBe("Add Q4 roadmap.md to acme/web");
    expect(task.description).toContain("put in /Development");
    expect(task.description).toContain("on this task's branch");
  });
});

describe("code coloring", () => {
  it("colors keywords, strings, numbers and calls", () => {
    const kinds = tokenize('import { formatMoney } from "../money"; slice(0, 10)').filter((token) => token.kind !== "plain");
    expect(kinds).toEqual([
      { kind: "keyword", text: "import" },
      { kind: "keyword", text: "from" },
      { kind: "string", text: '"../money"' },
      { kind: "call", text: "slice" },
      { kind: "number", text: "0" },
      { kind: "number", text: "10" },
    ]);
  });
});
