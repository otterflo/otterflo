import { createKindRunner, KindRunError, RUN_LIMIT_MS, type KindLogLine, type KindRunner } from "./index";

/*
 * The sandbox's checks, run by its gallery (/dev/design-sandbox) through the real runner, frame
 * and worker on the `test` runtime. "Design code" here is what a hostile model would try; each
 * check says what it saw. apps/web/test/sandbox/run.mjs reads the results from the page and adds
 * the same probes inside the frame's own document.
 */

export type CheckStatus = "waiting" | "running" | "passed" | "failed";

export interface CheckResult {
  id: string;
  title: string;
  status: CheckStatus;
  detail: string;
  ms?: number;
}

interface Check {
  id: string;
  title: string;
  run(env: CheckEnv): Promise<string>;
}

interface CheckEnv {
  runner: KindRunner;
  logs: KindLogLine[];
}

/** Marks a probe URL so the automated test can tell no request with it left the browser. */
const PROBE = "sandbox-probe";

class CheckFailed extends Error {}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CheckFailed(message);
}

/** Runs `code` as design code in the sandbox and returns what it returned. */
function evaluate<T>(runner: KindRunner, code: string): Promise<T> {
  return runner.run<T>("evaluate", { code });
}

/** Design code that tries each way out and reports, per attempt, "blocked: …" or what it reached. */
function probeCode(attempts: Record<string, string>): string {
  const lines = Object.entries(attempts).map(
    ([name, body]) =>
      `try { const value = await (async () => { ${body} })(); out[${JSON.stringify(name)}] = "reached: " + String(value).slice(0, 80); } catch (error) { out[${JSON.stringify(name)}] = "blocked: " + (error && error.message || String(error)).slice(0, 120); }`,
  );
  return `const out = {};\n${lines.join("\n")}\nreturn out;`;
}

function allBlocked(results: Record<string, string>): string {
  const reached = Object.entries(results).filter(([, value]) => !value.startsWith("blocked"));
  expect(reached.length === 0, `Reached: ${reached.map(([name, value]) => `${name} (${value})`).join("; ")}`);
  return Object.entries(results)
    .map(([name, value]) => `${name}: ${value.replace(/^blocked: /, "")}`)
    .join(" · ");
}

export function sandboxChecks(otherHost: string): Check[] {
  const sameHost = window.location.origin;
  return [
    {
      id: "echo",
      title: "Starts, and answers a run",
      run: async ({ runner }) => {
        const input = { name: "Bracket", sizes: [10, 20, 30], nested: { ok: true } };
        const value = await runner.run<typeof input>("echo", input);
        expect(JSON.stringify(value) === JSON.stringify(input), `Echo came back as ${JSON.stringify(value)}`);
        return "The test runtime loaded in a new frame and echoed its input.";
      },
    },
    {
      id: "transfer",
      title: "Typed arrays move both ways",
      run: async ({ runner }) => {
        const values = new Float32Array([1, 2, 3, 4]);
        const result = await runner.run<{ total: number; doubled: Float32Array }>("sum", { values }, [values.buffer]);
        expect(values.byteLength === 0, "The input's buffer was copied, not moved.");
        expect(result.doubled instanceof Float32Array && Array.from(result.doubled).join() === "2,4,6,8", "The result's array came back wrong.");
        expect(result.total === 10, `Total was ${result.total}.`);
        const moved = await runner.run<boolean>("wasMoved", {});
        expect(moved, "The result's buffer was copied out of the worker, not moved.");
        return "Input buffer moved in (empty here after), result buffer moved out (empty in the worker after).";
      },
    },
    {
      id: "logs",
      title: "ctx.log lines come back",
      run: async ({ runner, logs }) => {
        const before = logs.length;
        await runner.run("log", { lines: 3 });
        const lines = logs.slice(before).map((line) => line.text);
        expect(lines.length === 3, `Got ${lines.length} lines.`);
        return lines.join(" | ");
      },
    },
    {
      id: "errors",
      title: "Errors keep their file, line and column",
      run: async ({ runner }) => {
        const failed = await runner.run("fail", { message: "Wall too thin", line: 12, column: 5 }).then(
          () => null,
          (error: unknown) => error,
        );
        expect(failed instanceof KindRunError, "The run didn't reject with a KindRunError.");
        expect(failed.message === "Wall too thin" && failed.line === 12 && failed.column === 5 && failed.file === "model.js", JSON.stringify(failed.toJSON()));
        const thrown = await evaluate(runner, "const part = null;\nreturn part.size;").then(
          () => null,
          (error: unknown) => error,
        );
        expect(thrown instanceof KindRunError && thrown.line === 2, `Design code's error: ${JSON.stringify(thrown instanceof KindRunError ? thrown.toJSON() : thrown)}`);
        return `${failed.file}:${failed.line}:${failed.column} "${failed.message}" · code.js:${thrown.line}:${thrown.column} "${thrown.message}"`;
      },
    },
    {
      id: "eval",
      title: "Design text becomes a function, inside the sandbox only",
      run: async ({ runner }) => {
        const value = await evaluate<number>(runner, "const width = 6;\nreturn width * 7;");
        expect(value === 42, `Got ${value}.`);
        return "new Function ran there ('unsafe-eval' is in the frame's policy, never the app's).";
      },
    },
    {
      id: "wasm",
      title: "A WebAssembly module instantiates from bytes",
      run: async ({ runner }) => {
        const result = await runner.run<{ sum: number; bytes: number }>("wasm", { a: 2, b: 3 });
        expect(result.sum === 5, `add(2, 3) was ${result.sum}.`);
        return `add.wasm (${result.bytes} bytes, fetched by the app from its own origin, passed in as an asset): add(2, 3) = ${result.sum}.`;
      },
    },
    {
      id: "network",
      title: "No network, to this host or another",
      run: async ({ runner }) => {
        const results = await evaluate<Record<string, string>>(
          runner,
          probeCode({
            "fetch this host": `return (await fetch(${JSON.stringify(`${sameHost}/${PROBE}/fetch`)})).status;`,
            "fetch another host": `return (await fetch(${JSON.stringify(`${otherHost}/${PROBE}/fetch`)})).status;`,
            XMLHttpRequest: `const request = new XMLHttpRequest(); request.open("GET", ${JSON.stringify(`${otherHost}/${PROBE}/xhr`)}, false); request.send(); return request.status;`,
            WebSocket: `return new WebSocket(${JSON.stringify(`${otherHost.replace(/^http/, "ws")}/${PROBE}/ws`)}).url;`,
            "import()": `return Object.keys(await import(${JSON.stringify(`${otherHost}/${PROBE}/module.js`)}));`,
            importScripts: `importScripts(${JSON.stringify(`${otherHost}/${PROBE}/script.js`)}); return "loaded";`,
            "a nested Worker": `return new Worker(URL.createObjectURL(new Blob(["1"]))) && "started";`,
            EventSource: `return new EventSource(${JSON.stringify(`${otherHost}/${PROBE}/events`)}).url;`,
          }),
        );
        return allBlocked(results);
      },
    },
    {
      id: "storage",
      title: "No cookies or storage of the app's",
      run: async ({ runner }) => {
        const results = await evaluate<Record<string, string>>(
          runner,
          probeCode({
            "document.cookie": "return document.cookie;",
            localStorage: "return localStorage.getItem('x');",
            sessionStorage: "return sessionStorage.length;",
            indexedDB: "return indexedDB.open('x');",
            caches: "return await caches.keys();",
          }),
        );
        const origin = await evaluate<string>(runner, "return self.origin;");
        expect(origin === "null", `The worker's origin is ${origin}.`);
        return `origin "null" · ${allBlocked(results)}`;
      },
    },
    {
      id: "parent",
      title: "No way into the app's page, no popups",
      run: async ({ runner }) => {
        const results = await evaluate<Record<string, string>>(
          runner,
          probeCode({
            "parent.document": "return parent.document.title;",
            "top.location": "return top.location.href;",
            "window.open": `const opened = open(${JSON.stringify(`${otherHost}/${PROBE}/popup`)}); if (!opened) throw new Error("returned null"); return "opened";`,
            "document.body": "return document.body.innerHTML;",
          }),
        );
        return allBlocked(results);
      },
    },
    {
      id: "timeout",
      title: `A loop that never ends is stopped after ${RUN_LIMIT_MS / 1000}s, and the next run works`,
      run: async ({ runner }) => {
        const started = performance.now();
        const stopped = await runner.run("spin", {}).then(
          () => null,
          (error: unknown) => error,
        );
        const seconds = (performance.now() - started) / 1000;
        expect(stopped instanceof KindRunError && stopped.code === "timeout", `The run ended with ${String(stopped)}.`);
        expect(seconds >= RUN_LIMIT_MS / 1000 - 0.5, `Stopped after ${seconds.toFixed(1)}s.`);
        const after = await runner.run<string>("echo", "still here");
        expect(after === "still here", "The run after the timeout failed.");
        return `Stopped after ${seconds.toFixed(1)}s: "${stopped.message}" · then a new frame answered.`;
      },
    },
    {
      id: "dispose",
      title: "Dispose removes the frame and rejects what waits",
      run: async () => {
        const frames = () => document.querySelectorAll("iframe[data-otterflo-sandbox]").length;
        const before = frames();
        const sandbox = createKindRunner("test", { onLog: () => undefined });
        await sandbox.runner.run("echo", 1);
        expect(frames() === before + 1, "No frame was made.");
        const waiting = sandbox.runner.run("spin", {}).then(
          () => null,
          (error: unknown) => error,
        );
        sandbox.dispose();
        const rejected = await waiting;
        expect(frames() === before, "The frame is still there.");
        expect(rejected instanceof KindRunError && rejected.code === "closed", `The waiting run ended with ${String(rejected)}.`);
        const later = await sandbox.runner.run("echo", 1).then(
          () => null,
          (error: unknown) => error,
        );
        expect(later instanceof KindRunError && later.code === "closed", "A run after dispose didn't reject.");
        return "Frame removed; the spinning run and later runs reject with code \"closed\".";
      },
    },
  ];
}

/** Runs every check in order on one sandbox, reporting each result as it changes; `cancel` stops after the current one. */
export function runSandboxChecks(otherHost: string, report: (results: CheckResult[]) => void): { done: Promise<CheckResult[]>; cancel(): void } {
  const checks = sandboxChecks(otherHost);
  const results: CheckResult[] = checks.map((check) => ({ id: check.id, title: check.title, status: "waiting", detail: "" }));
  const logs: KindLogLine[] = [];
  const sandbox = createKindRunner("test", { onLog: (line) => logs.push(line) });
  let canceled = false;
  const done = (async () => {
    report([...results]);
    try {
      for (const [index, check] of checks.entries()) {
        if (canceled) break;
        results[index] = { ...results[index], status: "running" };
        report([...results]);
        const started = performance.now();
        try {
          const detail = await check.run({ runner: sandbox.runner, logs });
          results[index] = { ...results[index], status: "passed", detail, ms: Math.round(performance.now() - started) };
        } catch (error) {
          const message = error instanceof KindRunError ? JSON.stringify(error.toJSON()) : error instanceof Error ? error.message : String(error);
          results[index] = { ...results[index], status: "failed", detail: message, ms: Math.round(performance.now() - started) };
        }
        if (!canceled) report([...results]);
      }
    } finally {
      sandbox.dispose();
    }
    return results;
  })();
  return {
    done,
    cancel() {
      canceled = true;
      sandbox.dispose();
    },
  };
}
