import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@otterflo/ui/components/dialog";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { CloudIcon, DatabaseIcon, HugeiconsIcon, Tick02Icon, Unlink04Icon } from "@otterflo/ui/lib/icons";
import { isApiError } from "@/lib/http/errors";
import { cloudUsesQuery, useUnlink } from "./api";
import { CommandBox, DiagramArrow, OutLink, ServiceTile } from "./cloud-bits";
import { MOVING_STORAGE_URL } from "./banners";
import { bytesLabel, stopRows } from "./format";
import type { CloudLink } from "./types";

/**
 * W129b: Unlink. While storage isn't in use it confirms, with what stops (app accounts through the
 * cloud, runs on its models, GitHub through its App) and what keeps working. While Otterflo Cloud
 * holds the server's files, it waits: move them to a bucket of your own first.
 */
export function UnlinkDialog({ link, open, onClose }: { link: CloudLink; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      {open ? <UnlinkContent link={link} onClose={onClose} /> : null}
    </Dialog>
  );
}

function UnlinkContent({ link, onClose }: { link: CloudLink; onClose: () => void }) {
  const uses = useQuery(cloudUsesQuery());
  const unlink = useUnlink();
  // The API refuses while storage is in use; a refusal shows the move too.
  const [refused, setRefused] = useState(false);
  if (link.services.storage.inUse || uses.data?.storage.inUse || refused) return <MoveFirst link={link} onClose={onClose} />;
  const rows = stopRows(link, uses.data);
  return (
    <DialogContent className="gap-0 p-0 sm:max-w-[560px]">
      <div className="flex items-start gap-3 px-5 pt-5 pb-1 pr-12">
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-destructive/8 text-destructive">
          <HugeiconsIcon icon={Unlink04Icon} strokeWidth={1.7} className="size-4.5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="font-sans text-base leading-[22px] tracking-normal">Unlink this server?</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">The key stops working at once. You can link again any time.</DialogDescription>
        </div>
      </div>
      <div className="flex flex-col gap-2 px-5 pt-4">
        <p className="text-xs font-medium text-muted-foreground">What stops</p>
        {uses.isPending ? (
          <div aria-hidden className="flex flex-col rounded-lg border border-border">
            {[0, 1].map((row) => (
              <div key={row} className="flex items-center gap-3 border-b border-border px-3.5 py-2.75 last:border-b-0">
                <Skeleton className="size-6.5 rounded-[7px]" />
                <div className="flex flex-col gap-1.5">
                  <Skeleton className="h-2.5 w-44" />
                  <Skeleton className="h-2 w-72" />
                </div>
              </div>
            ))}
          </div>
        ) : rows.length ? (
          <ul className="flex flex-col rounded-lg border border-border">
            {rows.map((row) => (
              <li key={row.service} className="flex items-center gap-3 border-b border-border px-3.5 py-2.75 last:border-b-0">
                <ServiceTile service={row.service} size={26} />
                <span className="flex min-w-0 flex-col gap-px">
                  <span className="text-sm font-medium text-foreground">{row.title}</span>
                  <span className="text-xs text-muted-foreground">{row.line}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-lg border border-border px-3.5 py-3 text-xs text-muted-foreground">Nothing on this server uses Otterflo Cloud right now.</p>
        )}
      </div>
      <p className="flex items-center gap-2 px-5 pt-3 text-xs text-muted-foreground">
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-success" />
        Files, IMAP email, databases and your own model keys keep working.
      </p>
      <div className="mt-5 flex items-center gap-2 rounded-b-xl border-t border-border bg-sidebar px-5 py-3">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">Storage isn’t in use, so nothing to move.</span>
        <DialogClose render={<Button variant="outline" className="h-8 px-3" disabled={unlink.isPending} />}>Cancel</DialogClose>
        <Button
          variant="destructive"
          className="h-8 px-3"
          loading={unlink.isPending}
          onClick={() =>
            unlink.mutate(undefined, {
              onSuccess: () => {
                toast.success("This server is unlinked", { description: "You can link it again any time." });
                onClose();
              },
              onError: (error) => {
                if (isApiError(error, "storage_in_use")) setRefused(true);
                else toast.error("Couldn’t unlink", { description: error instanceof Error ? error.message : undefined });
              },
            })
          }
        >
          Unlink
        </Button>
      </div>
    </DialogContent>
  );
}

/** "Move your files out first": Otterflo Cloud holds the files; unlinking waits for `otterflo-storage migrate`. */
function MoveFirst({ link, onClose }: { link: CloudLink; onClose: () => void }) {
  const bytes = link.usage?.storage.bytes;
  return (
    <DialogContent className="gap-0 p-0 sm:max-w-[488px]" showCloseButton={false}>
      <div className="flex items-start gap-3 px-4.5 pt-4.5 pb-1">
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-warning/10 text-warning">
          <HugeiconsIcon icon={DatabaseIcon} strokeWidth={1.7} className="size-4.5" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <DialogTitle className="font-sans text-[15px] leading-5 tracking-normal">Move your files out first</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            Otterflo Cloud holds this server’s {bytes ? `${bytesLabel(bytes)} of ` : ""}files. Unlink waits until they’re in a bucket of your own.
          </DialogDescription>
        </div>
      </div>
      <div className="flex items-center gap-2 px-4.5 pt-4">
        <span className="flex w-30 shrink-0 flex-col items-center gap-1.5">
          <span aria-hidden className="flex size-10 items-center justify-center rounded-lg bg-tint text-tint-foreground">
            <HugeiconsIcon icon={CloudIcon} strokeWidth={1.6} className="size-5" />
          </span>
          <span className="text-xs font-medium text-foreground">Otterflo Cloud</span>
        </span>
        <span className="flex flex-1 justify-center">
          <DiagramArrow width={100} above={<span className="text-2xs text-muted-foreground">migrate</span>} />
        </span>
        <span className="flex w-30 shrink-0 flex-col items-center gap-1.5">
          <span aria-hidden className="flex size-10 items-center justify-center rounded-lg bg-muted text-foreground">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M3 7.5C3 6.12 4.12 5 5.5 5H18.5C19.88 5 21 6.12 21 7.5V16.5C21 17.88 19.88 19 18.5 19H5.5C4.12 19 3 17.88 3 16.5V7.5Z M3 10H21" />
              <path d="M6.5 14.5H9" />
            </svg>
          </span>
          <span className="text-xs font-medium text-foreground">Your bucket</span>
        </span>
      </div>
      <div className="flex flex-col gap-2 px-4.5 pt-4">
        <p className="text-xs text-muted-foreground">Put your bucket’s settings in a file, then run on the server:</p>
        <CommandBox command="otterflo-storage migrate --to my-bucket.env" />
        <p className="text-xs text-muted-foreground">S3, R2, B2 or a local folder. Files stay readable while they copy.</p>
      </div>
      <div className="mt-4.5 flex items-center gap-2 rounded-b-xl border-t border-border bg-sidebar px-4.5 py-3">
        <span className="flex min-w-0 flex-1">
          <OutLink href={MOVING_STORAGE_URL}>Moving storage, step by step</OutLink>
        </span>
        <Button variant="outline" className="h-8 px-3" onClick={onClose}>
          Close
        </Button>
        <Button variant="destructive" className="h-8 px-3" disabled>
          Unlink
        </Button>
      </div>
    </DialogContent>
  );
}
