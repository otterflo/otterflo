import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@otterflo/ui/components/dialog";
import { toast } from "@otterflo/ui/components/sonner";
import { Download04Icon, HugeiconsIcon, Key01Icon, SquareLock01Icon, Note01Icon, UserIcon } from "@otterflo/ui/lib/icons";
import { useSignOut } from "@/lib/api/queries";
import { cloudLinkQuery, downloadStorageKey, isReauthenticate, storageKeyQuery, useKeptStorageKey } from "./api";
import { DiagramArrow } from "./cloud-bits";
import { currentVersion } from "./format";

/**
 * W135b: back up the storage key, right after a server admin turns storage on (and from the
 * "no backup yet" banner). Download it (a sign-in within the last 10 minutes; each download is
 * recorded) or export it on the server, then say a copy is kept outside the server. "Later" is
 * allowed: the banner stays until someone confirms.
 */
export function BackupDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open ? <BackupContent onClose={onClose} /> : null}
    </Dialog>
  );
}

function BackupContent({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const link = useQuery(cloudLinkQuery());
  const key = useQuery(storageKeyQuery());
  const kept = useKeptStorageKey();
  const signOut = useSignOut();
  const [checked, setChecked] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [reauth, setReauth] = useState(false);
  const version = key.data ? currentVersion(key.data) : null;
  const host = link.data?.server?.host ?? "this server";

  const download = () => {
    setDownloading(true);
    downloadStorageKey()
      .then(() => toast.success("The storage key is downloaded", { description: "Keep it in a password manager or an offline copy, then tick the box." }))
      .catch((error: unknown) => {
        if (isReauthenticate(error)) setReauth(true);
        else toast.error("Couldn’t download the storage key", { description: error instanceof Error ? error.message : undefined });
      })
      .finally(() => setDownloading(false));
  };

  const signInAgain = () => {
    const back = `${window.location.pathname}${window.location.pathname.endsWith("/storage") ? "?backup=1" : ""}`;
    signOut.mutate(undefined, { onSettled: () => void navigate({ to: "/sign-in", search: { redirect: back } }) });
  };

  return (
    <DialogContent className="gap-0 p-0 sm:max-w-[560px]" showCloseButton={false}>
      <div className="flex items-start gap-3 px-5 pt-5 pb-1">
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-foreground text-background">
          <HugeiconsIcon icon={Key01Icon} strokeWidth={1.8} className="size-4.5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="font-sans text-base leading-[22px] tracking-normal">Back up the storage key</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            Files are encrypted on this server before they go to Otterflo Cloud. This key is the only way to open them.
          </DialogDescription>
        </div>
      </div>
      <div aria-hidden className="flex items-center justify-center gap-2.5 px-5 pt-5 pb-1">
        <span className="flex w-30 shrink-0 flex-col items-center gap-1.5">
          <span className="flex size-10 items-center justify-center rounded-lg bg-muted text-foreground">
            <HugeiconsIcon icon={Key01Icon} strokeWidth={1.7} className="size-5" />
          </span>
          <span className="text-xs font-medium text-foreground">On this server</span>
        </span>
        <DiagramArrow width={70} above={<span className="text-2xs text-muted-foreground">a copy</span>} />
        <span className="flex w-37.5 shrink-0 flex-col items-center gap-1.5">
          <span className="flex size-10 items-center justify-center rounded-lg bg-tint text-tint-foreground">
            <HugeiconsIcon icon={SquareLock01Icon} strokeWidth={1.7} className="size-5" />
          </span>
          <span className="text-xs font-medium text-foreground">A password manager</span>
        </span>
        <span className="pb-5 text-xs text-muted-foreground">or</span>
        <span className="flex w-30 shrink-0 flex-col items-center gap-1.5">
          <span className="flex size-10 items-center justify-center rounded-lg bg-tint text-tint-foreground">
            <HugeiconsIcon icon={Note01Icon} strokeWidth={1.7} className="size-5" />
          </span>
          <span className="text-xs font-medium text-foreground">An offline copy</span>
        </span>
      </div>
      <div className="flex flex-col gap-2.5 px-5 pt-4">
        {reauth ? (
          <div className="flex items-center gap-3 rounded-lg border border-border bg-background py-3 pr-3 pl-4">
            <HugeiconsIcon icon={UserIcon} strokeWidth={1.7} aria-hidden className="size-4.5 shrink-0 text-foreground" />
            <span className="min-w-0 flex-1 text-sm text-foreground">Sign in again to download the storage key</span>
            <Button className="h-7 shrink-0 px-2.5" loading={signOut.isPending} onClick={signInAgain}>
              Sign in
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-3 rounded-lg border border-border px-3.5 py-3">
            <span className="flex min-w-0 flex-1 flex-col gap-px">
              <span className="truncate text-sm font-medium text-foreground">storage-key · {host}</span>
              <span className="text-xs text-muted-foreground">{version ? `v${version} · ` : ""}each download is recorded</span>
            </span>
            <Button className="h-8 shrink-0 px-3" loading={downloading} disabled={key.data?.encryption === "off"} onClick={download}>
              <HugeiconsIcon icon={Download04Icon} strokeWidth={2} data-icon="inline-start" className="size-3.25" />
              Download the storage key
            </Button>
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-xs text-muted-foreground">Or on the server</span>
          <code className="flex min-w-0 flex-1 rounded-sm bg-muted px-2 py-1.5 font-mono text-xs text-foreground">otterflo-storage key export</code>
        </div>
        <label className="flex cursor-pointer items-center gap-2.5 pt-1.5">
          <Checkbox checked={checked} onCheckedChange={(next) => setChecked(next === true)} />
          <span className="text-sm text-foreground">I kept a copy outside this server. If I lose it, nobody can open these files.</span>
        </label>
      </div>
      <div className="mt-5 flex items-center gap-2 rounded-b-xl border-t border-border bg-sidebar px-5 py-3">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">A server restored from a backup needs this same key.</span>
        <Button variant="outline" className="h-8 px-3" onClick={onClose}>
          Later
        </Button>
        <Button
          className="h-8 px-3"
          disabled={!checked || version === null}
          loading={kept.isPending}
          onClick={() =>
            version !== null &&
            kept.mutate(version, {
              onSuccess: () => {
                toast.success("The storage key is backed up");
                onClose();
              },
              onError: (error) => toast.error("Couldn’t save that", { description: error instanceof Error ? error.message : undefined }),
            })
          }
        >
          Done
        </Button>
      </div>
    </DialogContent>
  );
}
