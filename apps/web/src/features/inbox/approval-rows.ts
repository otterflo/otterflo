import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { AgentLogoProps } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { goesOut, toolName } from "@/features/chats/approval-text";
import type { BoxAbout } from "@/features/chats/box-about";
import type { Approval } from "@/features/chats/run-types";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { agentNameOf, approvalLine, approvalWord, askerName } from "./item-line";
import { lazyView } from "./lazy-view";
import { defineInboxRows, runPlace, type InboxCrumb, type InboxLine, type InboxRow, type InboxRows, type InboxRowsOptions, type InboxSender, type InboxWhy } from "./rows";
import { areLoaded, failedToLoad, handledLimit, inboxApprovalsQuery, refreshEvery } from "./use-inbox";

/*
 * What agents ask of the person: every card that waits for them, and the ones they answered or that
 * ran out. Only the person an agent works for can answer it, so each list is theirs alone.
 */

export interface ApprovalRow extends InboxRow {
  approval: Approval;
  /** The agents list's entry, for its picture. */
  agent: AgentLogoProps["agent"];
}

export const approvalKeyOf = (approval: Pick<Approval, "id">): string => `approval:${approval.id}`;

const agentIdOf = (approval: Pick<Approval, "run" | "agent">): string | null => approval.run?.agent.id || approval.agent?.id || null;

/** Asked, or once it is over, when it was answered or ended. */
const approvalAt = (approval: Approval): string => (approval.status === "pending" ? approval.createdAt : (approval.decidedAt ?? approval.createdAt));

/** A card as a row. `agents` is the agents list, for the picture. */
export function approvalRow(approval: Approval, agents: ReadonlyArray<NonNullable<AgentLogoProps["agent"]>> | undefined): ApprovalRow {
  const id = agentIdOf(approval);
  return { key: approvalKeyOf(approval), at: approvalAt(approval), approval, agent: agents?.find((agent) => agent.id === id) ?? (id ? { id } : null) };
}

function useApprovalRows(options: InboxRowsOptions): InboxRows<ApprovalRow> {
  const { workspace } = useActiveWorkspace();
  const pending = useQuery({ ...inboxApprovalsQuery(workspace.id, "pending"), refetchInterval: refreshEvery(options, 10_000, 30_000) });
  const answered = useQuery({
    ...inboxApprovalsQuery(workspace.id, "handled", handledLimit(options.handled)),
    enabled: options.handled !== null,
    refetchInterval: refreshEvery(options, 30_000, false),
  });
  // The same list the message box and Settings read: names and pictures.
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false }).data;
  const rowsOf = useMemo(() => (list: readonly Approval[] | undefined) => (list ?? []).map((approval) => approvalRow(approval, agents)), [agents]);
  const needsYou = useMemo(() => rowsOf(pending.data?.filter((approval) => approval.status === "pending")), [rowsOf, pending.data]);
  const handled = useMemo(() => rowsOf(answered.data), [rowsOf, answered.data]);
  return { loaded: areLoaded(pending), handledLoaded: areLoaded(answered), needsYou, handled, failed: failedToLoad("What your agents ask", pending, answered) };
}

/** Where a card came from, then what it is: "Exports email › Question", for a write its account: "Acme support › Email". */
function approvalCrumbs({ approval }: ApprovalRow, line: InboxLine): InboxCrumb[] {
  const what: InboxCrumb = approvalWord(approval);
  if (approval.plugin && !approval.hidden) {
    const { account } = approval.plugin;
    return [{ label: account.name, icon: { provider: account.provider, name: account.providerName }, leads: { target: at.pluginAccount(account) } }, what];
  }
  const { taskId = null, chatId = null, title = null } = approval.run ?? {};
  const place = runPlace(approval.run);
  if (place && (taskId || chatId)) {
    const { label: _label, ...leads } = place;
    return [{ label: (taskId ? [taskId, title].filter(Boolean).join(" ") : title) || "Chat", icon: taskId ? "tasks" : "chats", leads }, what];
  }
  return [{ label: line.from }, what];
}

/** An app account asks by its rules, which its owner and the workspace's admins may change. */
function whyItAsks({ approval }: ApprovalRow, viewer: { admin: boolean; id: string }): InboxWhy | null {
  if (approval.plugin) {
    const { rule, account } = approval.plugin;
    const theirs = viewer.admin || (account.owner?.kind === "person" && account.owner.userId === viewer.id);
    return { words: `Why it asks: ${rule.label}`, rules: theirs ? { label: "Change what agents may do", target: at.pluginAccount(account) } : null };
  }
  return approval.run?.permissionMode === "ask" ? { words: "Why it asks: Ask is on here, so each change asks first" } : null;
}

function approvalSender(row: ApprovalRow): InboxSender | null {
  const id = agentIdOf(row.approval);
  // Claude Code on three computers is one agent to look for.
  return id ? { id, label: row.approval.agent?.name ?? askerName(row.approval), face: { agent: row.agent } } : null;
}

/** The card itself, also once it is answered: "make the next one shorter" is about the last one. */
function approvalAbout({ approval }: ApprovalRow, line: InboxLine): BoxAbout | null {
  if (approval.hidden) return null;
  const placeholder = approval.status !== "pending" ? undefined : toolName(approval.tool) === "ask_person" ? `Reply to ${agentNameOf(approval)}` : "Ask for a change";
  return { kind: "approval", id: approval.id, label: line.title, placeholder };
}

export const approvalInboxRows = defineInboxRows<ApprovalRow>({
  id: "approvals",
  approval: true,
  useRows: useApprovalRows,
  line: approvalLine,
  crumbs: approvalCrumbs,
  place: ({ approval }) => runPlace(approval.run),
  sender: approvalSender,
  why: whyItAsks,
  about: approvalAbout,
  goesOut: ({ approval }) => goesOut(approval),
  View: lazyView(() => import("./approval-view").then((module) => module.ApprovalView)),
});
