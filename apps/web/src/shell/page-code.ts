import { toast } from "@otterflo/ui/components/sonner";

/*
 * A page's code is fetched when the page is first opened, so a connection that is gone for a moment can
 * leave a page without it. The app stays then: the page says so in its place (./no-page.tsx), and comes
 * once its code can be fetched.
 */

/** Files of pages that couldn't be fetched. */
const lost = new Set<string>();

/** Hears of code that can't be fetched, for as long as the app is open. */
export function watchPageCode(): void {
  if (typeof window === "undefined") return;
  // The router takes such code for one of an older release and loads the whole app again. Offline, that
  // leaves the browser's own page in its place. With words in front, the error is one like any other.
  window.addEventListener("vite:preloadError", ({ payload }) => {
    if (!navigator.onLine) payload.message = `Offline: ${payload.message}`;
  });
  // A page's files are asked for with links first. The error of a link reaches the window only this way.
  window.addEventListener(
    "error",
    ({ target }) => {
      const { rel, href } = (target ?? {}) as Partial<HTMLLinkElement>;
      if (rel === "modulepreload" && href) lost.add(href);
    },
    true,
  );
  // A page is fetched ahead when the pointer is over its link, so some may be lost that nobody opened yet.
  window.addEventListener("online", () => void fetchLost());
}

let fetching: Promise<unknown> = Promise.resolve();

/**
 * Fetches those files by themselves, after any that are on their way. Safari's engine, which is the Mac
 * app's too, remembers a file it couldn't get and doesn't ask for it again, not even when the app is
 * loaded again, until this got it.
 */
function fetchLost(): Promise<unknown> {
  const files = [...lost];
  lost.clear();
  fetching = fetching.then(() => Promise.allSettled(files.map((file) => fetch(file, { signal: AbortSignal.timeout(5_000) }))));
  return fetching;
}

/** For a part of the app that can't be fetched now. Its notices share an id, so the last one stands. */
export const NOTICE = "part-failed";
export const sayOffline = (): void => void toast("You’re offline", { id: NOTICE, description: "This can’t open until you’re connected again." });

/**
 * Loads the app again, with its answers and its newest code; the Otterflo app has no other button for that.
 * Unsent words stay (features/chats/drafts.ts). It asks whether the app answers first: if not, the browser
 * would put a page of its own in the app's place.
 */
export const tryAgain = (): void =>
  void fetchLost()
    .then(() => fetch(window.location.href, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(5_000) }))
    .then(() => window.location.reload(), sayOffline);

/**
 * Follows the connection for a page that failed: whether it has to wait for one, and `openAgain` once there
 * is one. Returns what stops it.
 */
export function followConnection(openAgain: () => Promise<unknown>, onWaits: (waits: boolean) => void): () => void {
  const gone = () => onWaits(true);
  const back = () =>
    void fetchLost()
      .then(openAgain)
      .finally(() => onWaits(!navigator.onLine));
  window.addEventListener("offline", gone);
  window.addEventListener("online", back);
  return () => {
    window.removeEventListener("offline", gone);
    window.removeEventListener("online", back);
  };
}
