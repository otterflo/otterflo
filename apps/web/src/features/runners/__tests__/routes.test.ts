import { describe, expect, it } from "vitest";
import { runnersAt, runnersPlaceOf } from "../routes";

describe("Runners' two places", () => {
  it("tells the Plugins activity's copies from Settings › Runners", () => {
    expect(runnersPlaceOf("/plugins/runners")).toBe("plugins");
    expect(runnersPlaceOf("/plugins/runners/new")).toBe("plugins");
    expect(runnersPlaceOf("/plugins/runners/alexs-mac-r1")).toBe("plugins");
    expect(runnersPlaceOf("/settings/runners")).toBe("settings");
    expect(runnersPlaceOf("/settings/runners/alexs-mac-r1")).toBe("settings");
    expect(runnersPlaceOf("/plugins/runnersx")).toBe("settings");
  });

  it("links within the place a page is in", () => {
    expect(runnersAt("plugins").list()).toEqual({ to: "/w/$workspace/plugins/runners" });
    expect(runnersAt("settings").add()).toEqual({ to: "/w/$workspace/settings/runners/new" });
    expect(runnersAt("plugins").runner({ id: "r1", name: "Alex's Mac" }).to).toBe("/w/$workspace/plugins/runners/$runner");
  });
});
