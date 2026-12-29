import { describe, expect, it } from "vitest";
import { sizeLabel } from "../sheet-size";

describe("the line under a table", () => {
  it("says its size without the header row", () => {
    expect(sizeLabel(19, 5)).toEqual({ rows: "18 rows", columns: "5 columns" });
    expect(sizeLabel(2, 1)).toEqual({ rows: "1 row", columns: "1 column" });
    expect(sizeLabel(0, 1)).toEqual({ rows: "0 rows", columns: "1 column" });
    expect(sizeLabel(50_001, 12).rows).toBe("50,000 rows");
  });
});
