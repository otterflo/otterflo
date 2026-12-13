import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@otterflo/ui/components/select";
import { toast } from "@otterflo/ui/components/sonner";
import { Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { membersQuery } from "@/features/chats/api";
import { sharedByMeQuery, sharedPeopleByNode, type ShareLevel, useShareChanges } from "./shares";

/*
 * Share an item of Private with people (contracts/person-shares.md, "In the web app"): members to
 * add, each with View or Edit, the people it is shared with (their level, Remove), and Stop sharing.
 * It stays in the owner's Private.
 */

const LEVELS: Record<ShareLevel, string> = { view: "Can view", edit: "Can edit" };

function PersonAvatar({ name, image }: { name: string; image: string | null }) {
  return (
    <Avatar size="xs" aria-hidden>
      {image ? <AvatarImage src={image} alt="" /> : null}
      <AvatarFallback>{initials(name)}</AvatarFallback>
    </Avatar>
  );
}

export function ShareItemDialog({ node, open, onOpenChange }: { node: { id: string; name: string } | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { workspace, me } = useActiveWorkspace();
  const members = useQuery({ ...membersQuery(workspace.id), enabled: open });
  const mine = useQuery({ ...sharedByMeQuery(workspace.id), enabled: open });
  const changes = useShareChanges(workspace.id);
  const [adding, setAdding] = useState<string>("");
  const [level, setLevel] = useState<ShareLevel>("view");
  const people = node ? (sharedPeopleByNode(mine.data).get(node.id) ?? []) : [];
  const candidates = (members.data ?? []).filter((member) => member.userId !== me.user.id && !people.some((person) => person.userId === member.userId));
  const failed = () => toast.error("Couldn't change who it's shared with. Try again.");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Share {node?.name}</DialogTitle>
          <DialogDescription>Only the people here can open it. Moving it into a team folder stops sharing it.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <Select value={adding} onValueChange={(value) => setAdding(String(value ?? ""))}>
            <SelectTrigger className="min-w-0 flex-1" aria-label="Person to share with">
              <SelectValue placeholder={candidates.length ? "Add a person" : "Everyone has it"}>
                {(value: string | null) => candidates.find((member) => member.userId === value)?.name ?? (candidates.length ? "Add a person" : "Everyone has it")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {candidates.map((member) => (
                <SelectItem key={member.userId} value={member.userId}>
                  {member.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={level} onValueChange={(value) => setLevel(value as ShareLevel)}>
            <SelectTrigger className="w-28" aria-label="What they can do">
              <SelectValue>{(value: ShareLevel) => LEVELS[value]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="view">{LEVELS.view}</SelectItem>
              <SelectItem value="edit">{LEVELS.edit}</SelectItem>
            </SelectContent>
          </Select>
          <Button
            disabled={!node || !adding || changes.put.isPending}
            onClick={() => {
              if (!node || !adding) return;
              changes.put.mutate({ nodeId: node.id, userId: adding, level }, { onSuccess: () => setAdding(""), onError: failed });
            }}
          >
            Share
          </Button>
        </div>
        {people.length ? (
          <ul aria-label="People with access" className="flex flex-col gap-1">
            {people.map((person) => (
              <li key={person.shareId} className="flex h-8 items-center gap-2">
                <PersonAvatar name={person.name} image={person.image} />
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">{person.name}</span>
                <Select
                  value={person.level}
                  onValueChange={(value) => node && changes.put.mutate({ nodeId: node.id, userId: person.userId, level: value as ShareLevel }, { onError: failed })}
                >
                  <SelectTrigger size="sm" className="w-26" aria-label={`What ${person.name} can do`}>
                    <SelectValue>{(value: ShareLevel) => LEVELS[value]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="view">{LEVELS.view}</SelectItem>
                    <SelectItem value="edit">{LEVELS.edit}</SelectItem>
                  </SelectContent>
                </Select>
                <Button variant="ghost" size="icon-sm" aria-label={`Stop sharing with ${person.name}`} onClick={() => changes.remove.mutate(person.shareId, { onError: failed })}>
                  <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">Only you can open it now.</p>
        )}
        <DialogFooter>
          {people.length ? (
            <Button variant="ghost" className="mr-auto text-destructive" onClick={() => node && changes.stop.mutate(node.id, { onError: failed })}>
              Stop sharing
            </Button>
          ) : null}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
