import { describe, expect, it } from "vitest";
import { validateFilesSearch } from "@/features/files/workbench";
import { repoTabOf, repoTabParam, repoTabs, tabSearch } from "../repo-tabs";

describe("the parts of a repository's page", () => {
  it("are Code, Pull requests and Branches; Issues takes its place between them once it ships", () => {
    expect(repoTabs()).toEqual(["code", "pulls", "branches"]);
    expect(repoTabs(true)).toEqual(["code", "pulls", "issues", "branches"]);
  });

  it("reads the tab from the address: Code for nothing or anything else, Issues too until it ships", () => {
    expect(repoTabOf(undefined)).toBe("code");
    expect(repoTabOf("pulls")).toBe("pulls");
    expect(repoTabOf("branches")).toBe("branches");
    expect(repoTabOf("issues")).toBe("code");
    expect(repoTabOf("issues", true)).toBe("issues");
    expect(repoTabOf("settings")).toBe("code");
    expect(repoTabOf(["pulls"])).toBe("code");
  });

  it("writes Code as the folder's address alone, the others as ?tab=", () => {
    expect(tabSearch("code")).toBeUndefined();
    expect(tabSearch("pulls")).toBe("pulls");
    expect(repoTabParam("code")).toBeUndefined();
    expect(repoTabParam("issues")).toBe("issues");
    expect(repoTabParam("nope")).toBeUndefined();
  });

  it("is kept by the files routes' search, and only a known tab", () => {
    expect(validateFilesSearch({ tab: "pulls" }).tab).toBe("pulls");
    // The chat beside it is the shell's part of the address (chats/beside/__tests__/route.test.ts).
    expect(validateFilesSearch({ tab: "branches" }).tab).toBe("branches");
    expect(validateFilesSearch({ tab: "<script>" }).tab).toBeUndefined();
    expect(validateFilesSearch({}).tab).toBeUndefined();
  });
});
