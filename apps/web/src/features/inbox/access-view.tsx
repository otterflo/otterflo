import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, LockKeyIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { accessRequestsApi, NOTE_MAX_LENGTH } from "@/features/chats/access-requests";
import { chatKeys, chatMembersQuery, chatsApi, type ChatAccess } from "@/features/chats/api";
import { firstName, plural } from "@/features/chats/format";
import { PlaceList } from "@/features/chats/hidden-line";
import { hiddenPlaces } from "@/features/chats/hidden-text";
import { accessChatName, accessInboxApi, type InboxAccessEntry } from "./access";
import type { AccessRow } from "./access-rows";
import { Aside, MainAnswer, NoteAnswer, OtherAnswer, Quote, useAnswer } from "./item-parts";
import { ItemBody, ItemFooter, ItemSheet } from "./item-page";
import type { InboxViewProps } from "./rows";

/*
 * Someone asks to read or reply in a chat the person answers for: who, why, and what they would see
 * with their own access. Let them reply (⌘↵), View only (⌥⌘↵) or No (⌘⌫, with a word back if wanted).
 * And the other way round: somebody said no to the person's own request.
 */
export function AccessView(props: InboxViewProps<AccessRow>) {
  return props.item.entry.kind === "access_denied" ? <Denied {...props} /> : <Request {...props} />;
}

/** Every list of requests, whichever workspace and page asked for it. */
function useRefreshRequests(): () => void {
  const client = useQueryClient();
  return () => void client.invalidateQueries({ queryKey: ["workspaces"] as const, predicate: (query) => query.queryKey.includes("access-requests") });
}

function Request({ item: { entry }, line, handled, onAnswered }: InboxViewProps<AccessRow>) {
  const { request, chat } = entry;
  const client = useQueryClient();
  const refresh = useRefreshRequests();
  const { answer, answering, state } = useAnswer(onAnswered);
  const [denying, setDenying] = useState(false);
  const requester = firstName(request.requester.name) || "them";
  const members = useQuery({ ...chatMembersQuery(chat.id), enabled: Boolean(chat.title), retry: false }).data;
  const people = members ? members.members.length + 1 : 0;

  const say = (what: ChatAccess | "deny", work: () => Promise<unknown>, done: string) =>
    void answer(what, () => work().then(() => void toast.success(done)), {
      // Taken back, answered by someone else, or out of time: the list catches up.
      failed: (error) => (isApiError(error, "conflict") ? "This request isn't open anymore" : "Couldn't answer the request"),
      settled: () => {
        refresh();
        void client.invalidateQueries({ queryKey: chatKeys.chatMembers(chat.id) });
      },
    });
  const letIn = (grant: ChatAccess) => say(grant, () => accessRequestsApi.approve(request.chatId, request.id, grant), `${requester} can ${grant} now`);

  return (
    <ItemBody title={line.title} detail={[accessChatName(entry), people > 1 ? `${plural(people, "person", "people")} in it` : null].filter(Boolean).join(" · ")}>
      <ItemSheet>
        {request.note ? <Quote>{request.note}</Quote> : <Aside>{requester} left no note.</Aside>}
        <WouldSee entry={entry} />
        {denying && !handled ? (
          <NoteAnswer
            label={`A note for ${requester}, optional`}
            placeholder={`Tell ${requester} why (optional)`}
            maxLength={NOTE_MAX_LENGTH}
            send="Say no"
            sending={answering === "deny"}
            onSend={(note) => say("deny", () => accessRequestsApi.deny(request.chatId, request.id, note), `You said no to ${requester}`)}
            onBack={() => setDenying(false)}
          />
        ) : (
          <ItemFooter note="You can change it later in Share.">
            <MainAnswer {...state(request.access)} onClick={() => letIn(request.access)}>
              {request.access === "reply" ? "Let them reply" : "Let them view"}
            </MainAnswer>
            {request.access === "reply" ? (
              <OtherAnswer shortcut="alt+mod+enter" {...state("view")} onClick={() => letIn("view")}>
                View only
              </OtherAnswer>
            ) : null}
            <OtherAnswer variant="ghost" shortcut="mod+backspace" disabled={answering !== null} onClick={() => setDenying(true)}>
              No
            </OtherAnswer>
          </ItemFooter>
        )}
      </ItemSheet>
    </ItemBody>
  );
}

/** "With their own access Blake would see": everything, or which parts stay hidden. */
function WouldSee({ entry: { request, chat } }: { entry: InboxAccessEntry }) {
  const { requester } = request;
  // Only the chat's creator can ask this. An owner or admin who answers for one who left can't.
  const check = useQuery({
    queryKey: ["chats", chat.id, "share-check", [requester.userId]],
    queryFn: () => chatsApi.shareCheck(chat.id, [requester.userId]),
    enabled: Boolean(chat.title && requester.userId),
    retry: false,
    staleTime: 30_000,
  });
  if (!check.data) return null;
  const person = check.data.people.find((item) => item.userId === requester.userId);
  const places = hiddenPlaces(
    person?.hidden.map((folder) => folder.name),
    person?.dataSources?.map((source) => source.name),
    person?.plugins?.map((account) => account.name),
  );
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
      <span>With their own access {firstName(requester.name)} would see</span>
      {places.length === 0 ? (
        <span className="flex items-center gap-1.5 text-foreground">
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-success" />
          everything in it
        </span>
      ) : (
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          all but the parts that used
          <PlaceList places={places} />
          <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        </span>
      )}
    </div>
  );
}

function Denied({ item: { entry }, line, onAnswered }: InboxViewProps<AccessRow>) {
  const { workspace } = useActiveWorkspace();
  const refresh = useRefreshRequests();
  const { answer, state } = useAnswer(onAnswered);
  const { answerNote } = entry.request;
  const done = () => void answer("done", () => accessInboxApi.markDone(workspace.id, { requestIds: [entry.request.id] }), { failed: "Couldn't mark it done", settled: refresh });
  return (
    <ItemBody title={line.title} detail={`You asked to ${entry.request.access === "reply" ? "reply in" : "view"} ${accessChatName(entry)}`}>
      <ItemSheet>
        {answerNote ? <Quote>{answerNote}</Quote> : null}
        <Aside>You can ask again from the chat.</Aside>
        <ItemFooter>
          <MainAnswer {...state("done")} onClick={done}>
            Done
          </MainAnswer>
        </ItemFooter>
      </ItemSheet>
    </ItemBody>
  );
}
