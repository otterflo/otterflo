import { describe, expect, it } from "vitest";
import { at } from "@/lib/links";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { openingOf, ownOpening } from "@/shell/open-item";
import { linkedTab, showsTarget } from "@/features/files/tab-address";
import { skillTarget } from "../model";
import { markNewSkill, takeNewSkill } from "../new-skills";
import { skillTabTarget } from "../skill-page";

/*
 * A skill opens as a tab in Home's workbench, beside the chat (the founder, 2026-12-08: "how come
 * when I am editing skills, the chat disappears?"): at its folder's file address, as a design
 * does; `/skills/{name}-{id}` goes there; only the workspace's own skills keep a page of their own.
 */

const SKILL = "1b77e9f2-0000-4000-8000-000000000001";
const SKILL_HEX = "1b77e9f2000040008000000000000001";

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "f", name: "Fernway", kind: "folder" }),
    node({ id: "sk", name: "Skills", kind: "folder", parentId: "f", rootId: "f" }),
    node({ id: SKILL, name: "Launch email", kind: "folder", parentId: "sk", rootId: "f" }),
    node({ id: "skmd", name: "SKILL.md", parentId: SKILL, rootId: "f" }),
    node({ id: "tpl", name: "template.md", parentId: SKILL, rootId: "f" }),
  ]),
);

describe("a skill opens as a tab beside the chat", () => {
  it("opens in a Files tab at its folder's address, from Files and from elsewhere", () => {
    const item = { kind: "node" as const, node: { id: SKILL, name: "Launch email" } };
    const inFiles = openingOf("files", item, { tree });
    expect(inFiles).toMatchObject({ how: "go", activity: "files", file: SKILL });
    expect(inFiles.how === "go" ? inFiles.to : null).toEqual(at.file({ id: SKILL, name: "Launch email" }));
    // From Chats, with a chat: Files, the chat kept beside it.
    expect(ownOpening(item, { tree, chat: "chat-1" })).toMatchObject({ how: "go", activity: "files", file: SKILL, chat: "chat-1" });
  });

  it("is the workbench's own address, so the chat pane stays", () => {
    const target = at.file({ id: SKILL, name: "Launch email" });
    expect(target.to).toBe("/w/$workspace/files/$file");
    expect(linkedTab({ file: target.params!.file })).toBe(SKILL);
    expect(showsTarget({ file: `launch-email-${SKILL_HEX}` }, target)).toBe(true);
  });

  it("sends /skills/{name}-{id} to the folder's tab, and keeps a page for the workspace's own", () => {
    expect(skillTabTarget(tree, SKILL)).toEqual(at.file({ id: SKILL, name: "Launch email" }));
    // Not a skill folder (no SKILL.md), or not in the tree (the workspace's): no tab.
    expect(skillTabTarget(tree, "sk")).toBeNull();
    expect(skillTabTarget(tree, "2c88f0a3-0000-4000-8000-000000000002")).toBeNull();
    expect(skillTarget({ id: SKILL, name: "launch-email", title: "Launch email", scope: "team" })).toEqual(at.file({ id: SKILL, name: "Launch email" }));
    expect(skillTarget({ id: SKILL, name: "client-kickoff", title: "Client kickoff", scope: "workspace" })).toEqual(at.skill({ id: SKILL, name: "client-kickoff" }));
  });

  it("selects a new skill's title once", () => {
    markNewSkill(SKILL);
    expect(takeNewSkill(SKILL)).toBe(true);
    expect(takeNewSkill(SKILL)).toBe(false);
  });
});
