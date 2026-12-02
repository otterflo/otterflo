import type { CloudLink, CloudUses, StorageKey } from "../types";

const ok = { on: true, approved: true, state: "ok" as const, message: null };

/** W129's link: Acme on the Team plan, every service on, storage in use, the board's usage. */
export const LINKED: CloudLink = {
  mode: "self_hosted",
  status: "linked",
  statusAt: "2026-11-28T10:00:00.000Z",
  statusReason: null,
  checkedAt: "2026-11-28T10:40:00.000Z",
  canManage: true,
  server: { id: "srv-1", name: "Acme", host: "otterflo.acme.example" },
  account: { name: "Acme", plan: { name: "Team" } },
  linkedBy: { userId: "user-alex", name: "Alex Morgan" },
  linkedAt: "2026-11-28T10:00:00.000Z",
  key: { last4: "7Q2m", source: "link" },
  services: { plugins: ok, models: ok, github: ok, storage: { ...ok, inUse: true } },
  limits: [],
  usage: {
    month: "2026-11",
    plugins: { calls: 1284 },
    models: { inputTokens: 3_100_000, outputTokens: 1_000_000, allowance: { used: 3_100_000, limit: 5_000_000 } },
    github: { gitBytes: 2_300_000_000 },
    storage: { bytes: 212_000_000_000 },
  },
  links: { manage: "https://app.otterflo.com/account/servers/ins_1", billing: "https://app.otterflo.com/account/billing" },
};

const off = { on: false, approved: false, state: "off" as const, message: null };

/** W126: not linked, as a server admin sees it. */
export const NOT_LINKED: CloudLink = {
  ...LINKED,
  status: "none",
  account: null,
  linkedBy: null,
  linkedAt: null,
  key: null,
  services: { plugins: off, models: off, github: off, storage: { ...off, inUse: false } },
  usage: null,
  links: null,
};

export const USES: CloudUses = { accounts: 12, providers: ["Notion", "Email (IMAP)", "Sample App"], routines: 3, workspacesOnCloudModels: 2, github: { workspaces: 1, logins: ["acme"] }, storage: { inUse: false } };

export const STORAGE_KEY: StorageKey = {
  encryption: "on",
  versions: [
    { version: 2, madeAt: "2026-11-20T09:00:00.000Z", current: true },
    { version: 1, madeAt: "2026-11-03T09:00:00.000Z", current: false },
  ],
  kept: { by: { userId: "user-alex", name: "Alex Morgan" }, at: "2026-11-28T10:00:00.000Z", version: 2 },
  lastExport: null,
  needsBackup: false,
};
