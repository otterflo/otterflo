import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import {
  ArrowRight01Icon,
  FilterHorizontalIcon,
  HugeiconsIcon,
  InformationCircleIcon,
  Key01Icon,
  ReloadIcon,
  SecurityCheckIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { at } from "@/lib/links";
import { openBlankTab, sendTabTo } from "@/features/plugins/hand-off";
import { LoadError, SettingsPage } from "@/features/settings/settings-page";
import { cloudLinkQuery, cloudUsesQuery, invalidateCloud, storageKeyQuery, useRotateKey, useSetService } from "./api";
import { BackupDialog } from "./backup-dialog";
import { CloudBanners, WHAT_LEAVES_URL, type CloudPageSearch } from "./banners";
import {
  CloudTile,
  DiagramArrow,
  NeverStored,
  OutLink,
  OutMark,
  Pill,
  SendsChip,
  ServerPill,
  ServerTile,
  ServiceTile,
  StatusWord,
  ViewOnlyPill,
} from "./cloud-bits";
import {
  KEY_SOURCE_LABEL,
  SERVICE_ABOUT,
  SERVICE_NAMES,
  isLinked,
  keyShown,
  linkedLine,
  memberLine,
  minutesAgo,
  planLabel,
  resetsOn,
  serviceLine,
  statusWord,
  switchLocked,
  usageFigure,
  type BannerAction,
} from "./format";
import { onLinkReturn } from "./hand-off";
import { useLinkFlow } from "./link-dialog";
import { PasteKeyDialog } from "./paste-key-dialog";
import { CLOUD_SERVICES, type CloudLink, type CloudServiceName } from "./types";
import { UnlinkDialog } from "./unlink-dialog";

/**
 * Settings › Otterflo Cloud (W126 to W131): the server's link to Otterflo Cloud. Server admins
 * link it (sign-in and return, or a pasted key), turn each service on or off and see this month's
 * use, rotate the key and unlink; members see the link and its services, read only (W130).
 */
export function OtterfloCloudPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as CloudPageSearch;
  const link = useQuery(cloudLinkQuery());
  const flow = useLinkFlow();
  const [pasting, setPasting] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  // An approval (or a link finished in another tab) comes back on the channel: read the link again.
  useEffect(() => onLinkReturn(() => invalidateCloud(queryClient)), [queryClient]);

  // Another page's banner sent a server admin here to link again or paste a key.
  const started = useRef(false);
  useEffect(() => {
    if (!search.start || started.current || !link.data?.canManage) return;
    started.current = true;
    if (search.start === "paste") setPasting(true);
    else flow.start();
    void navigate({ ...at.settings("otterflo-cloud"), search: {}, replace: true });
    // Once, when the link has loaded: `flow` and `navigate` change every render.
  }, [search.start, link.data?.canManage]);

  const act = (action: BannerAction) => {
    if (action.kind === "link") flow.start();
    else if (action.kind === "paste") setPasting(true);
    else if (action.kind === "check") void link.refetch();
    else if (action.kind === "backup") setBackingUp(true);
    return true;
  };

  const data = link.data;
  return (
    <SettingsPage
      title="Otterflo Cloud"
      description="Optional services for this server, with one key. Every workspace on it can use them."
      action={data?.server ? <ServerPill host={data.server.host} /> : null}
    >
      <div className="flex flex-col gap-6">
        <CloudBanners place="cloud" onAction={act} />
        {link.isPending ? (
          <CardSkeleton />
        ) : link.isError ? (
          <LoadError error={link.error} onRetry={() => void link.refetch()} />
        ) : data!.mode !== "self_hosted" ? (
          <p className="rounded-xl border border-border px-5 py-4 text-sm text-muted-foreground">
            {data!.mode === "hosted" ? "Hosted Otterflo includes the services its plan has." : "This server doesn’t use Otterflo Cloud."}
          </p>
        ) : !data!.canManage ? (
          <MemberView link={data!} />
        ) : isLinked(data) ? (
          <LinkedView link={data!} onUnlink={() => setUnlinking(true)} onStorageOn={() => setBackingUp(true)} />
        ) : (
          <NotLinkedView onLink={flow.start} onPaste={() => setPasting(true)} host={data!.server?.host ?? ""} />
        )}
      </div>
      {flow.dialog}
      <PasteKeyDialog open={pasting} onClose={() => setPasting(false)} />
      {data ? <UnlinkDialog link={data} open={unlinking} onClose={() => setUnlinking(false)} /> : null}
      <BackupDialog open={backingUp} onClose={() => setBackingUp(false)} />
    </SettingsPage>
  );
}

function CardSkeleton() {
  return (
    <div aria-hidden className="flex h-[73px] items-center gap-3.5 rounded-xl border border-border px-5">
      <Skeleton className="size-10 rounded-lg" />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-3 w-56" />
        <Skeleton className="h-2.5 w-80" />
      </div>
    </div>
  );
}

// W126: not linked, for a server admin ----------------------------------------------------------

function NotLinkedView({ onLink, onPaste, host }: { onLink: () => void; onPaste: () => void; host: string }) {
  return (
    <>
      <section aria-label="Link this server" className="flex flex-col rounded-xl border border-border bg-background">
        <div className="flex items-center gap-3.5 py-4 pr-4 pl-5">
          <CloudTile size={40} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <h2 className="text-[14px] leading-5 font-semibold text-foreground">Link this server to Otterflo Cloud</h2>
              <StatusWord tone="muted">Not linked</StatusWord>
            </div>
            <p className="text-xs text-muted-foreground">Your server works without it. Turn on only what you need.</p>
          </div>
          <Button variant="outline" className="h-8 shrink-0 px-3" onClick={onPaste}>
            Paste a key instead
          </Button>
          <Button className="h-8 shrink-0 px-3" onClick={onLink}>
            Link this server
            <OutMark />
          </Button>
        </div>
        <div aria-hidden className="flex items-center justify-center gap-4 rounded-b-xl border-t border-border bg-sidebar px-6 py-5.5">
          <span className="flex w-37.5 shrink-0 flex-col items-center gap-2">
            <ServerTile />
            <span className="flex flex-col items-center">
              <span className="text-xs font-medium text-foreground">This server</span>
              <span className="text-2xs text-muted-foreground">{host}</span>
            </span>
          </span>
          <DiagramArrow width={72} label="One key" above={<HugeiconsIcon icon={Key01Icon} strokeWidth={1.6} className="size-5 text-muted-foreground" />} />
          <span className="flex w-32.5 shrink-0 flex-col items-center gap-2">
            <CloudTile size={48} />
            <span className="flex flex-col items-center">
              <span className="text-xs font-medium text-foreground">Otterflo Cloud</span>
              <span className="text-2xs text-muted-foreground">app.otterflo.com</span>
            </span>
          </span>
          <DiagramArrow width={56} label="Pick any" />
          <span className="flex items-start gap-3.5">
            {CLOUD_SERVICES.map((service) => (
              <span key={service} className="flex w-14 shrink-0 flex-col items-center gap-2">
                <ServiceTile service={service} size={48} />
                <span className="text-xs font-medium text-foreground">{SERVICE_NAMES[service]}</span>
              </span>
            ))}
          </span>
        </div>
      </section>
      <section aria-label="Services" className="flex flex-col rounded-xl border border-border bg-background">
        <div className="flex items-center gap-4 rounded-t-xl border-b border-border bg-sidebar px-5 py-2.5 text-xs font-medium text-muted-foreground">
          <span className="min-w-0 flex-1">Service</span>
          <span className="w-59 shrink-0">Without it, your server uses</span>
          <span className="w-71 shrink-0">What goes to the cloud</span>
        </div>
        <ul className="flex flex-col">
          {CLOUD_SERVICES.map((service) => {
            const about = SERVICE_ABOUT[service];
            return (
              <li key={service} className="flex items-center gap-4 border-b border-border px-5 py-3.5">
                <span className="flex min-w-0 flex-1 items-center gap-3">
                  <ServiceTile service={service} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm font-medium text-foreground">{SERVICE_NAMES[service]}</span>
                    <span className="text-xs text-muted-foreground">{about.line}</span>
                  </span>
                </span>
                <span className="w-59 shrink-0 text-xs text-foreground">{about.without}</span>
                <span className="flex w-71 shrink-0 flex-wrap gap-1.5">
                  {about.sends.map((sent) => (
                    <SendsChip key={sent.text} icon={sent.icon}>
                      {sent.text}
                    </SendsChip>
                  ))}
                  {about.neverStored ? <NeverStored /> : null}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-2.5 rounded-b-xl bg-sidebar px-5 py-3">
          <HugeiconsIcon icon={SecurityCheckIcon} strokeWidth={1.6} aria-hidden className="size-3.75 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">Rules, approvals and budgets stay on this server. The cloud never gets your people’s names or emails.</span>
          <OutLink href={WHAT_LEAVES_URL}>What leaves your server</OutLink>
        </div>
      </section>
    </>
  );
}

// W129: linked, for a server admin ---------------------------------------------------------------

function LinkedView({ link, onUnlink, onStorageOn }: { link: CloudLink; onUnlink: () => void; onStorageOn: () => void }) {
  const rotate = useRotateKey();
  const word = statusWord(link);
  const plan = planLabel(link.account?.plan);
  const fromSettings = link.key?.source === "environment";
  return (
    <>
      <section aria-label="The link" className="flex flex-col rounded-xl border border-border bg-background">
        <div className="flex items-center gap-3.5 py-4 pr-4 pl-5">
          <CloudTile size={40} />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[14px] leading-5 font-semibold text-foreground">{link.account?.name ?? "Otterflo Cloud"}</h2>
              {plan ? <Pill tone="tint">{plan}</Pill> : null}
              <StatusWord tone={word.tone}>{word.text}</StatusWord>
            </div>
            <p className="text-xs text-muted-foreground">{linkedLine(link)}</p>
          </div>
          {link.links ? (
            <a href={link.links.manage} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "outline" }), "h-8 shrink-0 px-3")}>
              Manage on app.otterflo.com
              <OutMark className="text-muted-foreground" />
            </a>
          ) : null}
        </div>
        {fromSettings ? (
          <div className="flex items-center gap-3 rounded-b-xl border-t border-border bg-sidebar px-5 py-3">
            <HugeiconsIcon icon={FilterHorizontalIcon} strokeWidth={1.7} aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />
            <div className="flex min-w-0 flex-1 flex-col gap-px">
              <p className="text-sm font-medium text-foreground">Linked by this server’s settings</p>
              <p className="text-xs text-muted-foreground">The key comes from OTTERFLO_CLOUD_KEY. To change or remove it, edit the server’s settings.</p>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2.5 rounded-b-xl border-t border-border bg-sidebar py-2.5 pr-4 pl-5">
            <HugeiconsIcon icon={Key01Icon} strokeWidth={1.7} aria-hidden className="size-3.75 shrink-0 text-muted-foreground" />
            <span className="text-xs text-muted-foreground">Key</span>
            {link.key ? (
              <>
                <code className="font-mono text-xs text-foreground">{keyShown(link.key.last4)}</code>
                <Pill>{KEY_SOURCE_LABEL[link.key.source]}</Pill>
              </>
            ) : null}
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">· sealed on this server</span>
            <Button
              variant="ghost"
              className="h-7 shrink-0 px-2.5"
              loading={rotate.isPending}
              onClick={() =>
                rotate.mutate(undefined, {
                  onSuccess: (next) => toast.success("Key rotated", { description: next.key ? `Now ending ${next.key.last4}. The old one stops at the new one’s first use.` : undefined }),
                  onError: (error) => toast.error("Couldn’t rotate the key", { description: error instanceof Error ? error.message : undefined }),
                })
              }
            >
              <HugeiconsIcon icon={ReloadIcon} strokeWidth={1.8} data-icon="inline-start" className="size-3.25" />
              Rotate key
            </Button>
            <Button variant="ghost" className="h-7 shrink-0 px-2.5 text-destructive hover:text-destructive" onClick={onUnlink}>
              Unlink
            </Button>
          </div>
        )}
      </section>
      <ServicesCard link={link} onStorageOn={onStorageOn} />
      <div className="flex items-center gap-2 px-1">
        <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.7} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">Turning a service off works at once. Members see the link and its services, not the key or usage.</span>
        <OutLink href={WHAT_LEAVES_URL}>What leaves your server</OutLink>
      </div>
    </>
  );
}

/** W129's Services card, with W131's states in place of the usage. */
function ServicesCard({ link, onStorageOn }: { link: CloudLink; onStorageOn: () => void }) {
  const queryClient = useQueryClient();
  const setService = useSetService();
  const uses = useQuery(cloudUsesQuery());
  const [busy, setBusy] = useState<CloudServiceName | null>(null);

  const toggle = (service: CloudServiceName, on: boolean) => {
    const view = link.services[service];
    // Approving happens on app.otterflo.com, in a tab opened on the click.
    const tab = on && !view.approved ? openBlankTab() : null;
    setBusy(service);
    setService.mutate(
      { service, on },
      {
        onSuccess: (answer) => {
          if ("url" in answer && typeof answer.url === "string") {
            sendTabTo(tab, answer.url);
            toast.message(`Approve ${SERVICE_NAMES[service]} on app.otterflo.com`, { description: "It turns on here once the account says yes." });
            return;
          }
          tab?.close();
          if (service === "storage" && on) {
            // W135b: right after storage is turned on, back up the storage key.
            void queryClient.fetchQuery(storageKeyQuery()).then((key) => key.needsBackup && onStorageOn()).catch(() => undefined);
          }
        },
        onError: (error) => {
          tab?.close();
          toast.error(`Couldn’t turn ${SERVICE_NAMES[service]} ${on ? "on" : "off"}`, { description: error instanceof Error ? error.message : undefined });
        },
        onSettled: () => setBusy(null),
      },
    );
  };

  const limitFor = (service: CloudServiceName) => link.limits.find((limit) => limit.service === service && limit.state === "reached")?.resetsAt ?? null;
  return (
    <section aria-label="Services" className="flex flex-col rounded-xl border border-border bg-background">
      <div className="flex items-center gap-4 rounded-t-xl border-b border-border bg-sidebar px-5 py-2.5 text-xs font-medium text-muted-foreground">
        <span className="min-w-0 flex-1">Services</span>
        <span className="w-70 shrink-0">{link.usage ? `This month · resets ${resetsOn(link.usage.month)}` : "This month"}</span>
        <span className="w-9 shrink-0 text-right">On</span>
      </div>
      <ul className="flex flex-col">
        {CLOUD_SERVICES.map((service) => {
          const view = link.services[service];
          const line = serviceLine(service, view, { githubLogins: uses.data?.github.logins, resetsAt: limitFor(service) });
          const figure = view.state === "ok" ? usageFigure(service, link.usage) : null;
          const locked = switchLocked(service, view);
          const muted = view.state === "off";
          return (
            <li key={service} className="flex items-center gap-4 border-b border-border px-5 py-3.5 last:border-b-0">
              <span className="flex min-w-0 flex-1 items-center gap-3">
                <ServiceTile service={service} muted={muted && service !== "github"} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-2">
                    <span className="text-sm font-medium text-foreground">{SERVICE_NAMES[service]}</span>
                    {service === "storage" && view.inUse ? (
                      <Pill size={18}>In use</Pill>
                    ) : null}
                  </span>
                  <span className={cn("text-xs", line.tone === "warning" ? "text-warning" : "text-muted-foreground")}>{line.text}</span>
                </span>
              </span>
              <span className="flex w-70 shrink-0 items-center gap-3">
                <UsageCell service={service} link={link} figure={figure} onApprove={() => toggle(service, true)} />
              </span>
              <span className="flex w-9 shrink-0 justify-end">
                <Switch
                  aria-label={`${SERVICE_NAMES[service]} ${view.on ? "on" : "off"}`}
                  checked={view.on && view.approved}
                  disabled={locked || busy === service}
                  title={locked ? "Move the files out first (otterflo-storage migrate)" : undefined}
                  className={cn(locked && "data-disabled:opacity-45")}
                  onCheckedChange={(checked) => toggle(service, checked)}
                />
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function UsageCell({
  service,
  link,
  figure,
  onApprove,
}: {
  service: CloudServiceName;
  link: CloudLink;
  figure: ReturnType<typeof usageFigure>;
  onApprove: () => void;
}) {
  const view = link.services[service];
  if (view.state === "not_approved") {
    return (
      <button type="button" onClick={onApprove} className="flex items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
        Approve on app.otterflo.com
        <OutMark className="size-2.75" />
      </button>
    );
  }
  if (view.state === "off") return <span className="text-xs text-muted-foreground">—</span>;
  if (view.state === "unavailable") return <span className="text-xs text-muted-foreground">{link.checkedAt ? `Checked ${minutesAgo(link.checkedAt)}` : "—"}</span>;
  if (view.state === "plan_limit") {
    return (
      <span className="flex flex-col gap-1.5">
        <span className="flex items-baseline gap-1.5">
          <span className="text-[15px] leading-5 font-semibold text-foreground">100%</span>
          <span className="text-xs text-muted-foreground">{service === "models" ? "of the allowance" : "of the plan"}</span>
        </span>
        <span aria-hidden className="h-1 w-65 rounded-[2px] bg-warning" />
      </span>
    );
  }
  if (!figure) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex items-baseline gap-1.5">
          <span className="shrink-0 text-[15px] leading-5 font-semibold whitespace-pre text-foreground">{figure.value}</span>
          <span className="truncate text-xs text-muted-foreground">{figure.unit}</span>
        </span>
        {figure.percent !== null ? (
          <span aria-hidden className="flex h-1 w-65 rounded-[2px] bg-border">
            <span className="h-1 rounded-[2px] bg-primary" style={{ width: `${figure.percent}%` }} />
          </span>
        ) : null}
      </span>
      {service === "storage" ? (
        <Link {...at.settings("otterflo-cloud/storage")} className="flex shrink-0 items-center gap-0.5 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
          Storage
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3.5" />
        </Link>
      ) : null}
    </>
  );
}

// W130: a member's read-only view ---------------------------------------------------------------

function MemberView({ link }: { link: CloudLink }) {
  if (!isLinked(link)) {
    return (
      <section aria-label="Otterflo Cloud" className="flex items-center gap-3.5 rounded-xl border border-dashed border-border-focus bg-background px-5 py-4">
        <CloudTile size={40} muted />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-[14px] leading-5 font-semibold text-foreground">Not linked</h2>
          <p className="text-xs text-muted-foreground">This server runs on its own. A server admin can link it to Otterflo Cloud.</p>
        </div>
        <ViewOnlyPill />
      </section>
    );
  }
  const word = statusWord(link);
  return (
    <section aria-label="Otterflo Cloud" className="flex flex-col rounded-xl border border-border bg-background">
      <div className="flex items-center gap-3.5 px-5 py-4">
        <CloudTile size={40} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] leading-5 font-semibold text-foreground">Linked to Otterflo Cloud</h2>
            <StatusWord tone={word.tone}>{word.text}</StatusWord>
          </div>
          <p className="text-xs text-muted-foreground">{memberLine(link)}</p>
        </div>
        <ViewOnlyPill />
      </div>
      <ul className="flex gap-3 rounded-b-xl border-t border-border bg-sidebar px-5 py-4">
        {CLOUD_SERVICES.map((service) => {
          const view = link.services[service];
          const on = view.on && view.approved;
          return (
            <li key={service} className="flex min-w-0 flex-1 basis-0 items-center gap-2.5 rounded-lg border border-border bg-background px-3 py-2.5">
              <ServiceTile service={service} size={26} muted={!on && service !== "github"} />
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium text-foreground">{SERVICE_NAMES[service]}</span>
                <span className={cn("text-xs", on ? "text-success" : "text-muted-foreground")}>{on ? "On" : "Off"}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
