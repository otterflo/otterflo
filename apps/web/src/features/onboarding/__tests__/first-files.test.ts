import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { queryKeys } from "@/lib/api/queries";
import type { Team, WorkspaceRole } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { emptyTree, loadTree, type TreeState } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { onboardingKeys } from "../api";
import { fixtureState } from "../fixtures";
import type { OnboardingState } from "../types";
import { useFirstFilesFor } from "../use-first-day";

/** Which team folder says "Drop files here" though something is in it. */

const ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
const SETUP = fixtureState({ workspaceId: "ws", step: "finished", createdAt: ago(2), finishedAt: ago(1) });
const TEAMS = [
  { id: "t-general", name: "General", icon: "home", rootId: "r-general", isGeneral: true, isMember: true },
  { id: "t-sales", name: "Sales", icon: "chart", rootId: "r-sales", isGeneral: false, isMember: true },
] as Team[];

function file(path: string, days: number, who: string) {
  const [, folder] = path.split("/");
  const rootId = folder === "Sales" ? "r-sales" : "r-general";
  return node({ id: path, name: path.split("/").at(-1)!, path, parentId: rootId, rootId, createdAt: ago(days), updatedBy: { userId: who, name: who, agent: null } });
}
const treeOf = (...files: ReturnType<typeof file>[]) =>
  loadTree(emptyTree, fullTree([node({ id: "r-general", kind: "folder", name: "General" }), node({ id: "r-sales", kind: "folder", name: "Sales" }), file("/General/company.md", 1.5, "u-blake"), ...files]));

function folderFor(files: TreeState, { setup = SETUP, role = "owner" }: { setup?: OnboardingState | null; role?: WorkspaceRole } = {}): string | null {
  const client = new QueryClient();
  client.setQueryData(queryKeys.teams("ws"), TEAMS);
  if (setup) client.setQueryData(onboardingKeys.state("ws"), setup);
  const me = { user: { id: "u-blake", name: "Blake Parker", email: "blake@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws" };
  const answers: Array<string | null> = [];
  const Asks = () => {
    answers.push(useFirstFilesFor(files));
    return null;
  };
  const inside = createElement(ActiveWorkspaceContext, { value: { me, workspace: { id: "ws", name: "Acme", slug: "acme", role } } }, createElement(Asks));
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, inside));
  return answers.at(-1)!;
}

describe("the place for somebody's first files", () => {
  it("is General, over what setup put in it", () => {
    expect(folderFor(treeOf())).toBe("r-general");
  });

  it("stays until this person has brought in a file, wherever to", () => {
    expect(folderFor(treeOf(file("/General/prices.csv", 0.5, "u-casey")))).toBe("r-general");
    expect(folderFor(treeOf(file("/Sales/prices.csv", 0.5, "u-blake")))).toBeNull();
  });

  it("isn't there for a member, for an older workspace, or while that isn't known", () => {
    expect(folderFor(treeOf(), { role: "member" })).toBeNull();
    expect(folderFor(treeOf(), { setup: { ...SETUP, createdAt: ago(20), finishedAt: ago(15) } })).toBeNull();
    expect(folderFor(treeOf(), { setup: null })).toBeNull();
  });
});
