import { describe, expect, it } from "vitest";
import { accountLabel, distinctPlugins, iconStrip, isConnected, STRIP_MAX, stripTitle } from "../panel-groups";

describe("plugins as a line of logos", () => {
  const strip = (ids: string[]) => ids.map((id) => ({ provider: id, providerName: id, group: "more" as const }));

  it("shows at most six, then +N for the rest, one for each app", () => {
    expect(STRIP_MAX).toBe(6);
    expect(iconStrip(strip(["a", "b", "c"]))).toEqual({ shown: strip(["a", "b", "c"]), more: 0 });
    expect(iconStrip(strip(["a", "b", "c", "d", "e", "f"])).more).toBe(0);
    const seven = iconStrip(strip(["a", "b", "c", "d", "e", "f", "g"]));
    expect(seven.shown.map((item) => item.provider)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(seven.more).toBe(1);
    expect(iconStrip(strip(["a", "a", "b"]))).toEqual({ shown: strip(["a", "b"]), more: 0 });
    expect(iconStrip([])).toEqual({ shown: [], more: 0 });
  });

  it("names accounts by their own names, the handle second", () => {
    expect(accountLabel({ name: "Acme HubSpot", handle: "acme" })).toBe("Acme HubSpot · acme");
    expect(accountLabel({ name: "Acme", handle: "acme" })).toBe("Acme");
    expect(accountLabel({ name: "Postgres (prod)" })).toBe("Postgres (prod)");
    // An older server's account has a handle only.
    expect(accountLabel({ handle: "hello@acme.example" })).toBe("hello@acme.example");
    const [hubspot] = distinctPlugins(["Acme HubSpot · acme.example", "Acme leads"].map((account) => ({ provider: "hubspot", providerName: "HubSpot", group: "more" as const, accounts: [account] })));
    expect(stripTitle(hubspot!)).toBe("HubSpot: Acme HubSpot · acme.example, Acme leads");
    expect(stripTitle({ provider: "gmail", providerName: "Gmail", group: "email", mode: "each_person", accounts: [] })).toBe("Gmail: each person's own");
  });

  it("counts an account that has to sign in again as connected, and a disconnected one not", () => {
    expect(["connected", "needs_reconnect", "disconnected", "untested"].map((status) => isConnected({ status }))).toEqual([true, true, false, true]);
  });
});
