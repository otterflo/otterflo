import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { ChoiceButton } from "@otterflo/ui/components/choice-button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { PageBody } from "@otterflo/ui/components/page-body";
import { PageTitle, SectionTitle } from "@otterflo/ui/components/page-title";
import { RadioGroup } from "@otterflo/ui/components/radio-group";
import { SoftPanel } from "@otterflo/ui/components/soft-panel";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { HugeiconsIcon, Shield01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { LoadingRows } from "@/features/tools/loading-rows";
import { DidNotLoad, ToolPage } from "@/features/tools/tool-page";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at } from "@/lib/links";
import { useView } from "@/lib/theme/view";
import { policyQuery, useApproveRequest, useDeclineRequest, useSetPolicyApp, useSetPolicyMode } from "./api";
import { useDecideServer } from "./custom/api";
import { CustomServerTile } from "./custom/server-tile";
import { discoverAt } from "./discover/routes";
import { appLine, rulesSummary } from "./policy";
import { ProviderTile } from "./provider-tile";
import type { PluginPolicy, PolicyApp, PolicyMode } from "./types";
import { WayCard } from "./window-parts";

const MODES: ReadonlyArray<{ value: PolicyMode; title: string; line: string }> = [
  { value: "any", title: "Any plugin", line: "Anyone connects what they need. Owners and admins can still turn an app off." },
  { value: "approved", title: "Only approved plugins", line: "Teams use the apps below. Anyone can ask for another, and you approve it." },
];

const PLACES = [{ label: "Workspace policy" }];

const failed = (what: string) => (error: unknown) => toast.error(what, { description: failureText(error, "Try again in a moment.") });

/** Which plugins the workspace's teams can use: a choice for all of them, what was asked for, and each app in use. */
export function PluginPolicyPage() {
  const { workspace } = useActiveWorkspace();
  const manager = workspace.role !== "member";
  const policy = useQuery({ ...policyQuery(workspace.id), enabled: manager });
  const icon = <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.5} aria-hidden className="size-8 text-muted-foreground" />;
  if (!manager) {
    return (
      <ToolPage places={PLACES}>
        <EmptyState icon={icon} as="h1" title="Workspace policy" note="Only owners and admins see and change it. Ask one of them if you need an app." />
      </ToolPage>
    );
  }
  if (policy.isError && !policy.data) {
    return (
      <ToolPage places={PLACES}>
        <DidNotLoad icon={icon} title="The policy didn’t load" error={policy.error} onRetry={() => void policy.refetch()} />
      </ToolPage>
    );
  }
  return (
    <ToolPage places={PLACES}>
      <PageBody>
        <PageTitle>Workspace policy</PageTitle>
        <p className="mt-1.5 text-sm text-muted-foreground">Which plugins {workspace.name}’s teams can use. An app’s own page has the rules no account can loosen.</p>
        <div className="mt-6 flex min-w-0 flex-col gap-8">{policy.data ? <PolicyBody workspaceId={workspace.id} policy={policy.data} /> : <LoadingRows label="Loading the policy" />}</div>
      </PageBody>
    </ToolPage>
  );
}

function PolicyBody({ workspaceId, policy }: { workspaceId: string; policy: PluginPolicy }) {
  const setMode = useSetPolicyMode(workspaceId);
  return (
    <>
      <section aria-labelledby="policy-mode" className="@container flex flex-col gap-2">
        <SectionTitle id="policy-mode">Which plugins teams can use</SectionTitle>
        <RadioGroup
          aria-labelledby="policy-mode"
          value={policy.mode}
          disabled={setMode.isPending}
          onValueChange={(value) => {
            if (value !== "any" && value !== "approved") return;
            setMode.mutate({ mode: value }, { onError: failed("Couldn’t change it") });
          }}
          className="grid grid-cols-1 gap-2.5 @lg:grid-cols-2"
        >
          {MODES.map((mode) => (
            <WayCard key={mode.value} {...mode} />
          ))}
        </RadioGroup>
      </section>

      {policy.requests.length ? <AskedFor workspaceId={workspaceId} requests={policy.requests} /> : null}

      <Apps workspaceId={workspaceId} policy={policy} />

      <SoftPanel aria-labelledby="policy-local" className="flex-row items-center gap-5 px-4 py-3.5">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id="policy-local" className="text-sm font-medium text-foreground">
            Plugins on someone’s own computer
          </h2>
          <p className="text-xs text-muted-foreground">People can add local MCP servers in the desktop app. Only agents on that computer use them.</p>
        </div>
        <Switch
          aria-labelledby="policy-local"
          checked={policy.allowLocal}
          disabled={setMode.isPending}
          onCheckedChange={(checked) => setMode.mutate({ allowLocal: checked }, { onError: failed("Couldn’t change it") })}
        />
      </SoftPanel>
    </>
  );
}

/** A plugin and what is decided about it. In a narrow page the buttons stand under the words. */
function PolicyRow({ picture, name, note, faded = false, children, ...props }: { picture: ReactNode; name: ReactNode; note: string; faded?: boolean; children: ReactNode; "data-app"?: string }) {
  return (
    <li {...props} className="flex min-h-[54px] flex-wrap items-center gap-x-4 gap-y-1 border-b border-line-subtle py-2 last:border-b-transparent">
      <div className={cn("flex min-w-0 flex-[1_1_260px] items-center gap-3", faded && "faded")}>
        {picture}
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium text-foreground">{name}</span>
          <span className="text-xs wrap-anywhere text-muted-foreground">{note}</span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 @max-[420px]:pl-10">{children}</div>
    </li>
  );
}

const customId = (key: string): string | null => (key.startsWith("mcp:") ? key.slice(4) : null);

function AskedFor({ workspaceId, requests }: { workspaceId: string; requests: PluginPolicy["requests"] }) {
  const approve = useApproveRequest(workspaceId);
  const decline = useDeclineRequest(workspaceId);
  // A custom plugin someone added waits here too, and declining it is a decision about the plugin itself.
  const declineServer = useDecideServer(workspaceId);
  const busy = approve.isPending || decline.isPending || declineServer.isPending;
  const no = (request: PluginPolicy["requests"][number]) => {
    const done = {
      onSuccess: () => toast.success("Declined", { description: `${request.requestedBy.name || "They"} will see it on the ${request.providerName} page.` }),
      onError: failed("Couldn’t decline it"),
    };
    const server = customId(request.key);
    if (server) declineServer.mutate({ serverId: server, decision: "decline" }, done);
    else decline.mutate(request.id, done);
  };
  return (
    <section aria-labelledby="policy-asked" className="@container flex flex-col">
      <SectionTitle id="policy-asked" note={<span className="tabular-nums">{requests.length}</span>}>
        Asked for
      </SectionTitle>
      <ul className="flex flex-col">
        {requests.map((request) => (
          <PolicyRow
            key={request.id}
            picture={customId(request.key) ? <CustomServerTile size={28} /> : <ProviderTile provider={request.provider} name={request.providerName} group={request.group} size={28} />}
            name={request.providerName}
            note={`${request.requestedBy.name || "Someone"} asked${request.team ? ` for ${request.team.name}` : ""}${request.reason ? `: “${request.reason}”` : ""}`}
          >
            <Button variant="ghost" disabled={busy} aria-label={`Decline ${request.providerName}`} onClick={() => no(request)}>
              Decline
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              aria-label={`Approve ${request.providerName}`}
              onClick={() =>
                approve.mutate(request.id, {
                  onSuccess: () => toast.success(`${request.providerName} is approved`, { description: "Teams can connect it now." }),
                  onError: failed("Couldn’t approve it"),
                })
              }
            >
              Approve
            </Button>
          </PolicyRow>
        ))}
      </ul>
    </section>
  );
}

function Apps({ workspaceId, policy }: { workspaceId: string; policy: PluginPolicy }) {
  const save = useSetPolicyApp(workspaceId);
  const detailed = useView() === "detailed";
  const approved = policy.mode === "approved";
  const count = approved ? policy.apps.filter((app) => app.allowed).length : policy.apps.length;
  const set = (app: PolicyApp, allowed: boolean) =>
    save.mutate(
      { key: app.key, input: { allowed } },
      {
        onSuccess: () => toast.success(allowed ? `${app.name} is allowed` : `${app.name} is turned off`, { description: allowed ? undefined : "Its accounts are paused until it’s allowed again." }),
        onError: failed("Couldn’t change it"),
      },
    );
  return (
    <section aria-labelledby="policy-apps" className="@container flex flex-col">
      <SectionTitle
        id="policy-apps"
        note={count ? <span className="tabular-nums">{count}</span> : null}
        action={
          <Link {...at.plugins()} search={{}} className={buttonVariants({ variant: "ghost" })}>
            Find an app
          </Link>
        }
      >
        {approved ? "Approved plugins" : "Plugins in use"}
      </SectionTitle>
      {policy.apps.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">{approved ? "No app is approved yet. Open an app’s page to allow it." : "No plugin is connected yet."}</p>
      ) : (
        <ul className="flex flex-col">
          {policy.apps.map((app) => {
            const server = customId(app.key);
            return (
              <PolicyRow
                key={app.key}
                data-app={app.key}
                faded={!app.allowed}
                picture={server ? <CustomServerTile size={28} /> : <ProviderTile provider={app.key} name={app.name} size={28} />}
                name={
                  <Link
                    {...(server ? at.customPlugin({ id: server, name: app.name }) : discoverAt.app(app.key))}
                    search={{}}
                    className="underline-offset-2 outline-none hover:underline focus-visible:underline"
                  >
                    {app.name}
                  </Link>
                }
                note={[appLine(app), rulesSummary(app, detailed)].filter(Boolean).join(" · ")}
              >
                <DropdownMenu>
                  <DropdownMenuTrigger disabled={save.isPending} render={<ChoiceButton aria-label={`${app.name}: ${app.allowed ? "Allowed" : "Not allowed"}`}>{app.allowed ? "Allowed" : "Not allowed"}</ChoiceButton>} />
                  <DropdownMenuContent align="end" className="w-52">
                    <DropdownMenuRadioGroup
                      aria-label={`Teams can use ${app.name}`}
                      value={app.allowed ? "yes" : "no"}
                      onValueChange={(next: string) => (next === "yes") !== app.allowed && set(app, next === "yes")}
                    >
                      <DropdownMenuRadioItem value="yes" closeOnClick>
                        Allowed
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="no" closeOnClick>
                        Not allowed
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </PolicyRow>
            );
          })}
        </ul>
      )}
    </section>
  );
}
