import type { Editor } from "@tiptap/core";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { createElement, useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankPage, type BlankPage } from "@/features/chats/beside/__tests__/blank-page";
import { useKeptSpot, type Spot } from "../kept-spot";

/*
 * A page goes live while someone is in it: another editor takes the place of theirs, and its text can
 * come a moment later (contracts/live.md). Whoever was in it stays where they were.
 */

type Handler = (event: { transaction: unknown }) => void;

/** As much of an editor and the box it scrolls in as the place needs. `size` is how long its text is; the box is as tall as that. */
function editorWith(size: number) {
  const handlers = new Set<Handler>();
  let top = 0;
  const editor = {
    isDestroyed: false,
    state: { doc: { content: { size } }, selection: { from: 1, to: 1 } },
    focused: false,
    view: { hasFocus: () => editor.focused },
    commands: {
      focus: () => (editor.focused = true),
      setTextSelection: (at: { from: number; to: number }) => (editor.state.selection = at),
    },
    on: (_: string, handler: Handler) => handlers.add(handler),
    off: (_: string, handler: Handler) => handlers.delete(handler),
  };
  const area = {
    get scrollTop() {
      return top;
    },
    set scrollTop(value: number) {
      top = Math.min(value, editor.state.doc.content.size * 10);
    },
  };
  /** The text changes: by the page itself (its first text, someone else's words) or by the person's own typing. */
  const change = (to: number, by: "page" | "person") => {
    editor.state.doc.content.size = to;
    const transaction = { docChanged: true, getMeta: (key: unknown) => (by === "page" && key === ySyncPluginKey ? {} : undefined) };
    for (const handler of handlers) handler({ transaction });
  };
  const at = (from: number, to: number, scrolled: number) => {
    editor.focused = true;
    editor.state.selection = { from, to };
    area.scrollTop = scrolled;
  };
  return { editor, area, change, at, place: () => ({ cursor: editor.state.selection, top, focused: editor.focused }) };
}
type Fake = ReturnType<typeof editorWith>;

function View({ shows, spot }: { shows: Fake; spot: { current: Spot | null } }) {
  useKeptSpot(shows.editor as unknown as Editor, { current: shows.area as HTMLElement }, spot);
  return null;
}
function Page({ shows, id }: { shows: Fake; id: string }) {
  const spot = useRef<Spot | null>(null);
  return createElement(View, { key: id, shows, spot });
}

let page: BlankPage;
const show = (shows: Fake, id: string) => page.draw(createElement(Page, { shows, id }));

beforeEach(() => {
  page = blankPage();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  page.leave();
  vi.useRealTimers();
});

describe("the place in a page that goes live", () => {
  it("is the same in the editor that comes: how far down, the cursor, and the keyboard", async () => {
    const [versions, live] = [editorWith(500), editorWith(500)];
    await show(versions, "versions");
    versions.at(120, 124, 900);
    await show(live, "live");
    expect(live.place()).toEqual({ cursor: { from: 120, to: 124 }, top: 900, focused: true });
  });

  it("is found once the text is there, when that comes after its editor", async () => {
    const [versions, live] = [editorWith(500), editorWith(2)];
    await show(versions, "versions");
    versions.at(120, 120, 900);
    await show(live, "live");
    expect(live.place()).toMatchObject({ cursor: { from: 1, to: 1 }, focused: true });
    live.change(500, "page");
    expect(live.place()).toMatchObject({ cursor: { from: 120, to: 120 }, top: 900 });

    // Found once: a colleague's next words don't pull anyone back.
    live.at(8, 8, 30);
    live.change(520, "page");
    expect(live.place()).toMatchObject({ cursor: { from: 8, to: 8 }, top: 30 });
  });

  it.each(["writes first", "has waited a moment"])("is let go when the person %s", async (how) => {
    const [versions, live] = [editorWith(500), editorWith(2)];
    await show(versions, "versions");
    versions.at(120, 120, 900);
    await show(live, "live");
    if (how === "writes first") live.change(3, "person");
    else vi.advanceTimersByTime(2_000);
    live.change(500, "page");
    expect(live.place().cursor).toEqual({ from: 1, to: 1 });
  });

  it("takes no cursor for someone who only reads", async () => {
    const [versions, live] = [editorWith(500), editorWith(500)];
    await show(versions, "versions");
    versions.area.scrollTop = 900;
    await show(live, "live");
    expect(live.place()).toEqual({ cursor: { from: 1, to: 1 }, top: 900, focused: false });
  });
});
