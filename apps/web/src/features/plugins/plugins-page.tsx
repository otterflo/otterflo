import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@otterflo/ui/components/button";
import { ArrowRight01Icon, CloudIcon, ConnectIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { CloudBanners } from "@/features/cloud/banners";
import { ToolsTable } from "@/features/settings/agent-rules-page";
import { toolRulesQuery } from "@/features/settings/api";
import { canManageWorkspace } from "@/features/settings/permissions";
import { LoadError, SettingsCard, SettingsPage, SettingsSection, SkeletonRows } from "@/features/settings/settings-page";
import { catalogQuery } from "./api";
import { serverNotLinked } from "./format";

/** The tool groups of Agent rules that are about plugins: using app accounts, and querying databases. */
const PLUGIN_TOOL_GROUPS = new Set(["plugins", "data"]);

/*
 * Settings › Plugins (Q1; contracts/plugins.md, "Settings › Plugins"): only what owners set once.
 * The server's link to Otterflo Cloud, for the accounts the connect service connects, and the
 * agent rules for plugins. Connecting, the list and each plugin's page are in the Plugins activity.
 */
export function PluginsPage() {
  const { workspace } = useActiveWorkspace();
  const manage = canManageWorkspace(workspace.role);
  const catalog = useQuery(catalogQuery(workspace.id));
  const rules = useQuery(toolRulesQuery(workspace.id));
  const tools = rules.data?.tools.filter((tool) => tool.group && PLUGIN_TOOL_GROUPS.has(tool.group.id)) ?? [];

  return (
    <SettingsPage
      title="Plugins"
      description="What owners set once for plugins: the link to Otterflo Cloud and the rules agents follow."
      action={
        <Link {...at.plugins()} search={{}} className={cn(buttonVariants({ variant: "outline" }), "shrink-0")}>
          <HugeiconsIcon icon={ConnectIcon} strokeWidth={1.75} data-icon="inline-start" />
          Open Plugins
        </Link>
      }
    >
      <CloudBanners place="plugins" />
      <SettingsSection title="Otterflo Cloud">
        {catalog.isPending ? <SkeletonRows rows={1} height="h-14" /> : catalog.isError ? <LoadError error={catalog.error} onRetry={() => void catalog.refetch()} /> : <CloudLine cloud={catalog.data.cloud} notLinked={serverNotLinked(catalog.data)} />}
      </SettingsSection>
      <SettingsSection title="Agent rules for plugins">
        {rules.isPending ? (
          <SkeletonRows rows={3} height="h-10" />
        ) : rules.isError ? (
          <LoadError error={rules.error} onRetry={() => void rules.refetch()} />
        ) : (
          <ToolsTable tools={tools} rules={rules.data.workspace} overrides={rules.data.overrides} manage={manage} workspaceId={workspace.id} />
        )}
        <p className="flex items-center gap-1 px-1 text-xs text-muted-foreground">
          Each account also has its own rules, on its page in Plugins. Every tool is in
          <Link {...at.settings("agent-rules")} className="inline-flex items-center gap-0.5 font-medium text-link outline-none hover:underline focus-visible:underline">
            Agent rules
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3" />
          </Link>
        </p>
      </SettingsSection>
      {!manage ? <p className="-mt-6 px-1 text-xs text-muted-foreground">Only owners and admins can change these.</p> : null}
    </SettingsPage>
  );
}

/**
 * The connect service's side of plugins: linked (Otterflo Cloud connects app accounts), not linked
 * (W132: a server admin links it; others hear who can), hosted, or off.
 */
function CloudLine({ cloud, notLinked }: { cloud: { mode: string; ready: boolean; canLink: boolean }; notLinked: boolean }) {
  const text =
    cloud.mode === "off"
      ? "Otterflo Cloud is off on this server: mailboxes, GitHub and databases connect without it."
      : cloud.mode === "hosted"
        ? "App accounts connect through Otterflo Cloud’s connect service, which holds their sign-ins."
        : notLinked
          ? cloud.canLink
            ? "Link this server to Otterflo Cloud to connect Notion and more."
            : "A server admin can link this server to Otterflo Cloud to connect Notion and more."
          : cloud.ready
            ? "Linked: app accounts connect through Otterflo Cloud’s connect service, which holds their sign-ins."
            : "Linked, but Otterflo Cloud can’t connect app accounts right now.";
  return (
    <SettingsCard>
      <div className="flex min-h-14 items-center gap-3 px-3.5 py-2">
        <span aria-hidden className={cn("flex size-7 shrink-0 items-center justify-center rounded-[7px]", notLinked && cloud.canLink ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
          <HugeiconsIcon icon={CloudIcon} strokeWidth={1.8} className="size-4" />
        </span>
        <p className="min-w-0 flex-1 text-sm text-foreground">{text}</p>
        {cloud.mode === "self_hosted" && (cloud.canLink || !notLinked) ? (
          <Link {...at.settings("otterflo-cloud")} className={cn(buttonVariants({ variant: notLinked ? "default" : "outline" }), "shrink-0")}>
            {notLinked ? "Link this server" : "Otterflo Cloud"}
          </Link>
        ) : null}
      </div>
    </SettingsCard>
  );
}
