import { describe, expect, it } from "vitest";
import type { MessageAbout } from "@/lib/api/types";
import { aboutInput, type BoxAbout, canBeAbout } from "../box-about";
import { clearsAbout } from "../keys";

/*
 * What goes out for the thing a message is about (../box-about.ts), to a server that knows the field
 * and to one that doesn't.
 */

const NEW = ["about", "answer"];
const file: BoxAbout = { kind: "node", id: "node-1", label: "launch-plan", icon: "x", placeholder: "Ask for a change" };

describe("what a message is about", () => {
  it("goes out as its kind, id and parts, and nothing of how the box shows it", () => {
    expect(aboutInput(file, NEW)).toEqual({ about: { kind: "node", id: "node-1" } });
    const line = { kind: "line", label: "The last line", id: "l-14", in: { label: "February" }, place: "line 14", text: "Exports people can schedule", version: 12 };
    const pointed: BoxAbout = { ...file, label: "The last line", parts: [line] };
    expect(aboutInput(pointed, NEW)).toEqual({ about: { kind: "node", id: "node-1", parts: [line] } });
    expect(aboutInput({ kind: "task", id: "MKT-12" }, NEW)).toEqual({ about: { kind: "task", id: "MKT-12" } });
    expect(aboutInput(null, NEW)).toEqual({});
  });

  it("is the file itself, attached, on an older server, and nothing for what isn't a file", () => {
    for (const older of [undefined, null, [], ["answer"]]) {
      expect(aboutInput({ ...file, parts: [{ kind: "layer", label: "Title" }] }, older)).toEqual({ attach: "node-1" });
      expect(aboutInput({ kind: "routine", id: "r-1" }, older)).toEqual({});
      // Nor does the box show what it can't say.
      expect([canBeAbout(file, older), canBeAbout({ kind: "routine", id: "r-1" }, older)]).toEqual([true, false]);
    }
    expect([canBeAbout(file, NEW), canBeAbout({ kind: "routine", id: "r-1" }, NEW)]).toEqual([true, true]);
  });

  it("fits what the API takes: ten parts, their words on one line and cut, never through a character", () => {
    const part = (label: string) => ({ kind: "layer", label });
    const many: MessageAbout = { kind: "node", id: "node-1", parts: Array.from({ length: 12 }, (_, index) => part(`Layer ${index}`)) };
    expect(aboutInput(many, NEW).about?.parts).toHaveLength(10);
    const long = aboutInput({ kind: "node", id: "node-1", parts: [{ ...part(`${"a".repeat(199)}🦦 more`), text: "b".repeat(3_000), place: " \n ", in: {} }, part("  \n "), part("Two\nlines")] }, NEW).about!.parts!;
    expect(long).toEqual([{ kind: "layer", label: "a".repeat(199), text: "b".repeat(2_000) }, { kind: "layer", label: "Two lines" }]);
  });

  it("leaves out what the API would refuse the whole message for: a path as an id, half a version, a kind that is no word", () => {
    const line = { kind: "line", label: "limit(req, res)", place: "line 3" };
    expect(
      aboutInput(
        {
          kind: "pull",
          id: "mount-1/214",
          parts: [
            { ...line, id: "src/rate limit.ts", in: { id: "src/rate limit.ts", label: "src/rate limit.ts" }, version: 1.5, fromVersion: 0 },
            { ...line, id: "l".repeat(101), in: { id: "file-3" }, version: 12, fromVersion: 11 },
            { ...line, kind: "A line" },
          ],
        },
        NEW,
      ),
    ).toEqual({
      about: {
        kind: "pull",
        id: "mount-1/214",
        parts: [
          { ...line, in: { label: "src/rate limit.ts" } },
          { ...line, in: { id: "file-3" }, version: 12, fromVersion: 11 },
        ],
      },
    });
  });
});

describe("Esc in the message box", () => {
  const esc = (change: Partial<KeyboardEvent> = {}) => ({ key: "Escape", code: "Escape", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...change });

  it("takes away what the message is about while nothing is written, and leaves words alone", () => {
    expect(clearsAbout(esc(), { about: true, empty: true })).toBe(true);
    expect(clearsAbout(esc(), { about: true, empty: false })).toBe(false);
    expect(clearsAbout(esc(), { about: false, empty: true })).toBe(false);
  });

  it("isn't one held down, one an input method takes, or one with another key", () => {
    for (const change of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }, { metaKey: true }, { shiftKey: true }, { key: "Enter" }]) {
      expect(clearsAbout(esc(change), { about: true, empty: true })).toBe(false);
    }
  });
});
