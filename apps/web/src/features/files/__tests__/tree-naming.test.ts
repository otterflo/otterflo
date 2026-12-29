import { beforeEach, describe, expect, it, vi } from "vitest";
import { send } from "@/test/handlers";
import { smallDom } from "@/test/small-dom";

/* A new name in the tree: which key ends it, and which one is still part of the typing. */

vi.mock("react/jsx-runtime", async (original) => (await import("@/test/handlers")).numbered(await original()));
vi.mock("react/jsx-dev-runtime", async (original) => (await import("@/test/handlers")).numbered(await original()));
const { renamed } = vi.hoisted(() => ({ renamed: [] as string[] }));
vi.mock("../use-file-actions", () => ({ useFileActions: () => ({ rename: async (id: string, name: string) => void renamed.push(`${id} → ${name}`) }) }));
vi.stubGlobal("requestAnimationFrame", () => 0);

const { drawTree } = await import("./tree-fixture");
const { filesStore } = await import("../files-store");
const store = filesStore("ws_tree");

/** The field of a file that is being renamed, with `value` typed in it, and a way to press keys there. */
function field(value: string) {
  store.startEdit({ mode: "rename", nodeId: "/Marketing/Brief.docx" });
  const input = Object.assign(smallDom(drawTree("teams")).querySelector("input")!, { value });
  return (key: string, native: { isComposing?: boolean; keyCode?: number } = {}) => void send(input, "onKeyDown", { key, nativeEvent: native });
}

beforeEach(() => void renamed.splice(0));

describe("naming a file in the tree", () => {
  it("ends with ↵, which saves, or Esc, which doesn't", () => {
    field(" Summary.docx ")("Enter");
    expect(renamed).toEqual(["/Marketing/Brief.docx → Summary.docx"]);
    expect(store.getSnapshot().edit).toBeNull();
    field("Nothing.docx")("Escape");
    expect(renamed).toHaveLength(1);
    expect(store.getSnapshot().edit).toBeNull();
  });

  it("goes on while a Japanese or Chinese word is being typed, whose own ↵ and Esc these are", () => {
    const press = field("月次");
    press("Enter", { isComposing: true });
    press("Escape", { isComposing: true });
    // Safari's, for the ↵ that ends the word.
    press("Enter", { isComposing: false, keyCode: 229 });
    expect(renamed).toEqual([]);
    expect(store.getSnapshot().edit).not.toBeNull();
    press("Enter");
    expect(renamed).toEqual(["/Marketing/Brief.docx → 月次"]);
  });
});
