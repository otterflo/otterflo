import { describe, expect, it } from "vitest";
import { linkTarget } from "../urls";

/* Where a link in a run's summary may lead (../urls.ts, `linkTarget`). */

const APP = "https://app.otterflo.test";
const DEV = "http://app.otterflo.localhost:4300";

describe("where a summary's link leads", () => {
  it("opens this app's pages here, at its own origin, http in development too", () => {
    expect(linkTarget(`${APP}/w/acme/files/launch-plan-0b1c4f6e7a2d4c8e9f0a1b2c3d4e5f60?chat=c1#top`, APP)).toEqual({
      kind: "app",
      path: "/w/acme/files/launch-plan-0b1c4f6e7a2d4c8e9f0a1b2c3d4e5f60?chat=c1#top",
    });
    expect(linkTarget(`${DEV}/w/acme/tasks/MKT-1`, DEV)).toEqual({ kind: "app", path: "/w/acme/tasks/MKT-1" });
    expect(linkTarget("/w/acme/tasks/MKT-1", APP)).toEqual({ kind: "app", path: "/w/acme/tasks/MKT-1" });
    expect(linkTarget("  /w  ", APP)).toEqual({ kind: "app", path: "/w" });
  });

  it("reads other paths as workspace paths, decoded, never ones that climb", () => {
    expect(linkTarget("/Marketing/Launch plan.md", APP)).toEqual({ kind: "path", path: "/Marketing/Launch plan.md" });
    expect(linkTarget("/Marketing/Launch%20plan.md", APP)).toEqual({ kind: "path", path: "/Marketing/Launch plan.md" });
    expect(linkTarget("/Marketing/campaigns/", APP)).toEqual({ kind: "path", path: "/Marketing/campaigns" });
    for (const climbing of ["/Marketing/../Finance/q4.md", "/Marketing/%2e%2e/Finance", "/Marketing/x%2F..%2Fy", "/", "//acme.example/x", "/\\acme.example"]) {
      expect(linkTarget(climbing, APP)).toBeNull();
    }
  });

  it("opens https pages elsewhere in a new tab, and lets nothing else lead anywhere", () => {
    expect(linkTarget("https://acme.example/docs?a=1", APP)).toEqual({ kind: "external", href: "https://acme.example/docs?a=1" });
    // Another workspace's address on another origin is another site.
    expect(linkTarget(`${DEV}/w/acme/tasks/MKT-1`, APP)).toBeNull();
    for (const nowhere of [
      "http://acme.example/docs",
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "data:text/html,<b>hi</b>",
      "mailto:sam@acme.example",
      "notes.md",
      "./notes.md",
      "#top",
      "",
      "   ",
      "https://acme.example/\u0000x",
      null,
      undefined,
    ]) {
      expect(linkTarget(nowhere, APP)).toBeNull();
    }
  });
});
