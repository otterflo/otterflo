import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReadyCard } from "../invite-page";
import type { InvitePreview } from "../invite";

function buttonTag(html: string, label: string): string {
  const tags = html.split("<button").slice(1).map((part) => `<button${part}`);
  const match = tags.find((tag) => tag.slice(0, tag.indexOf("</button>")).includes(label));
  if (!match) throw new Error(`no button "${label}" in ${html}`);
  return match.slice(0, match.indexOf(">") + 1);
}

describe("ReadyCard", () => {
  it("gives Decline the ⌘⌫ chip and Accept the ⌘↵ one", () => {
    const preview: InvitePreview = {
      id: "inv_1",
      status: "pending",
      expiresAt: null,
      role: "member",
      workspace: { id: "ws_1", name: "Northwind" },
      invitedBy: { name: "Priya Shah" },
    };
    const html = renderToStaticMarkup(
      createElement(ReadyCard, { preview, accepting: false, declining: false, onAccept: () => {}, onDecline: () => {} }),
    );
    expect(buttonTag(html, "Decline")).toMatch(/aria-keyshortcuts="[^"]*Backspace"/);
    expect(buttonTag(html, "Accept and join")).toMatch(/aria-keyshortcuts="[^"]*Enter"/);
  });
});
