import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { toast } from "@otterflo/ui/components/sonner";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import { PeopleError } from "@/features/people/person-row";
import { queryKeys } from "@/lib/api/queries";
import { chatKeys, chatMembersQuery, chatsApi, type ChatMembers } from "./api";
import { firstName } from "./format";
import { PeopleWithAccess } from "./people-list";

/*
 * Who's in a chat, for a member (W34): the creator and everyone it is shared with, with what each
 * can do. Only the creator changes that, so the list is read only; the member can leave.
 */

export function PeopleDialog({
  open,
  onOpenChange,
  chatId,
  chatTitle,
  workspaceId,
  viewerId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chatId: string;
  chatTitle: string;
  workspaceId: string;
  viewerId: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <PeopleBody chatId={chatId} chatTitle={chatTitle} workspaceId={workspaceId} viewerId={viewerId} />
      </DialogContent>
    </Dialog>
  );
}

function PeopleBody({ chatId, chatTitle, workspaceId, viewerId }: { chatId: string; chatTitle: string; workspaceId: string; viewerId: string }) {
  const queryClient = useQueryClient();
  const sharing = useQuery({ ...chatMembersQuery(chatId), retry: false });
  const [leaving, setLeaving] = useState(false);
  const data: ChatMembers | null | undefined = sharing.data;
  const isMember = Boolean(data?.members.some((member) => member.userId === viewerId));

  const leave = async () => {
    setLeaving(true);
    try {
      await chatsApi.removeChatMember(chatId, viewerId);
      // The chat now answers 403 and says whom to ask; the list loses it.
      void queryClient.invalidateQueries({ queryKey: chatKeys.chatMembers(chatId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.chat(chatId) });
      toast.success(`You left ${chatTitle}`);
    } catch (error) {
      toast.error("Couldn't leave the chat", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setLeaving(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>People in this chat</DialogTitle>
        <DialogDescription {...CUT} onPointerEnter={showCutText} className="truncate">
          {chatTitle}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-3.5">
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {isMember && data ? `Shared by ${firstName(data.creator.name)}. ` : ""}Only {data ? firstName(data.creator.name) : "its creator"} can add people or change their access.
          </span>
        </p>
        {data ? (
          <PeopleWithAccess members={data} viewerId={viewerId} />
        ) : sharing.isError ? (
          <PeopleError onRetry={() => void sharing.refetch()} retrying={sharing.isFetching}>
            Couldn't load who's in this chat.
          </PeopleError>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            Loading
          </p>
        )}
      </div>
      <DialogFooter>
        {isMember ? (
          <Button variant="ghost" loading={leaving} onClick={() => void leave()} className="font-normal text-muted-foreground sm:mr-auto sm:-ml-4">
            Leave chat
          </Button>
        ) : null}
        <DialogClose render={<Button shortcut="escape" />}>Done</DialogClose>
      </DialogFooter>
    </>
  );
}
