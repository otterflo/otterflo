import { beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (event: object) => void;

const DESIGNS = "http://app.otterflo.localhost/assets/designs-page.js";

let code: typeof import("../page-code");
let online = true;
/** What happened, in its order. */
let did: string[] = [];
let heard: { type: string; listener: Listener; capture: boolean }[] = [];
vi.mock("@otterflo/ui/components/sonner", () => ({ toast: (words: string) => did.push(`say ${words}`) }));

/** An event at the window itself, or at a link in the page, which only a listener that captures hears of. */
const send = (type: string, event: object = {}, { fromLink = false } = {}) =>
  heard.filter((each) => each.type === type && (each.capture || !fromLink)).forEach((each) => each.listener(event));
const linkFailed = (rel: string, href: string) => send("error", { target: { rel, href } }, { fromLink: true });

beforeEach(async () => {
  [online, did, heard] = [true, [], []];
  vi.stubGlobal("window", {
    addEventListener: (type: string, listener: Listener, capture = false) => heard.push({ type, listener, capture }),
    removeEventListener: (type: string, listener: Listener) => (heard = heard.filter((each) => each.type !== type || each.listener !== listener)),
    location: { href: "http://app.otterflo.localhost/w/acme/tasks", reload: () => did.push("load the app") },
  });
  vi.stubGlobal("navigator", {
    get onLine() {
      return online;
    },
  });
  vi.stubGlobal("fetch", async (file: string) => {
    const name = file.split("/").at(-1);
    did.push(`fetch ${name}`);
    await new Promise((done) => setTimeout(done));
    if (!online) throw new TypeError("Load failed");
    did.push(`got ${name}`);
  });
  vi.resetModules();
  code = await import("../page-code");
  code.watchPageCode();
});

describe("a page's code that can't be fetched", () => {
  it("doesn't have the router load the whole app again while the browser is offline", () => {
    const missing = () => {
      const payload = new TypeError(`Failed to fetch dynamically imported module: ${DESIGNS}`);
      send("vite:preloadError", { payload });
      return payload.message;
    };
    // The router goes by how the words begin.
    expect(missing()).toMatch(/^Failed to fetch dynamically imported module/);
    online = false;
    expect(missing()).toBe(`Offline: Failed to fetch dynamically imported module: ${DESIGNS}`);
  });

  it("is fetched by itself before the page opens again, once there is a connection", async () => {
    linkFailed("modulepreload", DESIGNS);
    linkFailed("stylesheet", "http://app.otterflo.localhost/assets/fonts.css");
    send("error", { target: null });
    const stop = code.followConnection(async () => did.push("open the page"), (waits) => did.push(waits ? "waits" : "waits no more"));
    online = false;
    send("offline");
    expect(did).toEqual(["waits"]);
    online = true;
    send("online");
    await vi.waitFor(() => expect(did).toEqual(["waits", "fetch designs-page.js", "got designs-page.js", "open the page", "waits no more"]));
    stop();
    send("offline");
    send("online");
    await new Promise((done) => setTimeout(done));
    expect(did).toHaveLength(5);
  });

  it("is fetched as soon as there is a connection, also for a page nobody opened yet", async () => {
    linkFailed("modulepreload", DESIGNS);
    send("online");
    await vi.waitFor(() => expect(did).toEqual(["fetch designs-page.js", "got designs-page.js"]));
  });

  it("is fetched by itself before the app loads again, and only once", async () => {
    linkFailed("modulepreload", DESIGNS);
    code.tryAgain();
    await vi.waitFor(() => expect(did).toEqual(["fetch designs-page.js", "got designs-page.js", "fetch tasks", "got tasks", "load the app"]));
    code.tryAgain();
    await vi.waitFor(() => expect(did.slice(5)).toEqual(["fetch tasks", "got tasks", "load the app"]));
  });

  it("leaves the app on the screen while it doesn't answer, where the browser would have a page of its own", async () => {
    linkFailed("modulepreload", DESIGNS);
    online = false;
    code.tryAgain();
    await vi.waitFor(() => expect(did).toEqual(["fetch designs-page.js", "fetch tasks", "say You’re offline"]));
  });
});
