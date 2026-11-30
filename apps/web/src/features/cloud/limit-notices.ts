import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { InboxRow } from "@/features/inbox/rows";
import type { CloudServiceName } from "./types";

/*
 * The Inbox's `cloud_limit` items (contracts/cloud-services.md, "The Inbox at a plan limit"): this
 * server reached a plan limit of Otterflo Cloud's. For the workspace's owners and admins and for
 * server admins, while the limit holds; each marks their own done. What stopped, what keeps
 * working, and who can change the plan. Plain functions; ./inbox-rows.tsx draws them.
 */

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export interface CloudLimitNotice {
  id: string;
  service: CloudServiceName;
  meter: string;
  resetsAt: string;
  createdAt: string;
  /** The person is a server admin: they can change the plan. */
  canManage: boolean;
  /** The account's Billing page on app.otterflo.com, for server admins. */
  manageUrl: string | null;
  linkedBy: { name: string } | null;
  doneAt: string | null;
}

type Data = Record<string, unknown>;
const obj = (value: unknown): Data | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : null);
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const SERVICES: readonly CloudServiceName[] = ["plugins", "models", "github", "storage"];

/** The API's items, leaving out any it can't read. */
export function parseCloudLimitNotices(value: unknown): CloudLimitNotice[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): CloudLimitNotice[] => {
    const data = obj(entry);
    const id = str(data?.id);
    const service = data?.service as CloudServiceName;
    if (!data || !id || !SERVICES.includes(service)) return [];
    const linkedBy = obj(data.linkedBy);
    return [
      {
        id,
        service,
        meter: str(data.meter) ?? "",
        resetsAt: str(data.resetsAt) ?? "",
        createdAt: str(data.createdAt) ?? "",
        canManage: data.canManage === true,
        manageUrl: str(data.manageUrl),
        linkedBy: linkedBy && str(linkedBy.name) ? { name: str(linkedBy.name)! } : null,
        doneAt: str(data.doneAt),
      },
    ];
  });
}

export interface CloudLimitRow extends InboxRow {
  notice: CloudLimitNotice;
  /** Hosted Otterflo: the plan is the workspace's own, on Settings › Billing. */
  hosted?: boolean;
}

/** Open items need the person; done ones are handled, at the time they were marked done. */
export function cloudLimitRows(notices: readonly CloudLimitNotice[]): { needsYou: CloudLimitRow[]; handled: CloudLimitRow[] } {
  const needsYou: CloudLimitRow[] = [];
  const handled: CloudLimitRow[] = [];
  for (const notice of notices) {
    const key = `cloud_limit:${notice.id}`;
    if (notice.doneAt) handled.push({ key, at: notice.doneAt, notice });
    else needsYou.push({ key, at: notice.createdAt, notice });
  }
  return { needsYou, handled };
}

/** "December 1", in UTC: the plan's periods are calendar months in UTC. */
export function resetDay(resetsAt: string): string {
  const at = new Date(resetsAt);
  return Number.isNaN(at.getTime()) ? "the plan's next period" : at.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
}

/** The month the limit belongs to: the one before it resets. "November". */
function monthOf(resetsAt: string): string | null {
  const at = new Date(resetsAt);
  if (Number.isNaN(at.getTime())) return null;
  return new Date(at.getTime() - 1).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
}

/** The row's title: "Plugin calls are used up for November", "Otterflo Cloud storage is full". */
export function cloudLimitTitle(notice: Pick<CloudLimitNotice, "service" | "resetsAt">): string {
  const month = monthOf(notice.resetsAt);
  const forMonth = month ? ` for ${month}` : "";
  switch (notice.service) {
    case "plugins":
      return `Plugin calls are used up${forMonth}`;
    case "models":
      return `Otterflo Cloud’s model allowance is used up${forMonth}`;
    case "github":
      return `GitHub calls through Otterflo Cloud are used up${forMonth}`;
    case "storage":
      return "Otterflo Cloud storage is full";
  }
}

/** The crumb after "Otterflo Cloud": "Plan limit · resets December 1". Storage stays full until the plan changes. */
export function cloudLimitCrumb(notice: Pick<CloudLimitNotice, "service" | "resetsAt">): string {
  return notice.service === "storage" ? "Plan limit · until the plan changes or files are deleted" : `Plan limit · resets ${resetDay(notice.resetsAt)}`;
}

/** What stopped and what keeps working, in two lines. */
export function cloudLimitEffects(notice: Pick<CloudLimitNotice, "service" | "resetsAt">): { stops: string; works: string } {
  const until = `until ${resetDay(notice.resetsAt)}`;
  switch (notice.service) {
    case "plugins":
      return { stops: `Agents can’t use Gmail, Slack and the other app accounts ${until}`, works: "IMAP mailboxes, GitHub and databases keep working" };
    case "models":
      return { stops: `Runs on Otterflo Cloud’s models don’t start ${until}`, works: "Workspaces with a model provider of their own keep running" };
    case "github":
      return { stops: `Repo reads and pull requests through Otterflo’s GitHub App stop ${until}`, works: "Pushes and fetches, and the repos already on runners, keep working" };
    case "storage":
      return { stops: "New files and changes can’t be saved to Otterflo Cloud storage", works: "Opening, downloading and deleting files keep working" };
  }
}

/**
 * Who can change the plan: the person, or a server admin (with who linked the server, to ask). On
 * hosted Otterflo the plan is the workspace's, and its owners change it in Settings › Billing.
 */
export function cloudLimitWho(notice: Pick<CloudLimitNotice, "canManage" | "linkedBy">, options: { hosted?: boolean } = {}): string {
  if (options.hosted) return "The workspace’s owners can change its plan in Settings › Billing.";
  if (notice.canManage) return "You can change this server’s plan on app.otterflo.com.";
  return notice.linkedBy
    ? `A server admin can change the plan on app.otterflo.com. ${notice.linkedBy.name} linked this server.`
    : "A server admin can change the plan on app.otterflo.com.";
}

export const cloudLimitsApi = {
  list: async (workspaceId: string, query: { status: "open" | "handled" | "all"; since?: string | null }): Promise<CloudLimitNotice[]> => {
    const params = new URLSearchParams({ status: query.status });
    if (query.since) params.set("since", query.since);
    return parseCloudLimitNotices(await api.request<unknown>("GET", `${ws(workspaceId)}/inbox/cloud-limits?${params}`));
  },
  markDone: (workspaceId: string, noticeIds: string[]) => api.request<unknown>("POST", `${ws(workspaceId)}/inbox/cloud-limits/done`, { noticeIds }),
};

export const cloudLimitsKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "inbox", "cloud-limits"] as const,
  list: (workspaceId: string, status: "open" | "handled" | "all", since: string | null) => [...cloudLimitsKeys.all(workspaceId), status, since ?? "all"] as const,
};

export function cloudLimitsQuery(workspaceId: string, status: "open" | "handled" | "all", since: string | null = null) {
  return queryOptions({
    queryKey: cloudLimitsKeys.list(workspaceId, status, since),
    queryFn: () => cloudLimitsApi.list(workspaceId, { status, since }),
  });
}
