import { describe, expect, it } from "vitest";
import { DEFAULT_KIT_PATH, isBrandKitFolder, kitFilePath, kitLogos, kitPathOf, nearestKitPath } from "../kit-folder";

describe("brand kit folders", () => {
  it("knows the workspace's kit and any folder with tokens.json", () => {
    expect(isBrandKitFolder("/General/Company/brand", [])).toBe(true);
    expect(isBrandKitFolder("/general/company/Brand/", ["logo.png"])).toBe(true);
    expect(isBrandKitFolder("/Marketing/Sub-brand", ["Tokens.JSON"])).toBe(true);
    expect(isBrandKitFolder("/Marketing/Sub-brand", ["colors.md"])).toBe(false);
  });

  it("reads the kit a design uses", () => {
    expect(kitPathOf(null)).toBe(DEFAULT_KIT_PATH);
    expect(kitPathOf({ brandKit: null })).toBe(DEFAULT_KIT_PATH);
    expect(kitPathOf({ brandKit: " " })).toBe(DEFAULT_KIT_PATH);
    expect(kitPathOf({ brandKit: "/Marketing/Sub-brand" })).toBe("/Marketing/Sub-brand");
  });

  it("lists logos from tokens.json, else from the folder", () => {
    expect(kitLogos(["logos/mark.svg"], ["logo.png"])).toEqual(["logos/mark.svg"]);
    expect(kitLogos([], ["logo.png", "colors.md", "photo.png", "logos/mark.svg", "logos/old/x.png"])).toEqual(["logo.png", "logos/mark.svg"]);
  });

  it("joins kit paths and refuses to leave the kit", () => {
    expect(kitFilePath("/General/Company/brand/", "logos/mark.svg")).toBe("/General/Company/brand/logos/mark.svg");
    expect(kitFilePath("/General/Company/brand", "../secret.md")).toBeNull();
    expect(kitFilePath("/General/Company/brand", "")).toBeNull();
  });
});

describe("nearestKitPath", () => {
  const kits = new Set(["/Fernway/brand", "/Coppervale/Projects/Website refresh/brand"]);
  const hasTokens = (path: string) => kits.has(path);

  it("takes a project's own kit, else its teamspace's, else the workspace's", () => {
    expect(nearestKitPath("/Coppervale/Projects/Website refresh", hasTokens)).toBe("/Coppervale/Projects/Website refresh/brand");
    expect(nearestKitPath("/Fernway/Projects/Spring launch", hasTokens)).toBe("/Fernway/brand");
    expect(nearestKitPath("/Studio/docs", hasTokens)).toBe("/General/Company/brand");
  });
});
