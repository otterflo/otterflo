import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatFileChip } from "../chat-file-chip";

/*
 * A pasted or dropped file on a message, as it renders (server-side, no browser): the chat's own
 * file shows by its name and size, with its icon until a thumbnail loads.
 */

const html = (element: ReactElement) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, element));

describe("chat files on a message", () => {
  it("shows a chat file by its name and size", () => {
    const out = html(createElement(ChatFileChip, { chatId: "c1", nodeId: "n1", file: { name: "Pasted image.png", size: 2_400, mediaType: "image/png" } }));
    expect(out).toContain("Pasted image.png");
    expect(out).toContain('data-chat-file="n1"');
    expect(out).toContain("Pasted image.png · 2 KB");
  });

  it("names a file of unknown size alone", () => {
    const out = html(createElement(ChatFileChip, { chatId: "c1", nodeId: "n2", file: { name: "notes.pdf", size: null, mediaType: null } }));
    expect(out).toContain('title="notes.pdf"');
  });
});
