import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { RadioCard, RadioCardIndicator, RadioGroup } from "@otterflo/ui/components/radio-group";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Add01Icon, ArrowDown01Icon, HugeiconsIcon, LockIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { policyQuery, useApproveRequest, useDeclineRequest, useSetPolicyApp, useSetPolicyMode } from "./api";
import { useDecideServer } from "./custom/api";
import { discoverAt } from "./discover/routes";
import { DiscoverBody, PluginsCrumbs } from "./discover/page-bits";
import { appLine, rulesSummary } from "./policy";
import { ProviderTile } from "./provider-tile";
import type { PluginPolicy, PolicyApp, PolicyMode } from "./types";

/*
 * The workspace's plugin policy (P19; contracts/plugins.md, "Workspace policy"), for owners and
 * admins: any plugin or only approved ones, the requests to allow an app (Approve / Decline), the
 * apps in use or approved with their tool rules and whether teams can use them, and local MCP
 * servers. Members see that only owners and admins can.
 */

const MODES: ReadonlyArray<{ value: PolicyMode; title: string; line: string }> = [
  { value: "any", title: "Any plugin", line: "Anyone connects what they need. Owners and admins can still turn an app off." },
  { value: "approved", title: "Only approved plugins", line: "Teams use the apps below. Anyone can ask for another; you approve it." },
];

export function PluginPolicyPage() {
  const { workspace } = useActiveWorkspace();
  const manager = workspace.role !== "member";
  const policy = useQuery({ ...policyQuery(workspace.id), enabled: manager });
  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <PluginsCrumbs trail={[{ label: "Workspace policy" }]} />
      <DiscoverBody>
        <div className="mx-auto flex w-full max-w-[896px] flex-col gap-8">
          <header className="flex flex-col gap-1">
            <h1 className="text-[26px] leading-8 font-semibold tracking-[-0.02em] text-foreground">Workspace policy</h1>
            <p className="text-sm text-muted-foreground">Which plugins {workspace.name}’s teams can use, and the rules no account can loosen. Owners and admins only.</p>
          </header>
          {!manager ? (
            <p className="text-sm text-muted-foreground">Only owners and admins see and change the workspace policy. Ask one of them if you need an app.</p>
          ) : policy.isError ? (
            <div role="alert" className="flex items-center gap-3 text-sm text-muted-foreground">
              Can’t load the policy.
              <Button size="sm" variant="outline" onClick={() => void policy.refetch()}>
                Try again
              </Button>
            </div>
          ) : !policy.data ? (
            <PolicySkeleton />
          ) : (
            <PolicyBody workspaceId={workspace.id} policy={policy.data} />
          )}
        </div>
      </DiscoverBody>
    </ShortcutScope>
  );
}

function PolicyBody({ workspaceId, policy }: { workspaceId: string; policy: PluginPolicy }) {
  const setMode = useSetPolicyMode(workspaceId);
  const fail = (what: string) => (error: unknown) => toast.error(what, { description: error instanceof Error ? error.message : undefined });
  return (
    <>
      <section aria-labelledby="policy-mode" className="flex flex-col gap-3">
        <h2 id="policy-mode" className="text-[15px] leading-[22px] font-semibold text-foreground">
          Which plugins teams can use
        </h2>
        <RadioGroup
          aria-labelledby="policy-mode"
          value={policy.mode}
          disabled={setMode.isPending}
          onValueChange={(value) => {
            if (value !== "any" && value !== "approved") return;
            setMode.mutate({ mode: value }, { onError: fail("Couldn't change it") });
          }}
          className="grid grid-cols-1 gap-3 @2xl:grid-cols-2"
        >
          {MODES.map((mode) => (
            <RadioCard key={mode.value} value={mode.value} className={cn("flex-row items-start gap-3 p-4", policy.mode === mode.value && "bg-primary/4")}>
              <span aria-hidden className={cn("mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border", policy.mode === mode.value ? "border-primary bg-primary" : "border-border-focus bg-field")}>
                <RadioCardIndicator className="size-1.5 rounded-full bg-primary-foreground" />
              </span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-sm font-medium text-foreground">{mode.title}</span>
                <span className="text-xs text-muted-foreground">{mode.line}</span>
              </span>
            </RadioCard>
          ))}
        </RadioGroup>
      </section>

      {policy.requests.length ? <AskedFor workspaceId={workspaceId} requests={policy.requests} /> : null}

      <AppsTable workspaceId={workspaceId} policy={policy} />

      <section aria-labelledby="policy-local" className="flex items-center gap-4 rounded-[10px] border border-border px-4 py-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id="policy-local" className="text-sm font-medium text-foreground">
            Allow local MCP servers
          </h2>
          <p className="text-xs text-muted-foreground">People can add MCP servers that run on their own computer, in the desktop app. Only agents on that computer use them.</p>
        </div>
        <Switch
          aria-labelledby="policy-local"
          checked={policy.allowLocal}
          disabled={setMode.isPending}
          onCheckedChange={(checked) => setMode.mutate({ allowLocal: checked }, { onError: fail("Couldn't change it") })}
        />
      </section>
    </>
  );
}

function AskedFor({ workspaceId, requests }: { workspaceId: string; requests: PluginPolicy["requests"] }) {
  const approve = useApproveRequest(workspaceId);
  const decline = useDeclineRequest(workspaceId);
  // A custom plugin a member added waits as a request too (`mcp:<id>`): declining it is the server's own decision.
  const declineServer = useDecideServer(workspaceId);
  const busy = approve.isPending || decline.isPending || declineServer.isPending;
  return (
    <section aria-labelledby="policy-asked" className="flex flex-col gap-3">
      <h2 id="policy-asked" className="flex items-baseline gap-2 text-[15px] leading-[22px] font-semibold text-foreground">
        Asked for <span className="text-sm font-normal text-muted-foreground tabular-nums">{requests.length}</span>
      </h2>
      <ul className="flex flex-col overflow-hidden rounded-[10px] border border-border">
        {requests.map((request) => (
          <li key={request.id} className="flex min-h-16 items-center gap-3 border-b border-border px-4 py-3 last:border-b-0">
            <ProviderTile provider={request.provider} name={request.providerName} group={request.group} size={28} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-sm font-medium text-foreground">{request.providerName}</span>
              <span className="truncate text-xs text-muted-foreground">
                {request.requestedBy.name || "Someone"} asked{request.team ? ` for ${request.team.name}` : ""}
                {request.reason ? ` · “${request.reason}”` : ""}
              </span>
            </div>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                const done = {
                  onSuccess: () => toast.success("Declined", { description: `${request.requestedBy.name || "They"} will see it on the ${request.providerName} page.` }),
                  onError: (error: Error) => toast.error("Couldn't decline it", { description: error instanceof Error ? error.message : undefined }),
                };
                if (request.key.startsWith("mcp:")) declineServer.mutate({ serverId: request.key.slice(4), decision: "decline" }, done);
                else decline.mutate(request.id, done);
              }}
            >
              Decline
            </Button>
            <Button
              disabled={busy}
              onClick={() =>
                approve.mutate(request.id, {
                  onSuccess: () => toast.success(`${request.providerName} is approved`, { description: "Teams can connect it now." }),
                  onError: (error) => toast.error("Couldn't approve it", { description: error instanceof Error ? error.message : undefined }),
                })
              }
            >
              Approve
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AppsTable({ workspaceId, policy }: { workspaceId: string; policy: PluginPolicy }) {
  const save = useSetPolicyApp(workspaceId);
  const approved = policy.mode === "approved";
  const allowedCount = policy.apps.filter((app) => app.allowed).length;
  const set = (app: PolicyApp, allowed: boolean) =>
    save.mutate(
      { key: app.key, input: { allowed } },
      {
        onSuccess: () => toast.success(allowed ? `${app.name} is allowed` : `${app.name} is turned off`, { description: allowed ? undefined : "Its accounts are paused until it’s allowed again." }),
        onError: (error) => toast.error("Couldn't change it", { description: error instanceof Error ? error.message : undefined }),
      },
    );
  return (
    <section aria-labelledby="policy-apps" className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <h2 id="policy-apps" className="flex items-baseline gap-2 text-[15px] leading-[22px] font-semibold text-foreground">
          {approved ? "Approved plugins" : "Plugins in use"} <span className="text-sm font-normal text-muted-foreground tabular-nums">{approved ? allowedCount : policy.apps.length}</span>
        </h2>
        <span className="flex-1" />
        <Link {...discoverAt.discover()} search={{}} className="flex items-center gap-1 text-xs font-medium text-link outline-none hover:underline focus-visible:underline">
          <HugeiconsIcon icon={Add01Icon} strokeWidth={2} aria-hidden className="size-3" />
          {approved ? "Approve an app" : "Find an app"}
        </Link>
      </div>
      {policy.apps.length === 0 ? (
        <p className="rounded-[10px] border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          {approved ? "No app is approved yet. Open an app’s page to allow it." : "No plugin is connected yet."}
        </p>
      ) : (
        <div role="table" aria-label={approved ? "Approved plugins" : "Plugins in use"} className="flex flex-col overflow-hidden rounded-[10px] border border-border">
          <div role="row" className="flex h-8 items-center gap-3 border-b border-border px-4 text-xs text-muted-foreground">
            <span role="columnheader" className="min-w-0 flex-1">
              App
            </span>
            <span role="columnheader" className="w-[160px] shrink-0">
              Tool rules
            </span>
            <span role="columnheader" className="w-[120px] shrink-0">
              Teams can use it
            </span>
          </div>
          {policy.apps.map((app) => (
            <div role="row" key={app.key} data-app={app.key} className="flex min-h-14 items-center gap-3 border-b border-border px-4 py-2 last:border-b-0">
              <span role="cell" className={cn("flex min-w-0 flex-1 items-center gap-3", !app.allowed && "opacity-60")}>
                <ProviderTile provider={app.key} name={app.name} size={28} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  {app.kind === "app" ? (
                    <Link {...discoverAt.app(app.key)} search={{}} className="truncate text-sm font-medium text-foreground outline-none hover:underline focus-visible:underline">
                      {app.name}
                    </Link>
                  ) : (
                    <span className="truncate text-sm font-medium text-foreground">{app.name}</span>
                  )}
                  <span className="truncate text-xs text-muted-foreground">{appLine(app)}</span>
                </span>
              </span>
              <span role="cell" className="flex w-[160px] shrink-0 items-center gap-1.5 text-xs text-foreground">
                {app.locked + app.floors > 0 ? <HugeiconsIcon icon={LockIcon} strokeWidth={1.8} aria-hidden className="size-3 shrink-0" /> : null}
                <span className={cn(app.locked + app.floors === 0 && "pl-[18px] text-muted-foreground")}>{rulesSummary(app)}</span>
              </span>
              <span role="cell" className="w-[120px] shrink-0">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    disabled={save.isPending}
                    aria-label={`${app.name}: teams can use it`}
                    className={cn("flex items-center gap-1 rounded-sm text-xs font-medium outline-none focus-visible:underline", app.allowed ? "text-success" : "text-foreground")}
                  >
                    {app.allowed ? "Allowed" : "Not allowed"}
                    <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} aria-hidden className="size-3" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-40">
                    <DropdownMenuItem disabled={app.allowed} onClick={() => set(app, true)}>
                      Allowed
                    </DropdownMenuItem>
                    <DropdownMenuItem disabled={!app.allowed} onClick={() => set(app, false)}>
                      Not allowed
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function PolicySkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the policy" className="flex flex-col gap-4">
      <Skeleton className="h-5 w-56" />
      <div className="grid grid-cols-2 gap-3">
        <Skeleton className="h-20 rounded-lg" />
        <Skeleton className="h-20 rounded-lg" />
      </div>
      <Skeleton className="h-48 w-full rounded-[10px]" />
    </div>
  );
}
