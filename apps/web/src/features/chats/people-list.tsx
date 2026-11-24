import type { ReactNode } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { ArrowDown01Icon, HugeiconsIcon, Message01Icon, UserRemove01Icon, ViewIcon } from "@otterflo/ui/lib/icons";
import { initials } from "@/lib/api/use-workspace";
import type { ChatAccess, ChatMember, ChatMembers } from "./api";
import { firstName } from "./format";

/*
 * "People with access" (W29, W34): the chat's creator, then everyone it is shared with, each with
 * who added them and when, and what they can do. The creator changes access and removes people
 * from a menu on each row; everyone else reads it.
 */

export const ACCESS_LABEL: Record<ChatAccess, string> = { reply: "Can reply", view: "Can view" };

/** "Added by you · Nov 21", "Added by Priya · Nov 21", "Added Nov 21" once that person is gone. */
export function addedLine(member: Pick<ChatMember, "addedBy" | "addedAt">, viewerId: string): string {
  const date = new Date(member.addedAt);
  const day = Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  if (!member.addedBy) return day ? `Added ${day}` : "Added";
  const who = member.addedBy.userId === viewerId ? "you" : firstName(member.addedBy.name);
  return day ? `Added by ${who} · ${day}` : `Added by ${who}`;
}

function PersonRow({
  name,
  image,
  you,
  detail,
  children,
}: {
  name: string;
  image: string | null;
  you: boolean;
  detail: string;
  children: ReactNode;
}) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-2.5">
      <Avatar size="sm" aria-hidden>
        {image ? <AvatarImage src={image} alt="" /> : null}
        <AvatarFallback className="bg-background text-[9px] leading-3">{initials(name)}</AvatarFallback>
      </Avatar>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-foreground">
          {name}
          {you ? <span className="font-normal text-muted-foreground"> (you)</span> : null}
        </span>
        <span className="truncate text-xs text-muted-foreground">{detail}</span>
      </span>
      {children}
    </div>
  );
}

export function PeopleWithAccess({
  members,
  viewerId,
  onChange,
  onRemove,
}: {
  members: ChatMembers;
  viewerId: string;
  /** The creator's: changes someone's access. Without it the list is read only. */
  onChange?: (member: ChatMember, access: ChatAccess) => void;
  onRemove?: (member: ChatMember) => void;
}) {
  return (
    <div className="flex flex-col">
      <div className="flex h-6 shrink-0 items-center gap-1.5 text-xs">
        <span className="font-medium text-muted-foreground">People with access</span>
        <span className="text-muted-foreground tabular-nums">{members.members.length + 1}</span>
      </div>
      <PersonRow name={members.creator.name} image={members.creator.image} you={members.creator.userId === viewerId} detail="Created this chat">
        <span className="pr-2 text-sm text-muted-foreground">Creator</span>
      </PersonRow>
      {members.members.map((member) => (
        <PersonRow
          key={member.userId}
          name={member.name}
          image={member.image}
          you={member.userId === viewerId}
          detail={addedLine(member, viewerId)}
        >
          {onChange ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="ghost" size="sm" aria-label={`What ${firstName(member.name)} can do`} className="h-6.5 pr-1.5 pl-2 text-sm font-normal" />}
              >
                {ACCESS_LABEL[member.access]}
                <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" className="text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-46">
                <DropdownMenuRadioGroup value={member.access} onValueChange={(value) => onChange(member, value as ChatAccess)}>
                  <DropdownMenuRadioItem value="view">
                    <HugeiconsIcon icon={ViewIcon} strokeWidth={1.5} />
                    Can view
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="reply">
                    <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} />
                    Can reply
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                {onRemove ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => onRemove(member)}>
                      <HugeiconsIcon icon={UserRemove01Icon} strokeWidth={1.5} />
                      Remove from chat
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <span className="pr-2 text-sm text-muted-foreground">{ACCESS_LABEL[member.access]}</span>
          )}
        </PersonRow>
      ))}
    </div>
  );
}
