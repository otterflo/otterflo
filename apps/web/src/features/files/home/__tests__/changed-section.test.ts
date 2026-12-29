import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import type { EntryBy } from "@/features/changes/change-entries";
import { Who } from "../changed-section";

const by = (patch: Partial<EntryBy>): EntryBy => ({ kind: "agent", text: "Otterflo, for you", userId: "u-blake", name: "Blake Parker", agent: { id: "otterflo", name: "Otterflo" }, routine: null, ...patch });
const drawn = (who: EntryBy) => renderToStaticMarkup(createElement(Who, { by: who }));

describe("who changed something, on Home", () => {
  it("is the routine's own icon for what a routine did, as in History", () => {
    const icon = renderToStaticMarkup(createElement(ColorIcon, { name: "routines", size: 28 }));
    expect(drawn(by({ kind: "routine", text: "Weekly bug digest", routine: { id: "r-1", name: "Weekly bug digest" } }))).toBe(icon);
    expect(drawn(by({}))).not.toBe(icon);
    expect(drawn(by({ kind: "person", text: "Riley Moore", name: "Riley Moore", agent: null }))).toContain("RM");
  });
});
