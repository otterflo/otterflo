import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Badge } from "@otterflo/ui/components/badge";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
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
import { CardHead, CardHeadSkeleton, CardStrip, LoadError, SettingsCard, SettingsPage } from "@/features/settings/settings-page";
import { cloudLinkQuery, downloadStorageKey, isReauthenticate, storageKeyQuery } from "./api";
import { BackupDialog } from "./backup-dialog";
import { CloudBanners, ENCRYPTION_DOCS_URL } from "./banners";
import { CommandBox, Diagram, DiagramArrow, DiagramMark, NoticeCard, OutLink, ServerTile, StatusTag } from "./cloud-bits";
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

  // Only server admins hear how the files are kept. Without its key file the server still encrypts.
  const encryption = key.data?.encryption ?? (key.isError && storageKeyMissing(key.error) ? "on" : null);
  const stored = link.data?.usage?.storage.bytes ?? null;
  return (
    <SettingsPage
      title="Storage"
      description={encryption === "on" ? "This server’s files in Otterflo Cloud, encrypted here before they leave." : "This server’s files in Otterflo Cloud."}
      action={
        <Link {...at.settings("otterflo-cloud")} className="flex h-6 shrink-0 items-center gap-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">
          <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.8} aria-hidden className="size-3.5" />
          Otterflo Cloud
        </Link>
      }
    >
      <CloudBanners place="storage" onAction={(action: BannerAction) => (action.kind === "backup" ? (setBackingUp(true), true) : false)} />
      {encryption === "off" ? (
        <NoticeCard
          tone="plain"
          icon={<HugeiconsIcon icon={SquareUnlock02Icon} strokeWidth={1.6} />}
          title="Encryption is off"
          line="Otterflo Cloud stores this server’s files as they are. To turn it on, move them to a new store."
        />
      ) : null}
      {link.isError && !link.data ? (
        <LoadError error={link.error} onRetry={() => void link.refetch()} />
      ) : link.isPending || (canManage && key.isPending) ? (
        <>
          <CardHeadSkeleton />
          <CardHeadSkeleton />
        </>
      ) : (
        <>
          <WhereFilesLive stored={stored} encryption={encryption} />
          {key.data?.encryption === "on" ? (
            <StorageKeyCard storageKey={key.data} />
          ) : key.isError && !storageKeyMissing(key.error) ? (
            <LoadError error={key.error} onRetry={() => void key.refetch()} />
          ) : null}
          <div className="grid grid-cols-2 gap-4 @max-[760px]/page:grid-cols-1">
            <section aria-label="Encryption">
              <SettingsCard className="h-full gap-2 px-5 py-4">
                <div className="flex items-center gap-2">
                  <HugeiconsIcon icon={SquareLock01Icon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <h2 className="min-w-0 flex-1 text-sm font-semibold text-foreground">Encryption</h2>
                  {encryption ? <StatusTag tone={encryption === "on" ? "success" : "muted"}>{encryption === "on" ? "On" : "Off"}</StatusTag> : null}
                </div>
                <p className="text-xs wrap-anywhere text-muted-foreground">
                  {encryption === "off"
                    ? "To turn it on, set STORAGE_ENCRYPTION=on and move the files to a new store. Otterflo Cloud then can’t read them."
                    : encryption === "on"
                      ? "To turn it off, set STORAGE_ENCRYPTION=off and move the files to a new store. Otterflo Cloud could then read them."
                      : "STORAGE_ENCRYPTION on this server says whether it encrypts files before they leave. Changing it means moving them to a new store."}
                </p>
                <OutLink href={ENCRYPTION_DOCS_URL} className="self-start">
                  {encryption === "off" ? "What turning it on means" : encryption === "on" ? "What turning it off means" : "What it means"}
                </OutLink>
              </SettingsCard>
            </section>
            <section aria-label="Move in or out">
              <SettingsCard className="h-full gap-2 px-5 py-4">
                <div className="flex items-center gap-2">
                  <HugeiconsIcon icon={ArrowDataTransferHorizontalIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <h2 className="text-sm font-semibold text-foreground">Move in or out</h2>
                </div>
                {[
                  ["In", "otterflo-storage migrate --to cloud.env"],
                  ["Out", "otterflo-storage migrate --to my-bucket.env"],
                ].map(([label, command]) => (
                  <div key={label} className="flex items-center gap-2">
                    <span className="w-6.5 shrink-0 text-xs text-muted-foreground">{label}</span>
                    <code className="min-w-0 flex-1 rounded-sm bg-muted px-2 py-1.5 font-mono text-2xs leading-4 wrap-anywhere text-foreground">{command}</code>
                  </div>
                ))}
              </SettingsCard>
            </section>
          </div>
        </>
      )}
      <BackupDialog open={backingUp} onClose={() => setBackingUp(false)} />
    </SettingsPage>
  );
}

/** Your devices ⟷ this server → encrypted chunks → Otterflo Cloud storage, and what an outage means. */
function WhereFilesLive({ stored, encryption }: { stored: number | null; encryption: StorageKey["encryption"] | null }) {
  const encrypted = encryption === "on";
  return (
    <section aria-label="Where files live">
      <SettingsCard>
        <Diagram>
          <DiagramMark
            mark={
              <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                  <rect x="2.5" y="4.5" width="14" height="10" rx="2" />
                  <path d="M6 18.5H13" />
                  <rect x="16" y="9" width="5.5" height="10.5" rx="1.5" />
                </svg>
              </span>
            }
            name="Your devices"
            line="Files you’ve opened stay here"
          />
          <DiagramArrow width={56} both />
          <DiagramMark
            mark={
              <ServerTile
                badge={
                  encrypted ? (
                    <span className="flex size-5 items-center justify-center rounded-lg border-2 border-card bg-foreground text-background">
                      <HugeiconsIcon icon={Key01Icon} strokeWidth={2.4} className="size-2.75" />
                    </span>
                  ) : null
                }
              />
            }
            name="This server"
            line={encrypted ? "Names, folders, versions, small files and the storage key" : "Names, folders, versions and small files"}
          />
          <DiagramArrow
            width={80}
            label={encrypted ? "Encrypted chunks" : "File chunks"}
            above={
              <span className="flex h-5 items-center gap-0.75">
                <span className="flex size-3.5 items-center justify-center rounded-[3px] bg-foreground text-background">
                  {encrypted ? <HugeiconsIcon icon={SquareLock01Icon} strokeWidth={3} className="size-2" /> : null}
                </span>
                <span className="size-3.5 rounded-[3px] bg-foreground opacity-80" />
                <span className="size-3.5 rounded-[3px] bg-foreground opacity-60" />
              </span>
            }
          />
          <DiagramMark
            mark={
              <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                <HugeiconsIcon icon={DatabaseIcon} strokeWidth={1.5} className="size-6" />
              </span>
            }
            name="Otterflo Cloud storage"
            line={
              <>
                {stored !== null ? `${bytesLabel(stored)} ` : ""}
                {encrypted ? "it can’t read: no content, no names" : encryption === "off" ? "stored as they are" : null}
              </>
            }
          />
        </Diagram>
        <CardStrip icon={WifiDisconnected01Icon}>While Otterflo Cloud storage is down, files that aren’t on your devices can’t be opened.</CardStrip>
      </SettingsCard>
    </section>
  );
}

/** The storage key: backed up or not, Download, what losing it means, its versions, and the command. */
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
    <section aria-label="Storage key">
      <SettingsCard>
        <CardHead
          mark={
            <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
              <HugeiconsIcon icon={Key01Icon} strokeWidth={1.6} className="size-5" />
            </span>
          }
          title="Storage key"
          status={<StatusTag tone={backedUp ? "success" : "warning"}>{backedUp ? "Backed up" : "No backup yet"}</StatusTag>}
          line={reauth ? "Sign in again to download the storage key: it’s given only within 10 minutes of signing in." : keptLine(storageKey)}
          action={
            <Button variant="outline" loading={downloading} onClick={download}>
              <HugeiconsIcon icon={Download04Icon} strokeWidth={1.75} data-icon="inline-start" />
              Download the storage key
            </Button>
          }
        />
        <CardStrip tone="red" icon={Alert02Icon}>
          Lose the key and the files are gone for good. Not this server, not Otterflo Cloud, not support can open them.
        </CardStrip>
        <div className="flex h-9 shrink-0 items-center gap-4 border-y border-border px-5 text-xs text-muted-foreground">
          <span className="w-20 shrink-0">Version</span>
          <span className="min-w-0 flex-1">Opens</span>
          <span className="w-24 shrink-0 @max-[620px]/page:hidden">Made</span>
          <span className="flex w-27.5 shrink-0 justify-end @max-[620px]/page:w-auto">
            <RotateCommands older={rows.filter((row) => !row.current).at(-1)?.version ?? null} />
          </span>
        </div>
        {rows.map((row) => (
          <div key={row.version} className="flex items-center gap-4 border-b border-border px-5 py-2.5 last:border-b-0">
            <span className="flex w-20 shrink-0 items-center gap-1.5">
              <span className="text-sm font-medium text-foreground">v{row.version}</span>
              {row.current ? <Badge variant="secondary">Current</Badge> : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-foreground">{row.opens}</span>
              <span className="hidden text-xs text-muted-foreground @max-[620px]/page:block">
                Made {row.made}
                {row.current ? null : " · Rekey, then drop"}
              </span>
            </span>
            <span className="w-24 shrink-0 text-xs text-muted-foreground @max-[620px]/page:hidden">{row.made}</span>
            <span className="w-27.5 shrink-0 text-right text-xs text-muted-foreground @max-[620px]/page:hidden">{row.current ? "" : "Rekey, then drop"}</span>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-b-[11px] border-t border-border bg-muted px-5 py-2.5">
          <span className="shrink-0 text-xs text-muted-foreground">Or on the server</span>
          <CommandBox command="otterflo-storage key export" size="sm" className="flex-[1_1_240px]" />
        </div>
      </SettingsCard>
    </section>
  );
}

/** "Rotate": the key is rotated on the server, so this shows the commands to run there. */
function RotateCommands({ older }: { older: number | null }) {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost" size="sm" className="-mr-2" />}>
        <HugeiconsIcon icon={ReloadIcon} strokeWidth={1.75} data-icon="inline-start" />
        Rotate
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[400px] max-w-[calc(100vw-2rem)] gap-2 p-3">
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
