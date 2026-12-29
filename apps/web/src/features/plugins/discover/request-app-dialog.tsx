import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { Label } from "@otterflo/ui/components/label";
import { toast } from "@otterflo/ui/components/sonner";
import { Textarea } from "@otterflo/ui/components/textarea";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { useRequestApp, useRequestNewApp } from "../api";
import type { CatalogEntry } from "../types";

/** The most characters a request's reason keeps (the API's limit). */
export const REASON_MAX = 280;

/**
 * Request an app that isn't in the catalog: its name and why, sent to the
 * Otterflo team as hosted feedback of the kind `app_request`.
 */
export function RequestAppDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { workspace } = useActiveWorkspace();
  const send = useRequestNewApp(workspace.id);
  const [name, setName] = useState("");
  const [why, setWhy] = useState("");
  const [missing, setMissing] = useState(false);
  const nameId = useId();
  const whyId = useId();
  const submit = () => {
    if (!name.trim()) {
      setMissing(true);
      return;
    }
    send.mutate(
      { name, why, page: typeof window === "undefined" ? null : window.location.pathname },
      {
        onSuccess: () => {
          toast.success("Request sent", { description: `Thanks. We read every request for a new app.` });
          setName("");
          setWhy("");
          onClose();
        },
        onError: (error) => toast.error("Couldn’t send it", { description: failureText(error, "Try again in a moment.") }),
      },
    );
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Request an app</DialogTitle>
          <DialogDescription>Tell us which app your team needs. We add apps people ask for.</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={nameId}>App</Label>
            <Input
              id={nameId}
              autoFocus
              maxLength={80}
              placeholder="Pipedrive"
              value={name}
              aria-invalid={missing && !name.trim()}
              onChange={(event) => {
                setName(event.target.value);
                setMissing(false);
              }}
            />
            {missing && !name.trim() ? <FieldError>Name the app first.</FieldError> : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={whyId}>
              Why <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea id={whyId} rows={3} maxLength={1000} placeholder="What agents would do with it" value={why} onChange={(event) => setWhy(event.target.value)} />
          </div>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" type="button" />}>Cancel</DialogClose>
            <Button type="submit" loading={send.isPending} shortcut="mod+enter">
              Send
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A member asking for an app of the catalog: the team folder it is for and
 * why. Owners and admins get it in their Inbox and on the app's page.
 */
export function AskForAppDialog({ entry, open, onClose }: { entry: Pick<CatalogEntry, "provider" | "name">; open: boolean; onClose: () => void }) {
  const { workspace } = useActiveWorkspace();
  const teams = useQuery(teamsQuery(workspace.id));
  const mine = (teams.data ?? []).filter((team) => team.isMember || team.isGeneral).sort((a, b) => Number(b.isGeneral) - Number(a.isGeneral));
  const ask = useRequestApp(workspace.id);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const reasonId = useId();
  const chosen = teamId ?? mine.find((team) => !team.isGeneral)?.id ?? mine[0]?.id ?? null;
  const team = mine.find((each) => each.id === chosen);
  const teamPick = useId();
  const submit = () =>
    ask.mutate(
      { provider: entry.provider, teamId: chosen, reason },
      {
        onSuccess: () => {
          toast.success("Asked the owners and admins", { description: `They get an Inbox item to connect ${entry.name}.` });
          onClose();
        },
        onError: (error) => toast.error("Couldn’t ask", { description: failureText(error, "Try again in a moment.") }),
      },
    );
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ask for {entry.name}</DialogTitle>
          <DialogDescription>An owner or admin gets it in their Inbox, and connects it for the team folder you pick.</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {mine.length ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={teamPick}>For</Label>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <ChoiceButton id={teamPick} size="lg" icon={team ? <TeamFolderSquare team={team} size={16} /> : undefined} className="self-start">
                      {team?.name}
                    </ChoiceButton>
                  }
                />
                <DropdownMenuContent className="w-60">
                  <DropdownMenuRadioGroup value={chosen} onValueChange={(next: string) => setTeamId(next)}>
                    {mine.map((each) => (
                      <DropdownMenuRadioItem key={each.id} value={each.id} label={each.name} closeOnClick>
                        <TeamFolderSquare team={each} size={16} />
                        <span className="min-w-0 truncate">{each.name}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={reasonId}>
              Why <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id={reasonId}
              rows={3}
              maxLength={REASON_MAX}
              placeholder="So the weekly report agent can pull deal stages"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" type="button" />}>Cancel</DialogClose>
            <Button type="submit" loading={ask.isPending} shortcut="mod+enter">
              Ask
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
