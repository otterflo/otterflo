import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { send } from "@/test/handlers";
import { smallDom } from "@/test/small-dom";
import type { ChatMember, ChatMembers } from "../api";

vi.mock("react/jsx-runtime", async (original) => (await import("@/test/handlers")).numbered(await original()));
vi.mock("react/jsx-dev-runtime", async (original) => (await import("@/test/handlers")).numbered(await original()));

const { facesIn, namesIn, RenameField } = await import("../chat-header");

const person = (userId: string, name: string) => ({ userId, name, image: null });
const member = (userId: string, name: string): ChatMember => ({ ...person(userId, name), access: "reply", addedBy: null, addedAt: "2026-12-01T09:00:00.000Z" });

const alex = person("alex", "Alex Morgan");
const others = [member("sam", "Sam Taylor"), member("dana", "Dana Brooks"), member("casey", "Casey Reed"), member("riley", "Riley Moore"), member("quinn", "Quinn Foster")];
const chatOf = (count: number): ChatMembers => ({ creator: alex, members: others.slice(0, count) });

const ids = (faces: ReturnType<typeof facesIn>) => `${faces.people.map((each) => each.userId).join(" ")}${faces.more ? ` +${faces.more}` : ""}${faces.agent ? " agent" : ""}`;

describe("the faces in a shared chat's header", () => {
  it("are the others and then the agent, never the reader's own", () => {
    expect(ids(facesIn(chatOf(2), "alex", true))).toBe("sam dana agent");
    expect(ids(facesIn(chatOf(2), "sam", true))).toBe("alex dana agent");
    expect(ids(facesIn(chatOf(1), "alex", false))).toBe("sam");
  });

  it("are four at most: past that the rest is a number, in the agent's place", () => {
    expect(ids(facesIn(chatOf(3), "alex", true))).toBe("sam dana casey agent");
    expect(ids(facesIn(chatOf(4), "alex", true))).toBe("sam dana casey +1");
    expect(ids(facesIn(chatOf(4), "alex", false))).toBe("sam dana casey riley");
    expect(ids(facesIn(chatOf(5), "alex", true))).toBe("sam dana casey +2");
  });

  it("are everyone's for someone who reads it without being in it", () => {
    expect(ids(facesIn(chatOf(2), "drew", true))).toBe("alex sam dana agent");
    expect(namesIn(chatOf(2), "drew")).toBe("Alex Morgan, Sam Taylor, and Dana Brooks");
  });

  it("are named in the tooltip, the reader last", () => {
    expect(namesIn(chatOf(2), "sam")).toBe("Alex Morgan, Dana Brooks, and you");
    expect(namesIn(chatOf(1), "alex")).toBe("Sam Taylor and you");
  });
});

describe("the title as a field", () => {
  /** The field with a title in it, ways to end it, and what became of it. */
  function field() {
    const ended: string[] = [];
    const drawn = smallDom(
      renderToStaticMarkup(createElement(RenameField, { initial: "Weekly report", saving: false, onSave: (typed) => void ended.push(`saved ${typed}`), onCancel: () => void ended.push("kept the old one") })),
    );
    const input = drawn.querySelector("input")!;
    return {
      ended,
      press: (key: string, native: { isComposing?: boolean; keyCode?: number } = {}) => void send(input, "onKeyDown", { key, nativeEvent: native }),
      leave: () => void send(input, "onBlur", {}),
    };
  }

  it("is saved by ↵ and by a click elsewhere, and not by Esc, once", () => {
    const [entered, left, escaped] = [field(), field(), field()];
    entered.press("Enter");
    entered.leave();
    left.leave();
    escaped.press("Escape");
    escaped.leave();
    expect([entered.ended, left.ended, escaped.ended]).toEqual([["saved Weekly report"], ["saved Weekly report"], ["kept the old one"]]);
  });

  it("goes on while a Japanese or Chinese word is being typed, whose own ↵ and Esc these are", () => {
    const { ended, press } = field();
    press("Enter", { isComposing: true });
    press("Escape", { isComposing: true });
    // Safari's, for the ↵ that ends the word.
    press("Enter", { isComposing: false, keyCode: 229 });
    expect(ended).toEqual([]);
    press("Enter");
    expect(ended).toEqual(["saved Weekly report"]);
  });
});
