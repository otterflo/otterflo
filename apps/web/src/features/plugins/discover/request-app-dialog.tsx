import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { FieldError } from "@otterflo/ui/components/field";
import { Input } from "@otterflo/ui/components/input";
import { Label } from "@otterflo/ui/components/label";
import { toast } from "@otterflo/ui/components/sonner";
import { Textarea } from "@otterflo/ui/components/textarea";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useRequestApp, useRequestNewApp } from "../api";
import type { CatalogEntry } from "../types";

/** The most characters a request's reason keeps (the API's limit). */
export const REASON_MAX = 280;

/**
 * Request an app (P12's link, for an app not in the catalog): its name and why, sent to the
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
        onError: (error) => toast.error("Couldn't send it", { description: error instanceof Error ? error.message : undefined }),
      },
    );
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[460px]">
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
 * A member asking for an app of the catalog (P13's Ask an admin): the team folder it is for and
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
  const submit = () =>
    ask.mutate(
      { provider: entry.provider, teamId: chosen, reason },
      {
        onSuccess: () => {
          toast.success("Asked the owners and admins", { description: `They get an Inbox item to connect ${entry.name}.` });
          onClose();
        },
        onError: (error) => toast.error("Couldn't ask", { description: error instanceof Error ? error.message : undefined }),
      },
    );
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Ask for {entry.name}</DialogTitle>
          <DialogDescription>An owner or admin connects it for the team folder you pick.</DialogDescription>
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
            <div role="radiogroup" aria-label="For which team folder" className="flex flex-wrap gap-1.5">
              {mine.map((team) => (
                <button
                  key={team.id}
                  type="button"
                  role="radio"
                  aria-checked={team.id === chosen}
                  onClick={() => setTeamId(team.id)}
                  className={`h-7 rounded-md border px-2.5 text-xs outline-none ${team.id === chosen ? "border-primary bg-tint text-primary" : "border-border text-foreground hover:bg-sidebar focus-visible:bg-accent"}`}
                >
                  {team.name}
                </button>
              ))}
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
