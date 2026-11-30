// Shapes from contracts/spend.md, shared by the spend entities, DTOs and services.
// Framework-free with relative imports only, so entity files can use it.

/** What a monthly budget covers: the whole workspace, one team, or one person. */
export const BUDGET_SCOPES = ['workspace', 'team', 'person'] as const;
export type BudgetScope = (typeof BUDGET_SCOPES)[number];

/** The most a monthly budget may be, in cents ($1,000,000). */
export const MAX_BUDGET_CENTS = 100_000_000;

/** What the runner borrows at least, in cents, when a run needs more money. */
export const SLICE_CENTS = 100;

/** The Inbox items a budget sends its owners: at 80% and at 100% of its limit. */
export const NOTICE_LEVELS = [80, 100] as const;
export type NoticeLevel = (typeof NOTICE_LEVELS)[number];
export const NOTICE_KINDS = ['budget_warning', 'budget_spent'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

export const kindOfLevel = (level: NoticeLevel): NoticeKind => (level === 100 ? 'budget_spent' : 'budget_warning');

/** One thing a run is charged to: the workspace, its team, or its person. */
export interface Subject {
  scope: BudgetScope;
  /** The workspace's, the team's or the person's id. */
  id: string;
}

/** A budget as the ledger reads it, with what was spent and held in a month. */
export interface BudgetState {
  budgetId: string;
  scope: BudgetScope;
  subjectId: string;
  /** How messages name it: the workspace's, team's or person's name. */
  name: string;
  limitCents: number;
  spentCents: number;
  heldCents: number;
}

/** A budget that refused a run or a slice, as error details and Inbox items name it. */
export interface BudgetRef {
  id: string;
  scope: BudgetScope;
  name: string;
  teamId: string | null;
  userId: string | null;
}

/** Roles whose single runs owners cap (`runBudgetCaps` in the agent settings). */
export const CAP_ROLES = ['member', 'admin', 'owner'] as const;
export type CapRole = (typeof CAP_ROLES)[number];
export type RunBudgetCaps = Record<CapRole, number>;
/** What owners set: null for a role goes back to its default. */
export type RunBudgetCapsSetting = Partial<Record<CapRole, number | null>>;

/** Admins' default cap for one run: $50. */
export const ADMIN_RUN_CAP_CENTS = 5_000;
