/*
 * Starting a runner on a machine (W100, step 3), and a database's settings for its sources file
 * (W104). Plain text builders, tested on their own (__tests__/setup-commands.test.ts).
 *
 * The runner is `otterflo-runner remote` (apps/runner/README.md, "Remote mode"): it reads where to
 * connect and as which runner from OTTERFLO_API_URL and OTTERFLO_RUNNER_TOKEN, model keys from the
 * usual variables, and keeps runs.json and sources.json in its data folder.
 */

export type SetupPlatform = "macos" | "linux" | "docker";

export const SETUP_PLATFORMS: ReadonlyArray<{ id: SetupPlatform; label: string }> = [
  { id: "macos", label: "macOS" },
  { id: "linux", label: "Linux" },
  { id: "docker", label: "Docker" },
];

/** One line of a script: a comment, a command, or a blank line between groups. */
export type SetupLine = { kind: "comment"; text: string } | { kind: "command"; text: string } | { kind: "blank" };

/** The token the commands show before one is made. */
export const TOKEN_PLACEHOLDER = "ofrn_…";

/** Model keys it reads, besides the two the commands set. */
export const OTHER_KEYS = ["MISTRAL_API_KEY", "GOOGLE_API_KEY", "OPENAI_COMPATIBLE_URL"] as const;

/** Where its sources file is, on a Mac or Linux machine and in the Docker image. */
export function sourcesFilePath(platform: SetupPlatform): string {
  return platform === "docker" ? "/var/lib/otterflo-runner/sources.json" : "~/.otterflo-runner/sources.json";
}

/** The repository the runner is built from. */
const REPOSITORY = "https://github.com/otterflo/otterflo";
/** The runner's image. */
const IMAGE = "ghcr.io/otterflo/otterflo-runner:latest";

const comment = (text: string): SetupLine => ({ kind: "comment", text });
const command = (text: string): SetupLine => ({ kind: "command", text });
const blank: SetupLine = { kind: "blank" };

/** The commands that install and start a runner, with its token when there is one. */
export function setupLines(platform: SetupPlatform, apiUrl: string, token: string | null | undefined): SetupLine[] {
  const key = token || TOKEN_PLACEHOLDER;
  const url = apiUrl.replace(/\/+$/, "");
  if (platform === "docker") {
    return [
      comment("Start it in Docker. It connects out; nothing needs to reach it."),
      command("docker run -d --name otterflo-runner --restart unless-stopped \\"),
      command("  -v /var/run/docker.sock:/var/run/docker.sock \\"),
      command("  -v otterflo-runner:/var/lib/otterflo-runner \\"),
      command(`  -e OTTERFLO_API_URL=${url} \\`),
      command(`  -e OTTERFLO_RUNNER_TOKEN=${key} \\`),
      command("  -e RUNNER_DATA_DIR=/var/lib/otterflo-runner \\"),
      command("  -e SANDBOX_NETWORK=per-run -e MODEL_PROXY_HOST=0.0.0.0 \\"),
      command("  -e MODEL_PROXY_URL=http://models.otterflo.internal:4310 \\"),
      command("  -e ANTHROPIC_API_KEY=sk-ant-… -e OPENAI_API_KEY=sk-… \\"),
      command(`  ${IMAGE} remote`),
    ];
  }
  const install =
    platform === "macos"
      ? command("brew install otterflo/tap/otterflo-runner")
      : command(`cargo install --locked --git ${REPOSITORY} otterflo-runner`);
  return [
    comment("Install"),
    install,
    blank,
    comment("Where to connect, and as which runner"),
    command(`export OTTERFLO_API_URL=${url}`),
    command(`export OTTERFLO_RUNNER_TOKEN=${key}`),
    blank,
    comment("Model keys stay on this machine. Add the ones you use."),
    command("export ANTHROPIC_API_KEY=sk-ant-…"),
    command("export OPENAI_API_KEY=sk-…"),
    blank,
    comment("Start. It connects out; nothing needs to reach it."),
    command("otterflo-runner remote"),
  ];
}

// The one command ---------------------------------------------------------------------------------

/**
 * The one command that installs a runner on a Linux server (contracts/run-locations.md, "Install"):
 * the server that serves the web app serves the script, for its own version.
 */
export function installCommand(origin: string): string {
  return `curl -fsSL ${origin.replace(/\/+$/, "")}/install/runner | sh`;
}

/** Where the code the installed runner shows is approved (`<web>/runner`), as a person reads it: no `https://`. */
export function approvePage(origin: string): string {
  return `${origin.replace(/\/+$/, "").replace(/^https?:\/\//, "")}/runner`;
}

/** Where a runner the one command installed keeps its sources file and its settings (apps/runner/scripts/install-runner.sh). */
export const INSTALLED_RUNNER = {
  sourcesFile: "/var/lib/otterflo-runner/sources.json",
  envFile: "/etc/otterflo-runner/env",
  restart: "sudo systemctl restart otterflo-runner",
} as const;

/** The script as text, for Copy all. */
export function setupScript(platform: SetupPlatform, apiUrl: string, token: string | null | undefined): string {
  return setupLines(platform, apiUrl, token)
    .map((line) => (line.kind === "blank" ? "" : line.kind === "comment" ? `# ${line.text}` : line.text))
    .join("\n");
}

/** A `VAR=value` command split for coloring: the variable, then the rest. Null for other lines. */
export function exportParts(line: string): { before: string; name: string; after: string } | null {
  const match = /^(\s*(?:export |-e )?)([A-Z][A-Z0-9_]*)(=.*)$/.exec(line);
  if (!match) return null;
  return { before: match[1]!, name: match[2]!, after: match[3]! };
}

// The sources file -------------------------------------------------------------------------------

export interface SourceSettings {
  host: string;
  port: number;
  database: string;
  user: string;
  /** The variable on the runner's machine that holds the password. */
  passwordEnv: string;
  sslMode: "disable" | "prefer" | "require";
}

/** A variable name from a source's name: "prod database" → `PROD_DATABASE_PASSWORD`. */
export function passwordEnvFor(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  const safe = base && /^[A-Z]/.test(base) ? base : `DB${base ? `_${base}` : ""}`;
  return `${safe}_PASSWORD`;
}

/** The sample settings W104 starts from, for the person to change to their database's. */
export function defaultSourceSettings(name: string): SourceSettings {
  return { host: "db.internal", port: 5432, database: "prod", user: "otterflo_reader", passwordEnv: passwordEnvFor(name), sslMode: "require" };
}

/**
 * The sources file with one source in it, keyed by its id (contracts/remote-runners.md, "Sources
 * on a runner"). The password stays on the machine: the file names the variable that holds it.
 */
export function sourcesSnippet(sourceId: string, settings: SourceSettings): string {
  const s = settings;
  return [
    `{ "sources": {`,
    `  ${JSON.stringify(sourceId)}: {`,
    `    "host": ${JSON.stringify(s.host)}, "port": ${s.port}, "database": ${JSON.stringify(s.database)},`,
    `    "user": ${JSON.stringify(s.user)}, "passwordEnv": ${JSON.stringify(s.passwordEnv)}, "sslMode": ${JSON.stringify(s.sslMode)}`,
    `  }`,
    `} }`,
  ].join("\n");
}
