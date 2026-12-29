import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { useMemo, useRef, type ReactNode } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useOnline } from "@/lib/online";
import { goesOut } from "@/features/chats/approval-text";
import { errorText } from "@/features/chats/format";
import { MissingPicture } from "@/features/empty/pictures";
import { approvalQuery } from "@/features/inbox/approval-query";
import { approvalInboxRows, approvalKeyOf, approvalRow } from "@/features/inbox/approval-rows";
import { ApprovalPageCard } from "@/features/inbox/approval-view";
import { entryOf } from "@/features/inbox/inbox-list";
import { InboxHead, ItemHead } from "@/features/inbox/item-head";
import { ItemStateProvider } from "@/features/inbox/item-page";
import { ItemStage, useShown } from "@/features/inbox/item-stage";
import { ItemLoading } from "@/features/inbox/lazy-view";
import { useTeamReader } from "@/features/inbox/teams";
import { useLead } from "@/features/inbox/use-lead";
import { workspaceAgentsQuery } from "@/features/settings/api";

/*
 * An agent's card on a page of its own, `<WEB_URL>/w/<slug>/approvals/<id>` (contracts/agents-anywhere.md,
 * "Asking", "Screens"): where an agent's terminal sends the person when it can't ask there. It is the page
 * the Inbox has for it, but nothing else follows it: once it is answered it says so, and that the person
 * can go back. Only the card's own person can read it. Anyone else sees that it isn't theirs.
 */
export function ApprovalPage() {
  const { approval: id = "" } = useParams({ strict: false }) as { approval?: string };
  const { me, workspace } = useActiveWorkspace();
  const read = useQuery({ ...approvalQuery(id), enabled: id !== "" });
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false }).data;
  const teamOf = useTeamReader();
  const online = useOnline();
  const leads = useLead();
  const page = useRef<HTMLDivElement>(null);
  const approval = read.data ?? null;
  const entry = useMemo(() => approval && entryOf(approvalInboxRows, approvalRow(approval, agents), approval.status !== "pending", { viewerId: me.user.id, teamOf }), [approval, agents, me.user.id, teamOf]);
  useShown(approval && approvalKeyOf(approval), approval !== null && goesOut(approval));

  let content: ReactNode;
  if (approval) {
    const place = approvalInboxRows.place?.(approvalRow(approval, agents)) ?? null;
    // A run's agent reads the answer where it works. One on the person's own computer waits in its terminal, and they with it.
    const then = approval.agent && approval.status !== "canceled" ? `You can go back to ${approval.agent.name}.` : undefined;
    content = (
      <ItemStateProvider value={{ end: null, offline: !online, open: place && { label: place.label, onOpen: () => leads(place) } }}>
        <ApprovalPageCard approval={approval} agent={approvalRow(approval, agents).agent} then={then} />
      </ItemStateProvider>
    );
  } else if (read.isError) {
    content = (
      <EmptyState
        as="h1"
        title="This approval didn't load"
        note={errorText(read.error)}
        action={
          <Button size="page" variant="outline" onClick={() => void read.refetch()}>
            Try again
          </Button>
        }
      />
    );
  } else if (id && read.isPending) content = <ItemLoading />;
  else {
    content = (
      <EmptyState
        picture={<MissingPicture />}
        as="h1"
        title="This approval isn't yours"
        note={`It asks someone else, or it was removed. You're signed in as ${me.user.email}: if it asks another account of yours, sign in as that account and open the link again.`}
        action={
          <Link {...at.inbox()} className={buttonVariants({ size: "page", variant: "outline" })}>
            Open your Inbox
          </Link>
        }
      />
    );
  }

  return (
    <ItemStage ref={page} label={entry?.line.title ?? "Approval"}>
      {entry ? (
        <ItemHead entry={entry}>
          <Link {...at.inbox()} search={{ item: entry.key }} className={buttonVariants({ variant: "ghost" })}>
            Open in the Inbox
          </Link>
        </ItemHead>
      ) : (
        <InboxHead />
      )}
      {content}
    </ItemStage>
  );
}
