import { describe, expect, it } from "vitest";
import { cloudLimitCrumb, cloudLimitEffects, cloudLimitRows, cloudLimitTitle, cloudLimitWho, parseCloudLimitNotices } from "../limit-notices";

const item = {
  id: "0b9c6c1e-0000-4000-8000-000000000001",
  kind: "cloud_limit",
  service: "plugins",
  meter: "calls",
  resetsAt: "2026-12-01T00:00:00.000Z",
  createdAt: "2026-11-28T10:42:00.000Z",
  canManage: true,
  manageUrl: "https://app.otterflo.com/account/billing",
  linkedBy: { name: "Alex Morgan" },
  doneAt: null,
};

describe("the Inbox at an Otterflo Cloud plan limit", () => {
  it("reads the API's items and leaves out what it can't read", () => {
    const [notice, ...rest] = parseCloudLimitNotices([item, { id: "x", service: "telepathy" }, null]);
    expect(rest).toEqual([]);
    expect(notice).toMatchObject({ service: "plugins", meter: "calls", canManage: true, linkedBy: { name: "Alex Morgan" } });
    expect(parseCloudLimitNotices({ not: "a list" })).toEqual([]);
  });

  it("lists open ones under Needs you and done ones as handled", () => {
    const notices = parseCloudLimitNotices([item, { ...item, id: "0b9c6c1e-0000-4000-8000-000000000002", doneAt: "2026-11-28T11:00:00.000Z" }]);
    const rows = cloudLimitRows(notices);
    expect(rows.needsYou.map((row) => [row.key, row.at])).toEqual([[`cloud_limit:${item.id}`, item.createdAt]]);
    expect(rows.handled.map((row) => row.at)).toEqual(["2026-11-28T11:00:00.000Z"]);
  });

  it("says what stopped, until when, and what keeps working, per service", () => {
    const [plugins] = parseCloudLimitNotices([item]);
    expect(cloudLimitTitle(plugins!)).toBe("Plugin calls are used up for November");
    expect(cloudLimitCrumb(plugins!)).toBe("Plan limit · resets December 1");
    expect(cloudLimitEffects(plugins!)).toEqual({ stops: "Agents can’t use Gmail, Slack and the other app accounts until December 1", works: "IMAP mailboxes, GitHub and databases keep working" });
    const models = { ...plugins!, service: "models" as const };
    expect(cloudLimitTitle(models)).toBe("Otterflo Cloud’s model allowance is used up for November");
    expect(cloudLimitEffects(models).works).toBe("Workspaces with a model provider of their own keep running");
    const storage = { ...plugins!, service: "storage" as const };
    expect(cloudLimitTitle(storage)).toBe("Otterflo Cloud storage is full");
    expect(cloudLimitCrumb(storage)).toBe("Plan limit · until the plan changes or files are deleted");
    expect(cloudLimitTitle({ ...plugins!, service: "github" })).toBe("GitHub calls through Otterflo Cloud are used up for November");
  });

  it("says who can change the plan", () => {
    const [notice] = parseCloudLimitNotices([item]);
    expect(cloudLimitWho(notice!)).toBe("You can change this server’s plan on app.otterflo.com.");
    expect(cloudLimitWho({ canManage: false, linkedBy: { name: "Alex Morgan" } })).toBe("A server admin can change the plan on app.otterflo.com. Alex Morgan linked this server.");
    expect(cloudLimitWho({ canManage: false, linkedBy: null })).toBe("A server admin can change the plan on app.otterflo.com.");
    expect(cloudLimitWho({ canManage: true, linkedBy: null }, { hosted: true })).toBe("The workspace’s owners can change its plan in Settings › Billing.");
  });
});
