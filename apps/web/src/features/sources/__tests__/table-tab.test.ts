import { describe, expect, it } from "vitest";
import { isTableTab, parseTableTab, tableName, tableTabId } from "../table-tab";

describe("table tabs in Files", () => {
  it("name a table of a source, and read back", () => {
    const id = tableTabId("0b9c6c1e-1111-4222-8333-944455556666", "public.contacts");
    expect(id).toBe("table:0b9c6c1e-1111-4222-8333-944455556666:public.contacts");
    expect(parseTableTab(id)).toEqual({ sourceId: "0b9c6c1e-1111-4222-8333-944455556666", tableId: "public.contacts" });
    expect(tableName("public.contacts")).toBe("contacts");
    expect(tableName("events")).toBe("events");
  });

  it("are told apart from file tabs", () => {
    expect(isTableTab("0b9c6c1e-1111-4222-8333-944455556666")).toBe(false);
    expect(isTableTab(null)).toBe(false);
    expect(isTableTab("table:")).toBe(false);
    expect(isTableTab("table:src:")).toBe(false);
    expect(isTableTab("table:src:public.contacts")).toBe(true);
  });
});
