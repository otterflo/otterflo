// Cloudflare Turnstile on sign-up (contracts/product-api.md, "Turnstile"): the widget's script, loaded
// once and only from challenges.cloudflare.com (the Content-Security-Policy allows nothing else), and
// the token each code or sign-up sends. Plain TypeScript; turnstile.tsx is the React side.

/** Explicit rendering: the app says where each widget goes. */
export const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/** The header the API reads the token from. */
export const TURNSTILE_HEADER = "x-turnstile-token";

/** The part of Cloudflare's `window.turnstile` the app uses. */
export interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      appearance?: "always" | "execute" | "interaction-only";
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ): string | undefined;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

interface ScriptElement {
  src: string;
  async: boolean;
  defer: boolean;
  onload: (() => void) | null;
  onerror: (() => void) | null;
}

export interface ScriptHost {
  turnstile?: TurnstileApi;
  document: { createElement(tag: "script"): ScriptElement; head: { appendChild(node: ScriptElement): unknown } };
}

const loads = new WeakMap<object, Promise<TurnstileApi>>();

/** Adds Cloudflare's script once per page and resolves with its API. A failed load can be tried again. */
export function loadTurnstile(host: ScriptHost): Promise<TurnstileApi> {
  if (host.turnstile) return Promise.resolve(host.turnstile);
  const known = loads.get(host);
  if (known) return known;
  const loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = host.document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => (host.turnstile ? resolve(host.turnstile) : reject(new Error("Turnstile's script loaded without its API")));
    script.onerror = () => reject(new Error("Turnstile's script didn't load"));
    host.document.head.appendChild(script);
  });
  loads.set(host, loading);
  loading.catch(() => loads.delete(host));
  return loading;
}

/** The headers that carry a token, or none when Turnstile is off or no token came yet (the API then says what's missing). */
export function turnstileHeaders(token: string | null | undefined): Record<string, string> | undefined {
  return token ? { [TURNSTILE_HEADER]: token } : undefined;
}

/**
 * One widget and its tokens. Each token is good for one request: `take()` hands the current one
 * over and asks the widget for the next, so a resend or a second try has its own.
 */
export class TurnstileWidget {
  private token: string | null = null;
  private readonly widgetId: string | null;

  constructor(
    private readonly api: TurnstileApi,
    container: HTMLElement,
    siteKey: string,
    private readonly onChange: (ready: boolean) => void = () => undefined,
  ) {
    // Shown only when Cloudflare wants the person to do something; otherwise it works unseen.
    this.widgetId =
      api.render(container, {
        sitekey: siteKey,
        appearance: "interaction-only",
        callback: (token) => this.set(token),
        "expired-callback": () => this.set(null),
        "error-callback": () => this.set(null),
      }) ?? null;
  }

  take(): string | null {
    const token = this.token;
    if (token && this.widgetId) {
      this.set(null);
      this.api.reset(this.widgetId);
    }
    return token;
  }

  remove(): void {
    if (this.widgetId) this.api.remove(this.widgetId);
  }

  private set(token: string | null) {
    this.token = token;
    this.onChange(token !== null);
  }
}
