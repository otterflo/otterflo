import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { send } from "@/test/handlers";
import { smallDom } from "@/test/small-dom";

/* A chat's new name, typed in its row: what ends it, and what is still part of the typing. */

vi.mock("react/jsx-runtime", async (original) => (await import("@/test/handlers")).numbered(await original()));
vi.mock("react/jsx-dev-runtime", async (original) => (await import("@/test/handlers")).numbered(await original()));

const { ChatNameField } = await import("../chat-row");

/** The field with `value` typed in it, ways to end it, and how it ended: the name (null: the old one stays), and whether a key did it. */
function field(value: string) {
  const ended: [string | null, boolean][] = [];
  const drawn = smallDom(renderToStaticMarkup(createElement(ChatNameField, { title: "Weekly report", onDone: (typed, byKey) => void ended.push([typed, byKey]) })));
  const input = Object.assign(drawn.querySelector("input")!, { value });
  return {
    ended,
    press: (key: string, native: { isComposing?: boolean; keyCode?: number } = {}) => send(input, "onKeyDown", { key, nativeEvent: native }),
    leave: () => send(input, "onBlur", {}),
  };
}

describe("naming a chat in its row", () => {
  it("is saved by ↵ and by a click elsewhere, and not by Esc", () => {
    const [entered, left, escaped] = [field("Monthly report"), field("Monthly report"), field("Monthly report")];
    entered.press("Enter");
    left.leave();
    escaped.press("Escape");
    expect([entered.ended, left.ended, escaped.ended]).toEqual([[["Monthly report", true]], [["Monthly report", false]], [[null, true]]]);
  });

  it("ends once: the field losing the focus as it goes changes nothing", () => {
    const { ended, press, leave } = field("Monthly report");
    press("Escape");
    leave();
    expect(ended).toEqual([[null, true]]);
  });

  it("goes on while a Japanese or Chinese word is being typed, whose own ↵ and Esc these are", () => {
    const { ended, press } = field("月次");
    press("Enter", { isComposing: true });
    press("Escape", { isComposing: true });
    // Safari's, for the ↵ that ends the word.
    press("Enter", { isComposing: false, keyCode: 229 });
    expect(ended).toEqual([]);
    press("Enter", { isComposing: false, keyCode: 13 });
    expect(ended).toEqual([["月次", true]]);
  });
});
