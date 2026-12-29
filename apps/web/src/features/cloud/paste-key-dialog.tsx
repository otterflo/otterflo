import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { Add01Icon, AlertCircleIcon, ClipboardIcon, HugeiconsIcon, WifiDisconnected01Icon } from "@otterflo/ui/lib/icons";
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
    <DialogContent className="sm:max-w-[580px]">
      <DialogHeader>
        <DialogTitle>Paste a key</DialogTitle>
        <DialogDescription>For a server where you can’t sign in to app.otterflo.com in a browser.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line-raised px-3.5 py-3">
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
      <form
        className="flex flex-col gap-2"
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
          size="lg"
        />
        {problem ? (
          <p id={hintId} className={cn("flex items-start gap-1.5 text-xs", problem.tone === "warning" ? "text-foreground" : "text-destructive")}>
            <HugeiconsIcon icon={problem.tone === "warning" ? WifiDisconnected01Icon : AlertCircleIcon} strokeWidth={2} aria-hidden className="mt-px size-3.5 shrink-0" />
            {problem.text}
          </p>
        ) : (
          <p id={hintId} className="text-xs text-muted-foreground">
            It works on one server. This server keeps it sealed; agents never see it.
          </p>
        )}
      </form>
      <DialogFooter>
        <span className="mr-auto text-xs text-muted-foreground">Checked with Otterflo Cloud before it’s kept.</span>
        <DialogClose render={<Button variant="outline" shortcut="escape" disabled={paste.isPending} />}>Cancel</DialogClose>
        <Button shortcut="mod+enter" loading={paste.isPending} disabled={!key.trim()} onClick={submit}>
          Check and link
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function StepArrow() {
  return (
    <svg aria-hidden width="18" height="10" viewBox="0 0 40 12" className="shrink-0" fill="none" stroke="var(--line-number)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 6H36M32 2L36 6L32 10" />
    </svg>
  );
}
