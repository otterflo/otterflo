import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { FactList } from "@otterflo/ui/components/fact-list";
import { PageBody, ThingHead } from "@otterflo/ui/components/page-body";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, SecurityCheckIcon } from "@otterflo/ui/lib/icons";
import { ToolPage } from "@/features/tools/tool-page";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { at } from "@/lib/links";
import { usePageKey } from "@/lib/page-keys";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { catalogQuery, useSetPolicyApp } from "../api";
import { entryOffer } from "../home";
import { ProviderTile } from "../provider-tile";
import { RuleGroup, SectionWord } from "../rules-card";
import type { AppApi, AppPage } from "../types";
import { appFacts } from "./app-facts";
import { connectedHow } from "./marketplace";
import { Fold, Notice } from "./page-bits";
import { WorkspacePolicyPanel } from "./policy-panel";
import { discoverAt } from "./routes";

/** How many tools of each kind show before "See all". */
const FIRST = 3;

/** An app without an account to show: what agents could do with it, and the one way to get there. */
export function AppView({
  app,
  gone,
  request,
  onConnect,
  onAsk,
}: {
  app: AppPage;
  /** The account the address names, which somebody disconnected. */
  gone: string | null;
  /** Somebody's request for it. */
  request: ReactNode;
  onConnect: () => void;
  onAsk: () => void;
}) {
  const { workspace } = useActiveWorkspace();
  const { entry, summary, connectedSummary, policy } = app;
  const manage = workspace.role !== "member";
  const tools = entry.toolCount ?? app.apis.reads.total + app.apis.changes.total;
  const details = useId();
  const tile = { provider: entry.provider, name: entry.name, group: entry.group };
  return (
    <ToolPage
      places={[{ icon: <ProviderTile {...tile} size={16} />, label: entry.name }]}
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger render={<HeaderButton label="More" />} />
          <DropdownMenuContent align="end" className="min-w-52">
            {manage ? (
              <DropdownMenuItem render={<Link {...discoverAt.policy()} search={{}} />}>
                <HugeiconsIcon icon={SecurityCheckIcon} strokeWidth={1.5} aria-hidden />
                Workspace policy
              </DropdownMenuItem>
            ) : null}
            <RefreshMenuItem />
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      <PageBody>
        <ThingHead picture={<ProviderTile {...tile} size={56} />} name={entry.name} action={<WayIn app={app} onConnect={onConnect} onAsk={onAsk} />}>
          <span>{summary}</span>
          {tools > 0 ? (
            <span>
              {tools.toLocaleString("en-US")} {tools === 1 ? "tool" : "tools"}
            </span>
          ) : null}
          {connectedSummary ? <span>{connectedHow(connectedSummary, entry.connected)}</span> : null}
        </ThingHead>
        {gone ? <Notice>{gone} is disconnected, so agents can’t use it.</Notice> : null}
        {request ? <div className="mt-5">{request}</div> : null}
        <div className="mt-6 flex min-w-0 flex-col gap-6">
          <StartingRules app={app} />
          <section aria-labelledby={details} className="flex min-w-0 flex-col">
            <SectionTitle id={details} className="mb-1.5">
              Details
            </SectionTitle>
            <FactList rows={appFacts(app)} />
          </section>
          {policy && manage ? (
            <Fold label={`Your workspace’s rules for ${entry.name}`}>
              <WorkspacePolicyPanel workspaceId={workspace.id} workspaceName={workspace.name} appKey={entry.provider} appName={entry.name} policy={policy} apis={app.apis} />
            </Fold>
          ) : null}
        </div>
      </PageBody>
    </ToolPage>
  );
}

/** The one way on for this person: connect it, ask for it, or read why neither works. */
function WayIn({ app: { entry }, onConnect, onAsk }: { app: AppPage; onConnect: () => void; onAsk: () => void }) {
  const { workspace } = useActiveWorkspace();
  const cloud = useQuery(catalogQuery(workspace.id)).data?.cloud;
  const policy = useSetPolicyApp(workspace.id);
  const keys = usePageKey("mod+enter");
  const member = workspace.role === "member";
  const asked = Boolean(entry.requested?.mine);
  const ask = (words: string) => (
    <Button variant="outline" size="page" disabled={asked} onClick={onAsk}>
      {asked ? "Asked" : words}
    </Button>
  );
  if (entry.allowed === false && entry.kind === "account") {
    if (member) return ask("Ask for it");
    return (
      <>
        <Why>Not allowed in this workspace</Why>
        <Button
          variant="outline"
          size="page"
          loading={policy.isPending}
          onClick={() =>
            policy.mutate(
              { key: entry.provider, input: { allowed: true } },
              { onError: (error) => toast.error(`Couldn’t allow ${entry.name}`, { description: failureText(error, "Try again in a moment.") }) },
            )
          }
        >
          Allow it
        </Button>
      </>
    );
  }
  const offer = entryOffer(entry, workspace.role, cloud);
  switch (offer.kind) {
    case "connect": {
      // A member connects their own, or asks for one the team shares.
      const own = member && entry.kind === "account";
      return (
        <>
          {own ? ask("Ask an admin") : null}
          <Button size="page" shortcut={keys} onClick={onConnect}>
            {own ? "Connect yours" : "Connect"}
          </Button>
        </>
      );
    }
    case "open":
      return (
        <Button size="page" render={<Link {...at.githubPlugin()} />} nativeButton={false}>
          Open {entry.name}
        </Button>
      );
    case "ask":
      return ask("Ask an admin");
    case "link":
      return (
        <>
          <Why>Needs Otterflo Cloud</Why>
          <Button variant="outline" size="page" render={<Link {...at.settings("otterflo-cloud")} />} nativeButton={false}>
            Link this server
          </Button>
        </>
      );
    case "none":
      return <Why>{offer.why}</Why>;
  }
}

const Why = ({ children }: { children: ReactNode }) => <span className="text-sm text-muted-foreground">{children}</span>;

/** What agents could do, by the rules a new account starts with. Nothing where that isn't known. */
function StartingRules({ app: { entry, apis, policy } }: { app: AppPage }) {
  const [all, setAll] = useState(false);
  const title = useId();
  const parts = [
    { title: "Reads", items: apis.reads.items },
    { title: "Changes", items: apis.changes.items },
  ].filter((part) => part.items.length > 0);
  if (parts.length === 0) return null;
  // Drafts and organizing run in Auto and ask in the modes where changes ask. The answer says `allowed` for that.
  const ruleOf = (part: string, { rule }: AppApi) => (part === "Changes" && entry.kind === "account" && rule === "allowed" ? "needs_approval" : rule);
  return (
    <section aria-labelledby={title} className="flex min-w-0 flex-col">
      <SectionTitle
        id={title}
        action={
          parts.some((part) => part.items.length > FIRST) ? (
            <SectionWord aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show less" : "See all"}
            </SectionWord>
          ) : null
        }
      >
        What agents can do
      </SectionTitle>
      {entry.kind === "account" ? <p className="text-sm text-muted-foreground">The rules a new account starts with. Whoever connects it can change them.</p> : null}
      <div className="mt-1.5 flex min-w-0 flex-col gap-3">
        {parts.map((part) => (
          <RuleGroup
            key={part.title}
            title={part.title}
            total={part.items.length}
            rows={(all ? part.items : part.items.slice(0, FIRST)).map((item) => ({ id: item.api, label: item.title, rule: ruleOf(part.title, item), held: policy?.tools[item.api] ?? null }))}
            readOnly
          />
        ))}
      </div>
    </section>
  );
}
