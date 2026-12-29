import { useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@otterflo/ui/components/input-group";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowRight02Icon, Cancel01Icon, Copy01Icon, HugeiconsIcon, LockIcon, RefreshIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { WorkspaceSummary } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { at, urlIn, workspaceUrlPrefix } from "@/lib/links";
import { slugProblemText, typedSlug, useSlugCheck, type SlugCheckState } from "./slug-check";

/*
 * The Workspace URL field in Settings › General (W88, W88b, W88c): the app's own address in gray,
 * then the slug. Checked as it's typed; saving asks first, since every link carries it. Owners
 * and admins change it; everyone else sees it with a lock.
 */

function copyAddress(slug: string): void {
  void navigator.clipboard
    .writeText(urlIn(slug, at.home()))
    .then(() => toast.success("Workspace URL copied"))
    .catch(() => toast.error("Couldn't copy the workspace URL"));
}

function CopyButton({ slug }: { slug: string }) {
  return (
    <Button variant="outline" size="icon" aria-label="Copy the workspace URL" className="shrink-0" onClick={() => copyAddress(slug)}>
      <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.5} />
    </Button>
  );
}

/** Under the field: Available (and what it replaces), or why not. */
export function SlugCheckLine({ check, current }: { check: SlugCheckState; current?: string }) {
  if (check.kind === "available") {
    return (
      <span className="flex items-center gap-1 text-xs">
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-success" />
        <span className="font-medium text-success">Available</span>
        {current ? <span className="text-muted-foreground">· now /w/{current}</span> : null}
      </span>
    );
  }
  if (check.kind === "problem") {
    return (
      <span className="flex items-center gap-1 text-xs font-medium text-destructive" role="alert">
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} aria-hidden className="size-3.5" />
        {slugProblemText(check.problem)}
      </span>
    );
  }
  if (check.kind === "checking") return <span className="text-xs text-muted-foreground">Checking</span>;
  return null;
}

/** The gray `app.otterflo.com/w/` and the slug, in one field. */
export function SlugInput({
  id,
  value,
  onChange,
  invalid,
  onEnter,
  onEscape,
  autoFocus,
  className,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  invalid?: boolean;
  onEnter?: () => void;
  onEscape?: () => void;
  autoFocus?: boolean;
  className?: string;
}) {
  return (
    <InputGroup className={cn("gap-0 overflow-hidden pl-0", invalid && "border-destructive", className)}>
      {/* A long address of a server of one's own gives way to the name, which is what is written here. */}
      <InputGroupAddon className="h-full min-w-0 shrink border-r border-input bg-muted px-2.5">
        <span className="min-w-0 truncate" title={workspaceUrlPrefix()}>
          {workspaceUrlPrefix()}
        </span>
      </InputGroupAddon>
      <InputGroupInput
        id={id}
        value={value}
        maxLength={48}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        aria-invalid={invalid || undefined}
        className="min-w-24 pl-2.5 max-sm:text-md"
        onChange={(event) => onChange(typedSlug(event.target.value))}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && onEnter) {
            event.preventDefault();
            onEnter();
          } else if (event.key === "Escape" && onEscape) {
            event.preventDefault();
            onEscape();
          }
        }}
      />
    </InputGroup>
  );
}

/** W88's row control. `save` changes the slug (PATCH /v1/workspaces/:id). */
export function WorkspaceUrlField({
  workspace,
  manage,
  save,
}: {
  workspace: Pick<WorkspaceSummary, "id" | "name" | "slug">;
  manage: boolean;
  save: (slug: string) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState(workspace.slug);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const check = useSlugCheck(draft, { current: workspace.slug, workspaceId: workspace.id });
  const changed = draft !== workspace.slug;
  const ready = changed && (check.kind === "available" || check.kind === "unchecked");

  if (!manage) {
    return (
      <div className="flex w-[420px] items-center gap-2">
        <div className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md bg-muted px-2.5 text-sm text-muted-foreground">
          <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">
            {workspaceUrlPrefix()}
            <span className="text-foreground">{workspace.slug}</span>
          </span>
        </div>
        <CopyButton slug={workspace.slug} />
      </div>
    );
  }

  const cancel = () => {
    setDraft(workspace.slug);
    setRefused(null);
  };

  async function confirm() {
    setSaving(true);
    try {
      await save(draft);
      setConfirming(false);
      toast.success("Workspace URL changed", { description: `Old links to /w/${workspace.slug} still open it.` });
    } catch (error) {
      setConfirming(false);
      setRefused(isApiError(error, "conflict") ? "Taken" : error instanceof Error ? error.message : "Couldn't change it. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ShortcutScope className="flex w-[420px] flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <SlugInput
          id="workspace-url"
          value={draft}
          invalid={check.kind === "problem" || refused !== null}
          onChange={(next) => {
            setDraft(next);
            setRefused(null);
          }}
          onEnter={() => ready && setConfirming(true)}
          onEscape={cancel}
        />
        <CopyButton slug={workspace.slug} />
      </div>
      {changed ? (
        <div className="flex min-h-7 items-center gap-2">
          <span className="min-w-0 flex-1">
            {refused ? (
              <span className="flex items-center gap-1 text-xs font-medium text-destructive" role="alert">
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} aria-hidden className="size-3.5" />
                {refused}
              </span>
            ) : (
              <SlugCheckLine check={check} current={workspace.slug} />
            )}
          </span>
          <Button variant="ghost" size="sm" onClick={cancel}>
            Cancel
          </Button>
          <Button size="sm" shortcut="mod+enter" disabled={!ready} onClick={() => setConfirming(true)}>
            Save
          </Button>
        </div>
      ) : null}
      <ConfirmChange
        open={confirming}
        from={workspace.slug}
        to={draft}
        workspaceName={workspace.name}
        saving={saving}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void confirm()}
      />
    </ShortcutScope>
  );
}

/** W88's dialog: the old address and the new, and that the old one keeps working, forever. */
function ConfirmChange({
  open,
  from,
  to,
  workspaceName,
  saving,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  from: string;
  to: string;
  workspaceName: string;
  saving: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && !saving && onCancel()}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-[440px]">
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle>Change the workspace URL?</AlertDialogTitle>
        </AlertDialogHeader>
        <div className="flex min-w-0 flex-col gap-2.5 rounded-lg bg-muted px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2.5 text-sm">
            <span className="min-w-0 truncate rounded-md border border-border bg-background px-2 py-0.5 text-muted-foreground">/w/{from}</span>
            <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate rounded-md border border-link bg-background px-2 py-0.5 font-medium">/w/{to}</span>
          </div>
          <span className="flex items-center gap-1.5 text-xs font-medium text-success">
            <HugeiconsIcon icon={RefreshIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
            Old address redirects forever
          </span>
        </div>
        <AlertDialogDescription className="flex flex-col gap-1 text-left">
          <span className="text-foreground">Old links to /w/{from} will still open this workspace.</span>
          <span>
            “{from}” stays with {workspaceName}. No other workspace can take it.
          </span>
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel shortcut="escape" disabled={saving}>
            Cancel
          </AlertDialogCancel>
          {/* AlertDialogAction doesn't close itself here: the dialog closes once the change is saved. */}
          <Button shortcut="mod+enter" loading={saving} onClick={onConfirm}>
            Change URL
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
