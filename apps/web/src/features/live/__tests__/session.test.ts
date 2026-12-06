import { describe, expect, it } from "vitest";
import { pickTabId } from "../session";

describe("the tab id", () => {
  const fresh = () => "tab-fresh-000001";

  it("comes back after a reload, when the page let go of it", () => {
    expect(pickTabId(JSON.stringify({ id: "tab-before-reload", held: false }), fresh)).toBe("tab-before-reload");
  });

  it("is fresh in a duplicated tab, whose first tab still holds it, and on a first visit", () => {
    expect(pickTabId(JSON.stringify({ id: "tab-held-by-first", held: true }), fresh)).toBe("tab-fresh-000001");
    expect(pickTabId(null, fresh)).toBe("tab-fresh-000001");
    expect(pickTabId("not json", fresh)).toBe("tab-fresh-000001");
    expect(pickTabId(JSON.stringify({ id: "short", held: false }), fresh)).toBe("tab-fresh-000001");
  });
});
