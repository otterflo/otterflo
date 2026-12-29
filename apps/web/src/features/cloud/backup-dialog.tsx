import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { Checkbox } from "@otterflo/ui/components/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import { toast } from "@otterflo/ui/components/sonner";
import { Download04Icon, HugeiconsIcon, Key01Icon, SquareLock01Icon, Note01Icon, UserIcon } from "@otterflo/ui/lib/icons";
import { desktopBridge } from "@/features/desktop/bridge";
import { addAccount } from "@/features/desktop/sign-in";
import { useSignOut } from "@/lib/api/queries";
import { cloudLinkQuery, downloadStorageKey, isReauthenticate, storageKeyQuery, useKeptStorageKey } from "./api";
import { CommandBox, DiagramArrow } from "./cloud-bits";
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
    const app = desktopBridge();
    if (app) {
      // The app's session is its own, so it signs in its own way: a new one, for this account. Nothing
      // waits for it here, because a browser tab that is closed never answers.
      void addAccount(app, { announce: true }).then((account) => {
        if (account) setReauth(false);
      });
      return;
    }
    const back = `${window.location.pathname}${window.location.pathname.endsWith("/storage") ? "?backup=1" : ""}`;
    // Not a callback of `mutate`: that one is dropped when the dialog closes before the server answers,
    // and the page would stay open with nobody signed in.
    void signOut
      .mutateAsync()
      .catch(() => undefined)
      .then(() => navigate({ to: "/sign-in", search: { redirect: back } }));
  };

  return (
    <DialogContent className="sm:max-w-[560px]" showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>Back up the storage key</DialogTitle>
        <DialogDescription>Files are encrypted on this server before they go to Otterflo Cloud. This key is the only way to open them.</DialogDescription>
      </DialogHeader>
      <div aria-hidden className="flex items-center justify-center gap-2.5 py-1">
        <span className="flex max-w-30 min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
          <span className="flex size-10 items-center justify-center rounded-lg bg-muted text-foreground">
            <HugeiconsIcon icon={Key01Icon} strokeWidth={1.7} className="size-5" />
          </span>
          <span className="text-xs font-medium text-foreground">On this server</span>
        </span>
        <DiagramArrow width={70} above={<span className="text-2xs text-muted-foreground">a copy</span>} />
        <span className="flex max-w-37.5 min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
          <span className="flex size-10 items-center justify-center rounded-lg bg-tint text-tint-foreground">
            <HugeiconsIcon icon={SquareLock01Icon} strokeWidth={1.7} className="size-5" />
          </span>
          <span className="text-xs font-medium text-foreground">A password manager</span>
        </span>
        <span className="pb-5 text-xs text-muted-foreground">or</span>
        <span className="flex max-w-30 min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
          <span className="flex size-10 items-center justify-center rounded-lg bg-tint text-tint-foreground">
            <HugeiconsIcon icon={Note01Icon} strokeWidth={1.7} className="size-5" />
          </span>
          <span className="text-xs font-medium text-foreground">An offline copy</span>
        </span>
      </div>
      <div className="flex flex-col gap-2.5">
        {reauth ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line-raised px-3.5 py-3">
            <HugeiconsIcon icon={UserIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-[1_1_200px] text-sm text-foreground">Sign in again to download the storage key</span>
            <Button variant="outline" loading={signOut.isPending} onClick={signInAgain}>
              Sign in
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line-raised px-3.5 py-3">
            <span className="flex min-w-0 flex-[1_1_200px] flex-col gap-px">
              <span className="text-sm font-medium wrap-anywhere text-foreground">storage-key · {host}</span>
              <span className="text-xs text-muted-foreground">{version ? `v${version} · ` : ""}each download is recorded</span>
            </span>
            <Button variant="outline" loading={downloading} disabled={key.data?.encryption === "off"} onClick={download}>
              <HugeiconsIcon icon={Download04Icon} strokeWidth={1.75} data-icon="inline-start" />
              Download the storage key
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <span className="shrink-0 text-xs text-muted-foreground">Or on the server</span>
          <CommandBox command="otterflo-storage key export" className="flex-[1_1_240px]" />
        </div>
        <label className="flex cursor-default items-center gap-2.5 pt-1.5">
          <Checkbox checked={checked} onCheckedChange={(next) => setChecked(next === true)} />
          <span className="text-sm text-foreground">I kept a copy outside this server. If I lose it, nobody can open these files.</span>
        </label>
      </div>
      <DialogFooter>
        <span className="mr-auto text-xs text-muted-foreground">A server restored from a backup needs this same key.</span>
        <Button variant="outline" onClick={onClose}>
          Later
        </Button>
        <Button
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
      </DialogFooter>
    </DialogContent>
  );
}
