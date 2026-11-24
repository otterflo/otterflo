import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { ForgotPasswordPage, ResetPasswordPage } from "@/features/auth/reset-password";
import { SignInPage } from "@/features/auth/sign-in";
import { CreateWorkspacePage } from "@/features/onboarding/create-workspace";
import { onboardingResume } from "@/features/onboarding/api";
import { activeWorkspace } from "@/lib/api/queries";
import { AppFrame, ShellLayout } from "@/shell/app-frame";
import { activities } from "@/shell/registry";
import { activityRoutes } from "@/shell/routes";
import { loadMe, safeRedirect } from "./routes/guards";
import { Placeholder } from "./routes/placeholder";

export interface RouterContext {
  queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  notFoundComponent: () => <Placeholder title="Page not found" />,
  errorComponent: () => <Placeholder title="Something went wrong" />,
});

// Signed out ----------------------------------------------------------------------------

interface AuthSearch {
  /** Where to go after signing in. */
  redirect?: string;
}

const validateAuthSearch = (search: Record<string, unknown>): AuthSearch => ({
  redirect: safeRedirect(search.redirect),
});

/** People who are already signed in skip the sign-in and sign-up pages. */
async function skipIfSignedIn(queryClient: QueryClient, search: AuthSearch): Promise<void> {
  const me = await loadMe(queryClient).catch(() => null);
  if (!me) return;
  if (me.workspaces.length === 0) throw redirect({ to: "/onboarding" });
  throw redirect({ href: search.redirect ?? "/" });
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
    // A workspace whose onboarding isn't finished carries on here after a reload.
    const resume = await onboardingResume(context.queryClient);
    if (!resume?.onboarding || resume.onboarding.step === "finished") throw redirect({ to: "/" });
  },
  component: lazyRouteComponent(() => import("@/features/onboarding/route"), "OnboardingRoute"),
});

const newWorkspaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/workspaces/new",
  beforeLoad: async ({ context, location }) => {
    const me = await loadMe(context.queryClient);
    if (!me) throw redirect({ to: "/sign-in", search: { redirect: location.href } });
  },
  component: CreateWorkspacePage,
});

// An emailed invite (W25), signed in or out, with or without a workspace yet.
const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invite/$invitationId",
  component: lazyRouteComponent(() => import("@/features/settings/invite-page"), "InvitePage"),
});

// Signed in with a workspace: the frame, the shell and every activity --------------------

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: async ({ context, location }) => {
    const me = await loadMe(context.queryClient);
    if (!me) throw redirect({ to: "/sign-in", search: { redirect: location.href } });
    const workspace = activeWorkspace(me);
    if (!workspace) throw redirect({ to: "/onboarding" });
    return { me, workspace };
  },
  component: AppFrame,
});

const shellRoute = createRoute({
  getParentRoute: () => appRoute,
  id: "shell",
  component: ShellLayout,
});

// Activities come from shell/registry.ts: shell ones sit in the shell, page ones fill the frame.
const activityTree = activityRoutes(activities, { shell: shellRoute, page: appRoute });

// Dev only: the component gallery for packages/ui. Production builds leave it out.
const devRoutes = import.meta.env.DEV
  ? [
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/dev/components",
        component: lazyRouteComponent(() => import("./routes/dev/components"), "ComponentsGallery"),
      }),
    ]
  : [];

const routeTree = rootRoute.addChildren([
  signInRoute,
  signUpRoute,
  forgotPasswordRoute,
  resetPasswordRoute,
  onboardingRoute,
  newWorkspaceRoute,
  inviteRoute,
  appRoute.addChildren([shellRoute.addChildren(activityTree.shell), ...activityTree.page]),
  ...devRoutes,
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: "intent",
    scrollRestoration: true,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
