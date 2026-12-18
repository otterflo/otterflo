import { createRoute, lazyRouteComponent, redirect, type AnyRoute, type RouteComponent } from "@tanstack/react-router";
import { Settings01Icon } from "@otterflo/ui/lib/icons";
import { at, type Target } from "@/lib/links";
import { defineActivity } from "@/shell/activity";
import { validateUsageSearch } from "@/features/spend/usage";
import { desktopSettingsRoutes } from "@/features/desktop/routes";
import { validateSecretsSearch } from "@/features/secrets/search";
import { validateMachineSearch } from "@/features/machines/search";
import { validateCloudSearch, validateStorageSearch } from "@/features/cloud/banners";
import { validateBillingSearch } from "@/features/billing/format";
import { gitPreview } from "@/features/github/git-preview";
import { SettingsLayout } from "./settings-layout";

const workspaceOf = (params: unknown): string => (params as { workspace: string }).workspace;

/** `/settings/teams?team=<id>`: the team open on the right. */
function validateTeamsSearch(search: Record<string, unknown>): { team?: string } {
  return { team: typeof search.team === "string" ? search.team : undefined };
}

/**
 * Settings (W09–W12, W22, W23, W99) fill the window, with their own navigation. Each page
 * loads when it's first opened.
 */
export const settingsActivity = defineActivity({
  id: "settings",
  label: "Settings",
  icon: Settings01Icon,
  path: "/settings",
  position: "bottom",
  placement: "page",
  routes: (parent: AnyRoute) => {
    const settings = createRoute({ getParentRoute: () => parent, path: "/settings", component: SettingsLayout });
    const page = (path: string, component: RouteComponent) =>
      createRoute({ getParentRoute: () => settings, path, component });
    /** An old Settings › Plugins page, now in the Plugins activity: the same page there, its query kept. */
    const moved = (path: string, target: (params: Record<string, string | undefined>) => Target) =>
      createRoute({
        getParentRoute: () => settings,
        path,
        beforeLoad: ({ params, search }) => {
          const goal = target(params as Record<string, string | undefined>);
          // The account's own part of the address stays as it was: `{handle}-{id}` reads the same.
          const own = (params as { account?: string }).account;
          throw redirect({
            to: goal.to,
            params: { ...goal.params, ...(own ? { account: own } : {}), workspace: workspaceOf(params) },
            search: search as Record<string, unknown>,
            replace: true,
          });
        },
      });
    return [
      settings.addChildren([
        createRoute({
          getParentRoute: () => settings,
          path: "/",
          beforeLoad: ({ params }) => {
            throw redirect({ ...at.settings("account"), params: { workspace: (params as { workspace: string }).workspace } });
          },
        }),
        page("account", lazyRouteComponent(() => import("./account-page"), "AccountPage")),
        // Connected accounts: the person's own GitHub sign-in (contracts/github-accounts.md, "Web"), in development
        // until it ships (features/github/git-preview.ts).
        ...(gitPreview() ? [page("connected-accounts", lazyRouteComponent(() => import("./connected-accounts-page"), "ConnectedAccountsPage"))] : []),
        page("workspace", lazyRouteComponent(() => import("./general-page"), "GeneralPage")),
        page("members", lazyRouteComponent(() => import("./members-page"), "MembersPage")),
        createRoute({
          getParentRoute: () => settings,
          path: "teams",
          validateSearch: validateTeamsSearch,
          component: lazyRouteComponent(() => import("./teams-page"), "TeamsPage"),
        }),
        page("api-keys", lazyRouteComponent(() => import("./api-keys-page"), "ApiKeysPage")),
        // Plugins: the owner parts (contracts/plugins.md, "Settings › Plugins"): features/plugins. Its
        // other pages moved to the Plugins activity, and their old addresses go there
        // (contracts/web-addresses.md, "Redirects"): GitHub's install return from before
        // 2026-12-06 (`?github=`) goes on to GitHub's page.
        createRoute({
          getParentRoute: () => settings,
          path: "plugins",
          beforeLoad: ({ params, search }) => {
            const query = search as Record<string, unknown>;
            if (typeof query.github === "string") throw redirect({ ...at.githubPlugin(), params: { workspace: workspaceOf(params) }, search: query, replace: true });
          },
          component: lazyRouteComponent(() => import("@/features/plugins/plugins-page"), "PluginsPage"),
        }),
        moved("plugins/postgres", () => at.connectPostgres()),
        moved("plugins/github", () => at.githubPlugin()),
        moved("plugins/accounts/$account", (params) => at.pluginAccount({ id: params.account ?? "" })),
        // Secrets (W117a–c): features/secrets. `?secret=<id>` opens one on the right.
        createRoute({
          getParentRoute: () => settings,
          path: "secrets",
          validateSearch: validateSecretsSearch,
          component: lazyRouteComponent(() => import("@/features/secrets/secrets-page"), "SecretsPage"),
        }),
        page("models", lazyRouteComponent(() => import("./models-page"), "ModelsPage")),
        // Runners (W99 to W101): features/runners.
        page("runners", lazyRouteComponent(() => import("@/features/runners/runners-page"), "RunnersPage")),
        page("runners/new", lazyRouteComponent(() => import("@/features/runners/add-runner-page"), "AddRunnerPage")),
        page("runners/$runner", lazyRouteComponent(() => import("@/features/runners/runner-page"), "RunnerPage")),
        page("agent-rules", lazyRouteComponent(() => import("./agent-rules-page"), "AgentRulesPage")),
        page("agents", lazyRouteComponent(() => import("@/features/instructions/instructions-page"), "InstructionsPage")),
        // Memory (contracts/memory.md, "Settings › Memory") and Skills (contracts/skills.md, "Settings › Skills").
        page("memory", lazyRouteComponent(() => import("@/features/memory/settings-page"), "MemorySettingsPage")),
        page("skills", lazyRouteComponent(() => import("@/features/skills/settings-page"), "SkillSettingsPage")),
        // Where runs go (contracts/run-locations.md): features/run-locations.
        page("runs", lazyRouteComponent(() => import("@/features/run-locations/run-order-page"), "RunOrderPage")),
        // A person's cloud machine (contracts/agent-runs.md, "A person's cloud machine"): features/machines.
        // `?signIn=1` starts the sign-in at once (the picker's "Sign in to Claude…").
        createRoute({
          getParentRoute: () => settings,
          path: "machine",
          validateSearch: validateMachineSearch,
          component: lazyRouteComponent(() => import("@/features/machines/machine-page"), "MachinePage"),
        }),
        // Spend (W42, W43): features/spend.
        createRoute({
          getParentRoute: () => settings,
          path: "usage",
          validateSearch: validateUsageSearch,
          component: lazyRouteComponent(() => import("@/features/spend/usage-page"), "UsagePage"),
        }),
        page("budgets", lazyRouteComponent(() => import("@/features/spend/budgets-page"), "BudgetsPage")),
        // Billing (contracts/plans-and-billing.md), hosted Otterflo only: features/billing.
        // `?checkout=success|canceled` comes back from Stripe's Checkout, `?portal=` from its portal.
        createRoute({
          getParentRoute: () => settings,
          path: "billing",
          validateSearch: validateBillingSearch,
          component: lazyRouteComponent(() => import("@/features/billing/billing-page"), "BillingPage"),
        }),
        // The server admins' scoreboard (contracts/product-api.md, "Scoreboard (server admins)"): features/scoreboard.
        page("scoreboard", lazyRouteComponent(() => import("@/features/scoreboard/scoreboard-page"), "ScoreboardPage")),
        // Otterflo Cloud (W126 to W135b): features/cloud. `?start=link|paste` comes from another page's banner.
        createRoute({
          getParentRoute: () => settings,
          path: "otterflo-cloud",
          validateSearch: validateCloudSearch,
          component: lazyRouteComponent(() => import("@/features/cloud/cloud-page"), "OtterfloCloudPage"),
        }),
        // Its Storage page (W135a); `?backup=1` opens W135b's dialog.
        createRoute({
          getParentRoute: () => settings,
          path: "otterflo-cloud/storage",
          validateSearch: validateStorageSearch,
          component: lazyRouteComponent(() => import("@/features/cloud/storage-page"), "CloudStoragePage"),
        }),
        // This Mac (D16, D17, D13): the Otterflo app only (features/desktop).
        ...desktopSettingsRoutes(settings),
      ]),
    ];
  },
});
