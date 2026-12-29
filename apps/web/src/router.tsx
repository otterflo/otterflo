import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  notFound,
  Outlet,
  redirect,
  type RouterHistory,
} from "@tanstack/react-router";
import { afterSignIn } from "@/features/auth/after-sign-in";
import { ForgotPasswordPage, ResetPasswordPage } from "@/features/auth/reset-password";
import { SignInPage } from "@/features/auth/sign-in";
import { arriveWithChat, followChats } from "@/features/chats/beside/arrive";
import { carryChat, restoresScroll, validateChatSearch } from "@/features/chats/beside/route";
import { onboardingResume } from "@/features/onboarding/api";
import { goesOnWithSetup } from "@/features/onboarding/left-setup";
import { addressQuery } from "@/features/workspaces/api";
import { WorkspaceGateView, type WorkspaceGate } from "@/features/workspaces/gate";
import { WorkspacePicker } from "@/features/workspaces/picker-page";
import { homeDecision, workspaceDecision } from "@/features/workspaces/routing";
import { queryKeys } from "@/lib/api/queries";
import type { Me } from "@/lib/api/types";
import { legacyTarget, safePath } from "@/lib/links";
import { recordLocation } from "@/lib/navigation-trail";
import { ShellLayout } from "@/shell/app-frame";
import { AppFailed, NoAddressHere } from "@/shell/no-page";
import { watchPageCode } from "@/shell/page-code";
import { desktopBridge } from "@/features/desktop/bridge";
import { desktopRoutes } from "@/features/desktop/routes";
import { searchRoute } from "@/features/search/route";
import { activities } from "@/shell/registry";
import { activityRoutes } from "@/shell/routes";
import { loadMe, safeRedirect } from "./routes/guards";

export interface RouterContext {
  queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  notFoundComponent: NoAddressHere,
  errorComponent: AppFailed,
});

/** Signed in with a workspace, or off to sign in (back here after) or onboarding. */
async function requireWorkspaces(queryClient: QueryClient, href: string): Promise<Me> {
  const me = await loadMe(queryClient);
  if (!me) throw redirect({ to: "/sign-in", search: { redirect: href } });
  if (me.workspaces.length === 0) throw redirect({ to: "/onboarding" });
  return me;
}

// Signed out ----------------------------------------------------------------------------

interface AuthSearch {
  /** Where to go after signing in. */
  redirect?: string;
  /** A Google or Microsoft sign-in that didn't finish comes back with Better Auth's code, such as `SIGNUP_INVITE_ONLY`. */
  error?: string;
  /** Which of them: `google` or `microsoft`. */
  via?: "google" | "microsoft";
}

const validateAuthSearch = (search: Record<string, unknown>): AuthSearch => ({
  redirect: safeRedirect(search.redirect),
  error: typeof search.error === "string" && /^[A-Za-z0-9_]{1,64}$/.test(search.error) ? search.error : undefined,
  via: search.via === "google" || search.via === "microsoft" ? search.via : undefined,
});

/** People who are already signed in skip the sign-in and sign-up pages. */
async function skipIfSignedIn(queryClient: QueryClient, search: AuthSearch): Promise<void> {
  // The Otterflo app signs in through the browser (contracts/desktop.md), on its first-run page.
  if (desktopBridge()) throw redirect({ to: "/desktop/setup" });
  const me = await loadMe(queryClient).catch(() => null);
  if (me) throw redirect({ href: afterSignIn(me, search.redirect) });
}

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign-in",
  validateSearch: validateAuthSearch,
  beforeLoad: ({ context, search }) => skipIfSignedIn(context.queryClient, search),
  component: SignInPage,
});

const signUpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sign-up",
  validateSearch: validateAuthSearch,
  beforeLoad: ({ context, search }) => skipIfSignedIn(context.queryClient, search),
  // W54 when the API sends email codes (contracts/onboarding.md), else email and password.
  component: lazyRouteComponent(() => import("@/features/onboarding/sign-up-page"), "SignUpRoute"),
});

const forgotPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/forgot-password",
  validateSearch: (search: Record<string, unknown>): { email?: string } => ({
    email: typeof search.email === "string" ? search.email : undefined,
  }),
  component: ForgotPasswordPage,
});

const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reset-password",
  validateSearch: (search: Record<string, unknown>): { token?: string; error?: string } => ({
    token: typeof search.token === "string" ? search.token : undefined,
    error: typeof search.error === "string" ? search.error : undefined,
  }),
  component: ResetPasswordPage,
});

// Signed in, setting up a workspace (W55 to W60, W63; W02 on an API without onboarding) ----

const onboardingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/onboarding",
  beforeLoad: async ({ context, location }) => {
    const me = await loadMe(context.queryClient);
    if (!me) throw redirect({ to: "/sign-in", search: { redirect: location.href } });
    if (me.workspaces.length === 0) return;
    // A workspace whose onboarding isn't finished carries on here after a reload. Without an answer the page offers another try.
    const resume = await onboardingResume(context.queryClient).catch(() => undefined);
    if (resume === undefined) return;
    if (!resume?.onboarding || resume.onboarding.step === "finished") throw redirect({ to: "/" });
  },
  component: lazyRouteComponent(() => import("@/features/onboarding/route"), "OnboardingRoute"),
});

const newWorkspaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/workspaces/new",
  beforeLoad: async ({ context, location }) => {
    await requireWorkspaces(context.queryClient, location.href);
  },
  component: lazyRouteComponent(() => import("@/features/onboarding/route"), "NewWorkspaceRoute"),
});

// An emailed invite (W25), signed in or out, with or without a workspace yet.
const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invite/$invitationId",
  component: lazyRouteComponent(() => import("@/features/settings/invite-page"), "InvitePage"),
});

// The desktop app's sign-in (D10c, contracts/desktop.md): signed in or out, no workspace needed.
// The page reads its query string itself, exactly as the app sent it.
const desktopSignInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/desktop/sign-in",
  component: lazyRouteComponent(() => import("@/features/auth/desktop-sign-in"), "DesktopSignInPage"),
});

// The consent page for agents signing in to the MCP server (contracts/agents-anywhere.md): signed
// in or out, no workspace needed. The page reads Better Auth's signed query itself.
const agentConsentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/authorize",
  component: lazyRouteComponent(() => import("@/features/agent-connections/consent-page"), "AgentConsentPage"),
});

// The tab a provider's sign-in comes back to (W121b, contracts/plugins.md): it tells the tab that
// started the connect and closes itself. Signed in or out; it reads its query string itself.
const pluginConnectedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/plugins/connected",
  component: lazyRouteComponent(() => import("@/features/plugins/connected-page"), "PluginConnectedPage"),
});

// The tab app.otterflo.com sends back after linking the server or approving a service (W127,
// contracts/cloud-services.md): it tells the tab that started it and closes itself.
// `<WEB_URL>/runner` (contracts/run-locations.md): approving a server's sign-in code. Signed in; no workspace needed to look.
const runnerCodeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/runner",
  beforeLoad: async ({ context, location }) => {
    if (!(await loadMe(context.queryClient))) throw redirect({ to: "/sign-in", search: { redirect: location.href } });
  },
  component: lazyRouteComponent(() => import("@/features/run-locations/runner-code-page"), "RunnerCodeRoute"),
});

const linkDoneRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/link-done",
  component: lazyRouteComponent(() => import("@/features/cloud/link-done-page"), "LinkDonePage"),
});

// `/` and the picker (W90) ------------------------------------------------------------------

/**
 * `/`: the last workspace this browser used, or the only one, at its home; old `/?file=` links
 * open their file there. Otherwise the picker, here (W90), or at `/workspaces` for an old link.
 * A new company's setup that was left in the middle goes on first.
 */
const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: async ({ context, location }) => {
    const me = await requireWorkspaces(context.queryClient, location.href);
    if (!location.searchStr && (await goesOnWithSetup(context.queryClient, me))) throw redirect({ to: "/onboarding", replace: true });
    const decision = homeDecision(me, "/", location.searchStr);
    if (decision && "go" in decision) throw redirect({ href: decision.go, replace: true });
    if (decision && decision.pick) throw redirect({ to: "/workspaces", search: { next: decision.pick }, replace: true });
  },
  component: WorkspacePicker,
});

const pickerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/workspaces",
  validateSearch: (search: Record<string, unknown>): { next?: string } => ({ next: safePath(search.next) }),
  beforeLoad: async ({ context, location }) => {
    await requireWorkspaces(context.queryClient, location.href);
  },
  component: WorkspacePicker,
});

/** Old links without `/w/` (`/tasks/MKT-12`, `/chats/…`): the same page in the last workspace. */
const legacyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "$",
  beforeLoad: async ({ context, location }) => {
    if (legacyTarget(location.pathname, location.searchStr) === null) throw notFound();
    const me = await requireWorkspaces(context.queryClient, location.href);
    const decision = homeDecision(me, location.pathname, location.searchStr);
    if (decision && "go" in decision) throw redirect({ href: decision.go, replace: true });
    throw redirect({ to: "/workspaces", search: { next: decision?.pick || undefined }, replace: true });
  },
});

// A workspace: /w/{slug}, the frame, the shell and every activity --------------------------

/**
 * Which workspace `/w/{slug}` means, for this person (features/workspaces/routing.ts). Membership
 * is still checked by the API on every request; the slug only names the workspace.
 */
async function resolveWorkspace(queryClient: QueryClient, slug: string, href: string): Promise<WorkspaceGate> {
  const me = await loadMe(queryClient);
  if (!me) throw redirect({ to: "/sign-in", search: { redirect: href } });
  const decision = await workspaceDecision(
    me,
    slug,
    href,
    (asked) => queryClient.fetchQuery(addressQuery(asked)),
    async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.me });
      return loadMe(queryClient);
    },
  );
  if ("go" in decision) throw redirect({ href: decision.go, replace: true });
  if ("pick" in decision) throw redirect({ to: "/workspaces", search: { next: decision.pick } });
  return decision;
}

const workspaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/w/$workspace",
  beforeLoad: async ({ context, params, location }) => ({
    gate: await resolveWorkspace(context.queryClient, params.workspace, location.href),
  }),
  component: WorkspaceGateRoute,
});

function WorkspaceGateRoute() {
  const { gate } = workspaceRoute.useRouteContext();
  return <WorkspaceGateView gate={gate} />;
}

const shellRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  id: "shell",
  // The chat beside the page, `?chat=`: every link takes it along, and a section can open with it (features/chats/beside).
  validateSearch: validateChatSearch,
  search: { middlewares: [carryChat] },
  beforeLoad: ({ context, location }) => arriveWithChat(context, location),
  component: ShellLayout,
});

// Every section of shell/registry.ts, beside the left menu and its side panel.
const sections = activityRoutes(activities, shellRoute);

// Dev only: the component gallery for packages/ui. Production builds leave it out.
const devRoutes = import.meta.env.DEV
  ? [
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/components",
        component: lazyRouteComponent(() => import("./routes/dev/components"), "ComponentsGallery"),
      }),
      // The parts every page is made of, in every state, and one page put together from them (routes/dev/parts.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/parts",
        component: lazyRouteComponent(() => import("./routes/dev/parts"), "PartsGallery"),
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/first-light",
        component: lazyRouteComponent(() => import("./shell/first-light-gallery"), "FirstLightGallery"),
      }),
      // Run locations' screens in every state, for review (features/run-locations/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/run-locations",
        component: lazyRouteComponent(() => import("@/features/run-locations/dev-gallery"), "RunLocationsGallery"),
      }),
      // The shell at 1280×800 on fixtures: Home, a doc, the file panel at 500, Settings (routes/dev/shell-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/shell",
        component: lazyRouteComponent(() => import("./routes/dev/shell-gallery"), "ShellGallery"),
      }),
      // The side panel's rows: chats in every state and width, team folders as a filter, every folder's color (features/side-panel/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/side-panel",
        component: lazyRouteComponent(() => import("@/features/side-panel/dev-gallery"), "SidePanelGallery"),
      }),
      // What changed last in a page, and every block of one, light and dark (features/files/editor/page/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/documents",
        component: lazyRouteComponent(() => import("@/features/files/editor/page/dev-gallery"), "DocumentsGallery"),
      }),
      // The bar above every open file, each kind side by side, beside a chat, and its ··· (features/files/editor/bar-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/file-bar",
        component: lazyRouteComponent(() => import("@/features/files/editor/bar-gallery"), "FileBarGallery"),
      }),
      // A sheet with what changed last in it, to edit and to read (features/files/editor/sheet/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/sheets",
        component: lazyRouteComponent(() => import("@/features/files/editor/sheet/dev-gallery"), "SheetsGallery"),
      }),
      // Built-in Lookups' pages and their card among apps in every state (features/lookups/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/lookups",
        component: lazyRouteComponent(() => import("@/features/lookups/dev-gallery"), "LookupsGallery"),
      }),
      // The left menu and the workspace row in every state, for review (shell/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/frame",
        component: lazyRouteComponent(() => import("./shell/dev-gallery"), "FrameGallery"),
      }),
      // A person's cloud machine in every state, for review (features/machines/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/machines",
        component: lazyRouteComponent(() => import("@/features/machines/dev-gallery"), "MachinesGallery"),
      }),
      // The agents at work in the workspace row, their list, the run sheet, end-of-run toasts (features/runs/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/running",
        component: lazyRouteComponent(() => import("@/features/runs/dev-gallery"), "RunningGallery"),
      }),
      // Code: a changed file's lines, a change in every state, its cards and lists (features/code/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/code",
        component: lazyRouteComponent(() => import("@/features/code/dev-gallery"), "CodeGallery"),
      }),
      // A chat's branch strip and the Code card's watch in every state (features/github/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/github",
        component: lazyRouteComponent(() => import("@/features/github/dev-gallery"), "GithubGallery"),
      }),
      // A repository's page: its code, pull requests and branches, light and dark (features/github/repo-page-dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/github-repo-page",
        component: lazyRouteComponent(() => import("@/features/github/repo-page-dev-gallery"), "GithubRepoPageGallery"),
      }),
      // The chat component library: records in chat answers, every kind closed and open, their states and mentions (features/chats/item-cards/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/chat-items",
        component: lazyRouteComponent(() => import("@/features/chats/item-cards/dev-gallery"), "ChatItemsGallery"),
      }),
      // Records agents read from plugins, open by default, in a table, saved, and blocks that aren't records (features/chats/plugin-records/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/plugin-records",
        component: lazyRouteComponent(() => import("@/features/chats/plugin-records/dev-gallery"), "PluginRecordsGallery"),
      }),
      // An agent designing: the banner, the frame loader and the halftone build (features/design/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/design-build",
        component: lazyRouteComponent(() => import("@/features/design/dev-gallery"), "DesignBuildGallery"),
      }),
      // CAD models and circuit boards: KindView with a made-up kind, wide and narrow, light and dark; Designs' kind tabs (features/design/kinds/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/design-kinds",
        component: lazyRouteComponent(() => import("@/features/design/kinds/dev-gallery"), "DesignKindsGallery"),
      }),
      // The CAD and PCB sandbox's checks, run through the real sandbox (features/design/kinds/sandbox/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/design-sandbox",
        component: lazyRouteComponent(() => import("@/features/design/kinds/sandbox/dev-gallery"), "DesignSandboxGallery"),
      }),
      // A design's preview (Search's preview pane): quiet, with an agent at work, and empty (features/design/preview/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/design-preview",
        component: lazyRouteComponent(() => import("@/features/design/preview/dev-gallery"), "DesignPreviewGallery"),
      }),
      // A run replayed from made-up events through the real run view, from send to done (features/chats/run-view-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/run-view",
        component: lazyRouteComponent(() => import("@/features/chats/run-view-gallery"), "RunViewGallery"),
      }),
      // Subagents in every state: the agents card, cards, the tree, In flight, a subagent's task page (features/swarms/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/agents",
        component: lazyRouteComponent(() => import("@/features/swarms/dev-gallery"), "AgentsGallery"),
      }),
      // The colorful icons, light and dark: every drawing, the left menu, the otter, team folders, files and roles (routes/dev/icons.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/icons",
        component: lazyRouteComponent(() => import("./routes/dev/icons"), "IconsGallery"),
      }),
      // Every place the halftone sea says an agent is working, working and waiting (routes/dev/halftone-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/halftone",
        component: lazyRouteComponent(() => import("./routes/dev/halftone-gallery"), "HalftoneGallery"),
      }),
      // Connect Postgres on hosted and self-hosted, one state a load (features/sources/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/connect-postgres",
        component: lazyRouteComponent(() => import("@/features/sources/dev-gallery"), "ConnectPostgresGallery"),
      }),
      // Files Home (W139) with made-up files and changes, every state (features/files/home/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/files-home",
        component: lazyRouteComponent(() => import("@/features/files/home/dev-gallery"), "FilesHomeGallery"),
      }),
      // CAD models' Model view on sample models, built in-process: light and dark, wide and narrow, checks and errors (features/design/kinds/cad/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/cad",
        component: lazyRouteComponent(() => import("@/features/design/kinds/cad/dev-gallery"), "CadGallery"),
      }),
      // Skills and memory files in Files: the tree, the bars, a memory file's chips (features/memory/dev-gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/memory-skills",
        component: lazyRouteComponent(() => import("@/features/memory/dev-gallery"), "MemorySkillsGallery"),
      }),
      // Circuit boards in Design: Board, Schematic and BOM on @otterflo/pcb's samples (features/design/kinds/pcb/dev/gallery.tsx).
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/pcb",
        component: lazyRouteComponent(() => import("@/features/design/kinds/pcb/dev/gallery"), "PcbGallery"),
      }),
    ]
  : [];

const routeTree = rootRoute.addChildren([
  homeRoute,
  pickerRoute,
  signInRoute,
  signUpRoute,
  forgotPasswordRoute,
  resetPasswordRoute,
  onboardingRoute,
  newWorkspaceRoute,
  inviteRoute,
  desktopSignInRoute,
  agentConsentRoute,
  pluginConnectedRoute,
  linkDoneRoute,
  runnerCodeRoute,
  // The Otterflo app's own pages: first run (D10) and the menu bar extra (D12).
  ...desktopRoutes(rootRoute),
  // `/search` was a page: it opens the ⌘K palette over Home now (features/search/route.ts).
  workspaceRoute.addChildren([shellRoute.addChildren(sections), searchRoute(workspaceRoute)]),
  ...devRoutes,
  legacyRoute,
]);

/** What a test sets, which has no window: a history of its own, and that it isn't a server. */
interface WithoutWindow {
  history?: RouterHistory;
  origin?: string;
  isServer?: boolean;
  scrollRestoration?: boolean;
}

export function createAppRouter(queryClient: QueryClient, withoutWindow: WithoutWindow = {}) {
  const router = createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: "intent",
    // A page is back where it was scrolled, except while only the chat beside it changes.
    scrollRestoration: restoresScroll,
    ...withoutWindow,
  });
  // Where this tab has been, for Design's way back (lib/navigation-trail.ts).
  router.subscribe("onResolved", ({ toLocation }) => recordLocation({ href: toLocation.href, pathname: toLocation.pathname }));
  // Which chat is beside the page, for links and for arriving in a section.
  followChats(router, queryClient);
  // A page whose code can't be fetched, offline above all.
  watchPageCode();
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
