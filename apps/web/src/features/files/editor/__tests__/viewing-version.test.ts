import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StorageClient } from "@/lib/storage/client";
import type { TreeNode } from "@/lib/tree/tree-state";
import { ViewingVersion } from "../viewing-version";

/** The opening tag of the button whose text includes `label`. */
function buttonTag(html: string, label: string): string {
  const tags = html.split("<button").slice(1).map((part) => `<button${part}`);
  const match = tags.find((tag) => tag.slice(0, tag.indexOf("</button>")).includes(label));
  if (!match) throw new Error(`no button "${label}" in ${html}`);
  return match.slice(0, match.indexOf(">") + 1);
}

describe("ViewingVersion", () => {
  it("shows the ⌘⌫ chip on Rewind to this, the bar's destructive action", () => {
    const node = { id: "f1", name: "plan.md", kind: "file", version: 3 } as TreeNode;
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(ViewingVersion, {
          node,
          storage: {} as StorageClient,
          workspaceId: "ws_1",
          version: 2,
          onBack: () => {},
          onRewind: async () => {},
        }),
      ),
    );
    expect(buttonTag(html, "Rewind to this")).toMatch(/aria-keyshortcuts="[^"]*Backspace"/);
    expect(buttonTag(html, "Back to latest")).not.toContain("aria-keyshortcuts");
  });
});
