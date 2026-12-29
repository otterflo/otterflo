import { createElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { blankPage } from "@/features/chats/beside/__tests__/blank-page";
import type { PaletteSearchView } from "../commands";

// The dialog and its parts stand elsewhere on the page and measure themselves; here each is only what is in it.
vi.mock("@otterflo/ui/components/command", async (original) => {
  const part = ({ text, children }: { text?: string; children?: ReactNode }) => createElement("div", null, text ?? children);
  return Object.fromEntries(Object.keys(await original<object>()).map((name) => [name, part]));
});

const { CommandPalette } = await import("../command-palette");
const { paletteOpening } = await import("../command-palette-state");

it("has its rows when the preview beside them fails", async () => {
  const page = blankPage();
  // React says each caught error in the console.
  vi.spyOn(console, "error").mockReturnValue(undefined);
  const Broken = () => {
    throw new TypeError("Failed to fetch dynamically imported module");
  };
  const view: PaletteSearchView = { filters: null, answer: null, leading: [], groups: [], pending: false, empty: null, note: null, foot: null, previewing: true, large: true, preview: () => createElement(Broken), escape: () => false, ran: () => undefined };
  const files = { id: "files", order: 10, useGroups: () => [{ heading: "Files", entries: [{ id: "1", label: "Launch plan", run: () => undefined }] }] };
  await page.draw(createElement(CommandPalette, { sources: [files], search: { usePaletteSearch: () => view }, open: true, opening: paletteOpening(), onOpenChange: () => undefined }));
  expect(page.body.querySelector("[aria-label=Preview]")!.textContent).toBe("Can't load the preview. Try again");
  expect(page.body.textContent).toContain("Launch plan");
  vi.restoreAllMocks();
  page.leave();
});
