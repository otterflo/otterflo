import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@otterflo/ui/components/dialog";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { Add01Icon, AlertCircleIcon, ClipboardIcon, HugeiconsIcon, Key01Icon, WifiDisconnected01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { usePasteKey } from "./api";
import { CloudTile } from "./cloud-bits";
import { looksLikeKey, maskKey, pasteProblem } from "./format";

/**
 * W128: Paste a key instead, for a server whose admin can't sign in to app.otterflo.com in a
 * browser on it. Where the key comes from, the field, and the line under it when the cloud says
 * no, the key belongs to another server, or the cloud can't be reached. Nothing is kept then.
 */
export function PasteKeyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open ? <PasteKeyContent onClose={onClose} /> : null}
    </Dialog>
  );
}

function PasteKeyContent({ onClose }: { onClose: () => void }) {
  const paste = usePasteKey();
  const fieldId = useId();
  const hintId = useId();
  const [key, setKey] = useState("");
  // A whole key pasted in shows masked; any key press then starts it over.
  const masked = looksLikeKey(key);
  const problem = paste.isError ? pasteProblem(paste.error) : null;

  const submit = () => {
    if (!key.trim() || paste.isPending) return;
    paste.mutate(key.trim(), {
      onSuccess: () => {
        toast.success("This server is linked");
        onClose();
      },
    });
  };

  return (
    <DialogContent className="gap-0 p-0 sm:max-w-[560px]">
      <div className="flex items-start gap-3 px-5 pt-5 pb-1 pr-12">
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground">
          <HugeiconsIcon icon={Key01Icon} strokeWidth={1.6} className="size-4.5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="font-sans text-base leading-[22px] tracking-normal">Paste a key</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">For a server where you can’t sign in to app.otterflo.com in a browser.</DialogDescription>
        </div>
      </div>
      <div className="px-5 pt-4">
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border px-3.5 py-3">
          <span className="flex shrink-0 items-center gap-2">
            <CloudTile size={26} />
            <span className="flex flex-col">
              <span className="text-xs font-medium text-foreground">Linked servers</span>
              <span className="text-2xs text-muted-foreground">app.otterflo.com</span>
            </span>
          </span>
          <StepArrow />
          <span className="flex shrink-0 items-center gap-2">
            <span aria-hidden className="flex size-6.5 items-center justify-center rounded-[7px] bg-muted text-foreground">
              <HugeiconsIcon icon={Add01Icon} strokeWidth={2} className="size-3.5" />
            </span>
            <span className="text-xs font-medium text-foreground">Add a server with a key</span>
          </span>
          <StepArrow />
          <span className="flex shrink-0 items-center gap-2">
            <span aria-hidden className="flex size-6.5 items-center justify-center rounded-[7px] bg-muted text-foreground">
              <HugeiconsIcon icon={ClipboardIcon} strokeWidth={1.8} className="size-3.5" />
            </span>
            <span className="text-xs font-medium text-foreground">Paste it here</span>
          </span>
        </div>
      </div>
      <form
        className="flex flex-col gap-2 px-5 pt-4.5"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label htmlFor={fieldId} className="text-sm font-medium text-foreground">
          Otterflo Cloud key
        </label>
        <Input
          id={fieldId}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder="ofck_live_…"
          aria-describedby={hintId}
          aria-invalid={problem?.tone === "destructive" || undefined}
          value={masked ? maskKey(key) : key}
          onChange={(event) => {
            if (masked) return;
            setKey(event.target.value);
            if (paste.isError) paste.reset();
          }}
          onPaste={(event) => {
            event.preventDefault();
            setKey(event.clipboardData.getData("text").trim());
            if (paste.isError) paste.reset();
          }}
          onKeyDown={(event) => {
            if (!masked || event.key === "Enter" || event.key === "Tab" || event.metaKey || event.ctrlKey) return;
            // Typing into a masked key starts it over.
            event.preventDefault();
            setKey(event.key.length === 1 ? event.key : "");
            if (paste.isError) paste.reset();
          }}
          className={cn("h-9 font-mono text-sm", problem?.tone === "warning" && "border-border")}
        />
        {problem ? (
          <p id={hintId} className={cn("flex items-start gap-1.5 text-xs", problem.tone === "warning" ? "text-warning" : "text-destructive")}>
            <HugeiconsIcon icon={problem.tone === "warning" ? WifiDisconnected01Icon : AlertCircleIcon} strokeWidth={2} aria-hidden className="mt-px size-3.5 shrink-0" />
            {problem.text}
          </p>
        ) : (
          <p id={hintId} className="text-xs text-muted-foreground">
            It works on one server. This server keeps it sealed; agents never see it.
          </p>
        )}
      </form>
      <div className="mt-5 flex items-center gap-2 rounded-b-xl border-t border-border bg-sidebar px-5 py-3">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">Checked with Otterflo Cloud before it’s kept.</span>
        <DialogClose render={<Button variant="outline" className="h-8 px-3" disabled={paste.isPending} />}>Cancel</DialogClose>
        <Button className="h-8 px-3" loading={paste.isPending} disabled={!key.trim()} onClick={submit}>
          Check and link
        </Button>
      </div>
    </DialogContent>
  );
}

function StepArrow() {
  return (
    <svg aria-hidden width="18" height="10" viewBox="0 0 40 12" className="shrink-0" fill="none" stroke="var(--color-border-focus)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 6H36M32 2L36 6L32 10" />
    </svg>
  );
}
