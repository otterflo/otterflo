import { useId, useState } from "react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { HugeiconsIcon, MoreHorizontalIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Team } from "@/lib/api/types";
import { useChangeAudiences, type Audience, type Source } from "./api";
import { queryErrorText } from "./errors";
import { AudienceSquares } from "./rule-controls";
import { moveAudience, restName, type PersonLike } from "./rules";
import { COLUMN } from "./source-bits";

/** So many people have their names in an audience's line. */
const NAMED = 2;

/**
 * Who gets which view: the audiences in their order, the most open first, each with its people. A person gets
 * the first one that has one of their team folders, so the order is part of the rules.
 */
export function AudienceViews({
  source,
  audiences,
  teams,
  people,
  problem,
  onRetry,
  onAdd,
  onEdit,
}: {
  source: Source;
  audiences: readonly Audience[];
  teams: readonly Team[];
  /** Everyone who can read it, with their audience. `null` until that is known. */
  people: ReadonlyArray<{ person: PersonLike; audience: Audience | null }> | null;
  /** Why it isn't. */
  problem: unknown;
  onRetry: () => void;
  onAdd: () => void;
  onEdit: (audience: Audience) => void;
}) {
  const title = useId();
  const change = useChangeAudiences(source.id);
  const [removing, setRemoving] = useState<Audience | null>(null);
  const move = (audience: Audience, by: -1 | 1) => change.mutate((list) => moveAudience(list, audience.id, by), { onError: (error) => toast.error(`Couldn’t move ${audience.name}`, { description: queryErrorText(error) }) });
  const remove = (audience: Audience) =>
    change.mutate((list) => list.filter((each) => each.id !== audience.id), {
      onSuccess: () => {
        toast.success(`Removed ${audience.name}`);
        setRemoving(null);
      },
      onError: (error) => toast.error(`Couldn’t remove ${audience.name}`, { description: queryErrorText(error) }),
    });

  return (
    <section aria-labelledby={title} className={COLUMN}>
      <SectionTitle
        id={title}
        action={
          <Button variant="outline" size="sm" onClick={onAdd}>
            Add audience
          </Button>
        }
      >
        Who gets which view
      </SectionTitle>
      <p className="text-sm text-muted-foreground">
        People who can read {source.folder.name}, and their agents. Each gets the first view here that has one of their team folders.
      </p>
      {problem ? (
        <p role="alert" className="flex items-center gap-2 pt-2 text-sm text-muted-foreground">
          The people didn’t load.
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </p>
      ) : null}
      <ul className="pt-1.5">
        {[...audiences, null].map((audience, index) => {
          const theirs = people?.filter((each) => (each.audience?.id ?? null) === (audience?.id ?? null)).map((each) => each.person.name);
          return (
            <li key={audience?.id ?? "everyone"} onPointerEnter={showCutText} className="flex min-h-14 items-center gap-3 border-b border-line-subtle px-1 py-2 last:border-b-0">
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-2 text-[15px] leading-[22px] text-foreground">
                  <AudienceSquares audience={audience} teams={teams} />
                  <span {...CUT} className="min-w-0 truncate">
                    {audience?.name ?? restName(audiences)}
                  </span>
                </p>
                {theirs ? <Names names={theirs} /> : problem ? null : <Skeleton className="mt-1.5 h-2.5 w-40" />}
              </div>
              {audience ? (
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for ${audience.name}`} />}>
                    <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    <DropdownMenuItem onClick={() => onEdit(audience)}>Edit name and team folders</DropdownMenuItem>
                    <DropdownMenuItem disabled={index === 0 || change.isPending} onClick={() => move(audience, -1)}>
                      Move up: more open
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={index === audiences.length - 1 || change.isPending} onClick={() => move(audience, 1)}>
                      Move down: less open
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => setRemoving(audience)}>
                      Remove
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </li>
          );
        })}
      </ul>
      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>What it sees of every column is deleted with it. Its people get the next view that has one of their team folders, or what everyone else sees.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" loading={change.isPending} onClick={() => removing && remove(removing)}>
              Remove
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** "Dana Brooks, Sam Taylor and 12 more", and all of them on a click. */
function Names({ names }: { names: readonly string[] }) {
  const [all, setAll] = useState(false);
  const more = names.length - NAMED;
  if (names.length === 0) return <p className="text-xs text-muted-foreground">Nobody now</p>;
  if (more <= 1) return <p className="text-xs text-muted-foreground">{names.join(", ")}</p>;
  return (
    <p className={cn("text-xs text-muted-foreground", all && "max-h-40 overflow-y-auto")}>
      {all ? names.join(", ") : names.slice(0, NAMED).join(", ")}{" "}
      <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="rounded-sm underline decoration-border-focus underline-offset-2 outline-none hover:text-foreground focus-visible:text-foreground">
        {all ? "Show fewer" : `and ${more.toLocaleString("en-US")} more`}
      </button>
    </p>
  );
}
