import { createRoute, lazyRouteComponent, redirect, type AnyRoute, type RouteComponent } from "@tanstack/react-router";
import { Settings01Icon } from "@otterflo/ui/lib/icons";
import { at } from "@/lib/links";
import { defineActivity } from "@/shell/activity";
import { validateUsageSearch } from "@/features/spend/usage";
import { desktopSettingsRoutes } from "@/features/desktop/routes";
import { validateSecretsSearch } from "@/features/secrets/search";
import { SettingsLayout } from "./settings-layout";

/** `/settings/teams?team=<id>`: the team open on the right. */
function validateTeamsSearch(search: Record<string, unknown>): { team?: string } {
  return { team: typeof search.team === "string" ? search.team : undefined };
}

/**
 * Settings (W09–W12, W22, W23, W99) fill the window under the title bar, with their own navigation. Each page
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
        page("workspace", lazyRouteComponent(() => import("./general-page"), "GeneralPage")),
        page("members", lazyRouteComponent(() => import("./members-page"), "MembersPage")),
        createRoute({
          getParentRoute: () => settings,
          path: "teams",
          validateSearch: validateTeamsSearch,
          component: lazyRouteComponent(() => import("./teams-page"), "TeamsPage"),
        }),
        page("api-keys", lazyRouteComponent(() => import("./api-keys-page"), "ApiKeysPage")),
        page("connections", lazyRouteComponent(() => import("./connections-page"), "ConnectionsPage")),
        // Connect Postgres (W37): features/sources.
        page("connections/postgres", lazyRouteComponent(() => import("@/features/sources/connect-page"), "ConnectSourcePage")),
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
        // Spend (W42, W43): features/spend.
        createRoute({
          getParentRoute: () => settings,
          path: "usage",
          validateSearch: validateUsageSearch,
          component: lazyRouteComponent(() => import("@/features/spend/usage-page"), "UsagePage"),
        }),
        page("budgets", lazyRouteComponent(() => import("@/features/spend/budgets-page"), "BudgetsPage")),
        // This Mac (D16, D17, D13): the Otterflo app only (features/desktop).
        ...desktopSettingsRoutes(settings),
      ]),
    ];
  },
});
