import { describe, expect, it } from "vitest";
import { colorLabel, fontLabel, isDarkColor, isLightColor, radiusLabel, sampleRadius, sizesLabel, weightName } from "../labels";

describe("kit labels", () => {
  it("names font weights", () => {
    expect(weightName(600)).toBe("SemiBold");
    expect(weightName(undefined)).toBe("Regular");
    expect(weightName(650)).toBe("Bold");
    expect(weightName(40)).toBe("Thin");
  });

  it("labels fonts like the kit view", () => {
    expect(fontLabel({ id: "display", name: "Display", family: "Fraunces", weight: 600 })).toBe("Display · Fraunces SemiBold");
    expect(fontLabel({ id: "body", name: "Body", family: "DM Sans", weight: 400 })).toBe("Body · DM Sans");
    expect(sizesLabel({ id: "body", name: "Body", family: "DM Sans", sizes: [24, 18, 14] })).toBe("24 · 18 · 14");
    expect(sizesLabel({ id: "body", name: "Body", family: "DM Sans" })).toBe("");
  });

  it("labels colors with their role", () => {
    expect(colorLabel({ id: "indigo-600", name: "Indigo 600", value: "#4338ca", role: "primary" })).toBe("#4338CA · primary");
    expect(colorLabel({ id: "x", name: "X", value: "oklch(0.7 0.1 200)" })).toBe("oklch(0.7 0.1 200)");
    expect(isLightColor("#EEF0FF")).toBe(true);
    expect(isLightColor("#4338CA")).toBe(false);
    expect(isDarkColor("#14142B")).toBe(true);
    expect(isDarkColor("#4338CA")).toBe(false);
  });

  it("labels radii, a pill as full", () => {
    expect(radiusLabel({ id: "small", name: "Small", value: 8 })).toBe("Small · 8");
    expect(radiusLabel({ id: "pill", name: "Pill", value: 9999 })).toBe("Pill · full");
    expect(sampleRadius(24)).toBe(10);
    expect(sampleRadius(9999)).toBe(99);
  });
});
