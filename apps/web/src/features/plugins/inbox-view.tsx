import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { ItemBody, ItemFooter, ItemSheet } from "@/features/inbox/item-page";
import { Aside, MainAnswer, OtherAnswer, Quote, useAnswer } from "@/features/inbox/item-parts";
import type { InboxViewProps } from "@/features/inbox/rows";
import { pluginKeys, pluginsApi, useDeclineRequest } from "./api";
import { discoverAt } from "./discover/routes";
import { groupTitle } from "./format";
import type { RequestRow } from "./inbox-rows";
import { ProviderTile } from "./provider-tile";

/*
 * Someone asks for an app they can't connect themselves. Approve (⌘↵) leads to the app's page with its
 * connect window open for this request, and connecting it answers it. Decline says no, and Done puts it
 * away without an answer.
 */
export function PluginRequestView({ item: { request }, line, handled, onAnswered }: InboxViewProps<RequestRow>) {
  const { workspace } = useActiveWorkspace();
  const client = useQueryClient();
  const navigate = useNavigate();
  const decline = useDeclineRequest(workspace.id);
  const { answer, answering, state } = useAnswer(onAnswered);
  const { provider, providerName, group, team, reason } = request;
  const approve = () => void navigate({ ...discoverAt.app(provider), search: { request: request.id, connect: 1 } });
  const done = () =>
    void answer("done", () => pluginsApi.markRequestsDone(workspace.id, [request.id]), {
      failed: "Couldn't mark it done",
      settled: () => void client.invalidateQueries({ queryKey: pluginKeys.requests(workspace.id) }),
    });

  return (
    <ItemBody title={line.title} detail={team ? `For ${team.name}` : "For the workspace"}>
      <ItemSheet>
        <div className="flex min-w-0 items-center gap-3">
          <ProviderTile provider={provider} name={providerName} group={group} size={28} />
          <div className="flex min-w-0 flex-col">
            <span className="text-base font-medium wrap-anywhere text-foreground">{providerName}</span>
            <span className="text-xs text-muted-foreground">{groupTitle(group)}</span>
          </div>
        </div>
        {reason ? (
          <Quote>{reason}</Quote>
        ) : (
          <Aside>
            {request.requestedBy.name || "They"} can't connect {providerName} themselves. Connect it for the workspace, and choose who can use it.
          </Aside>
        )}
        {/* Approve is the way to the app, so there is no second one beside it. */}
        <ItemFooter opens={handled}>
          <MainAnswer disabled={answering !== null} onClick={approve}>
            Approve
          </MainAnswer>
          <OtherAnswer {...state("decline")} onClick={() => void answer("decline", () => decline.mutateAsync(request.id), { failed: "Couldn't decline it" })}>
            Decline
          </OtherAnswer>
          <OtherAnswer variant="ghost" {...state("done")} onClick={done}>
            Done
          </OtherAnswer>
        </ItemFooter>
      </ItemSheet>
    </ItemBody>
  );
}
