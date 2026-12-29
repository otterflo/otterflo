import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Badge } from "@otterflo/ui/components/badge";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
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
import { CardHead, CardHeadSkeleton, CardStrip, EmptyBox, LoadError, PageNote, SettingsCard, SettingsPage, SettingsSection } from "@/features/settings/settings-page";
import { cloudLinkQuery, cloudUsesQuery, invalidateCloud, storageKeyQuery, useRotateKey, useSetService } from "./api";
import { BackupDialog } from "./backup-dialog";
import { CloudBanners, WHAT_LEAVES_URL, type CloudPageSearch } from "./banners";
import {
  CloudTile,
  Diagram,
  DiagramArrow,
  DiagramMark,
  NeverStored,
  OutLink,
  OutMark,
  SendsChip,
  ServerPill,
  ServerTile,
  ServiceTile,
  StatusTag,
  ViewOnlyTag,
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
      <CloudBanners place="cloud" onAction={act} />
      {link.isPending ? (
        <CardHeadSkeleton />
      ) : link.isError ? (
        <LoadError error={link.error} onRetry={() => void link.refetch()} />
      ) : data!.mode !== "self_hosted" ? (
        <EmptyBox>{data!.mode === "hosted" ? "Hosted Otterflo includes the services its plan has." : "This server doesn’t use Otterflo Cloud."}</EmptyBox>
      ) : !data!.canManage ? (
        <MemberView link={data!} />
      ) : isLinked(data) ? (
        <LinkedView link={data!} onUnlink={() => setUnlinking(true)} onStorageOn={() => setBackingUp(true)} />
      ) : (
        <NotLinkedView onLink={flow.start} onPaste={() => setPasting(true)} host={data!.server?.host ?? ""} />
      )}
      {flow.dialog}
      <PasteKeyDialog open={pasting} onClose={() => setPasting(false)} />
      {data ? <UnlinkDialog link={data} open={unlinking} onClose={() => setUnlinking(false)} /> : null}
      <BackupDialog open={backingUp} onClose={() => setBackingUp(false)} />
    </SettingsPage>
  );
}

// W126: not linked, for a server admin ----------------------------------------------------------

function NotLinkedView({ onLink, onPaste, host }: { onLink: () => void; onPaste: () => void; host: string }) {
  return (
    <>
      <SettingsCard>
        <CardHead
          mark={<CloudTile size={40} />}
          title="Link this server to Otterflo Cloud"
          status={<StatusTag tone="muted">Not linked</StatusTag>}
          line="Your server works without it. Turn on only what you need."
          action={
            <>
              <Button variant="outline" onClick={onPaste}>
                Paste a key instead
              </Button>
              <Button onClick={onLink}>
                Link this server
                <OutMark />
              </Button>
            </>
          }
        />
        <Diagram className="rounded-b-[11px] border-t border-border bg-muted">
          <DiagramMark mark={<ServerTile />} name="This server" line={host} />
          <DiagramArrow width={72} label="One key" above={<HugeiconsIcon icon={Key01Icon} strokeWidth={1.6} className="size-5 text-muted-foreground" />} />
          <DiagramMark mark={<CloudTile size={48} />} name="Otterflo Cloud" line="app.otterflo.com" />
          {/* Where there's no room for them, the services are in the table under it. */}
          <span className="contents @max-[760px]/page:hidden">
            <DiagramArrow width={56} label="Pick any" />
            <span className="flex items-start gap-3.5">
              {CLOUD_SERVICES.map((service) => (
                <span key={service} className="flex w-14 shrink-0 flex-col items-center gap-2">
                  <ServiceTile service={service} size={48} />
                  <span className="text-xs font-medium text-foreground">{SERVICE_NAMES[service]}</span>
                </span>
              ))}
            </span>
          </span>
        </Diagram>
      </SettingsCard>
      <section aria-label="Services">
        <SettingsCard>
          <div aria-hidden className="flex h-9 items-center gap-4 border-b border-border px-5 text-xs text-muted-foreground @max-[960px]/page:hidden">
            <span className="min-w-0 flex-1">Service</span>
            <span className="w-56 shrink-0">Without it, your server uses</span>
            <span className="w-74 shrink-0">What goes to the cloud</span>
          </div>
          <ul className="flex flex-col">
            {CLOUD_SERVICES.map((service) => {
              const about = SERVICE_ABOUT[service];
              return (
                <li key={service} className="flex items-center gap-4 border-b border-border px-5 py-3.5 last:border-b-0 @max-[960px]/page:flex-col @max-[960px]/page:items-stretch @max-[960px]/page:gap-2">
                  <span className="flex min-w-0 flex-1 items-center gap-3">
                    <ServiceTile service={service} />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm font-medium text-foreground">{SERVICE_NAMES[service]}</span>
                      <span className="text-xs text-muted-foreground">{about.line}</span>
                    </span>
                  </span>
                  <span className="w-56 shrink-0 text-xs text-foreground @max-[960px]/page:w-auto @max-[960px]/page:pl-11">
                    <span className="sr-only @max-[960px]/page:not-sr-only">Without it: </span>
                    {about.without}
                  </span>
                  <span className="flex w-74 shrink-0 flex-wrap items-center gap-1.5 @max-[960px]/page:w-auto @max-[960px]/page:pl-11">
                    <span className="sr-only text-xs @max-[960px]/page:not-sr-only">To the cloud: </span>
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
          <CardStrip icon={SecurityCheckIcon} action={<OutLink href={WHAT_LEAVES_URL}>What leaves your server</OutLink>}>
            Rules, approvals and budgets stay on this server. The cloud never gets your people’s names or emails.
          </CardStrip>
        </SettingsCard>
      </section>
    </>
  );
}

// W129: linked, for a server admin ---------------------------------------------------------------

function LinkedView({ link, onUnlink, onStorageOn }: { link: CloudLink; onUnlink: () => void; onStorageOn: () => void }) {
  const rotate = useRotateKey();
  const word = statusWord(link);
  const plan = planLabel(link.account?.plan);
  return (
    <>
      <section aria-label="The link">
        <SettingsCard>
          <CardHead
            mark={<CloudTile size={40} />}
            title={link.account?.name ?? "Otterflo Cloud"}
            status={
              <>
                {plan ? <Badge variant="secondary">{plan}</Badge> : null}
                <StatusTag tone={word.tone}>{word.text}</StatusTag>
              </>
            }
            line={linkedLine(link)}
            action={
              link.links ? (
                <a href={link.links.manage} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "outline" }))}>
                  Manage on app.otterflo.com
                  <OutMark className="text-muted-foreground" />
                </a>
              ) : null
            }
          />
          {link.key?.source === "environment" ? (
            <CardStrip icon={FilterHorizontalIcon}>
              <p className="text-sm font-medium text-foreground">Linked by this server’s settings</p>
              <p className="wrap-anywhere">The key comes from OTTERFLO_CLOUD_KEY. To change or remove it, edit the server’s settings.</p>
            </CardStrip>
          ) : (
            <CardStrip
              icon={Key01Icon}
              action={
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={rotate.isPending}
                    onClick={() =>
                      rotate.mutate(undefined, {
                        onSuccess: (next) => toast.success("Key rotated", { description: next.key ? `Now ending ${next.key.last4}. The old one stops at the new one’s first use.` : undefined }),
                        onError: (error) => toast.error("Couldn’t rotate the key", { description: error instanceof Error ? error.message : undefined }),
                      })
                    }
                  >
                    <HugeiconsIcon icon={ReloadIcon} strokeWidth={1.75} data-icon="inline-start" />
                    Rotate key
                  </Button>
                  <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={onUnlink}>
                    Unlink
                  </Button>
                </>
              }
            >
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span>Key</span>
                {link.key ? (
                  <>
                    <code className="font-sans text-foreground">{keyShown(link.key.last4)}</code>
                    <Badge variant="secondary">{KEY_SOURCE_LABEL[link.key.source]}</Badge>
                  </>
                ) : null}
                <span>· sealed on this server</span>
              </span>
            </CardStrip>
          )}
        </SettingsCard>
      </section>
      <Services link={link} onStorageOn={onStorageOn} />
    </>
  );
}

/** W129's services, with W131's states in place of the usage. */
function Services({ link, onStorageOn }: { link: CloudLink; onStorageOn: () => void }) {
  const queryClient = useQueryClient();
  const setService = useSetService();
  const uses = useQuery(cloudUsesQuery());
  /** What was asked of a service, until the server has answered. */
  const [asked, setAsked] = useState<Partial<Record<CloudServiceName, boolean>>>({});

  const toggle = (service: CloudServiceName, on: boolean) => {
    if (asked[service] !== undefined) return;
    const view = link.services[service];
    // Approving happens on app.otterflo.com, in a tab opened on the click.
    const tab = on && !view.approved ? openBlankTab() : null;
    setAsked((all) => ({ ...all, [service]: on }));
    // Not callbacks of `mutate`: those of a first service would be dropped when a second one is switched.
    setService
      .mutateAsync({ service, on })
      .then(
        (answer) => {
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
        (error: unknown) => {
          tab?.close();
          toast.error(`Couldn’t turn ${SERVICE_NAMES[service]} ${on ? "on" : "off"}`, { description: error instanceof Error ? error.message : undefined });
        },
      )
      .finally(() => setAsked(({ [service]: _, ...rest }) => rest));
  };

  const limitFor = (service: CloudServiceName) => link.limits.find((limit) => limit.service === service && limit.state === "reached")?.resetsAt ?? null;
  return (
    <SettingsSection title="Services" aside={link.usage ? `This month · resets ${resetsOn(link.usage.month)}` : undefined}>
      <SettingsCard>
        <ul className="flex flex-col">
          {CLOUD_SERVICES.map((service) => {
            const view = link.services[service];
            const line = serviceLine(service, view, { githubLogins: uses.data?.github.logins, resetsAt: limitFor(service) });
            const locked = switchLocked(service, view);
            return (
              <li
                key={service}
                className="grid grid-cols-[minmax(0,1fr)_280px_auto] items-center gap-x-4 gap-y-2.5 border-b border-border px-5 py-3.5 last:border-b-0 @max-[760px]/page:grid-cols-[minmax(0,1fr)_236px_auto] @max-[620px]/page:grid-cols-[minmax(0,1fr)_auto]"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <ServiceTile service={service} muted={view.state === "off" && service !== "github"} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex items-center gap-2">
                      <span className="text-sm font-medium text-foreground">{SERVICE_NAMES[service]}</span>
                      {service === "storage" && view.inUse ? <Badge variant="secondary">In use</Badge> : null}
                    </span>
                    <span className={cn("text-xs wrap-anywhere", line.tone === "warning" ? "text-foreground" : "text-muted-foreground")}>{line.text}</span>
                  </span>
                </span>
                <Usage service={service} link={link} onApprove={() => toggle(service, true)} />
                <Switch
                  aria-label={`${SERVICE_NAMES[service]} ${view.on ? "on" : "off"}`}
                  aria-busy={asked[service] !== undefined || undefined}
                  checked={view.approved && (asked[service] ?? view.on)}
                  disabled={locked}
                  title={locked ? "Move the files out first (otterflo-storage migrate)" : undefined}
                  onCheckedChange={(checked) => toggle(service, checked)}
                />
              </li>
            );
          })}
        </ul>
      </SettingsCard>
      <PageNote icon={InformationCircleIcon}>
        Turning a service off works at once. Members see the link and its services, not the key or usage.{" "}
        <OutLink href={WHAT_LEAVES_URL} className="inline-flex">
          What leaves your server
        </OutLink>
      </PageNote>
    </SettingsSection>
  );
}

/** Beside the service's name, and under it in a narrow page, where a service with nothing to say keeps no room. */
const USAGE_CELL = "flex min-w-0 items-center gap-3 @max-[620px]/page:col-span-full @max-[620px]/page:row-start-2 @max-[620px]/page:pl-11";

function Usage({ service, link, onApprove }: { service: CloudServiceName; link: CloudLink; onApprove: () => void }) {
  const view = link.services[service];
  if (view.state === "not_approved") {
    return (
      <span className={USAGE_CELL}>
        <button type="button" onClick={onApprove} className="flex items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
          Approve on app.otterflo.com
          <OutMark className="size-2.75" />
        </button>
      </span>
    );
  }
  if (view.state === "unavailable" && link.checkedAt) return <span className={cn(USAGE_CELL, "text-xs text-muted-foreground")}>Checked {minutesAgo(link.checkedAt)}</span>;
  if (view.state === "plan_limit") {
    return (
      <span className={USAGE_CELL}>
        <UsageFigure value="100%" unit={service === "models" ? "of the allowance" : "of the plan"} percent={100} />
      </span>
    );
  }
  const figure = view.state === "ok" ? usageFigure(service, link.usage) : null;
  if (!figure) return <span className="text-xs text-muted-foreground @max-[620px]/page:hidden">—</span>;
  return (
    <span className={USAGE_CELL}>
      <UsageFigure {...figure} />
      {service === "storage" ? (
        <Link {...at.settings("otterflo-cloud/storage")} className="flex shrink-0 items-center gap-0.5 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
          Storage
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3.5" />
        </Link>
      ) : null}
    </span>
  );
}

/** "62% of the allowance · 4.1M tokens" over its bar, which keeps its color until it is full. */
function UsageFigure({ value, unit, percent }: { value: string; unit: string; percent: number | null }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
        <span className="shrink-0 text-md font-semibold whitespace-pre text-foreground tabular-nums">{value}</span>
        <span className="text-xs text-muted-foreground">{unit}</span>
      </span>
      {percent !== null ? (
        <span aria-hidden className="flex h-1 max-w-65 overflow-hidden rounded-[2px] bg-meter-track">
          <span className={cn("h-1 rounded-[2px]", percent >= 100 ? "bg-destructive" : "bg-primary")} style={{ width: `${percent}%` }} />
        </span>
      ) : null}
    </span>
  );
}

// W130: a member's read-only view ---------------------------------------------------------------

function MemberView({ link }: { link: CloudLink }) {
  if (!isLinked(link)) {
    return (
      <section aria-label="Otterflo Cloud">
        <SettingsCard>
          <CardHead mark={<CloudTile size={40} muted />} title="Not linked" line="This server runs on its own. A server admin can link it to Otterflo Cloud." action={<ViewOnlyTag />} />
        </SettingsCard>
      </section>
    );
  }
  const word = statusWord(link);
  return (
    <section aria-label="Otterflo Cloud">
      <SettingsCard>
        <CardHead
          mark={<CloudTile size={40} />}
          title="Linked to Otterflo Cloud"
          // What waits, waits for a server admin.
          status={<StatusTag tone={word.tone === "warning" ? "muted" : word.tone}>{word.text}</StatusTag>}
          line={memberLine(link)}
          action={<ViewOnlyTag />}
        />
        <ul className="grid grid-cols-4 border-t border-border px-5 py-1.5 @max-[620px]/page:grid-cols-2">
          {CLOUD_SERVICES.map((service) => {
            const view = link.services[service];
            const on = view.on && view.approved;
            return (
              <li key={service} className="flex min-w-0 items-center gap-2.5 py-2.5">
                <ServiceTile service={service} size={26} muted={!on && service !== "github"} />
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm font-medium text-foreground">{SERVICE_NAMES[service]}</span>
                  <span className={cn("text-xs", on ? "text-success" : "text-muted-foreground")}>{on ? "On" : "Off"}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </SettingsCard>
    </section>
  );
}
