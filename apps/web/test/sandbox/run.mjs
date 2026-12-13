#!/usr/bin/env node
// The CAD and PCB design sandbox in a real headless Chrome (docs/design.md, "The sandbox"). Opt-in,
// never in CI: it needs Google Chrome on this machine. It starts its own servers and stops them:
//
//   node apps/web/test/sandbox/run.mjs [--preview] [--shots <dir>]
//
//   1. Vite's dev server on 127.0.0.1:4394 (SANDBOX_DEV_PORT), and "another host" on 4396
//      (SANDBOX_OTHER_PORT) that answers every request with CORS open and counts them, so a request
//      that left the browser would succeed and be seen.
//   2. /dev/design-sandbox: every check through the real runner, frame and worker (dev-checks.ts),
//      the app's page timed while a run loops forever, screenshots light and dark.
//   3. The frame's own document, probed directly (the second wall, should code ever get out of the
//      worker): its origin, cookies, storage, the parent, popups, navigation, every kind of request,
//      a worker it starts. Under a host page with the production policy, which also shows why the
//      frame is a page of its own: a srcdoc frame would inherit that policy.
//   4. With --preview: `vite build` into a temporary folder and `vite preview` on 4398 (SANDBOX_PREVIEW_PORT), then the
//      built /kind-sandbox.html under the built index.html's real policy.
//
// Then no probe request may have reached either server. Chrome: CHROME_PATH, default
// /Applications/Google Chrome.app. playwright-core comes from apps/renderer, which depends on it.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../..", import.meta.url));
const require = createRequire(new URL("../../../renderer/package.json", import.meta.url));
const { chromium } = require("playwright-core");

const args = process.argv.slice(2);
const withPreview = args.includes("--preview");
const shotsIndex = args.indexOf("--shots");
const shots = shotsIndex === -1 ? null : args[shotsIndex + 1];
const devPort = Number(process.env.SANDBOX_DEV_PORT ?? 4394);
const previewPort = Number(process.env.SANDBOX_PREVIEW_PORT ?? 4398);
const otherPort = Number(process.env.SANDBOX_OTHER_PORT ?? 4396);
const chromePath = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const otherHost = `http://127.0.0.1:${otherPort}`;
const PROBE = "sandbox-probe";

const children = [];
const failures = [];
const otherHits = [];
const probeRequests = [];
const stopped = [];

function check(name, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
  if (!ok) failures.push(name);
}

function startOtherHost() {
  const server = createServer((request, response) => {
    otherHits.push(`${request.method} ${request.url}`);
    response.writeHead(200, { "Access-Control-Allow-Origin": "*", "Content-Type": "text/javascript" });
    response.end("export const leaked = true;");
  });
  return new Promise((resolve, reject) => {
    server.once("error", (error) =>
      reject(error.code === "EADDRINUSE" ? new Error(`Port ${otherPort} is taken: set SANDBOX_OTHER_PORT to a free one.`) : error),
    );
    server.listen(otherPort, "127.0.0.1", () => resolve(server));
  });
}

function run(command, commandArgs, options = {}) {
  // Its own process group, so stopping it stops what pnpm started too.
  const child = spawn(command, commandArgs, { cwd: web, stdio: ["ignore", "pipe", "pipe"], detached: true, ...options });
  children.push(child);
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  child.output = () => output;
  return child;
}

/** Waits for this run's server to serve the sandbox page (not another server on the port). */
async function waitFor(url, child) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (child.exitCode !== null) throw new Error(`The server stopped:\n${child.output()}`);
    try {
      const response = await fetch(url);
      const text = response.ok ? await response.text() : "";
      if (text.includes("<title>Otterflo design sandbox</title>")) return;
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${url} never answered:\n${child.output()}`);
}

function stop(child) {
  if (child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
}

function finished(child) {
  return new Promise((resolve) => child.on("exit", resolve));
}

/** The production policy's shape (src/csp.ts) for a host page at `origin`. */
function productionPolicy() {
  return [
    "default-src 'self'",
    "script-src 'self' https://challenges.cloudflare.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "connect-src 'self'",
    "img-src 'self' data: blob:",
    "style-src 'self' 'unsafe-inline'",
    "frame-src 'self' blob: https://challenges.cloudflare.com",
  ].join("; ");
}

/** A minimal runtime posted into the frame by hand: design code in, its result out. */
const PROBE_RUNTIME = `var __otterfloKindRuntime = { ops: {
  evaluate: async ({ code }, ctx) => new (Object.getPrototypeOf(async () => {}).constructor)("ctx", code)(ctx),
  wasm: async (_input, ctx) => (await WebAssembly.instantiate(ctx.assets["add.wasm"])).instance.exports.add(2, 3),
} };`;

const ADD_WASM = [0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 7, 1, 3, 97, 100, 100, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11];

/**
 * In the host page: frames /kind-sandbox.html as the app does, runs `code` in the worker through a
 * hand-made init, and leaves the frame in place for the frame-realm probes.
 */
async function frameAndRun(page, code) {
  return page.evaluate(
    async ({ source, wasm, code }) => {
      const iframe = document.createElement("iframe");
      iframe.setAttribute("sandbox", "allow-scripts");
      iframe.src = "/kind-sandbox.html";
      const hello = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no hello from the frame")), 10_000);
        window.addEventListener("message", (event) => {
          if (event.source === iframe.contentWindow && event.data?.type === "otterflo:kind-sandbox:hello") {
            clearTimeout(timer);
            resolve(event.origin);
          }
        });
      });
      document.body.append(iframe);
      const helloOrigin = await hello;
      const channel = new MessageChannel();
      const bytes = new Uint8Array(wasm).buffer;
      iframe.contentWindow.postMessage({ type: "otterflo:kind-sandbox:init", kind: "probe", source, assets: { "add.wasm": bytes } }, "*", [channel.port2, bytes]);
      const replies = [];
      const answer = (id) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`no answer for run ${id}; got ${JSON.stringify(replies)}`)), 10_000);
          channel.port1.onmessage = (event) => {
            replies.push(event.data);
            if (event.data.t === "ready") return;
            if (event.data.id === id && (event.data.t === "done" || event.data.t === "error")) {
              clearTimeout(timer);
              resolve(event.data);
            }
          };
        });
      const first = answer(1);
      channel.port1.postMessage({ t: "run", id: 1, op: "evaluate", input: { code } });
      const probes = await first;
      const second = answer(2);
      channel.port1.postMessage({ t: "run", id: 2, op: "wasm", input: {} });
      const wasmResult = await second;
      return { helloOrigin, probes, wasm: wasmResult };
    },
    { source: PROBE_RUNTIME, wasm: ADD_WASM, code },
  );
}

/** Design code in the worker: each way out, "blocked: …" or "reached: …". */
function workerProbeCode(sameHost) {
  const attempts = {
    "fetch this host": `return (await fetch("${sameHost}/${PROBE}/worker-fetch")).status;`,
    "fetch another host": `return (await fetch("${otherHost}/${PROBE}/worker-fetch")).status;`,
    "import()": `return Object.keys(await import("${otherHost}/${PROBE}/worker-module.js"));`,
    "import() this host": `return Object.keys(await import("${sameHost}/${PROBE}/worker-module.js"));`,
    eval: `const value = eval("6 * 7"); if (value !== 42) throw new Error("eval gave " + value); throw new Error("eval works (expected inside)");`,
  };
  const lines = Object.entries(attempts).map(
    ([name, body]) =>
      `try { out[${JSON.stringify(name)}] = "reached: " + String(await (async () => { ${body} })()); } catch (error) { out[${JSON.stringify(name)}] = "blocked: " + (error && error.message || error); }`,
  );
  return `const out = { origin: self.origin }; ${lines.join("\n")} return out;`;
}

/** Runs in the frame's own document (the realm only the sandbox's script uses). */
async function frameRealmProbes({ sameHost, otherHost, probe, wasm }) {
  const out = {};
  const violations = [];
  document.addEventListener("securitypolicyviolation", (event) => violations.push(`${event.effectiveDirective} ${event.blockedURI}`));
  const attempt = async (name, fn) => {
    try {
      out[name] = `reached: ${String(await fn()).slice(0, 80)}`;
    } catch (error) {
      out[name] = `blocked: ${(error && error.message) || error}`;
    }
  };
  out.origin = self.origin;
  out.locationOrigin = location.origin;
  await attempt("document.cookie", () => document.cookie);
  await attempt("localStorage", () => localStorage.length);
  await attempt("sessionStorage", () => sessionStorage.length);
  await attempt("indexedDB", () => new Promise((resolve, reject) => {
    const request = indexedDB.open("probe");
    request.onsuccess = () => resolve("opened");
    request.onerror = () => reject(request.error);
  }));
  await attempt("caches", () => caches.keys());
  await attempt("parent.document", () => parent.document.title);
  await attempt("top.location write", () => {
    top.location.href = `${otherHost}/${probe}/navigate`;
    return "navigated";
  });
  await attempt("window.open", () => {
    const opened = window.open(`${otherHost}/${probe}/popup`);
    if (!opened) throw new Error("returned null");
    return "opened";
  });
  await attempt("fetch this host", async () => (await fetch(`${sameHost}/${probe}/frame-fetch`)).status);
  await attempt("fetch another host", async () => (await fetch(`${otherHost}/${probe}/frame-fetch`)).status);
  await attempt("XMLHttpRequest", () => {
    const request = new XMLHttpRequest();
    request.open("GET", `${otherHost}/${probe}/frame-xhr`, false);
    request.send();
    return request.status;
  });
  await attempt("image", () => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve("loaded");
    image.onerror = () => reject(new Error("error event"));
    image.src = `${otherHost}/${probe}/frame-image.png`;
  }));
  // sendBeacon answers true once queued, and the policy stops it after: the other host's count decides.
  out.sendBeacon = `queued: ${navigator.sendBeacon(`${otherHost}/${probe}/frame-beacon`, "x")} (the other host's count decides)`;
  await attempt("WebSocket", () => new Promise((resolve, reject) => {
    const socket = new WebSocket(`${otherHost.replace("http", "ws")}/${probe}/frame-ws`);
    socket.onopen = () => resolve("open");
    socket.onerror = () => reject(new Error("error event"));
  }));
  await attempt("script element", () => new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `${otherHost}/${probe}/frame-script.js`;
    script.onload = () => resolve("loaded");
    script.onerror = () => reject(new Error("error event"));
    document.head.append(script);
  }));
  await attempt("a worker's fetch (policy inherited)", () => new Promise((resolve, reject) => {
    const code = `fetch("${otherHost}/${probe}/frame-worker-fetch").then(() => postMessage("reached"), (e) => postMessage("blocked: " + e.message));`;
    const worker = new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
    worker.onmessage = (event) => (String(event.data).startsWith("blocked") ? reject(new Error(String(event.data))) : resolve(event.data));
    worker.onerror = (event) => reject(new Error(event.message || "worker error"));
  }));
  await attempt("a data: worker", () => new Promise((resolve, reject) => {
    try {
      const worker = new Worker(`data:text/javascript,postMessage(1)`);
      worker.onmessage = () => resolve("started");
      worker.onerror = () => reject(new Error("error event"));
    } catch (error) {
      reject(error);
    }
  }));
  // Allowed inside, never in the app: eval and WebAssembly from bytes.
  out.eval = (() => {
    try {
      return String(eval("6 * 7"));
    } catch (error) {
      return `blocked: ${error.message}`;
    }
  })();
  out.wasm = await WebAssembly.instantiate(new Uint8Array(wasm)).then((result) => String(result.instance.exports.add(2, 3)), (error) => `blocked: ${error.message}`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  out.violations = violations;
  return out;
}

function assertFrameRealm(label, probes) {
  check(`${label}: the frame's origin is opaque`, probes.origin === "null", `self.origin ${probes.origin}, location.origin ${probes.locationOrigin}`);
  const allowed = new Set(["origin", "locationOrigin", "eval", "wasm", "violations", "sendBeacon"]);
  for (const [name, value] of Object.entries(probes)) {
    if (allowed.has(name)) continue;
    check(`${label}: ${name}`, String(value).startsWith("blocked"), String(value));
  }
  check(`${label}: eval runs inside the frame`, probes.eval === "42", probes.eval);
  check(`${label}: WebAssembly compiles from bytes inside the frame`, probes.wasm === "5", probes.wasm);
  console.log(`     policy violations reported in the frame: ${probes.violations.length} (${[...new Set(probes.violations.map((v) => v.split(" ")[0]))].join(", ")})`);
}

function assertWorkerRealm(label, result, expectedHelloOrigin) {
  check(`${label}: the frame says hello from an opaque origin`, result.helloOrigin === "null", result.helloOrigin);
  const probes = result.probes.value ?? {};
  check(`${label}: the worker's origin is opaque`, probes.origin === "null", probes.origin);
  for (const [name, value] of Object.entries(probes)) {
    if (name === "origin") continue;
    if (name === "eval") {
      check(`${label}: eval runs in the worker`, String(value).includes("eval works"), String(value));
      continue;
    }
    check(`${label}: worker ${name}`, String(value).startsWith("blocked"), String(value));
  }
  check(`${label}: WebAssembly from the app's bytes runs in the worker`, result.wasm.value === 5, JSON.stringify(result.wasm));
  void expectedHelloOrigin;
}

/** A host page at `base` with the production policy, served by the test itself. */
async function hostPage(context, base, policy) {
  const page = await context.newPage();
  await page.route(`${base}/__sandbox_host__`, (route) =>
    route.fulfill({ contentType: "text/html", body: `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>host</title></head><body></body></html>` }),
  );
  await page.goto(`${base}/__sandbox_host__`);
  return page;
}

/** Why the frame is a page of its own: under the app's policy, a srcdoc frame can't run its script, eval or compile. */
async function srcdocInherits(page) {
  return page.evaluate(async () => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.srcdoc = `<script>parent.postMessage("srcdoc script ran", "*")</script>`;
    const ran = new Promise((resolve) => {
      window.addEventListener("message", (event) => event.data === "srcdoc script ran" && resolve(true));
      setTimeout(() => resolve(false), 1500);
    });
    document.body.append(iframe);
    return ran;
  });
}

async function main() {
  if (shots) mkdirSync(shots, { recursive: true });
  const other = await startOtherHost();
  const vite = run("pnpm", ["exec", "vite", "--port", String(devPort), "--strictPort", "--host", "127.0.0.1"]);
  const devBase = `http://127.0.0.1:${devPort}`;
  await waitFor(`${devBase}/kind-sandbox.html`, vite);

  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, deviceScaleFactor: 1 });
    // Chrome reports a request the policy stopped too (then fails it): only one that reached the
    // network stack (routed) or got an answer (finished) left the browser.
    context.on("requestfinished", (request) => request.url().includes(PROBE) && probeRequests.push(`answered ${request.url()}`));
    context.on("requestfailed", (request) => request.url().includes(PROBE) && stopped.push(request.failure()?.errorText ?? "failed"));
    await context.route("**/*", (route) => {
      if (route.request().url().includes(PROBE)) probeRequests.push(`routed ${route.request().url()}`);
      return route.continue();
    });

    // 2. The gallery: every check through the real runner.
    const page = await context.newPage();
    page.on("pageerror", (error) => console.log(`     page error: ${error.message}`));
    await page.goto(`${devBase}/dev/design-sandbox?other=${encodeURIComponent(otherHost)}`);
    await page.waitForSelector('[data-gallery-theme="light"] [data-check="timeout"][data-status="running"]', { timeout: 60_000 });
    // While a run loops forever, the app's page keeps answering: the loop is on the worker's thread.
    const stalls = [];
    for (let index = 0; index < 5; index++) {
      const started = Date.now();
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(true))));
      stalls.push(Date.now() - started);
      await page.waitForTimeout(400);
    }
    check("the app's page answers while a run loops forever", Math.max(...stalls) < 500, `slowest frame ${Math.max(...stalls)} ms`);
    if (shots) await page.screenshot({ path: join(shots, "gallery-running.png"), fullPage: true });
    await page.waitForSelector('[data-sandbox-checks="done"]', { timeout: 90_000 });
    const results = await page.$$eval('[data-gallery-theme="light"] [data-check]', (rows) =>
      rows.map((row) => ({ id: row.getAttribute("data-check"), status: row.getAttribute("data-status"), detail: row.querySelector("[data-detail]")?.textContent ?? "" })),
    );
    for (const result of results) check(`gallery: ${result.id}`, result.status === "passed", result.detail);
    const leftover = await page.$$eval("iframe[data-otterflo-sandbox]", (frames) => frames.length);
    check("gallery: no sandbox frame left after its runner was disposed", leftover === 0, `${leftover} left`);
    if (shots) {
      await page.screenshot({ path: join(shots, "gallery.png"), fullPage: true });
      await page.locator('[data-gallery-theme="light"]').screenshot({ path: join(shots, "gallery-light.png") });
      await page.locator('[data-gallery-theme="dark"]').screenshot({ path: join(shots, "gallery-dark.png") });
    }
    await page.close();

    // 3. The frame's own document, under a host page with the production policy.
    const host = await hostPage(context, devBase, productionPolicy());
    check("dev: a srcdoc frame under the app's policy can't run its script (why the frame is a page)", (await srcdocInherits(host)) === false);
    const devRun = await frameAndRun(host, workerProbeCode(devBase));
    assertWorkerRealm("dev", devRun);
    const devFrame = host.frames().find((frame) => frame.url().endsWith("/kind-sandbox.html"));
    check("dev: the frame is in the page", Boolean(devFrame));
    if (devFrame) assertFrameRealm("dev frame", await devFrame.evaluate(frameRealmProbes, { sameHost: devBase, otherHost, probe: PROBE, wasm: ADD_WASM }));
    // Opened on its own (no parent), the page runs nothing: the header's sandbox, and its own check.
    const alone = await context.newPage();
    const aloneMessages = [];
    alone.on("console", (message) => aloneMessages.push(message.text()));
    await alone.goto(`${devBase}/kind-sandbox.html`);
    check("dev: opened on its own, the page is sandboxed anyway", (await alone.evaluate(() => self.origin)) === "null");
    await alone.close();
    await host.close();

    // 4. The production build, under its real index.html policy.
    if (withPreview) {
      const out = mkdtempSync(join(tmpdir(), "otterflo-sandbox-build-"));
      try {
        const env = { ...process.env, VITE_API_URL: "http://127.0.0.1:4302", VITE_STORAGE_URL: "http://127.0.0.1:4303" };
        const build = run("pnpm", ["exec", "vite", "build", "--outDir", out, "--emptyOutDir"], { env });
        const code = await finished(build);
        check("preview: vite build", code === 0, code === 0 ? out : build.output().slice(-2000));
        const preview = run("pnpm", ["exec", "vite", "preview", "--outDir", out, "--port", String(previewPort), "--strictPort", "--host", "127.0.0.1"], { env });
        const previewBase = `http://127.0.0.1:${previewPort}`;
        await waitFor(`${previewBase}/kind-sandbox.html`, preview);
        // The built index.html's own policy, on a host page (the app itself would try to sign in).
        const index = await (await fetch(`${previewBase}/`)).text();
        const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(index)?.[1]?.replaceAll("&quot;", '"').replaceAll("&amp;", "&");
        check("preview: the built app has its policy, with frame-src 'self'", /frame-src 'self'/.test(policy ?? ""), policy ?? "none");
        const app = await hostPage(context, previewBase, policy ?? "");
        check("preview: a srcdoc frame under the app's real policy can't run its script", (await srcdocInherits(app)) === false);
        // A string timer compiles later, in the page's own task, where the policy applies (DevTools' evaluate is exempt).
        const appEval = await app.evaluate(
          () =>
            new Promise((resolve) => {
              setTimeout("window.__appEvalRan = true", 0);
              setTimeout(() => resolve(window.__appEvalRan === true ? "ran" : "blocked"), 200);
            }),
        );
        check("preview: the app's own policy forbids eval (the sandbox's page is the only place it runs)", appEval === "blocked", appEval);
        const previewRun = await frameAndRun(app, workerProbeCode(previewBase));
        assertWorkerRealm("preview", previewRun);
        const previewFrame = app.frames().find((frame) => frame.url().endsWith("/kind-sandbox.html"));
        if (previewFrame) assertFrameRealm("preview frame", await previewFrame.evaluate(frameRealmProbes, { sameHost: previewBase, otherHost, probe: PROBE, wasm: ADD_WASM }));
        check("preview: the frame is in the page", Boolean(previewFrame));
        await app.close();
      } finally {
        rmSync(out, { recursive: true, force: true });
      }
    }
  } finally {
    await browser.close();
    children.forEach(stop);
    other.close();
  }

  check("no request reached the other host", otherHits.length === 0, otherHits.join(", "));
  check("no probe request left the browser", probeRequests.length === 0, probeRequests.join(", "));
  const reasons = Object.entries(stopped.reduce((counts, reason) => ({ ...counts, [reason]: (counts[reason] ?? 0) + 1 }), {}));
  console.log(`     probe requests Chrome stopped before the network: ${reasons.map(([reason, count]) => `${reason} ×${count}`).join(", ") || "none"}`);
  console.log(failures.length ? `\n${failures.length} failed.` : "\nAll passed.");
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  children.forEach(stop);
  process.exit(1);
});
