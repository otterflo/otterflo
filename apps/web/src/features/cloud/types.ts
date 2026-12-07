// The server's link to Otterflo Cloud in the web app (contracts/cloud-services.md, "Product API
// routes"): CloudLink, a link request, the storage key, and what unlinking stops.

export type CloudServiceName = "plugins" | "models" | "github" | "storage";

/** The four services, in the order every screen lists them. */
export const CLOUD_SERVICES: readonly CloudServiceName[] = ["plugins", "models", "github", "storage"];

export type CloudMode = "hosted" | "self_hosted" | "off";

export type CloudStatus = "none" | "linked" | "key_refused" | "revoked" | "unreachable" | "upgrade_required";

export type ServiceState = "ok" | "off" | "not_approved" | "plan_limit" | "unavailable";

export interface CloudServiceView {
  on: boolean;
  approved: boolean;
  state: ServiceState;
  message: string | null;
  /** Storage only: the server keeps its files in Otterflo Cloud storage now. */
  inUse?: boolean;
}

export interface CloudLimit {
  service: string;
  meter: string;
  state: "warning" | "reached";
  resetsAt: string;
}

export interface CloudUsage {
  month: string;
  plugins: { calls: number };
  models: { inputTokens: number; outputTokens: number; allowance: { used: number; limit: number | null } };
  github: { gitBytes: number };
  storage: { bytes: number };
}

/** `GET /v1/server/cloud`. In `hosted` and `off` mode every field but `mode`, `status`, `services` and `limits` is null. */
export interface CloudLink {
  mode: CloudMode;
  status: CloudStatus;
  /** When `status` last changed ("Unlinked … on Nov 28", "since 10:42"), and why (`account`: revoked on app.otterflo.com). */
  statusAt: string | null;
  statusReason: string | null;
  /** The last answer from the cloud. */
  checkedAt: string | null;
  /** The caller is a server admin. */
  canManage: boolean;
  server: { id: string; name: string; host: string } | null;
  account: { name: string; plan: { name: string } | null } | null;
  linkedBy: { userId: string; name: string } | null;
  linkedAt: string | null;
  /** Server admins only. */
  key: { last4: string; source: "link" | "pasted" | "environment" } | null;
  services: Record<CloudServiceName, CloudServiceView>;
  limits: CloudLimit[];
  /** This calendar month, server admins only. */
  usage: CloudUsage | null;
  links: { manage: string; billing: string } | null;
}

export type LinkRequestStatus = "pending" | "linked" | "failed" | "expired" | "canceled";

/** `POST /v1/server/cloud/link` answers `{ id, url, expiresAt }`; `GET …/link/:id` this. */
export interface LinkRequest {
  id: string;
  status: LinkRequestStatus;
  /** `access_denied`, `expired`, `plan_required`, `server_limit`, `wrong_person`, `invalid_grant`, `unreachable`, `not_found`, `internal`. */
  reason: string | null;
}

export interface StartedLink {
  id: string;
  url: string;
  expiresAt: string;
}

/** `GET /v1/server/storage-key` (W135a, W135b). Never key material. */
export interface StorageKey {
  encryption: "on" | "off";
  /** Newest first. */
  versions: Array<{ version: number; madeAt: string; current: boolean }>;
  kept: { by: { userId: string | null; name: string }; at: string; version: number | null } | null;
  lastExport: { by: { userId: string | null; name: string }; at: string } | null;
  /** Encryption is on and nobody said they kept the current version. */
  needsBackup: boolean;
}

/** `GET /v1/server/cloud/uses` (W129, W129b): what this server uses Otterflo Cloud for now. Server admins. */
export interface CloudUses {
  /** App accounts connected through Otterflo Cloud, in every workspace. */
  accounts: number;
  /** Up to three of their providers' names, most accounts first ("Notion", "Email (IMAP)"). */
  providers: string[];
  /** Active routines whose runs used one of those accounts in the last 30 days: they pause. */
  routines: number;
  /** Workspaces with no model provider of their own: with `models` on, they run on Otterflo Cloud models. */
  workspacesOnCloudModels: number;
  /** GitHub through Otterflo's App: how many workspaces, and up to three GitHub accounts ("acme"). */
  github: { workspaces: number; logins: string[] };
  storage: { inUse: boolean };
}
