import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import {
  bytesLabel,
  cloudBanners,
  compactCount,
  keptLine,
  linkEnding,
  linkedLine,
  looksLikeKey,
  maskKey,
  memberLine,
  monthBefore,
  pasteProblem,
  percentUsed,
  planLabel,
  resetsOn,
  serviceLine,
  statusWord,
  stopRows,
  switchLocked,
  usageFigure,
  versionLines,
  wantsStorageKey,
} from "../format";
import { linkDonePage } from "../hand-off";
import { LINKED, NOT_LINKED, STORAGE_KEY, USES } from "./fixtures";

const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();

describe("numbers and dates", () => {
  it("says sizes, counts and shares the way the boards do", () => {
    expect(bytesLabel(212_000_000_000)).toBe("212 GB");
    expect(bytesLabel(2_300_000_000)).toBe("2.3 GB");
    expect(bytesLabel(0)).toBe("0 bytes");
    expect(compactCount(4_100_000)).toBe("4.1M");
    expect(compactCount(820_400)).toBe("820K");
    expect(percentUsed({ used: 3_100_000, limit: 5_000_000 })).toBe(62);
    expect(percentUsed({ used: 9, limit: 5 })).toBe(100);
    expect(percentUsed({ used: 9, limit: null })).toBeNull();
    expect(resetsOn("2026-11")).toBe("Dec 1");
    expect(resetsOn("2026-12")).toBe("Jan 1");
    expect(monthBefore("2026-12-01T00:00:00.000Z")).toBe("November");
  });
});

describe("the link (W129, W130)", () => {
  it("names the plan, who linked it and the status", () => {
    expect(planLabel({ name: "Team" })).toBe("Team plan");
    expect(planLabel({ name: "Business plan" })).toBe("Business plan");
    expect(linkedLine(LINKED)).toBe("Linked by Alex Morgan on Nov 28 · the Otterflo account pays for what this server uses");
    expect(linkedLine({ ...LINKED, key: { last4: "7Q2m", source: "environment" }, linkedBy: null })).toMatch(/^Linked by this server’s settings/);
    expect(memberLine(LINKED)).toBe("By Alex Morgan on Nov 28 · server admins manage it");
    expect(statusWord(LINKED)).toEqual({ text: "Linked", tone: "success" });
    expect(statusWord({ status: "key_refused" }).tone).toBe("destructive");
    // Nobody can do anything about it, so it doesn't ask for anything.
    expect(statusWord({ status: "unreachable" })).toEqual({ text: "Can’t reach it", tone: "muted" });
  });

  it("gives each service its line, this month's figure and W131's states", () => {
    expect(usageFigure("plugins", LINKED.usage)).toMatchObject({ value: "1,284", unit: "calls" });
    expect(usageFigure("models", LINKED.usage)).toMatchObject({ value: "62%", unit: "of the allowance · 4.1M tokens", percent: 62 });
    expect(usageFigure("github", LINKED.usage)).toMatchObject({ value: "2.3 GB", unit: "git traffic" });
    expect(usageFigure("storage", LINKED.usage)).toMatchObject({ value: "212 GB", unit: "stored" });
    expect(serviceLine("github", LINKED.services.github, { githubLogins: ["acme"] }).text).toBe("Otterflo’s GitHub App, on github.com/acme");
    expect(serviceLine("storage", LINKED.services.storage).text).toBe("Holds this server’s files, encrypted here first");
    expect(serviceLine("storage", { on: false, approved: false, state: "not_approved", message: null }).text).toBe("Not approved for this key yet");
    expect(serviceLine("models", { ...LINKED.services.models, state: "plan_limit" }, { resetsAt: "2026-12-01T00:00:00.000Z" })).toEqual({ text: "Allowance used up until Dec 1", tone: "warning" });
    expect(serviceLine("github", { ...LINKED.services.github, state: "unavailable" })).toEqual({ text: "Unavailable right now · pushes wait", tone: "warning" });
    expect(serviceLine("plugins", { on: false, approved: true, state: "off", message: null }).text).toBe("Off · app accounts can’t be used; IMAP, GitHub and databases work");
  });

  it("locks storage's switch while the server keeps its files there (default 4)", () => {
    expect(switchLocked("storage", LINKED.services.storage)).toBe(true);
    expect(switchLocked("storage", { ...LINKED.services.storage, inUse: false })).toBe(false);
    expect(switchLocked("models", LINKED.services.models)).toBe(false);
  });
});

describe("banners (W131, W135b)", () => {
  it("shows a revoke by the account with when files stop being readable", () => {
    const [banner] = cloudBanners({ ...NOT_LINKED, status: "revoked", statusAt: "2026-11-28T10:00:00.000Z", statusReason: "account" });
    expect(banner).toMatchObject({ id: "revoked", tone: "destructive", everywhere: true, title: "Unlinked from Otterflo Cloud by the account on Nov 28" });
    expect(banner!.line).toBe("App accounts through it are disconnected. Stored files stay readable until Dec 28.");
    expect(banner!.actions).toEqual([{ kind: "link" }]);
  });

  it("shows a refused key, an unreachable cloud and a server too old, and which show everywhere", () => {
    expect(cloudBanners({ ...LINKED, status: "key_refused" })[0]).toMatchObject({ title: "Otterflo Cloud doesn’t accept this server’s key", everywhere: true, actions: [{ kind: "paste" }, { kind: "link" }] });
    const unreachable = cloudBanners({ ...LINKED, status: "unreachable" })[0]!;
    expect(unreachable.title).toMatch(/^Can’t reach Otterflo Cloud since \d{1,2}:\d\d [AP]M$/);
    expect(unreachable.everywhere).toBe(false);
    expect(unreachable.tone).toBe("plain");
    expect(cloudBanners({ ...LINKED, status: "upgrade_required" })[0]).toMatchObject({ id: "upgrade", everywhere: true });
  });

  it("shows plan limits near (this page) and reached (everywhere)", () => {
    const banners = cloudBanners({
      ...LINKED,
      limits: [
        { service: "models", meter: "cost_micros", state: "warning", resetsAt: soon },
        { service: "plugins", meter: "calls", state: "reached", resetsAt: soon },
        { service: "plugins", meter: "calls", state: "reached", resetsAt: "2020-01-01T00:00:00.000Z" },
      ],
    });
    expect(banners).toHaveLength(2);
    expect(banners[0]).toMatchObject({ tone: "plain", title: "80% of this month’s model allowance is used", everywhere: false, actions: [{ kind: "plan", primary: false }] });
    expect(banners[0]!.line).toMatch(/^It resets \w+ \d+\. Workspaces with a model key of their own aren’t affected\.$/);
    expect(banners[1]).toMatchObject({ tone: "destructive", everywhere: true, actions: [{ kind: "plan", primary: true }] });
    expect(banners[1]!.title).toMatch(/^This server’s plan has used its plugin calls for \w+$/);
    expect(banners[1]!.line).toMatch(/^New app calls stop until \w+ \d+\. Results already made stay readable\.$/);
  });

  it("asks for the storage key's backup until someone keeps a copy, and says when the key file is wrong", () => {
    expect(cloudBanners(LINKED, { key: { ...STORAGE_KEY, needsBackup: true } })[0]).toMatchObject({ id: "storage-key-backup", everywhere: true, actions: [{ kind: "backup" }] });
    expect(cloudBanners(LINKED, { key: STORAGE_KEY })).toEqual([]);
    expect(cloudBanners(LINKED, { keyMissing: true })[0]).toMatchObject({ id: "storage-key-wrong", tone: "destructive" });
    expect(wantsStorageKey(LINKED)).toBe(true);
    expect(wantsStorageKey({ ...LINKED, canManage: false })).toBe(false);
    expect(wantsStorageKey(NOT_LINKED)).toBe(false);
  });

  it("shows nothing on hosted Otterflo or with the cloud off", () => {
    expect(cloudBanners({ ...LINKED, mode: "hosted", status: "key_refused" })).toEqual([]);
    expect(cloudBanners(null)).toEqual([]);
  });
});

describe("linking's endings (W127)", () => {
  it("says how a link ended; nothing is kept", () => {
    expect(linkEnding({ status: "failed", reason: "access_denied" })).toMatchObject({ title: "Not linked", action: "Try again" });
    expect(linkEnding({ status: "expired", reason: "expired" })).toMatchObject({ title: "Expired", action: "Link again" });
    expect(linkEnding({ status: "failed", reason: "plan_required" }).line).toBe("Pick a plan at app.otterflo.com first. Nothing was kept.");
    expect(linkEnding({ status: "failed", reason: "server_limit" })).toEqual({
      title: "Not linked",
      line: "This account has as many linked servers as it may. Unlink one on app.otterflo.com first.",
      action: "Try again",
    });
    expect(linkEnding({ status: "pending", reason: "wrong_person" }, "Alex Morgan")).toMatchObject({ title: "Not linked yet", line: "It came back to someone else. Alex Morgan finishes it, signed in here.", action: null });
  });

  it("says what happened in the tab that comes back, when it stays open", () => {
    expect(linkDonePage("?status=linked")).toMatchObject({ kind: "linked", title: "This server is linked" });
    expect(linkDonePage("?status=approved").kind).toBe("approved");
    expect(linkDonePage("?status=not_approved&reason=access_denied")).toMatchObject({ kind: "failed", title: "Not approved" });
    expect(linkDonePage("?status=error&reason=expired")).toMatchObject({ kind: "failed", title: "Not linked" });
    expect(linkDonePage("?status=error&reason=wrong_person").title).toBe("Not linked yet");
  });
});

describe("a pasted key (W128)", () => {
  it("masks a whole key but its kind and last 4", () => {
    expect(looksLikeKey("ofck_live_4hT9xQ2mZr8Lw3Kp7Vb1Nc5Yd6Fg0Js2Ha9R7Q2m")).toBe(true);
    expect(looksLikeKey("ofck_li")).toBe(false);
    expect(maskKey("ofck_live_4hT9xQ2mZr8L7Q2m")).toBe(`ofck_live_${"•".repeat(12)}7Q2m`);
  });

  it("says why a key wasn't kept", () => {
    expect(pasteProblem(new ApiError("api", 400, "invalid", "Otterflo Cloud doesn't accept this key.", { error: { code: "invalid", message: "…", field: "key", reason: "unauthorized" } }))).toEqual({
      text: "Otterflo Cloud didn’t accept this key. Check it, or make a new one.",
      tone: "destructive",
    });
    expect(pasteProblem(new ApiError("api", 403, "server_mismatch", "…"))).toEqual({ text: "Another server already uses this key. Make a new key for this one.", tone: "destructive" });
    expect(pasteProblem(new ApiError("api", 503, "unavailable", "…")).tone).toBe("warning");
    expect(pasteProblem(new ApiError("api", 503, "unavailable", "…")).text).toContain("cloud.otterflo.com");
    expect(pasteProblem(new ApiError("api", 400, "invalid", "Paste the whole key: it starts with ofck_live_ and has no spaces.")).text).toBe("Paste the whole key: it starts with ofck_live_ and has no spaces.");
  });
});

describe("what unlinking stops (W129b)", () => {
  it("counts accounts, routines, workspaces on cloud models and GitHub through the App", () => {
    const rows = stopRows(LINKED, USES);
    expect(rows.map((row) => row.title)).toEqual(["12 app accounts disconnect", "Runs on Otterflo Cloud models stop", "GitHub through Otterflo’s App is forgotten"]);
    expect(rows[0]!.line).toBe("Revoked at Notion, Email (IMAP) and the rest within the hour. 3 routines pause.");
    expect(rows[1]!.line).toBe("At their next model call. 2 workspaces have no model key of their own.");
    const one = stopRows({ ...LINKED, services: { ...LINKED.services, models: { ...LINKED.services.models, on: false }, github: { ...LINKED.services.github, on: false } } }, { ...USES, accounts: 1, providers: ["Notion"], routines: 0 });
    expect(one).toEqual([{ service: "plugins", title: "1 app account disconnects", line: "Revoked at Notion within the hour." }]);
  });
});

describe("the storage key (W135a)", () => {
  it("says what each version opens and who kept a copy", () => {
    expect(versionLines(STORAGE_KEY.versions)).toEqual([
      { version: 2, current: true, made: "Nov 20", opens: "New files, and those written since Nov 20" },
      { version: 1, current: false, made: "Nov 3", opens: "Files written before Nov 20" },
    ]);
    expect(keptLine(STORAGE_KEY)).toBe("Only this server holds it. Alex Morgan confirmed a copy outside the server on Nov 28.");
    expect(keptLine({ ...STORAGE_KEY, kept: null, needsBackup: true })).toBe("Only this server holds it. Nobody has confirmed a copy outside the server yet.");
  });
});
