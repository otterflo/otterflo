import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Alert02Icon,
  ArrowDataTransferHorizontalIcon,
  ArrowLeft01Icon,
  DatabaseIcon,
  Download04Icon,
  HugeiconsIcon,
  Key01Icon,
  SquareLock01Icon,
  SquareUnlock02Icon,
  ReloadIcon,
  WifiDisconnected01Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { LoadError, SettingsPage } from "@/features/settings/settings-page";
import { cloudLinkQuery, downloadStorageKey, isReauthenticate, storageKeyQuery } from "./api";
import { BackupDialog } from "./backup-dialog";
import { CloudBanners, ENCRYPTION_DOCS_URL } from "./banners";
import { CommandBox, DiagramArrow, OutLink, ServerTile, StatusWord } from "./cloud-bits";
import { bytesLabel, keptLine, storageKeyMissing, versionLines, type BannerAction } from "./format";
import type { StorageKey } from "./types";

/**
 * Settings › Otterflo Cloud › Storage (W135a): where the server's files live, the outage warning,
 * the storage key (its backup, its versions, the command to export or rotate it on the server),
 * encryption, and how to move files in or out. `?backup=1` opens W135b's dialog.
 */
export function CloudStoragePage() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { backup?: boolean };
  const link = useQuery(cloudLinkQuery());
  const canManage = !!link.data?.canManage;
  const key = useQuery({ ...storageKeyQuery(), enabled: canManage, retry: false });
  const [backingUp, setBackingUp] = useState(false);

  useEffect(() => {
    if (!search.backup || !canManage) return;
    setBackingUp(true);
    void navigate({ ...at.settings("otterflo-cloud/storage"), search: {}, replace: true });
  }, [search.backup, canManage, navigate]);

  const encryptionOff = key.data?.encryption === "off";
  const stored = link.data?.usage?.storage.bytes ?? null;
  return (
    <SettingsPage
      title="Storage"
      description="This server’s files in Otterflo Cloud, encrypted here before they leave."
      action={
        <Link {...at.settings("otterflo-cloud")} className="flex h-6 shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
          <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.8} aria-hidden className="size-3.5" />
          Otterflo Cloud
        </Link>
      }
    >
      <div className="flex flex-col gap-6">
        <CloudBanners place="storage" onAction={(action: BannerAction) => (action.kind === "backup" ? (setBackingUp(true), true) : false)} />
        {encryptionOff ? (
          <div className="flex items-center gap-3 rounded-lg border border-warning/25 bg-warning/6 px-4 py-3">
            <HugeiconsIcon icon={SquareUnlock02Icon} strokeWidth={1.8} aria-hidden className="size-4.5 shrink-0 text-warning" />
            <div className="flex min-w-0 flex-1 flex-col gap-px">
              <p className="text-sm font-medium text-foreground">Encryption is off</p>
              <p className="text-xs text-muted-foreground">Otterflo Cloud stores this server’s files as they are. To turn it on, move them to a new store.</p>
            </div>
          </div>
        ) : null}
        <WhereFilesLive stored={stored} encrypted={!encryptionOff} />
        {!canManage ? null : key.isPending ? (
          <div aria-hidden className="flex h-[73px] items-center gap-3.5 rounded-xl border border-border px-5">
            <Skeleton className="size-10 rounded-lg" />
            <Skeleton className="h-3 w-64" />
          </div>
        ) : key.isError ? (
          storageKeyMissing(key.error) ? null : <LoadError error={key.error} onRetry={() => void key.refetch()} />
        ) : encryptionOff ? null : (
          <StorageKeyCard storageKey={key.data} />
        )}
        <div className="flex gap-4">
          <section aria-label="Encryption" className="flex min-w-0 flex-1 basis-0 flex-col gap-2 rounded-xl border border-border bg-background px-4.5 py-4">
            <div className="flex items-center gap-2">
              <HugeiconsIcon icon={SquareLock01Icon} strokeWidth={1.8} aria-hidden className="size-3.75 shrink-0 text-foreground" />
              <h2 className="min-w-0 flex-1 text-sm font-semibold text-foreground">Encryption</h2>
              <span className={cn("text-xs font-medium", encryptionOff ? "text-warning" : "text-success")}>{encryptionOff ? "Off" : "On"}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              {encryptionOff
                ? "To turn it on, set STORAGE_ENCRYPTION=on and move the files to a new store. Otterflo Cloud then can’t read them."
                : "To turn it off, set STORAGE_ENCRYPTION=off and move the files to a new store. Otterflo Cloud could then read them."}
            </p>
            <OutLink href={ENCRYPTION_DOCS_URL} className="self-start">
              {encryptionOff ? "What turning it on means" : "What turning it off means"}
            </OutLink>
          </section>
          <section aria-label="Move in or out" className="flex min-w-0 flex-1 basis-0 flex-col gap-2 rounded-xl border border-border bg-background px-4.5 py-4">
            <div className="flex items-center gap-2">
              <HugeiconsIcon icon={ArrowDataTransferHorizontalIcon} strokeWidth={1.8} aria-hidden className="size-3.75 shrink-0 text-foreground" />
              <h2 className="text-sm font-semibold text-foreground">Move in or out</h2>
            </div>
            {[
              ["In", "otterflo-storage migrate --to cloud.env"],
              ["Out", "otterflo-storage migrate --to my-bucket.env"],
            ].map(([label, command]) => (
              <div key={label} className="flex items-center gap-2">
                <span className="w-6.5 shrink-0 text-xs text-muted-foreground">{label}</span>
                <code className="flex min-w-0 flex-1 rounded-sm bg-muted px-2 py-1.5 font-mono text-2xs leading-4 text-foreground">{command}</code>
              </div>
            ))}
          </section>
        </div>
      </div>
      <BackupDialog open={backingUp} onClose={() => setBackingUp(false)} />
    </SettingsPage>
  );
}

/** Your devices ⟷ this server → encrypted chunks → Otterflo Cloud storage, and the outage warning. */
function WhereFilesLive({ stored, encrypted }: { stored: number | null; encrypted: boolean }) {
  return (
    <section aria-label="Where files live" className="flex flex-col rounded-xl border border-border bg-background">
      <div aria-hidden className="flex items-start justify-center gap-3 px-6 pt-6 pb-5">
        <span className="flex w-42.5 shrink-0 flex-col items-center gap-2">
          <span className="flex size-12 items-center justify-center rounded-xl bg-muted text-foreground">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <rect x="2.5" y="4.5" width="14" height="10" rx="2" />
              <path d="M6 18.5H13" />
              <rect x="16" y="9" width="5.5" height="10.5" rx="1.5" />
            </svg>
          </span>
          <span className="text-xs font-medium text-foreground">Your devices</span>
          <span className="text-center text-2xs text-muted-foreground">Files you’ve opened stay here</span>
        </span>
        <span className="pt-3.5">
          <DiagramArrow width={56} both above={<span />} />
        </span>
        <span className="flex w-50 shrink-0 flex-col items-center gap-2">
          <ServerTile
            badge={
              <span className="flex size-5 items-center justify-center rounded-lg border-2 border-background bg-foreground text-background">
                <HugeiconsIcon icon={Key01Icon} strokeWidth={2.4} className="size-2.75" />
              </span>
            }
          />
          <span className="text-xs font-medium text-foreground">This server</span>
          <span className="text-center text-2xs text-muted-foreground">Names, folders, versions, small files and the storage key</span>
        </span>
        <span className="flex flex-col items-center gap-1.5 pt-1.5">
          <span className="flex items-center gap-0.75">
            <span className="flex size-3.5 items-center justify-center rounded-[3px] bg-foreground text-background">
              {encrypted ? <HugeiconsIcon icon={SquareLock01Icon} strokeWidth={3} className="size-2" /> : null}
            </span>
            <span className="size-3.5 rounded-[3px] bg-foreground opacity-80" />
            <span className="size-3.5 rounded-[3px] bg-foreground opacity-60" />
          </span>
          <DiagramArrow width={80} above={<span />} label={encrypted ? "Encrypted chunks" : "File chunks"} />
        </span>
        <span className="flex w-47.5 shrink-0 flex-col items-center gap-2">
          <span className="flex size-12 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <HugeiconsIcon icon={DatabaseIcon} strokeWidth={1.5} className="size-6" />
          </span>
          <span className="text-xs font-medium text-foreground">Otterflo Cloud storage</span>
          <span className="text-center text-2xs text-muted-foreground">
            {stored !== null ? `${bytesLabel(stored)} ` : ""}
            {encrypted ? "it can’t read: no content, no names" : "stored as they are"}
          </span>
        </span>
      </div>
      <div className="flex items-center gap-2.5 rounded-b-xl border-t border-warning/25 bg-warning/6 px-5 py-2.5">
        <HugeiconsIcon icon={WifiDisconnected01Icon} strokeWidth={1.8} aria-hidden className="size-3.75 shrink-0 text-warning" />
        <p className="text-xs text-foreground">While Otterflo Cloud storage is down, files that aren’t on your devices can’t be opened.</p>
      </div>
    </section>
  );
}

/** The storage key: backed up or not, Download, the red warning, its versions, and the command. */
function StorageKeyCard({ storageKey }: { storageKey: StorageKey }) {
  const [downloading, setDownloading] = useState(false);
  const [reauth, setReauth] = useState(false);
  const backedUp = !storageKey.needsBackup && !!storageKey.kept;
  const download = () => {
    setDownloading(true);
    downloadStorageKey()
      .then(() => toast.success("The storage key is downloaded"))
      .catch((error: unknown) => {
        if (isReauthenticate(error)) setReauth(true);
        else toast.error("Couldn’t download the storage key", { description: error instanceof Error ? error.message : undefined });
      })
      .finally(() => setDownloading(false));
  };
  const rows = versionLines(storageKey.versions);
  return (
    <section aria-label="Storage key" className="flex flex-col rounded-xl border border-border bg-background">
      <div className="flex items-center gap-3.5 py-4 pr-4 pl-5">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-foreground text-background">
          <HugeiconsIcon icon={Key01Icon} strokeWidth={1.8} className="size-5" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] leading-[22px] font-semibold text-foreground">Storage key</h2>
            <StatusWord tone={backedUp ? "success" : "warning"}>{backedUp ? "Backed up" : "No backup yet"}</StatusWord>
          </div>
          <p className="text-xs text-muted-foreground">{reauth ? "Sign in again to download the storage key: it’s given only within 10 minutes of signing in." : keptLine(storageKey)}</p>
        </div>
        <Button variant="outline" className="h-8 shrink-0 px-3" loading={downloading} onClick={download}>
          <HugeiconsIcon icon={Download04Icon} strokeWidth={1.9} data-icon="inline-start" className="size-3.25" />
          Download the storage key
        </Button>
      </div>
      <div className="flex items-center gap-2.5 border-t border-destructive/20 bg-destructive/5 px-5 py-2.5">
        <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.8} aria-hidden className="size-3.75 shrink-0 text-destructive" />
        <p className="text-xs text-foreground">Lose the key and the files are gone for good. Not this server, not Otterflo Cloud, not support can open them.</p>
      </div>
      <div className="flex flex-col border-t border-border">
        <div className="flex items-center gap-4 border-b border-border bg-sidebar px-5 py-2 text-xs font-medium text-muted-foreground">
          <span className="w-20 shrink-0">Version</span>
          <span className="min-w-0 flex-1">Opens</span>
          <span className="w-30 shrink-0">Made</span>
          <span className="flex w-27.5 shrink-0 justify-end">
            <RotateCommands older={rows.filter((row) => !row.current).at(-1)?.version ?? null} />
          </span>
        </div>
        {rows.map((row) => (
          <div key={row.version} className="flex items-center gap-4 border-b border-border px-5 py-2.75 last:border-b-0">
            <span className="flex w-20 shrink-0 items-center gap-1.5">
              <span className="text-sm font-medium text-foreground">v{row.version}</span>
              {row.current ? <span className="flex h-4.5 items-center rounded-[4px] bg-tint px-1.25 text-2xs font-medium text-tint-foreground">Current</span> : null}
            </span>
            <span className="min-w-0 flex-1 truncate text-xs text-foreground">{row.opens}</span>
            <span className="w-30 shrink-0 text-xs text-muted-foreground">{row.made}</span>
            <span className="w-27.5 shrink-0 text-right text-xs text-muted-foreground">{row.current ? "" : "Rekey, then drop"}</span>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2.5 rounded-b-xl border-t border-border bg-sidebar py-2.5 pr-3 pl-5">
        <span className="shrink-0 text-xs text-muted-foreground">Or on the server</span>
        <CommandBox command="otterflo-storage key export" size="sm" className="flex-1" />
      </div>
    </section>
  );
}

/** "Rotate": the key is rotated on the server, so this shows the commands to run there. */
function RotateCommands({ older }: { older: number | null }) {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="sm" className="-my-1 h-6 gap-1.25 px-1.5 text-xs font-medium text-foreground" />}>
        <HugeiconsIcon icon={ReloadIcon} strokeWidth={2} data-icon="inline-start" className="size-3" />
        Rotate
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[400px] gap-2 p-3">
        <PopoverTitle className="text-sm font-semibold">Rotate on the server</PopoverTitle>
        <PopoverDescription className="text-xs text-muted-foreground">New files use the new version at once. Rekey the older files, then drop their version.</PopoverDescription>
        <CommandBox command="otterflo-storage key rotate" size="sm" />
        <CommandBox command={`otterflo-storage rekey --from ${older ?? "<version>"}`} size="sm" />
        <CommandBox command={`otterflo-storage key drop ${older ?? "<version>"}`} size="sm" />
        <a href={`${ENCRYPTION_DOCS_URL.replace("#encryption", "#rotating-the-key")}`} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "link", size: "sm" }), "self-start px-0")}>
          Rotating the key, step by step
        </a>
      </PopoverContent>
    </Popover>
  );
}
