import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@otterflo/ui/components/dialog";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowRight02Icon,
  Cancel01Icon,
  Delete02Icon,
  HexagonIcon,
  HugeiconsIcon,
  RepeatIcon,
  Tick02Icon,
  VaultIcon,
  ViewOffSlashIcon,
} from "@otterflo/ui/lib/icons";
import { useDeleteSecret, useUpdateSecret } from "./api";
import { cleanValue, scopeText, usesSummary, valueProblem } from "./format";
import { ValueField } from "./secret-dialog";
import type { Secret } from "./types";

/*
 * A secret on the right (W117c): its value hidden for good (Replace value puts in a new one),
 * where it goes and where it never does, where it works and which runs get it (Change), and
 * Delete. Owners and admins change it; members only read.
 */

const NEVER = ["Files", "Chats", "Logs show ••••", "Commits"] as const;

export function SecretPanel({
  secret,
  workspaceId,
  manage,
  justSaved,
  onClose,
  onChange,
  onSaved,
  onDeleted,
}: {
  secret: Secret;
  workspaceId: string;
  /** An owner or admin: Replace value, Change and Delete show. */
  manage: boolean;
  /** Saved a moment ago here: the header says so (W117c's "Saved"). */
  justSaved: boolean;
  onClose: () => void;
  /** Opens W117b without Name and Value, at where it works or which runs use it. */
  onChange: (focus: "scope" | "uses") => void;
  onSaved: (secret: Secret) => void;
  onDeleted: (secret: Secret) => void;
}) {
  const [replacing, setReplacing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      onClose();
    }
  };
  return (
    <>
      <aside
        aria-label={`Secret ${secret.name}`}
        onKeyDown={onKeyDown}
        className="fixed top-[38px] right-0 bottom-0 z-30 flex w-[440px] max-w-[calc(100%-3rem)] flex-col border-l border-border bg-background shadow-[-12px_0_32px_rgb(14_15_18/0.08)]"
      >
        <header className="flex h-13 shrink-0 items-center gap-2.5 border-b border-border pr-3 pl-5">
          <h2 className="min-w-0 flex-1 truncate font-mono text-sm leading-5 font-medium text-foreground">{secret.name}</h2>
          {justSaved ? (
            <span role="status" className="flex h-[22px] shrink-0 items-center gap-1 rounded-[5px] bg-success/12 px-[7px] text-xs font-medium text-success">
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2.5} aria-hidden className="size-3" />
              Saved
            </span>
          ) : null}
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose} className="size-7">
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
          </Button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-[22px] overflow-y-auto p-5">
          <HiddenValueCard manage={manage} onReplace={() => setReplacing(true)} />
          <WhereItGoes />
          <div className="flex flex-col rounded-lg border border-border">
            <FactRow label="Works in" action={manage ? () => onChange("scope") : undefined} actionLabel={`Change where ${secret.name} works`}>
              {scopeText(secret.scope)}
            </FactRow>
            <FactRow label="Runs" action={manage ? () => onChange("uses") : undefined} actionLabel={`Change which runs get ${secret.name}`}>
              {usesSummary(secret)}
            </FactRow>
          </div>
          {manage ? (
            <button
              type="button"
              onClick={() => setDeleting(true)}
              className="flex w-fit items-center gap-1.5 rounded-sm text-sm font-medium text-destructive outline-none hover:underline focus-visible:underline"
            >
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
              Delete secret
            </button>
          ) : null}
        </div>
      </aside>
      {manage ? (
        <>
          <ReplaceValueDialog open={replacing} onOpenChange={setReplacing} secret={secret} workspaceId={workspaceId} onSaved={onSaved} />
          <DeleteSecretDialog open={deleting} onOpenChange={setDeleting} secret={secret} workspaceId={workspaceId} onDeleted={onDeleted} />
        </>
      ) : null}
    </>
  );
}

/** "The value is hidden for good", on the sidebar gray, with Replace value for owners and admins. */
export function HiddenValueCard({ manage, onReplace }: { manage: boolean; onReplace: () => void }) {
  return (
    <section aria-label="The value" className="flex flex-col items-center gap-3 rounded-xl border border-border bg-sidebar px-5 py-[22px] text-center">
      <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-[14px] bg-foreground">
        <HugeiconsIcon icon={VaultIcon} strokeWidth={1.5} className="size-6 text-background" />
      </span>
      <h3 className="text-md leading-5 font-semibold text-foreground">The value is hidden for good</h3>
      <p className="text-sm text-muted-foreground">
        {manage ? "Nobody can see it again, you included. To change it, put in a new one." : "Nobody can see it again. Owners and admins can put in a new one."}
      </p>
      {manage ? (
        <Button variant="outline" onClick={onReplace} className="h-[30px]">
          <HugeiconsIcon icon={RepeatIcon} strokeWidth={2} data-icon="inline-start" className="size-[13px]" />
          Replace value
        </Button>
      ) : null}
    </section>
  );
}

/** Where it goes (W117c): the vault, then the run while it runs; never files, chats, logs or commits. */
export function WhereItGoes() {
  return (
    <section aria-labelledby="secret-where" className="flex flex-col gap-2.5">
      <h3 id="secret-where" className="text-sm font-semibold text-foreground">
        Where it goes
      </h3>
      <div className="flex items-center gap-2">
        <Stop icon={<HugeiconsIcon icon={VaultIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />}>Vault</Stop>
        <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.75} aria-label="goes to" className="size-[18px] text-success" />
        <Stop icon={<HugeiconsIcon icon={HexagonIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />}>The run, while it runs</Stop>
      </div>
      <ul aria-label="Never goes to" className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
        {NEVER.map((place) => (
          <li key={place} className="flex items-center gap-[5px] text-xs text-muted-foreground">
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2.25} aria-hidden className="size-[13px] text-destructive" />
            {place}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Stop({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex h-8 items-center gap-1.5 rounded-md border border-border px-[9px] text-xs font-medium text-foreground">
      {icon}
      {children}
    </span>
  );
}

function FactRow({ label, children, action, actionLabel }: { label: string; children: ReactNode; action?: () => void; actionLabel: string }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-border px-3 py-2.5 last:border-b-0">
      <span className="w-21 shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 text-sm text-foreground">{children}</span>
      {action ? (
        <button
          type="button"
          aria-label={actionLabel}
          onClick={action}
          className="shrink-0 rounded-sm text-xs font-medium text-primary outline-none hover:underline focus-visible:underline"
        >
          Change
        </button>
      ) : null}
    </div>
  );
}

/** Replace value: a new value only, shown while typed. The old one is gone for good once it saves. */
function ReplaceValueDialog({
  open,
  onOpenChange,
  secret,
  workspaceId,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  secret: Secret;
  workspaceId: string;
  onSaved: (secret: Secret) => void;
}) {
  const update = useUpdateSecret(workspaceId);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reset = (next: boolean) => {
    if (!next) {
      setValue("");
      setError(null);
    }
    onOpenChange(next);
  };
  async function submit() {
    const problem = valueProblem(value);
    if (problem) {
      setError(problem);
      return;
    }
    try {
      const saved = await update.mutateAsync({ secretId: secret.id, input: { value: cleanValue(value) } });
      reset(false);
      onSaved(saved);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't save. Try again.");
    }
  }
  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent className="gap-0 p-0 sm:max-w-[480px]">
        <div className="flex flex-col gap-1 px-5 pt-5 pr-12 pb-1">
          <DialogTitle className="font-sans text-base leading-[22px] tracking-normal">Replace the value</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            Runs that start after this get the new value of <span className="font-mono text-foreground">{secret.name}</span>.
          </DialogDescription>
        </div>
        <form
          id="secret-value-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex px-5 pt-4 pb-1"
        >
          {open ? (
            <ValueField
              label="New value"
              autoFocus
              value={value}
              error={error ?? undefined}
              onChange={(next) => {
                setValue(next);
                if (error) setError(null);
              }}
            />
          ) : null}
        </form>
        <div className="mt-4 flex items-center gap-2 rounded-b-xl border-t border-border bg-sidebar px-5 py-3">
          <HugeiconsIcon icon={ViewOffSlashIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">After saving, the value is hidden for good.</span>
          <DialogClose render={<Button variant="outline" disabled={update.isPending} />}>Cancel</DialogClose>
          <Button type="submit" form="secret-value-form" shortcut="mod+enter" loading={update.isPending}>
            Replace value
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Delete, after asking: runs that start later don't get it; runs going now keep it until they end. */
function DeleteSecretDialog({
  open,
  onOpenChange,
  secret,
  workspaceId,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  secret: Secret;
  workspaceId: string;
  onDeleted: (secret: Secret) => void;
}) {
  const remove = useDeleteSecret(workspaceId);
  // Keep the name on screen while the dialog closes, after the secret is gone from the list.
  const shown = useRef(secret);
  if (open) shown.current = secret;
  const current = shown.current;
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-[440px]">
        <AlertDialogHeader className="place-items-start text-left">
          <div className="flex items-center gap-3">
            <AlertDialogMedia className="mb-0 bg-destructive/10 text-destructive">
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
            </AlertDialogMedia>
            <AlertDialogTitle>
              Delete <span className="font-mono">{current.name}</span>?
            </AlertDialogTitle>
          </div>
          <AlertDialogDescription>
            Runs that start after this won’t get it. Runs going now keep it until they end. Its value is deleted with it; the record of which runs used it stays.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            shortcut="mod+backspace"
            loading={remove.isPending}
            onClick={() =>
              remove.mutate(current.id, {
                onSuccess: () => {
                  // AlertDialogAction doesn't close the dialog on its own.
                  onOpenChange(false);
                  toast.success(`Deleted ${current.name}`);
                  onDeleted(current);
                },
                onError: (error) => toast.error("Couldn't delete the secret", { description: error.message }),
              })
            }
          >
            Delete secret
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
