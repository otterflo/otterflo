import { describe, expect, it } from "vitest";
import { connectCommands, KEY_PLACEHOLDER, keyPreview } from "../connect-commands";
import { dayLabel, expiresLabel, lastSeenLabel, peopleLabel } from "../format";
import { canManageWorkspace, memberControls, roleChangeAsksFirst } from "../permissions";
import { normalizeTeamKey, suggestTeamKey, teamKeyProblem, teamNameProblem } from "../team-form";

// Thursday, November 20, 2026, 15:00 local time.
const now = new Date(2026, 10, 20, 15, 0, 0);
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const ahead = (ms: number) => new Date(now.getTime() + ms).toISOString();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("times on settings pages", () => {
  it("says how long ago someone was last active", () => {
    expect(lastSeenLabel(null, now)).toBe("Never");
    expect(lastSeenLabel(undefined, now)).toBe("Never");
    expect(lastSeenLabel(ago(20_000), now)).toBe("Now");
    expect(lastSeenLabel(ago(5 * MINUTE), now)).toBe("5 min ago");
    expect(lastSeenLabel(ago(2 * HOUR + 10 * MINUTE), now)).toBe("2 h ago");
    expect(lastSeenLabel(new Date(2026, 10, 19, 23, 0).toISOString(), now)).toBe("Yesterday");
    expect(lastSeenLabel(new Date(2026, 10, 16, 9, 0).toISOString(), now)).toBe("Mon");
    expect(lastSeenLabel(new Date(2026, 10, 3, 9, 0).toISOString(), now)).toBe("Nov 3");
    expect(lastSeenLabel(new Date(2025, 10, 3, 9, 0).toISOString(), now)).toBe("Nov 3, 2025");
  });

  it("names the day an invitation went out", () => {
    expect(dayLabel(ago(3 * HOUR), now)).toBe("Today");
    expect(dayLabel(new Date(2026, 10, 19, 8, 0).toISOString(), now)).toBe("Yesterday");
    expect(dayLabel(new Date(2026, 10, 17, 8, 0).toISOString(), now)).toBe("Tue");
  });

  it("says when an invitation expires", () => {
    expect(expiresLabel(ahead(7 * DAY - MINUTE), now)).toBe("Expires in 7 days");
    expect(expiresLabel(ahead(2 * DAY), now)).toBe("Expires in 2 days");
    expect(expiresLabel(ahead(DAY + HOUR), now)).toBe("Expires in 1 day");
    expect(expiresLabel(ahead(5 * HOUR - MINUTE), now)).toBe("Expires in 5 h");
    expect(expiresLabel(ahead(20 * MINUTE), now)).toBe("Expires in 20 min");
    expect(expiresLabel(ahead(10_000), now)).toBe("Expires in 1 min");
    expect(expiresLabel(ago(MINUTE), now)).toBe("Expired");
  });

  it("counts people", () => {
    expect(peopleLabel(0)).toBe("0 people");
    expect(peopleLabel(1)).toBe("1 person");
    expect(peopleLabel(3)).toBe("3 people");
  });
});

describe("who can change a member", () => {
  const owner = { userId: "owner", role: "owner" as const };
  const admin = { userId: "admin", role: "admin" as const };
  const member = { userId: "member", role: "member" as const };
  const otherOwner = { userId: "owner-2", role: "owner" as const };

  it("lets owners and admins run the workspace", () => {
    expect(canManageWorkspace("owner")).toBe(true);
    expect(canManageWorkspace("admin")).toBe(true);
    expect(canManageWorkspace("member")).toBe(false);
  });

  it("lets owners change or remove anyone else, owners included", () => {
    expect(memberControls(owner, member)).toEqual({ roles: ["owner", "admin", "member"], canRemove: true });
    expect(memberControls(owner, otherOwner)).toEqual({ roles: ["owner", "admin", "member"], canRemove: true });
  });

  it("keeps admins away from owners and from making owners", () => {
    expect(memberControls(admin, member)).toEqual({ roles: ["admin", "member"], canRemove: true });
    expect(memberControls(admin, { userId: "admin-2", role: "admin" })).toEqual({ roles: ["admin", "member"], canRemove: true });
    expect(memberControls(admin, owner)).toEqual({ roles: [], canRemove: false });
  });

  it("gives members nothing to change, and nobody their own row", () => {
    expect(memberControls(member, admin)).toEqual({ roles: [], canRemove: false });
    expect(memberControls(owner, owner)).toEqual({ roles: [], canRemove: false });
    expect(memberControls(admin, admin)).toEqual({ roles: [], canRemove: false });
  });
});

describe("connect commands", () => {
  const apiUrl = "http://api.otterflo.localhost:4300/";

  it("show a placeholder until a new key fills them in", () => {
    const [claude, codex] = connectCommands(apiUrl);
    expect(claude?.command).toBe(
      `claude mcp add --transport http otterflo http://api.otterflo.localhost:4300/mcp --header "Authorization: Bearer ${KEY_PLACEHOLDER}"`,
    );
    expect(codex?.command).toBe(
      [
        `export OTTERFLO_API_KEY=${KEY_PLACEHOLDER}`,
        "codex mcp add otterflo --url http://api.otterflo.localhost:4300/mcp --bearer-token-env-var OTTERFLO_API_KEY",
      ].join("\n"),
    );
  });

  it("carry a new key, ready to paste", () => {
    const commands = connectCommands(apiUrl, "ofk_abc123");
    expect(commands.map((item) => item.agent)).toEqual(["claude-code", "codex"]);
    expect(commands.every((item) => item.command.includes("ofk_abc123"))).toBe(true);
    expect(commands.some((item) => item.command.includes(KEY_PLACEHOLDER))).toBe(false);
  });

  it("shorten a key's first characters as the board does", () => {
    expect(keyPreview("ofk_7Hq2ab")).toBe("ofk_7Hq2…");
    expect(keyPreview(null)).toBe(KEY_PLACEHOLDER);
  });
});

describe("the team form", () => {
  it("takes folder-safe names", () => {
    expect(teamNameProblem("Marketing")).toBeNull();
    expect(teamNameProblem("  ")).toBe("Name the team.");
    expect(teamNameProblem("a/b")).toBe("A team name can't contain / or \\.");
    expect(teamNameProblem("a\\b")).toBe("A team name can't contain / or \\.");
    expect(teamNameProblem("..")).not.toBeNull();
    expect(teamNameProblem("x".repeat(65))).toBe("Keep it to 64 characters.");
  });

  it("takes keys of 2 to 5 letters, in any case", () => {
    expect(normalizeTeamKey(" mkt ")).toBe("MKT");
    expect(teamKeyProblem("mkt")).toBeNull();
    expect(teamKeyProblem("DATA")).toBeNull();
    expect(teamKeyProblem("M")).not.toBeNull();
    expect(teamKeyProblem("TOOLONG")).not.toBeNull();
    expect(teamKeyProblem("MK1")).not.toBeNull();
  });

  it("suggests the key the API would give, skipping taken ones", () => {
    expect(suggestTeamKey("Marketing")).toBe("MKT");
    expect(suggestTeamKey("Customer data")).toBe("DATA");
    expect(suggestTeamKey("Customer success")).toBe("CS");
    expect(suggestTeamKey("Design ops")).toBe("DO");
    expect(suggestTeamKey("Café crème")).toBe("CC");
    expect(suggestTeamKey("Research")).toBe("RES");
    expect(suggestTeamKey("Research", ["RES"])).toBe("RESE");
    expect(suggestTeamKey("Marketing", ["mkt"])).toBe("MAR");
    expect(suggestTeamKey("123")).toBe("");
  });
});

describe("role changes", () => {
  it("asks before making someone an owner, since owners can change anyone's role", () => {
    expect(roleChangeAsksFirst("member", "owner")).toBe(true);
    expect(roleChangeAsksFirst("admin", "owner")).toBe(true);
  });

  it("applies every other change at once", () => {
    expect(roleChangeAsksFirst("member", "admin")).toBe(false);
    expect(roleChangeAsksFirst("admin", "member")).toBe(false);
    expect(roleChangeAsksFirst("owner", "admin")).toBe(false);
    expect(roleChangeAsksFirst("owner", "owner")).toBe(false);
  });
});
