/**
 * Error tracking in the web app (contracts/product-api.md, "Error tracking"): off unless the server
 * says it is on (`GET /v1/error-reports/settings`, which is on only when the server has a PostHog
 * project token). Off, the reporter is never loaded and nothing is sent: the app asks once, then
 * stops listening. On, uncaught errors, unhandled rejections and the errors a screen's error boundary
 * catches go to the API (`POST /v1/error-reports`), which relays them: the browser never talks to
 * PostHog, and no clicks, text, page views or screens are recorded.
 */
import { env } from "@/env";
import type { ErrorSource, Reporter, RouteFacts } from "./reporter";

/** What the app listens to. */
export interface ErrorTarget {
  addEventListener(type: "error" | "unhandledrejection", listener: (event: Event) => void): void;
  removeEventListener(type: "error" | "unhandledrejection", listener: (event: Event) => void): void;
}

export interface ErrorTrackingDeps {
  target: ErrorTarget;
  /** Whether the server reports errors. */
  settings: () => Promise<{ enabled: boolean }>;
  /** The reporter, loaded only when error tracking is on: `() => import("./reporter")`. */
  load: () => Promise<{ createReporter: typeof import("./reporter").createReporter }>;
}

/** Errors held while the app asks whether to report: a page that fails as it loads counts too. */
const MAX_HELD = 10;

export class ErrorTracking {
  private held: Array<{ source: ErrorSource; error: unknown }> | null = [];
  private reporter: Reporter | null = null;
  private routeFacts: () => RouteFacts = () => ({ route: null, workspaceId: null });

  /** Where reports say the app was (app.tsx hands over the router's view). */
  setRoute(facts: () => RouteFacts): void {
    this.routeFacts = facts;
  }

  /** An error a screen's error boundary caught (main.tsx's `onCaughtError`). */
  caught(error: unknown): void {
    this.take("boundary", error);
  }

  /** Asks the server once; on, loads the reporter and sends what was held; off, stops listening and forgets it. */
  async start(deps: ErrorTrackingDeps): Promise<boolean> {
    const onError = (event: Event) => {
      const { error, message } = event as ErrorEvent;
      // A cross-origin script's error says nothing ("Script error."): not worth a report.
      if (error === undefined || error === null) {
        if (!message || /^script error\.?$/i.test(String(message))) return;
        this.take("error", String(message));
        return;
      }
      this.take("error", error);
    };
    const onRejection = (event: Event) => this.take("rejection", (event as PromiseRejectionEvent).reason);
    deps.target.addEventListener("error", onError);
    deps.target.addEventListener("unhandledrejection", onRejection);

    const enabled = await deps.settings().then(
      (settings) => settings?.enabled === true,
      () => false,
    );
    if (!enabled) {
      deps.target.removeEventListener("error", onError);
      deps.target.removeEventListener("unhandledrejection", onRejection);
      this.held = null;
      return false;
    }
    try {
      const { createReporter } = await deps.load();
      this.reporter = createReporter({ apiUrl: env.apiUrl, route: () => this.routeFacts() });
    } catch {
      // The reporter's chunk didn't load (a deploy replaced it): no reports from this tab.
      deps.target.removeEventListener("error", onError);
      deps.target.removeEventListener("unhandledrejection", onRejection);
      this.held = null;
      return false;
    }
    for (const { source, error } of this.held ?? []) this.reporter(source, error);
    this.held = null;
    return true;
  }

  private take(source: ErrorSource, error: unknown): void {
    if (this.reporter) this.reporter(source, error);
    else if (this.held && this.held.length < MAX_HELD) this.held.push({ source, error });
  }
}

/** The tab's own, started by main.tsx. */
export const errorTracking = new ErrorTracking();

/** The server's setting; an older server without the route answers 404: off. */
export async function errorReportSettings(apiUrl: string = env.apiUrl, fetcher: typeof fetch = fetch): Promise<{ enabled: boolean }> {
  const response = await fetcher(`${apiUrl}/v1/error-reports/settings`, { credentials: "omit" });
  if (!response.ok) return { enabled: false };
  const body = (await response.json()) as { enabled?: unknown };
  return { enabled: body?.enabled === true };
}

/** The route's pattern and the workspace from the router's matches (app.tsx). */
export function routeFactsOf(matches: ReadonlyArray<{ routeId: string; context?: unknown }>): RouteFacts {
  const deepest = matches.at(-1);
  let workspaceId: string | null = null;
  for (const match of matches) {
    const gate = (match.context as { gate?: { kind?: string; workspaceId?: string } } | undefined)?.gate;
    if (gate?.kind === "member" && typeof gate.workspaceId === "string") workspaceId = gate.workspaceId;
  }
  return { route: deepest ? deepest.routeId : null, workspaceId };
}
