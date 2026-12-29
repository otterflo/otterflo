import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceAvatar } from "../workspace-avatar";

/** What the square of a workspace with this name says. */
const letter = (name: string) => />([^<]*)<\/span>$/.exec(renderToStaticMarkup(createElement(WorkspaceAvatar, { name })))![1];

describe("a workspace's square without a logo", () => {
  it("has the name's first letter, as a capital", () => {
    expect(["acme", "  acme", "älmhult"].map(letter)).toEqual(["A", "A", "Ä"]);
  });

  it("has a whole emoji, never half of one", () => {
    expect(letter("🦦 Otter Works")).toBe("🦦");
  });

  it("has a question mark while the name is empty", () => {
    expect(["", "   "].map(letter)).toEqual(["?", "?"]);
  });
});
