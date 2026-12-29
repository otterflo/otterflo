import { useQuery } from "@tanstack/react-query";
import { useContext } from "react";
import { LockKeyIcon } from "@otterflo/ui/lib/icons";
import { AgentLogo, agentDisplayName, type AgentLogoProps } from "@/lib/agents";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { CardNote } from "@/features/chats/waiting-card";
import { workspaceAgentsQuery } from "@/features/settings/api";
import type { StartCard, StartRow } from "./types";
import { estimateLine, money, planWarning, privateContextLine, startSummary } from "./words";

/*
 * The start card ("Start 3 subagents?", contracts/agent-swarms.md, "Approvals"): the approval
 * card's body for `start_helpers`. The card is the plan's approval: each run as a compact row
 * (title, agent, team, scope, slice, place), the estimate, the plan warning and the
 * private-context line when they apply. Allow once and Deny are the approval card's own; Always
 * allow is off while it carries either line (./start-rules.ts).
 */

type LogoFor = (agentId: string) => AgentLogoProps["agent"];

function sliceText(slice: StartRow["slice"]): string | null {
  if (!slice) return null;
  return [slice.maxCostCents ? money(slice.maxCostCents) : null, slice.maxMinutes ? `${slice.maxMinutes} min` : null].filter(Boolean).join(" · ") || null;
}

export function StartRowView({ row, logoFor }: { row: StartRow; logoFor: LogoFor }) {
  const meta = [row.agent ? agentDisplayName(row.agent) : null, row.team, row.where?.name ?? null, sliceText(row.slice)].filter(Boolean);
  // Where it may write, every folder of it: this is what a yes gives it.
  const writes = row.scope?.write ?? [];
  return (
    <li className="flex min-w-0 items-start gap-2.5 py-1.5">
      <AgentLogo agent={row.agent ? logoFor(row.agent.id) : null} size={16} className="mt-0.5" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span dir="auto" className="text-sm wrap-anywhere text-foreground">
          {row.retry ? `Again: ${row.title}` : row.title}
        </span>
        {meta.length ? <span className="text-[12px] leading-4 wrap-anywhere text-muted-foreground tabular-nums">{meta.join(" · ")}</span> : null}
        {writes.map((path) => (
          <span key={path} className="text-[12px] leading-4 wrap-anywhere text-muted-foreground">
            {path}
          </span>
        ))}
      </span>
    </li>
  );
}

/** The call was cut short (64 KiB): nobody can check all of it, so it can only be denied. */
export interface CutInput {
  mine: boolean;
  agentName: string;
}

export function StartAgentsView({ card, workspaceName, logoFor, cut = null }: { card: StartCard; workspaceName: string; logoFor: LogoFor; cut?: CutInput | null }) {
  // Our own words when the card says enough to write them; else the API's.
  const summary = startSummary(card) ?? card.words;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {summary ? <p className="text-xs wrap-anywhere text-foreground">{summary}</p> : null}
      <ul aria-label="Subagents it would start" className="flex min-w-0 flex-col rounded-md bg-muted px-3 py-1">
        {card.rows.map((row, index) => (
          <StartRowView key={`${row.title}-${index}`} row={row} logoFor={logoFor} />
        ))}
      </ul>
      {card.estimate ? <p className="text-xs wrap-anywhere text-muted-foreground">{estimateLine(card.estimate, workspaceName)}</p> : null}
      {card.plan ? <CardNote>{planWarning(card.plan, card.rows.length)}</CardNote> : null}
      {card.privateContext ? <CardNote icon={LockKeyIcon}>{privateContextLine(card.privateContext, card.rows.length)}</CardNote> : null}
      {card.notes.map((note) => (
        <p key={note} className="text-xs wrap-anywhere text-muted-foreground">
          {note}
        </p>
      ))}
      {cut ? (
        <CardNote>
          {cut.mine ? `Part of this call was cut, so you can't allow it. Deny it and ask ${cut.agentName} to start fewer subagents at once.` : "Part of this call was cut, so it can't be allowed."}
        </CardNote>
      ) : null}
    </div>
  );
}

/** In the approval card's body (chats/approval-input.tsx). */
export function StartAgentsBody({ card, cut = null }: { card: StartCard; cut?: CutInput | null }) {
  const active = useContext(ActiveWorkspaceContext);
  const workspaceId = active?.workspace.id ?? "";
  const agents = useQuery({ ...workspaceAgentsQuery(workspaceId), enabled: Boolean(workspaceId), staleTime: 60_000, retry: false });
  const logoFor: LogoFor = (agentId) => agents.data?.find((entry) => entry.id === agentId) ?? (agentId ? { id: agentId } : null);
  return <StartAgentsView card={card} workspaceName={active?.workspace.name ?? "the workspace"} logoFor={logoFor} cut={cut} />;
}
