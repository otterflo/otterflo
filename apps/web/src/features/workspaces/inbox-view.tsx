import { useQueryClient } from "@tanstack/react-query";
import { Face } from "@otterflo/ui/components/face";
import { toast } from "@otterflo/ui/components/sonner";
import { Alert02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { queryKeys } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { ItemBody, ItemFooter, ItemSheet } from "@/features/inbox/item-page";
import { Aside, MainAnswer, OtherAnswer, useAnswer } from "@/features/inbox/item-parts";
import type { InboxViewProps } from "@/features/inbox/rows";
import { workspaceKeys, workspacesApi } from "./api";
import type { JoinRequestRow } from "./inbox-rows";

/*
 * Someone asks to join the workspace: who, with the address they signed up with and whether they
 * proved that it is theirs, and what they get. Let them in (⌘↵) or Deny (⌘⌫).
 */
export function JoinRequestView({ item: { entry }, line, onAnswered }: InboxViewProps<JoinRequestRow>) {
  const { workspace } = useActiveWorkspace();
  const client = useQueryClient();
  const { answer, state } = useAnswer(onAnswered);
  const { request } = entry;
  const { person } = request;
  const name = person.name || person.email;
  const decide = (decision: "approve" | "deny") =>
    void answer(
      decision,
      () =>
        workspacesApi
          .answerJoinRequest(workspace.id, request.id, decision)
          .then(() => void (decision === "approve" ? toast.success(`${name} is in ${workspace.name}`) : toast(`Told ${name} no`))),
      {
        failed: "Couldn't answer",
        settled: () => {
          void client.invalidateQueries({ queryKey: workspaceKeys.joinRequests(workspace.id) });
          void client.invalidateQueries({ queryKey: queryKeys.members(workspace.id) });
        },
      },
    );

  return (
    <ItemBody title={line.title}>
      <ItemSheet>
        <div className="flex min-w-0 items-start gap-3">
          <Face aria-hidden name={name} picture={person.image} size={28} />
          <div className="flex min-w-0 flex-col gap-0.5">
            {person.name ? <span className="text-base font-medium wrap-anywhere text-foreground">{person.name}</span> : null}
            <span className="text-sm wrap-anywhere text-muted-foreground select-text">{person.email}</span>
          </div>
        </div>
        {person.emailVerified ? null : (
          <p className="flex min-w-0 items-start gap-1.5 text-sm text-foreground">
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-[3px] size-3.5 shrink-0 text-muted-foreground" />
            This address isn't verified.
          </p>
        )}
        <Aside>They join as a member, in General. Add them to team folders in Members.</Aside>
        <ItemFooter>
          <MainAnswer {...state("approve")} onClick={() => decide("approve")}>
            Let them in
          </MainAnswer>
          <OtherAnswer variant="ghost" shortcut="mod+backspace" {...state("deny")} onClick={() => decide("deny")}>
            Deny
          </OtherAnswer>
        </ItemFooter>
      </ItemSheet>
    </ItemBody>
  );
}
