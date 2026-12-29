import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Face } from "@otterflo/ui/components/face";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { Member } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf } from "@/lib/tree/tree-state";
import { membersQuery } from "@/features/chats/api";
import { MayWords, PeopleError, PersonRow } from "@/features/people/person-row";
import { accessTo, sharedByMeQuery, type ItemAccess, type ShareLevel, useShareChanges } from "./shares";

/*
 * Share an item of Private with people (contracts/person-shares.md, "In the web app"): members to
 * add, each with View or Edit, the people it is shared with (their level, Remove), and Stop sharing.
 * Who has a folder around it is in the list too, without a menu: that is changed at the folder.
 * It stays in the owner's Private.
 */

const LEVELS: Record<ShareLevel, string> = { view: "Can view", edit: "Can edit" };

interface Shared {
  id: string;
  name: string;
}

export function ShareItemDialog({ node, open, onOpenChange }: { node: Shared | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  // While it closes, it still says what it was about.
  const last = useRef(node);
  if (node) last.current = node;
  const item = node ?? last.current;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">{item ? <ShareItem key={item.id} item={item} close={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  );
}

function ShareItem({ item, close }: { item: Shared; close: () => void }) {
  const { workspace, me } = useActiveWorkspace();
  const tree = useTreeState();
  const members = useQuery(membersQuery(workspace.id));
  const mine = useQuery(sharedByMeQuery(workspace.id));
  const changes = useShareChanges(workspace.id);
  const [adding, setAdding] = useState("");
  const [level, setLevel] = useState<ShareLevel>("view");
  const field = useRef<HTMLButtonElement>(null);
  const people = accessTo(mine.data, item.id, ancestorsOf(tree, item.id).reverse());
  const shared = people.some((one) => one.own);
  const others = (members.data ?? []).filter((member) => member.userId !== me.user.id);
  const candidates = others.filter((member) => !people.some((one) => one.own && one.person.userId === member.userId));
  // Somebody just added isn't in the list they were picked from anymore.
  const picked = candidates.find((member) => member.userId === adding);
  const emails = new Map(others.map((member) => [member.userId, member.email]));
  const failed = (error: unknown) => toast.error(failureText(error, "Couldn't change who it's shared with. Try again."));
  const share = () => {
    if (!picked) return;
    changes.put.mutate(
      { nodeId: item.id, userId: picked.userId, level },
      {
        onSuccess: () => {
          setAdding("");
          // The button that has the keyboard goes quiet now: the next person is picked here.
          field.current?.focus();
        },
        onError: failed,
      },
    );
  };
  const nobodyLeft = others.length > 0 ? "Everyone has it" : `Nobody else is in ${workspace.name}`;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Share {item.name}</DialogTitle>
        <DialogDescription>Only the people here can open it. Moving it into a team folder stops sharing it.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={picked?.userId ?? null}
          onValueChange={(value) => setAdding(value ?? "")}
          // People who couldn't be loaded are asked for again by opening the list.
          onOpenChange={(open) => open && members.isError && void members.refetch()}
        >
          <SelectTrigger ref={field} size="page" className="min-w-0 basis-full sm:flex-1 sm:basis-0" aria-label="Person to share with">
            <SelectValue>{() => picked?.name ?? (members.data && candidates.length === 0 ? nobodyLeft : "Add a person")}</SelectValue>
          </SelectTrigger>
          <SelectContent className="sm:w-auto sm:max-w-96 sm:min-w-(--anchor-width)">
            {candidates.map((member) => (
              <PersonItem key={member.userId} member={member} />
            ))}
            {candidates.length === 0 ? (
              <p className="px-1.5 py-1.5 text-sm text-muted-foreground">
                {members.data ? nobodyLeft : members.isError && !members.isFetching ? "Can't load people" : "Loading people"}
              </p>
            ) : null}
          </SelectContent>
        </Select>
        <Select value={level} onValueChange={(value) => setLevel(value as ShareLevel)}>
          <SelectTrigger size="page" className="w-[118px] grow sm:grow-0" aria-label="What they can do">
            <SelectValue>{(value: ShareLevel) => LEVELS[value]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="view">{LEVELS.view}</SelectItem>
            <SelectItem value="edit">{LEVELS.edit}</SelectItem>
          </SelectContent>
        </Select>
        {/* With somebody picked, sharing with them is the next thing to do, so this one is filled then, not Done. */}
        <Button
          size="page"
          variant={picked ? "default" : "outline"}
          disabled={!picked}
          loading={changes.put.isPending && changes.put.variables.userId === adding}
          onClick={share}
        >
          Share
        </Button>
      </div>
      {people.length > 0 ? (
        <ul aria-label="People with access" className="flex flex-col gap-0.5">
          {people.map((one) => (
            <Person
              key={one.person.userId}
              one={one}
              email={emails.get(one.person.userId)}
              leaving={changes.remove.isPending && changes.remove.variables === one.person.shareId}
              onLevel={(next) => changes.put.mutate({ nodeId: item.id, userId: one.person.userId, level: next }, { onError: failed })}
              onRemove={() => changes.remove.mutate(one.person.shareId, { onError: failed })}
            />
          ))}
        </ul>
      ) : mine.data ? (
        <p className="text-sm text-muted-foreground">Only you can open it now.</p>
      ) : mine.isError ? (
        <PeopleError onRetry={() => void mine.refetch()} retrying={mine.isFetching}>
          Can't load who it's shared with.
        </PeopleError>
      ) : (
        <div role="status" aria-label="Loading who it's shared with" className="flex h-5 items-center">
          <Skeleton className="h-2.5 w-40" />
        </div>
      )}
      <DialogFooter>
        {shared ? (
          <Button variant="ghost" className="font-normal text-muted-foreground sm:mr-auto sm:-ml-4" loading={changes.stop.isPending} onClick={() => changes.stop.mutate(item.id, { onError: failed })}>
            Stop sharing
          </Button>
        ) : null}
        <Button variant={picked ? "outline" : "default"} onClick={close}>
          Done
        </Button>
      </DialogFooter>
    </>
  );
}

/** A member in the list that adds one: two of the same name differ by their address. */
function PersonItem({ member }: { member: Member }) {
  return (
    <SelectItem value={member.userId} label={member.name}>
      <Face name={member.name} picture={member.image} size={20} aria-hidden />
      <span className="max-w-[60%] shrink-0 truncate">{member.name}</span>
      <span className="min-w-0 truncate text-xs text-muted-foreground">{member.email}</span>
    </SelectItem>
  );
}

function Person({
  one: { person, own, through },
  email,
  leaving,
  onLevel,
  onRemove,
}: {
  one: ItemAccess;
  email?: string;
  leaving: boolean;
  onLevel: (level: ShareLevel) => void;
  onRemove: () => void;
}) {
  const { level } = person;
  if (!own) {
    return (
      <PersonRow name={person.name} picture={person.image} line={through ? `Through the folder ${through.name}` : email}>
        <MayWords className="pr-0">{LEVELS[level]}</MayWords>
      </PersonRow>
    );
  }
  // The folder may let them do more than the item says.
  const also = through && (level === "view" && through.level === "edit" ? LEVELS.edit : "Also");
  return (
    <PersonRow name={person.name} picture={person.image} line={also ? `${also} through the folder ${through.name}` : email}>
      <span className="flex shrink-0 items-center gap-[5px]">
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={leaving}
            render={
              <ChoiceButton variant="ghost" className="px-2" aria-label={`What ${person.name} can do: ${LEVELS[level]}`}>
                {LEVELS[level]}
              </ChoiceButton>
            }
          />
          <DropdownMenuContent align="end" className="w-36">
            <DropdownMenuRadioGroup value={level} onValueChange={(value) => value !== level && onLevel(value as ShareLevel)}>
              <DropdownMenuRadioItem value="view" closeOnClick>
                {LEVELS.view}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="edit" closeOnClick>
                {LEVELS.edit}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon" className="-mr-[7px]" aria-label={`Stop sharing with ${person.name}`} loading={leaving} onClick={onRemove}>
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} className="size-3.5" />
        </Button>
      </span>
    </PersonRow>
  );
}
