import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, LockKeyIcon, Logout03Icon } from "@otterflo/ui/lib/icons";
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
      <DialogContent className="gap-0 p-0">
        {open ? <PeopleBody chatId={chatId} chatTitle={chatTitle} workspaceId={workspaceId} viewerId={viewerId} /> : null}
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
      <DialogHeader className="pt-4 pr-12 pl-4.5">
        <DialogTitle>People in this chat</DialogTitle>
        <DialogDescription className="truncate">{chatTitle}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-3.5 px-4.5 pt-3.5 pb-4.5">
        <p className="flex h-8 items-center gap-2 rounded-md bg-muted px-2.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0" />
          Only {data ? firstName(data.creator.name) : "its creator"} can add people or change their access.
        </p>
        {data ? (
          <PeopleWithAccess members={data} viewerId={viewerId} />
        ) : (
          <p className="text-xs text-muted-foreground">{sharing.isError ? "Couldn't load who's in this chat." : "Loading"}</p>
        )}
      </div>
      <DialogFooter className="mx-0 mb-0 gap-2 rounded-b-xl bg-sidebar px-3.5 py-2.5 sm:justify-start">
        {isMember ? (
          <Button variant="ghost" loading={leaving} onClick={() => void leave()} className="px-1 text-destructive hover:text-destructive">
            <HugeiconsIcon icon={Logout03Icon} strokeWidth={1.5} data-icon="inline-start" />
            Leave chat
          </Button>
        ) : null}
        <span className="flex-1" />
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Done</DialogClose>
      </DialogFooter>
    </>
  );
}
