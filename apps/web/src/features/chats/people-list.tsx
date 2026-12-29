import { useId } from "react";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { HugeiconsIcon, Message01Icon, UserRemove01Icon, ViewIcon } from "@otterflo/ui/lib/icons";
import { MayWords, PersonRow } from "@/features/people/person-row";
import type { ChatAccess, ChatMember, ChatMembers } from "./api";
import { firstName } from "./format";

/*
 * "People with access" (W29, W34): the chat's creator, then everyone it is shared with, each with
 * who added them and when, and what they can do. The creator changes access and removes people
 * from a menu on each row; everyone else reads it.
 */

export const ACCESS_LABEL: Record<ChatAccess, string> = { reply: "Can reply", view: "Can view" };

/** "Added by you · Nov 21", "Added by Alex · Nov 21", "Added Nov 21" once that person is gone. */
export function addedLine(member: Pick<ChatMember, "addedBy" | "addedAt">, viewerId: string): string {
  const date = new Date(member.addedAt);
  const day = Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  if (!member.addedBy) return day ? `Added ${day}` : "Added";
  const who = member.addedBy.userId === viewerId ? "you" : firstName(member.addedBy.name);
  return day ? `Added by ${who} · ${day}` : `Added by ${who}`;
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
  const heading = useId();
  return (
    <div className="flex flex-col gap-1">
      <div id={heading} className="flex items-center gap-1.5 text-xs text-muted-foreground">
        People with access
        <span className="tabular-nums">{members.members.length + 1}</span>
      </div>
      <ul aria-labelledby={heading} className="flex flex-col gap-0.5">
        <PersonRow name={members.creator.name} picture={members.creator.image} you={members.creator.userId === viewerId} line="Created this chat">
          <MayWords>Creator</MayWords>
        </PersonRow>
        {members.members.map((member) => (
          <PersonRow key={member.userId} name={member.name} picture={member.image} you={member.userId === viewerId} line={addedLine(member, viewerId)}>
            {onChange ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <ChoiceButton variant="ghost" className="px-2" aria-label={`What ${firstName(member.name)} can do: ${ACCESS_LABEL[member.access]}`}>
                      {ACCESS_LABEL[member.access]}
                    </ChoiceButton>
                  }
                />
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
              <MayWords>{ACCESS_LABEL[member.access]}</MayWords>
            )}
          </PersonRow>
        ))}
      </ul>
    </div>
  );
}
