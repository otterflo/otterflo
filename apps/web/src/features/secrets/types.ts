/**
 * Secrets as the product API serves them (contracts/secrets.md, "The secret"). There is no value
 * field: values are write-only. Times are ISO 8601 strings.
 */

export interface PersonRef {
  userId: string;
  name: string;
}

/** The runs that may use a secret, in the order W117b lists them. */
export const SECRET_USES = ["tasks_that_change_it", "fixing_failed_checks", "routines", "chats"] as const;
export type SecretUse = (typeof SECRET_USES)[number];

export type ScopeKind = "workspace" | "folder" | "repo";

/**
 * Where a secret works. `path` is the workspace path (`/Development/web`), or null for the whole
 * workspace and for a repo that was unmounted (it then reaches no run).
 */
export type SecretScope =
  | { kind: "workspace"; path: null }
  | { kind: "folder"; path: string; teamId: string }
  | { kind: "repo"; path: string | null; teamId: string; mountId: string; repo: string };

export interface Secret {
  id: string;
  workspaceId: string;
  /** The environment variable, such as `STRIPE_SECRET_KEY`. */
  name: string;
  scope: SecretScope;
  uses: SecretUse[];
  /** The routines that may use it, or null for every routine (or when `routines` isn't in `uses`). */
  routines: Array<{ id: string; name: string }> | null;
  createdBy: PersonRef | null;
  /** Whoever last saved its value. */
  updatedBy: PersonRef | null;
  createdAt: string;
  /** When its value was last saved. */
  updatedAt: string;
  /** When a run last got it; null is "Not yet". */
  lastUsedAt: string | null;
}

/** A scope as a body sends it. */
export type ScopeInput = { kind: "workspace" } | { kind: "folder"; path: string } | { kind: "repo"; mountId: string };

export interface CreateSecretInput {
  name: string;
  value: string;
  scope: ScopeInput;
  uses: SecretUse[];
  /** Left out or null: every routine. */
  routineIds?: string[] | null;
}

export type UpdateSecretInput = Partial<{
  name: string;
  value: string;
  scope: ScopeInput;
  uses: SecretUse[];
  routineIds: string[] | null;
}>;

/** A repo mounted in Files (contracts/github.md, "Repo mounts"): the fields the scope picker reads. */
export interface RepoMount {
  id: string;
  teamId: string;
  /** `/Development/web`. */
  path: string;
  /** The last name of the path, `web`. */
  name: string;
  /** `acme/web`, as GitHub spells it. */
  repo: string;
  status?: "connected" | "disconnected";
}
