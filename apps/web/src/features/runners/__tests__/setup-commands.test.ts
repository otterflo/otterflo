import { describe, expect, it } from "vitest";
import {
  approvePage,
  defaultSourceSettings,
  exportParts,
  INSTALLED_RUNNER,
  installCommand,
  passwordEnvFor,
  setupLines,
  setupScript,
  sourcesFilePath,
  sourcesSnippet,
  TOKEN_PLACEHOLDER,
} from "../setup-commands";

const API = "https://api.otterflo.example/";
const TOKEN = "ofrn_example_not_a_real_token";

describe("the commands that start a runner", () => {
  it("installs, sets where to connect and as which runner, then starts it, on a Mac", () => {
    expect(setupScript("macos", API, TOKEN)).toBe(
      [
        "# Install",
        "brew install otterflo/tap/otterflo-runner",
        "",
        "# Where to connect, and as which runner",
        "export OTTERFLO_API_URL=https://api.otterflo.example",
        `export OTTERFLO_RUNNER_TOKEN=${TOKEN}`,
        "",
        "# Model keys stay on this machine. Add the ones you use.",
        "export ANTHROPIC_API_KEY=sk-ant-…",
        "export OPENAI_API_KEY=sk-…",
        "",
        "# Start. It connects out; nothing needs to reach it.",
        "otterflo-runner remote",
      ].join("\n"),
    );
  });

  it("builds it from the repository on Linux", () => {
    const script = setupScript("linux", API, TOKEN);
    expect(script).toContain("cargo install --locked --git https://github.com/otterflo/otterflo otterflo-runner");
    expect(script).toContain(`export OTTERFLO_RUNNER_TOKEN=${TOKEN}`);
    expect(script.endsWith("otterflo-runner remote")).toBe(true);
  });

  it("runs it in Docker with the socket, a data volume and the proxy settings a container needs", () => {
    const script = setupScript("docker", API, TOKEN);
    expect(script).toContain("-v /var/run/docker.sock:/var/run/docker.sock");
    expect(script).toContain("-e OTTERFLO_API_URL=https://api.otterflo.example \\");
    expect(script).toContain(`-e OTTERFLO_RUNNER_TOKEN=${TOKEN} \\`);
    expect(script).toContain("-e SANDBOX_NETWORK=per-run -e MODEL_PROXY_HOST=0.0.0.0");
    expect(script).toContain("-e RUNNER_DATA_DIR=/var/lib/otterflo-runner");
    expect(script.trimEnd().endsWith("remote")).toBe(true);
  });

  it("shows a placeholder before there is a token", () => {
    expect(setupScript("macos", API, null)).toContain(`export OTTERFLO_RUNNER_TOKEN=${TOKEN_PLACEHOLDER}`);
  });

  it("keeps comments, commands and the gaps between groups apart", () => {
    const kinds = setupLines("macos", API, TOKEN).map((line) => line.kind);
    expect(kinds.slice(0, 4)).toEqual(["comment", "command", "blank", "comment"]);
  });

  it("splits a variable out of a command for coloring", () => {
    expect(exportParts("export OTTERFLO_API_URL=https://x")).toEqual({ before: "export ", name: "OTTERFLO_API_URL", after: "=https://x" });
    expect(exportParts("  -e RUNNER_DATA_DIR=/var/lib/otterflo-runner \\")).toEqual({
      before: "  -e ",
      name: "RUNNER_DATA_DIR",
      after: "=/var/lib/otterflo-runner \\",
    });
    expect(exportParts("otterflo-runner remote")).toBeNull();
  });
});

describe("the sources file", () => {
  it("names a password variable from the source's name", () => {
    expect(passwordEnvFor("prod database")).toBe("PROD_DATABASE_PASSWORD");
    expect(passwordEnvFor("Café orders!")).toBe("CAFE_ORDERS_PASSWORD");
    expect(passwordEnvFor("2024 replica")).toBe("DB_2024_REPLICA_PASSWORD");
    expect(passwordEnvFor("")).toBe("DB_PASSWORD");
  });

  it("keys the source's settings by its id, the password left on the machine", () => {
    const snippet = sourcesSnippet("src-4kq8w2", { ...defaultSourceSettings("prod database"), host: "db.acme.internal" });
    expect(snippet).toBe(
      [
        `{ "sources": {`,
        `  "src-4kq8w2": {`,
        `    "host": "db.acme.internal", "port": 5432, "database": "prod",`,
        `    "user": "otterflo_reader", "passwordEnv": "PROD_DATABASE_PASSWORD", "sslMode": "require"`,
        `  }`,
        `} }`,
      ].join("\n"),
    );
    expect(JSON.parse(snippet)).toEqual({
      sources: {
        "src-4kq8w2": {
          host: "db.acme.internal",
          port: 5432,
          database: "prod",
          user: "otterflo_reader",
          passwordEnv: "PROD_DATABASE_PASSWORD",
          sslMode: "require",
        },
      },
    });
  });

  it("is in the runner's data folder", () => {
    expect(sourcesFilePath("macos")).toBe("~/.otterflo-runner/sources.json");
    expect(sourcesFilePath("docker")).toBe("/var/lib/otterflo-runner/sources.json");
  });
});

describe("the one command that installs a runner on a server", () => {
  it("fetches the install script from the server that serves the web app", () => {
    expect(installCommand("https://app.otterflo.com")).toBe("curl -fsSL https://app.otterflo.com/install/runner | sh");
    expect(installCommand("https://otterflo.acme.example/")).toBe("curl -fsSL https://otterflo.acme.example/install/runner | sh");
  });

  it("names the page that approves the runner's code, as a person types it", () => {
    expect(approvePage("https://app.otterflo.com")).toBe("app.otterflo.com/runner");
    expect(approvePage("http://app.otterflo.localhost:4300/")).toBe("app.otterflo.localhost:4300/runner");
  });

  it("keeps the installed runner's sources file and settings where the script puts them", () => {
    expect(INSTALLED_RUNNER.sourcesFile).toBe(sourcesFilePath("docker"));
    expect(INSTALLED_RUNNER.envFile).toBe("/etc/otterflo-runner/env");
    expect(INSTALLED_RUNNER.restart).toBe("sudo systemctl restart otterflo-runner");
  });
});
