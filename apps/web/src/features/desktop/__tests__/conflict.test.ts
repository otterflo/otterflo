import { describe, expect, it } from "vitest";
import { baseName, choiceLabel, headingOf, onlyDifferences, sideBySide, teamFolder } from "../conflict";

const otterflo = "## Do you offer annual billing?\nYes. Annual plans save 15%.\n## Is there a free trial?\nEvery plan starts with 14 days free.\n";
const mac = "## Do you offer annual billing?\nYes. Annual plans save 20%, with a 30-day refund.\n## Is there a free trial?\nEvery plan starts with 14 days free.\nInvoices are due in 30 days.\n";

describe("a conflict side by side (D15)", () => {
  it("marks each side's own lines", () => {
    const sides = sideBySide(otterflo, mac);
    expect(sides.otterflo.filter((line) => line.changed).map((line) => line.text)).toEqual(["Yes. Annual plans save 15%."]);
    expect(sides.mac.filter((line) => line.changed).map((line) => line.text)).toEqual([
      "Yes. Annual plans save 20%, with a 30-day refund.",
      "Invoices are due in 30 days.",
    ]);
    expect(sides.otterflo).toHaveLength(4);
    expect(sides.mac).toHaveLength(5);
  });

  it("shows only the differences, with … between them", () => {
    const only = onlyDifferences(sideBySide(otterflo, mac).mac);
    expect(only.map((line) => line.text)).toEqual(["Yes. Annual plans save 20%, with a 30-day refund.", "…", "Invoices are due in 30 days."]);
    expect(onlyDifferences(sideBySide("same\n", "same\n").mac)).toEqual([]);
  });

  it("names the choices and the file", () => {
    expect(choiceLabel("both")).toBe("Keep both");
    expect(choiceLabel("mac")).toBe("Use this computer’s");
    expect(baseName("/Sales/pricing-faq (Alex's Mac).md")).toBe("pricing-faq (Alex's Mac).md");
    expect(teamFolder("/Sales/pricing-faq.md")).toBe("Sales");
    expect(teamFolder("/top.md")).toBeNull();
    expect(headingOf("## Goals")).toEqual({ level: 2, text: "Goals" });
    expect(headingOf("#hashtag")).toBeNull();
  });
});
