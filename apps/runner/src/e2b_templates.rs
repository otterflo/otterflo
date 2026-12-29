//! The agents' E2B templates (contracts/agent-runs.md, "E2B sandboxes", "Templates"), and
//! `otterflo-runner e2b-templates`, which prints them, builds them, and with `--prune` removes
//! the tags of old releases (each agent's newest few stay, and the one this runner starts from).
//!
//! E2B builds a template from steps (`RUN`, `COPY`, `ENV`, `USER`, `WORKDIR`) and has no build
//! stages, so each template here lists the same steps as its Dockerfile's stages:
//! `sandbox/Dockerfile` (targets `opencode` and `claude-code`) and
//! `sandbox/agent.Dockerfile`. Change both together. The versions come from
//! sandbox/versions.ts (build.rs), as the runner's own do.

use crate::agents::{OPENCODE_VERSION, OTTERFLO_AGENT_VERSION};
use crate::e2b::{Api, Call, E2bSettings};
use crate::protocol::BUILT_IN_HARNESS;
use reqwest::Method;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The sandbox images' base, as `NODE_IMAGE` in both Dockerfiles.
pub const NODE_IMAGE: &str = "node:26.13.1-trixie-slim";
/// Corepack, from npm, for pnpm and Yarn: 0.36.0 (2026-08-28), as in sandbox/Dockerfile.
pub const COREPACK_VERSION: &str = "0.36.0";
/// The Rust toolchain in the coding agents' images: this repository's (rust-toolchain.toml).
pub const RUST_TOOLCHAIN: &str = "1.100.0";
/// pnpm in the built-in agent's build steps: the coding base's, through Corepack's shim, at the
/// version package.json names (`packageManager`). E2B has no stages, so the Dockerfile's build
/// stage's pnpm from npm would collide with the shim. A RUN step gets none of the template's ENV,
/// so the command says not to prompt before Corepack fetches that version.
const BUILD_PNPM: &str = "COREPACK_ENABLE_DOWNLOAD_PROMPT=0 COREPACK_ENABLE_AUTO_PIN=0 pnpm";
/// Pi's own folder in the built-in agent's sandbox (`PI_CODING_AGENT_DIR`): empty, and root's, so
/// no command there can put an `fd` or `rg` in its `bin` for Pi's tools to run.
const PI_AGENT_DIR: &str = "/etc/otterflo/pi";
/// Where `otterflo-fuse` is built inside a coding agent's template, then removed.
const FUSE_BUILD_DIR: &str = "/opt/otterflo-fuse-build";
/// The crates `otterflo-fuse` is built from, copied into its build folder.
const FUSE_CRATES: [&str; 5] = [
    "crates/otterflo-chunk",
    "crates/otterflo-names",
    "crates/otterflo-save-rules",
    "crates/otterflo-sync",
    "crates/otterflo-fuse",
];
/// The Claude Code template's tag. It holds no Claude Code (installed at sandbox start,
/// `agent_install.rs`), so its tag doesn't follow `CLAUDE_CODE_VERSION`: a new Claude Code needs
/// no new template. `start-` sets it apart from the tags that did follow it, whose builds held
/// Claude Code; raise the number only for a new tag beside an old one. `start-2` added
/// `bubblewrap`, for people's cloud machines' command namespaces (`machine_box.rs`); `start-4`,
/// an `otterflo-fuse` git can check a repo out in; `start-5`, pypdf 7.2.0.
pub const CLAUDE_CODE_TEMPLATE_TAG: &str = "start-5";
/// The OpenCode template's tag: its version, then the template's own number, raised when anything
/// else in the template changes (`otterflo-fuse`, the design CLIs) and back to 1 with a new
/// OpenCode. `-2`: an `otterflo-fuse` git can check a repo out in. `-3`: pypdf 7.2.0.
pub const OPENCODE_TEMPLATE_TAG: &str = concat!(env!("OTTERFLO_OPENCODE_VERSION"), "-3");
/// Where the built-in agent's sources are built, inside its template, then removed.
const BUILD_DIR: &str = "/opt/otterflo-agent-build";
/// How long a build may take: E2B stops builds after an hour.
const BUILD_WAIT: Duration = Duration::from_secs(70 * 60);

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Step {
    /// A shell command, as `user` (None: the template's user so far, E2B's `user` at first).
    Run {
        command: String,
        user: Option<&'static str>,
    },
    Env(Vec<(&'static str, String)>),
    Workdir(&'static str),
    User(&'static str),
    /// A file or folder of the repository (relative to its root) to a path in the template,
    /// owned by root.
    Copy {
        source: &'static str,
        dest: String,
    },
}

#[derive(Clone, Debug)]
pub struct Definition {
    /// The harness id the runner starts it for.
    pub harness: &'static str,
    pub name: &'static str,
    /// Its tag: `OPENCODE_TEMPLATE_TAG`, `CLAUDE_CODE_TEMPLATE_TAG`, or the built-in agent's
    /// version.
    pub version: &'static str,
    /// The Dockerfile stages it mirrors.
    pub mirrors: &'static str,
    pub from_image: &'static str,
    pub steps: Vec<Step>,
    /// A sandbox's vCPUs and memory, as `DEFAULT_LIMITS`.
    pub cpu_count: u32,
    pub memory_mb: u32,
    /// Paths COPY leaves out, as the image's .dockerignore does: a name anywhere, or a path.
    pub ignore: Vec<&'static str>,
    /// It installs software under its own license.
    pub third_party: bool,
}

impl Definition {
    /// `name:version`, as sandboxes are made from it.
    pub fn reference(&self) -> String {
        format!("{}:{}", self.name, self.version)
    }
}

fn run(command: impl Into<String>) -> Step {
    Step::Run {
        command: command.into(),
        user: Some("root"),
    }
}

/// The `base` stage of sandbox/Dockerfile.
fn coding_base() -> Vec<Step> {
    vec![
        // git: agents use it, and OpenCode needs it for snapshots. ripgrep: agents' search tools.
        run(
            "apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git procps ripgrep tini && rm -rf /var/lib/apt/lists/*",
        ),
        // Python 3 with document libraries (contracts/documents.md, "Sandbox images"), from wheels
        // pinned with their hashes, in a virtual environment first on PATH.
        Step::Copy {
            source: "sandbox/python-requirements.txt",
            dest: "/opt/otterflo-python-requirements.txt".into(),
        },
        run(
            "apt-get update && apt-get install -y --no-install-recommends python3 python3-venv && rm -rf /var/lib/apt/lists/* && python3 -m venv /opt/otterflo-python && /opt/otterflo-python/bin/pip install --no-cache-dir --disable-pip-version-check --require-hashes --only-binary=:all: --no-deps -r /opt/otterflo-python-requirements.txt && /opt/otterflo-python/bin/pip check --disable-pip-version-check && /opt/otterflo-python/bin/python -c \"import docx, openpyxl, pptx, pypdf, numpy, pandas, matplotlib\"",
        ),
        Step::Env(vec![
            (
                "PATH",
                "/opt/otterflo-python/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin".into(),
            ),
            ("PYTHONDONTWRITEBYTECODE", "1".into()),
            ("MPLBACKEND", "Agg".into()),
        ]),
        // Package managers (contracts/agent-runs.md, "Templates"). E2B runs a RUN step as root
        // without the template's ENV so far (PATH, RUSTUP_HOME), so the steps name their paths
        // and set RUSTUP_HOME themselves; the sandboxes get the ENV. uv, beside pip, pinned with
        // its hashes.
        Step::Copy {
            source: "sandbox/python-tools.txt",
            dest: "/opt/otterflo-python-tools.txt".into(),
        },
        run(
            "/opt/otterflo-python/bin/pip install --no-cache-dir --disable-pip-version-check --require-hashes --only-binary=:all: --no-deps -r /opt/otterflo-python-tools.txt && /opt/otterflo-python/bin/uv --version",
        ),
        // pnpm and Yarn through Corepack, fetched on first use from registry.npmjs.org, which
        // Yarn is pointed at too (repo.yarnpkg.com isn't a host the registry proxy reaches).
        run(format!(
            "npm install --global --no-fund --no-audit --no-update-notifier corepack@{COREPACK_VERSION} && corepack enable pnpm yarn && npm cache clean --force && corepack --version"
        )),
        Step::Env(vec![
            ("COREPACK_ENABLE_DOWNLOAD_PROMPT", "0".into()),
            ("COREPACK_ENABLE_AUTO_PIN", "0".into()),
            ("COREPACK_DEFAULT_TO_LATEST", "0".into()),
            ("COREPACK_NPM_REGISTRY", "https://registry.npmjs.org".into()),
            ("YARN_NPM_REGISTRY_SERVER", "https://registry.npmjs.org".into()),
            ("YARN_REGISTRY", "https://registry.npmjs.org".into()),
        ]),
        // A C compiler and linker, for Cargo and crates' build scripts.
        run(
            "apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev && rm -rf /var/lib/apt/lists/*",
        ),
        // Rust: Debian's rustup and the repository's toolchain, read-only in /opt/rustup.
        Step::Env(vec![("RUSTUP_HOME", "/opt/rustup".into())]),
        run(format!(
            "export RUSTUP_HOME=/opt/rustup && apt-get update && apt-get install -y --no-install-recommends rustup && rm -rf /var/lib/apt/lists/* && CARGO_HOME=/tmp/cargo-home rustup toolchain install {RUST_TOOLCHAIN} --profile minimal --component rustfmt,clippy && rustup default {RUST_TOOLCHAIN} && rm -rf /tmp/cargo-home /opt/rustup/downloads /opt/rustup/tmp && chmod -R a+rX /opt/rustup && cargo --version && cargo clippy --version && rustfmt --version"
        )),
        // The base image's `node` user (uid 1000) becomes `agent`. On Docker the runner's folders
        // (/etc/otterflo/run, /etc/claude-code) are volumes; here they are folders of root's.
        run(
            "groupmod --new-name agent node && usermod --login agent --home /home/agent --move-home node && mkdir -p /workspace /etc/otterflo/opencode /etc/otterflo/run && chown agent:agent /workspace",
        ),
    ]
}

/// The workspace view's needs, in the coding agents' E2B templates only (contracts/agent-runs.md,
/// "Templates"; contracts/workspace-view.md, "Runs"): `fuse3`, whose `fusermount3` is setuid
/// root, `user_allow_other`, the daemon's system user, and `otterflo-fuse`, built here from this
/// repository's crates with the template's Rust, its build folder removed after. The Docker
/// images get none of it: Docker sandboxes keep no devices and no capabilities, and copy.
fn workspace_view() -> Vec<Step> {
    let into = |path: &str| format!("{FUSE_BUILD_DIR}/{path}");
    let mut steps = vec![run(
        "apt-get update && apt-get install -y --no-install-recommends fuse3 && rm -rf /var/lib/apt/lists/* && (grep -qs '^user_allow_other' /etc/fuse.conf || echo user_allow_other >> /etc/fuse.conf) && test -u \"$(command -v fusermount3)\" && (id -u otterflo-view >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin otterflo-view)",
    )];
    for source in ["Cargo.toml", "Cargo.lock"].into_iter().chain(FUSE_CRATES) {
        steps.push(Step::Copy {
            source,
            dest: into(source),
        });
    }
    // A workspace of just these crates: no `--locked`, as Cargo drops the other crates' packages
    // from the lockfile; the ones kept stay at their locked versions.
    let members = FUSE_CRATES
        .iter()
        .map(|krate| format!("\"{krate}\""))
        .collect::<Vec<_>>()
        .join(", ");
    steps.push(run(format!(
        "export RUSTUP_HOME=/opt/rustup && cd {FUSE_BUILD_DIR} && sed -i 's|^members = .*|members = [{members}]|' Cargo.toml && CARGO_HOME={FUSE_BUILD_DIR}/cargo-home CARGO_TARGET_DIR={FUSE_BUILD_DIR}/target cargo build --release -q -p otterflo-fuse --bin otterflo-fuse && install -m 0755 {FUSE_BUILD_DIR}/target/release/otterflo-fuse /usr/local/bin/otterflo-fuse && cd / && rm -rf {FUSE_BUILD_DIR} && otterflo-fuse --help >/dev/null"
    )));
    steps
}

/// A design kind's command-line tool (contracts/design.md, "Kinds"): a package of this
/// repository whose build makes one bundled `dist/cli.js` (with the kernel's `.wasm` beside it,
/// no native dependencies), copied to `/opt/<bin>` with `<bin>` on PATH, so an agent in a run
/// builds, checks and renders CAD models and circuit boards (`otterflo-cad build <folder>`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DesignCli {
    /// The package's folder in this repository: `packages/cad`.
    pub package: &'static str,
    /// Its pnpm name: `@otterflo/cad`.
    pub filter: &'static str,
    /// The command on PATH: `otterflo-cad`.
    pub bin: &'static str,
}

/// The design kinds' CLIs in every agent's template. Their lines in sandbox/agent.Dockerfile go
/// with them: the tests below hold the two together (lesson from 0.23.3: a package a sandbox
/// build needs goes in the Dockerfile and here). A template is built again only under a new tag:
/// raise `OPENCODE_TEMPLATE_TAG`'s number, `CLAUDE_CODE_TEMPLATE_TAG` and the built-in agent's
/// version (sandbox/versions.ts).
pub const DESIGN_CLIS: &[DesignCli] = &[
    DesignCli { package: "packages/cad", filter: "@otterflo/cad", bin: "otterflo-cad" },
    DesignCli { package: "packages/pcb", filter: "@otterflo/pcb", bin: "otterflo-pcb" },
];

/// Where the design kinds' CLIs are built inside a template, then removed.
const DESIGN_BUILD_DIR: &str = "/opt/otterflo-design-build";

/// The design kinds' CLIs (`DESIGN_CLIS`), built from this repository with the base's pnpm in a
/// folder of their own that goes after; each one's `dist/` in `/opt/<bin>`, its command a small
/// script in /usr/local/bin. Nothing when there are none.
fn design_clis(clis: &[DesignCli]) -> Vec<Step> {
    if clis.is_empty() {
        return vec![];
    }
    let into = |path: &str| format!("{DESIGN_BUILD_DIR}/{path}");
    let mut steps: Vec<Step> = [
        "package.json",
        "pnpm-lock.yaml",
        "pnpm-workspace.yaml",
        "packages/typescript-config",
    ]
    .into_iter()
    .chain(clis.iter().map(|cli| cli.package))
    .map(|source| Step::Copy {
        source,
        dest: into(source),
    })
    .collect();
    steps.push(Step::Workdir(DESIGN_BUILD_DIR));
    let filters = clis
        .iter()
        .map(|cli| format!("--filter {}...", cli.filter))
        .collect::<Vec<_>>()
        .join(" ");
    steps.push(run(format!(
        "{BUILD_PNPM} install --frozen-lockfile {filters}"
    )));
    for cli in clis {
        let (bin, package, filter) = (cli.bin, cli.package, cli.filter);
        steps.push(run(format!(
            "{BUILD_PNPM} --filter {filter} build && test -f {DESIGN_BUILD_DIR}/{package}/dist/cli.js && rm -rf /opt/{bin} && cp -R {DESIGN_BUILD_DIR}/{package}/dist /opt/{bin} && printf '#!/bin/sh\\nexec node /opt/{bin}/cli.js \"$@\"\\n' > /usr/local/bin/{bin} && chmod 0755 /usr/local/bin/{bin}"
        )));
    }
    // Steps run in the WORKDIR, so it leaves the build tree first.
    steps.push(Step::Workdir("/"));
    steps.push(run(format!(
        "rm -rf {DESIGN_BUILD_DIR} /root/.local/share/pnpm /root/.cache && npm cache clean --force"
    )));
    steps
}

/// What a coding agent's template leaves out of its COPY steps, as `.dockerignore` would.
const CODING_IGNORE: [&str; 2] = ["target", "node_modules"];

/// Every agent the runner starts from a sandbox image, as an E2B template.
pub fn definitions() -> Vec<Definition> {
    let mut opencode = coding_base();
    opencode.extend(workspace_view());
    opencode.extend(design_clis(DESIGN_CLIS));
    opencode.extend([
        run(format!(
            "npm install --global --allow-scripts=@opencode/cli --no-fund --no-audit --no-update-notifier \"@opencode/cli@{OPENCODE_VERSION}\" && rm -rf /usr/local/lib/node_modules/@opencode/cli/node_modules && npm cache clean --force && opencode --version"
        )),
        Step::Env(vec![
            ("OPENCODE_DISABLE_AUTOUPDATE", "1".into()),
            ("OPENCODE_DISABLE_FREE_MODELS", "1".into()),
            ("OPENCODE_DISABLE_PROJECT_CONFIG", "1".into()),
            ("OPENCODE_CONFIG_DIR", "/etc/otterflo/opencode".into()),
        ]),
        Step::User("agent"),
        Step::Workdir("/workspace"),
    ]);
    // Claude Code itself isn't in its template (decided 2026-11-28): each sandbox installs it from
    // npm as it starts (agent_install.rs). The template has the rest of its Dockerfile stage.
    let mut claude_code = coding_base();
    claude_code.extend(workspace_view());
    claude_code.extend(design_clis(DESIGN_CLIS));
    claude_code.extend([
        // On E2B only, as FUSE: a person's cloud machine keeps the commands Claude Code runs in a
        // namespace of their own, away from its sign-in (contracts/agent-runs.md, "Hardening").
        run(
            "apt-get update && apt-get install -y --no-install-recommends bubblewrap && rm -rf /var/lib/apt/lists/* && bwrap --version",
        ),
        run("mkdir -p /etc/claude-code"),
        Step::Env(vec![
            ("DISABLE_AUTOUPDATER", "1".into()),
            ("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1".into()),
        ]),
        Step::User("agent"),
        Step::Workdir("/workspace"),
    ]);
    let into = |path: &str| format!("{BUILD_DIR}/{path}");
    // The built-in agent gets the coding agents' sandbox (contracts/builtin-agent.md, "Sandbox"):
    // their base, the workspace view, then Pi's fd and the agent, as agent.Dockerfile does.
    let mut built_in = coding_base();
    built_in.extend(workspace_view());
    built_in.extend(design_clis(DESIGN_CLIS));
    built_in.extend([
        run(
            "apt-get update && apt-get install -y --no-install-recommends fd-find && rm -rf /var/lib/apt/lists/* && fdfind --version",
        ),
        // The `build` stage, in a folder of its own that goes once the agent is deployed.
        Step::Copy {
            source: "package.json",
            dest: into("package.json"),
        },
        Step::Copy {
            source: "pnpm-lock.yaml",
            dest: into("pnpm-lock.yaml"),
        },
        Step::Copy {
            source: "pnpm-workspace.yaml",
            dest: into("pnpm-workspace.yaml"),
        },
        Step::Workdir(BUILD_DIR),
        Step::Copy {
            source: "packages/typescript-config",
            dest: into("packages/typescript-config"),
        },
        // What the agent keeps out of its steps' input (@otterflo/policy): plain JavaScript, no build.
        Step::Copy {
            source: "packages/policy",
            dest: into("packages/policy"),
        },
        Step::Copy {
            source: "apps/agent/package.json",
            dest: into("apps/agent/package.json"),
        },
        run(format!(
            "{BUILD_PNPM} install --frozen-lockfile --filter @otterflo/agent..."
        )),
        Step::Copy {
            source: "apps/agent",
            dest: into("apps/agent"),
        },
        run(format!(
            "{BUILD_PNPM} --filter @otterflo/agent build && {BUILD_PNPM} --filter @otterflo/agent deploy --legacy --prod /opt/otterflo-agent && rm -rf /opt/otterflo-agent/src /opt/otterflo-agent/test /opt/otterflo-agent/tsconfig*.json /opt/otterflo-agent/vitest.config*.ts"
        )),
        // The image has no build tree and none of the build's pnpm, as the Dockerfile's last
        // stage: Corepack keeps the version it fetched in root's cache. The base's shim stays, as
        // every coding agent's image has it. Steps run in the WORKDIR, so it leaves the build
        // tree first.
        Step::Workdir("/"),
        run(format!(
            "rm -rf {BUILD_DIR} /root/.local/share/pnpm /root/.cache && npm cache clean --force"
        )),
        // Pi's own folder, empty and root's (PI_CODING_AGENT_DIR, as agent.Dockerfile has it): Pi
        // runs the fd or rg in its bin folder first, and puts that folder first on every PATH.
        run(format!(
            "printf '#!/bin/sh\\nexec node /opt/otterflo-agent/dist/main.js \"$@\"\\n' > /usr/local/bin/otterflo-agent && chmod 0755 /usr/local/bin/otterflo-agent && mkdir -m 0755 -p {PI_AGENT_DIR}"
        )),
        Step::Env(vec![
            ("NODE_ENV", "production".into()),
            ("PI_OFFLINE", "1".into()),
            ("PI_SKIP_VERSION_CHECK", "1".into()),
            ("PI_CODING_AGENT_DIR", PI_AGENT_DIR.into()),
            ("OTTERFLO_RUN_FILE", "/etc/otterflo/run/run.json".into()),
            ("OTTERFLO_AGENT_VERSION", OTTERFLO_AGENT_VERSION.into()),
        ]),
        Step::User("agent"),
        Step::Workdir("/workspace"),
    ]);
    vec![
        Definition {
            harness: "opencode",
            name: "otterflo-opencode",
            version: OPENCODE_TEMPLATE_TAG,
            mirrors: "sandbox/Dockerfile, targets base and opencode, plus the workspace view",
            from_image: NODE_IMAGE,
            steps: opencode,
            cpu_count: 2,
            memory_mb: 2048,
            ignore: CODING_IGNORE.to_vec(),
            third_party: false,
        },
        Definition {
            harness: "claude-code",
            name: "otterflo-claude-code",
            version: CLAUDE_CODE_TEMPLATE_TAG,
            mirrors: "sandbox/Dockerfile, targets base and claude-code without Claude Code itself (installed at sandbox start), plus the workspace view",
            from_image: NODE_IMAGE,
            steps: claude_code,
            cpu_count: 2,
            memory_mb: 2048,
            ignore: CODING_IGNORE.to_vec(),
            third_party: false,
        },
        Definition {
            harness: BUILT_IN_HARNESS,
            name: "otterflo-agent",
            version: OTTERFLO_AGENT_VERSION,
            mirrors: "sandbox/Dockerfile's base stage, then sandbox/agent.Dockerfile's build and otterflo-agent stages, plus the workspace view",
            from_image: NODE_IMAGE,
            steps: built_in,
            cpu_count: 2,
            memory_mb: 2048,
            // As agent.Dockerfile.dockerignore.
            ignore: vec![
                "target",
                "node_modules",
                "dist",
                "apps/agent/test",
                "apps/agent/src/__tests__",
            ],
            third_party: false,
        },
    ]
}

/// A definition's steps, for people.
pub fn describe(definition: &Definition) -> String {
    let mut out = format!(
        "{}  (harness {}; mirrors {}; {} vCPUs, {} MiB{})\n  FROM {}\n",
        definition.reference(),
        definition.harness,
        definition.mirrors,
        definition.cpu_count,
        definition.memory_mb,
        if definition.third_party {
            "; installs third-party software under its own license"
        } else {
            ""
        },
        definition.from_image
    );
    for step in &definition.steps {
        let line = match step {
            Step::Run { command, user } => match user {
                Some(user) => format!("RUN ({user}) {command}"),
                None => format!("RUN {command}"),
            },
            Step::Env(pairs) => format!(
                "ENV {}",
                pairs
                    .iter()
                    .map(|(k, v)| format!("{k}={v}"))
                    .collect::<Vec<_>>()
                    .join(" ")
            ),
            Step::Workdir(path) => format!("WORKDIR {path}"),
            Step::User(user) => format!("USER {user}"),
            Step::Copy { source, dest } => format!("COPY {source} {dest}"),
        };
        out.push_str(&format!("  {line}\n"));
    }
    out
}

/// The environment the template `reference` (`name:version`) sets with its `ENV` steps, in order.
/// E2B applies a template's `ENV` to its build steps only, not to the processes envd starts in its
/// sandboxes, so the runner passes it when it makes a sandbox (`e2b.rs`): the agents' settings
/// (`OPENCODE_DISABLE_PROJECT_CONFIG`, `DISABLE_AUTOUPDATER`…) and the package managers' paths.
/// Empty for a template the runner doesn't define.
pub fn env_of(reference: &str) -> std::collections::BTreeMap<String, String> {
    let mut env = std::collections::BTreeMap::new();
    if let Some(definition) = definitions()
        .into_iter()
        .find(|definition| definition.reference() == reference)
    {
        for step in &definition.steps {
            if let Step::Env(pairs) = step {
                for (name, value) in pairs {
                    env.insert(name.to_string(), value.clone());
                }
            }
        }
    }
    env
}

/// A short fingerprint of the template `reference` (`name:version`) names: the first 12 hex
/// digits of the SHA-256 of its steps as `describe` prints them. Dependency caches put it in
/// their keys (contracts/agent-runs.md, "Dependency caches", "Key"): an E2B cache is a snapshot of
/// the template's whole disk, so changed steps need new caches. COPY steps count by their files'
/// content too where this runner's repository is on its disk, else by source and destination.
/// None for a template the runner doesn't define.
pub fn fingerprint(reference: &str) -> Option<String> {
    static KNOWN: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, String>>> =
        std::sync::LazyLock::new(Default::default);
    if let Some(known) = KNOWN.lock().unwrap().get(reference) {
        return Some(known.clone());
    }
    let definition = definitions()
        .into_iter()
        .find(|definition| definition.reference() == reference)?;
    // The COPY steps' files too, where this runner's repository is (development, tests): a
    // change to otterflo-fuse's sources makes a new template, whose snapshots need new caches.
    let mut text = describe(&definition);
    let repo = default_repo();
    for step in &definition.steps {
        if let Step::Copy { source, dest } = step
            && let Ok((_, hash)) = copy_archive(&repo, source, dest, &definition.ignore)
        {
            text.push_str(&hash);
        }
    }
    let digest = aws_lc_rs::digest::digest(&aws_lc_rs::digest::SHA256, text.as_bytes());
    let found: String = digest.as_ref()[..6]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    KNOWN
        .lock()
        .unwrap()
        .insert(reference.to_string(), found.clone());
    Some(found)
}

// --- COPY archives -----------------------------------------------------------------------------

fn ignored(relative: &str, ignore: &[&str]) -> bool {
    ignore.iter().any(|pattern| {
        if pattern.contains('/') {
            relative == *pattern || relative.starts_with(&format!("{pattern}/"))
        } else {
            relative.split('/').any(|part| part == *pattern)
        }
    })
}

/// Every file and folder at `source` (relative to `root`), sorted, without the ignored ones.
fn walk(root: &Path, source: &str, ignore: &[&str]) -> Result<Vec<(String, PathBuf)>, String> {
    let mut found = Vec::new();
    let mut pending = vec![source.trim_end_matches('/').to_string()];
    while let Some(relative) = pending.pop() {
        if ignored(&relative, ignore) {
            continue;
        }
        let full = root.join(&relative);
        let meta = std::fs::symlink_metadata(&full)
            .map_err(|error| format!("{}: {error}", full.display()))?;
        if meta.is_dir() {
            let mut children: Vec<String> = std::fs::read_dir(&full)
                .map_err(|error| format!("{}: {error}", full.display()))?
                .filter_map(|entry| entry.ok())
                .map(|entry| format!("{relative}/{}", entry.file_name().to_string_lossy()))
                .collect();
            children.sort();
            pending.extend(children.into_iter().rev());
        }
        found.push((relative, full));
    }
    found.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(found)
}

/// The archive E2B unpacks for a COPY step, and the step's files hash.
///
/// - E2B's builder unpacks it with `tar -xzvf` into a folder of its own, then moves the step's
///   source (a file, or a folder whose contents are merged) to its destination. So it is a
///   gzip-compressed tar, its paths relative to the repository's root, as E2B's SDKs send them.
/// - The hash is E2B's cache key for the archive: SHA-256 of the format, the step, then each path,
///   its mode, its size and its content.
pub fn copy_archive(
    root: &Path,
    source: &str,
    dest: &str,
    ignore: &[&str],
) -> Result<(Vec<u8>, String), String> {
    use std::os::unix::fs::PermissionsExt;
    let entries = walk(root, source, ignore)?;
    if entries.is_empty() {
        return Err(format!("No files at {source}"));
    }
    let mut hash = aws_lc_rs::digest::Context::new(&aws_lc_rs::digest::SHA256);
    // Plain tar archives, sent before 2026-11-28, are cached under hashes without this.
    hash.update(b"tar.gz\n");
    hash.update(format!("COPY {source} {dest}").as_bytes());
    let mut builder = tar::Builder::new(Vec::new());
    builder.mode(tar::HeaderMode::Deterministic);
    for (relative, full) in entries {
        let meta = std::fs::symlink_metadata(&full)
            .map_err(|error| format!("{}: {error}", full.display()))?;
        let mode = meta.permissions().mode();
        hash.update(relative.as_bytes());
        hash.update(mode.to_string().as_bytes());
        let mut header = tar::Header::new_gnu();
        header.set_mode(mode & 0o7777);
        header.set_mtime(0);
        if meta.is_dir() {
            header.set_entry_type(tar::EntryType::Directory);
            header.set_size(0);
            builder
                .append_data(&mut header, format!("{relative}/"), std::io::empty())
                .map_err(|error| format!("{relative}: {error}"))?;
        } else if meta.is_file() {
            let content =
                std::fs::read(&full).map_err(|error| format!("{}: {error}", full.display()))?;
            hash.update(content.len().to_string().as_bytes());
            hash.update(&content);
            header.set_entry_type(tar::EntryType::Regular);
            header.set_size(content.len() as u64);
            builder
                .append_data(&mut header, &relative, content.as_slice())
                .map_err(|error| format!("{relative}: {error}"))?;
        } else {
            // Symbolic links: the agent's sources have none, and E2B follows none by default.
            let target = std::fs::read_link(&full)
                .map_err(|error| format!("{}: {error}", full.display()))?;
            hash.update(target.to_string_lossy().as_bytes());
            header.set_entry_type(tar::EntryType::Symlink);
            header.set_size(0);
            builder
                .append_link(&mut header, &relative, &target)
                .map_err(|error| format!("{relative}: {error}"))?;
        }
    }
    let archive = builder
        .into_inner()
        .map_err(|error| format!("Could not pack {source}: {error}"))?;
    let archive = gzip(&archive);
    let digest = hash.finish();
    let hex = digest.as_ref().iter().map(|b| format!("{b:02x}")).collect();
    Ok((archive, hex))
}

/// CRC-32 (IEEE 802.3), as gzip's trailer holds it.
fn crc32(data: &[u8]) -> u32 {
    let mut crc = !0u32;
    for &byte in data {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = if crc & 1 == 1 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    !crc
}

/// A gzip stream (RFC 1952) of `data` in stored deflate blocks (RFC 1951), which any gzip reader
/// takes. COPY archives are small source files, so they go uncompressed, and the runner needs no
/// compression library.
fn gzip(data: &[u8]) -> Vec<u8> {
    const BLOCK: usize = 65_535;
    let blocks = data.len().div_ceil(BLOCK).max(1);
    let mut out = Vec::with_capacity(data.len() + blocks * 5 + 18);
    // Magic, deflate, no flags, no time, no extra flags, Unix.
    out.extend_from_slice(&[0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3]);
    for index in 0..blocks {
        let chunk = &data[(index * BLOCK).min(data.len())..((index + 1) * BLOCK).min(data.len())];
        // BFINAL on the last block; BTYPE 00 (stored); the rest of the byte is padding.
        out.push(u8::from(index + 1 == blocks));
        let length = chunk.len() as u16;
        out.extend_from_slice(&length.to_le_bytes());
        out.extend_from_slice(&(!length).to_le_bytes());
        out.extend_from_slice(chunk);
    }
    out.extend_from_slice(&crc32(data).to_le_bytes());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out
}

// --- Building ----------------------------------------------------------------------------------

/// A step as E2B's build API takes it.
fn step_json(step: &Step, files_hash: Option<&str>) -> Value {
    match step {
        Step::Run { command, user } => {
            let mut args = vec![command.clone()];
            if let Some(user) = user {
                args.push(user.to_string());
            }
            json!({ "type": "RUN", "args": args, "force": false })
        }
        Step::Env(pairs) => json!({
            "type": "ENV",
            "args": pairs.iter().flat_map(|(k, v)| [k.to_string(), v.clone()]).collect::<Vec<_>>(),
            "force": false,
        }),
        Step::Workdir(path) => json!({ "type": "WORKDIR", "args": [path], "force": false }),
        Step::User(user) => json!({ "type": "USER", "args": [user], "force": false }),
        Step::Copy { source, dest } => json!({
            "type": "COPY",
            "args": [source, dest, "root", ""],
            "filesHash": files_hash,
            "force": false,
        }),
    }
}

/// What a build made.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Built {
    pub template_id: String,
    pub build_id: String,
}

/// Builds one template on E2B and waits for it, saying what happens through `log`. The
/// template stays private to the E2B team.
pub async fn build(
    settings: &E2bSettings,
    definition: &Definition,
    repo: &Path,
    max_memory_mb: Option<u32>,
    poll: Duration,
    log: &mut (dyn FnMut(&str) + Send),
) -> Result<Built, String> {
    let api = Api::new(&settings.api_url, &settings.api_key).map_err(|e| e.to_string())?;
    let mut request = json!({
        "name": definition.reference(),
        "cpuCount": definition.cpu_count,
        "memoryMB": definition.memory_mb,
    });
    if let Some(max) = max_memory_mb {
        request["maxMemoryMB"] = json!(max);
    }
    let what = "a template build";
    let answer = api
        .send(Call::new(Method::POST, "/v3/templates", what).body(request))
        .await
        .map_err(|e| e.message)?;
    if !answer.ok() {
        return Err(answer.error(what).message);
    }
    let made: Value = answer.json(what).map_err(|e| e.message)?;
    let template_id = made["templateID"].as_str().unwrap_or_default().to_string();
    let build_id = made["buildID"].as_str().unwrap_or_default().to_string();
    if template_id.is_empty() || build_id.is_empty() {
        return Err("E2B answered a template build without its ids.".into());
    }
    log(&format!(
        "{}: template {template_id}, build {build_id}",
        definition.reference()
    ));
    let mut steps = Vec::new();
    for step in &definition.steps {
        let Step::Copy { source, dest } = step else {
            steps.push(step_json(step, None));
            continue;
        };
        let (archive, hash) = copy_archive(repo, source, dest, &definition.ignore)?;
        let what = "a template file upload link";
        let answer = api
            .send(Call::new(
                Method::GET,
                format!("/templates/{template_id}/files/{hash}"),
                what,
            ))
            .await
            .map_err(|e| e.message)?;
        if !answer.ok() {
            return Err(answer.error(what).message);
        }
        let link: Value = answer.json(what).map_err(|e| e.message)?;
        if link["present"].as_bool() == Some(true) {
            log(&format!("  {source}: already uploaded"));
        } else {
            let url = link["url"].as_str().unwrap_or_default();
            let url = if url.starts_with('/') {
                format!("{}{url}", settings.api_url.trim_end_matches('/'))
            } else {
                url.to_string()
            };
            let size = archive.len();
            let mut put = reqwest::Client::new()
                .put(&url)
                .timeout(Duration::from_secs(600))
                .header(reqwest::header::CONTENT_LENGTH, size.to_string());
            for (name, value) in link["headers"].as_object().into_iter().flatten() {
                if !name.eq_ignore_ascii_case("content-length")
                    && let Some(value) = value.as_str()
                {
                    put = put.header(name.as_str(), value);
                }
            }
            let uploaded = put
                .body(archive)
                .send()
                .await
                .map_err(|e| format!("Uploading {source}: {}", e.without_url()))?;
            if !uploaded.status().is_success() {
                return Err(format!(
                    "Uploading {source}: the upload answered {}",
                    uploaded.status().as_u16()
                ));
            }
            log(&format!("  {source}: uploaded {size} bytes"));
        }
        steps.push(step_json(step, Some(&hash)));
    }
    let what = "starting a template build";
    let answer = api
        .send(
            Call::new(
                Method::POST,
                format!("/v2/templates/{template_id}/builds/{build_id}"),
                what,
            )
            .body(json!({ "fromImage": definition.from_image, "steps": steps, "force": false })),
        )
        .await
        .map_err(|e| e.message)?;
    if !answer.ok() {
        return Err(answer.error(what).message);
    }
    let started = tokio::time::Instant::now();
    let mut offset = 0usize;
    loop {
        let what = "a template build's status";
        let answer = api
            .send(
                Call::new(
                    Method::GET,
                    format!("/templates/{template_id}/builds/{build_id}/status"),
                    what,
                )
                .query("logsOffset", offset.to_string()),
            )
            .await
            .map_err(|e| e.message)?;
        if !answer.ok() {
            return Err(answer.error(what).message);
        }
        let status: Value = answer.json(what).map_err(|e| e.message)?;
        for entry in status["logEntries"].as_array().into_iter().flatten() {
            offset += 1;
            log(&format!(
                "  [{}] {}",
                entry["level"].as_str().unwrap_or("info"),
                entry["message"].as_str().unwrap_or_default()
            ));
        }
        match status["status"].as_str().unwrap_or_default() {
            "ready" => {
                return Ok(Built {
                    template_id,
                    build_id,
                });
            }
            "error" => {
                return Err(format!(
                    "The build of {} failed: {}",
                    definition.reference(),
                    status["reason"]["message"]
                        .as_str()
                        .unwrap_or("E2B gave no reason")
                ));
            }
            _ if started.elapsed() > BUILD_WAIT => {
                return Err(format!(
                    "The build of {} did not finish within 70 minutes.",
                    definition.reference()
                ));
            }
            _ => tokio::time::sleep(poll).await,
        }
    }
}

/// The repository this runner was built from: where COPY steps read files.
pub fn default_repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

const USAGE: &str = "Usage: otterflo-runner e2b-templates [--build <agent>...] [--repo <path>] [--max-memory-mb <n>]
       otterflo-runner e2b-templates --prune [--keep <n>] [--dry-run]

Prints the agents' E2B templates. --build builds the ones named (opencode, claude-code, otterflo)
on E2B, with E2B_API_KEY and E2B_API_URL from the environment, skipping each whose tag E2B has
already (--force builds it again). Nothing is published: templates are private to the E2B team.

--prune removes each agent's template tags but its newest <n> (2 by default) and the tag this
runner starts sandboxes from, which always stays. --dry-run says what it would remove.";

/// Tags kept per agent by `--prune` when `--keep` doesn't say.
pub const PRUNE_KEEP: usize = 2;

/// What `--prune` did to one agent's template.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Pruned {
    /// The template's name, such as `otterflo-opencode`.
    pub name: String,
    pub kept: Vec<String>,
    pub removed: Vec<String>,
}

/// The tags `prune` keeps: the one this runner starts from, E2B's `default`, and the newest
/// `keep` of the rest (by when each was assigned). The others go.
pub fn tags_to_remove(tags: &[(String, String)], current: &str, keep: usize) -> Vec<String> {
    let mut by_age: Vec<&(String, String)> = tags.iter().collect();
    // RFC 3339 times of one zone sort as text; newest first.
    by_age.sort_by(|a, b| b.1.cmp(&a.1));
    // The current tag is one of those kept, when E2B has it.
    let others = if tags.iter().any(|(tag, _)| tag == current) {
        keep.saturating_sub(1)
    } else {
        keep
    };
    let mut kept = 0;
    let mut removed = Vec::new();
    for (tag, _) in by_age {
        if tag == current || tag == "default" {
            continue;
        }
        if kept < others {
            kept += 1;
        } else {
            removed.push(tag.clone());
        }
    }
    removed
}

/// Removes old tags of each agent's template on E2B (see `tags_to_remove`). A template E2B
/// doesn't have is skipped. `dry_run`: nothing is removed.
pub async fn prune(
    settings: &E2bSettings,
    definitions: &[Definition],
    keep: usize,
    dry_run: bool,
) -> Result<Vec<Pruned>, String> {
    let api = Api::new(&settings.api_url, &settings.api_key).map_err(|e| e.to_string())?;
    let mut done = Vec::new();
    for definition in definitions {
        let what = "a template's tags";
        let answer = api
            .send(Call::new(
                Method::GET,
                format!("/templates/aliases/{}", definition.name),
                what,
            ))
            .await
            .map_err(|e| e.message)?;
        let template_id = match answer.status_code() {
            200 => answer.json::<Value>(what).map_err(|e| e.message)?["templateID"]
                .as_str()
                .unwrap_or_default()
                .to_string(),
            403 | 404 => continue,
            _ => return Err(answer.error(what).message),
        };
        if template_id.is_empty() {
            continue;
        }
        let answer = api
            .send(Call::new(
                Method::GET,
                format!("/templates/{template_id}/tags"),
                what,
            ))
            .await
            .map_err(|e| e.message)?;
        if !answer.ok() {
            return Err(answer.error(what).message);
        }
        let listed: Vec<Value> = answer.json(what).map_err(|e| e.message)?;
        let tags: Vec<(String, String)> = listed
            .iter()
            .filter_map(|tag| {
                Some((
                    tag["tag"].as_str()?.to_string(),
                    tag["createdAt"].as_str().unwrap_or_default().to_string(),
                ))
            })
            .collect();
        let removed = tags_to_remove(&tags, definition.version, keep);
        if !removed.is_empty() && !dry_run {
            let what = "removing old template tags";
            let answer = api
                .send(
                    Call::new(Method::DELETE, "/templates/tags", what)
                        .body(json!({ "name": definition.name, "tags": removed })),
                )
                .await
                .map_err(|e| e.message)?;
            if !answer.ok() {
                return Err(answer.error(what).message);
            }
        }
        let mut kept: Vec<String> = tags
            .iter()
            .map(|(tag, _)| tag.clone())
            .filter(|tag| !removed.contains(tag))
            .collect();
        kept.sort();
        done.push(Pruned {
            name: definition.name.to_string(),
            kept,
            removed,
        });
    }
    Ok(done)
}

/// E2B's address and this team's key, from `E2B_API_URL` and `E2B_API_KEY`.
fn settings_from_env() -> anyhow::Result<E2bSettings> {
    let api_key = std::env::var("E2B_API_KEY")
        .ok()
        .filter(|key| !key.trim().is_empty())
        .ok_or_else(|| {
            anyhow::anyhow!(
                "E2B_API_KEY is not set, so nothing was done (apps/runner/README.md, \"E2B\")."
            )
        })?;
    let mut settings = E2bSettings::new(api_key);
    if let Some(url) = std::env::var("E2B_API_URL")
        .ok()
        .filter(|u| !u.trim().is_empty())
    {
        settings.api_url = url.trim_end_matches('/').to_string();
    }
    Ok(settings)
}

/// `otterflo-runner e2b-templates …`.
pub async fn main(args: &[String]) -> anyhow::Result<()> {
    let mut build_ids: Option<Vec<String>> = None;
    let mut repo = default_repo();
    let mut max_memory_mb = None;
    let mut prune_keep: Option<usize> = None;
    let mut dry_run = false;
    let mut force = false;
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            "--build" => {
                build_ids.get_or_insert_with(Vec::new);
            }
            "--prune" => {
                prune_keep.get_or_insert(PRUNE_KEEP);
            }
            "--keep" => {
                prune_keep = Some(
                    rest.next()
                        .and_then(|n| n.parse::<usize>().ok())
                        .filter(|n| (1..=50).contains(n))
                        .ok_or_else(|| {
                            anyhow::anyhow!("--keep takes a number from 1 to 50.\n\n{USAGE}")
                        })?,
                );
            }
            "--dry-run" => dry_run = true,
            "--force" => force = true,
            "--repo" => {
                repo = PathBuf::from(rest.next().ok_or_else(|| anyhow::anyhow!(USAGE))?);
            }
            "--max-memory-mb" => {
                max_memory_mb = Some(
                    rest.next()
                        .and_then(|n| n.parse::<u32>().ok())
                        .ok_or_else(|| anyhow::anyhow!(USAGE))?,
                );
            }
            "-h" | "--help" => {
                println!("{USAGE}");
                return Ok(());
            }
            id if !id.starts_with('-') && build_ids.is_some() => {
                build_ids.as_mut().unwrap().push(id.to_string());
            }
            _ => anyhow::bail!(USAGE),
        }
    }
    let definitions = definitions();
    if let Some(keep) = prune_keep {
        if build_ids.is_some() {
            anyhow::bail!("--prune and --build don't go together.\n\n{USAGE}");
        }
        let settings = settings_from_env()?;
        for pruned in prune(&settings, &definitions, keep, dry_run)
            .await
            .map_err(anyhow::Error::msg)?
        {
            println!(
                "{}: {} {}; kept {}",
                pruned.name,
                if dry_run { "would remove" } else { "removed" },
                if pruned.removed.is_empty() {
                    "no tag".to_string()
                } else {
                    pruned.removed.join(", ")
                },
                pruned.kept.join(", ")
            );
        }
        return Ok(());
    }
    let Some(ids) = build_ids else {
        for definition in &definitions {
            println!("{}", describe(definition));
        }
        println!("Build them with --build <agent>... (E2B_API_KEY set). Nothing is published.");
        return Ok(());
    };
    if ids.is_empty() {
        anyhow::bail!("Name the templates to build: opencode, claude-code or otterflo.\n\n{USAGE}");
    }
    let settings = settings_from_env()?;
    let chosen = ids
        .iter()
        .map(|id| {
            definitions
                .iter()
                .find(|d| d.harness == id.as_str() || d.name == id.as_str())
                .ok_or_else(|| {
                    anyhow::anyhow!("No template for {id}: opencode, claude-code or otterflo.")
                })
        })
        .collect::<anyhow::Result<Vec<&Definition>>>()?;
    let mut log = |line: &str| println!("{line}");
    build_missing(
        &settings,
        &chosen,
        &repo,
        max_memory_mb,
        force,
        Duration::from_secs(3),
        &mut log,
    )
    .await
    .map_err(anyhow::Error::msg)
}

/// Builds each of `definitions` whose tag E2B doesn't have yet (all of them with `force`), one
/// after another, saying what it does. A tag a release built already is never built twice, so
/// a deploy can ask for every agent's template each time.
pub async fn build_missing(
    settings: &E2bSettings,
    definitions: &[&Definition],
    repo: &Path,
    max_memory_mb: Option<u32>,
    force: bool,
    poll: Duration,
    log: &mut (dyn FnMut(&str) + Send),
) -> Result<(), String> {
    let provider = crate::e2b::E2bProvider::new(settings.clone()).map_err(|e| e.to_string())?;
    for definition in definitions {
        let reference = definition.reference();
        if !force
            && provider
                .has_template(&reference)
                .await
                .map_err(|e| e.message)?
        {
            log(&format!(
                "{reference}: already built (E2B has its tag); skipped. --force builds it again."
            ));
            continue;
        }
        if definition.third_party {
            log(&format!(
                "{reference}: installs third-party software under its own license, on E2B's builders, into a template private to this E2B team."
            ));
        }
        let built = build(settings, definition, repo, max_memory_mb, poll, log).await?;
        log(&format!(
            "{reference}: ready (template {}, build {})",
            built.template_id, built.build_id
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::e2b::testing::FakeE2b;
    use std::sync::Arc;

    #[test]
    fn gives_each_templates_environment_for_its_sandboxes() {
        let opencode = env_of(&format!("otterflo-opencode:{OPENCODE_TEMPLATE_TAG}"));
        for (name, value) in [
            ("OPENCODE_DISABLE_PROJECT_CONFIG", "1"),
            ("OPENCODE_CONFIG_DIR", "/etc/otterflo/opencode"),
            ("RUSTUP_HOME", "/opt/rustup"),
            ("COREPACK_NPM_REGISTRY", "https://registry.npmjs.org"),
            ("PYTHONDONTWRITEBYTECODE", "1"),
        ] {
            assert_eq!(
                opencode.get(name).map(String::as_str),
                Some(value),
                "{name}"
            );
        }
        assert!(opencode["PATH"].starts_with("/opt/otterflo-python/bin:"));
        let claude = env_of(&format!("otterflo-claude-code:{CLAUDE_CODE_TEMPLATE_TAG}"));
        assert_eq!(claude["DISABLE_AUTOUPDATER"], "1");
        assert!(!claude.contains_key("OPENCODE_CONFIG_DIR"));
        assert!(env_of("otterflo-deps-0123456789abcdef01234567").is_empty());
    }

    #[test]
    fn mirrors_each_image_pinned_to_sandbox_versions() {
        let all = definitions();
        let names: Vec<String> = all.iter().map(Definition::reference).collect();
        assert_eq!(
            names,
            vec![
                format!("otterflo-opencode:{OPENCODE_TEMPLATE_TAG}"),
                format!("otterflo-claude-code:{CLAUDE_CODE_TEMPLATE_TAG}"),
                format!("otterflo-agent:{OTTERFLO_AGENT_VERSION}"),
            ]
        );
        let text = |d: &Definition| describe(d);
        assert!(text(&all[0]).contains(&format!("@opencode/cli@{OPENCODE_VERSION}")));
        // Claude Code isn't in its template: sandboxes install it as they start (agent_install.rs).
        assert!(!text(&all[1]).contains("claude-agent-acp"));
        assert!(!text(&all[1]).contains("@anthropic-ai"));
        assert!(text(&all[1]).contains("RUN (root) mkdir -p /etc/claude-code"));
        assert!(
            text(&all[2]).contains(&format!("OTTERFLO_AGENT_VERSION={OTTERFLO_AGENT_VERSION}"))
        );
        for definition in &all {
            assert_eq!(definition.from_image, NODE_IMAGE);
            // Every template ends as the agent user, in its working directory.
            let n = definition.steps.len();
            assert_eq!(definition.steps[n - 2], Step::User("agent"));
            assert!(matches!(definition.steps[n - 1], Step::Workdir(_)));
            assert!(text(definition).contains("/etc/otterflo/run"));
        }
        assert_eq!(all[0].steps[n_last(&all[0])], Step::Workdir("/workspace"));
        // The built-in agent works in the workspace too, on the coding agents' base, offline.
        assert_eq!(all[2].steps[n_last(&all[2])], Step::Workdir("/workspace"));
        assert_eq!(all[2].steps[..coding_base().len()], coding_base()[..]);
        assert!(text(&all[2]).contains("fd-find") && text(&all[2]).contains("PI_OFFLINE=1"));
        let agent_dockerfile =
            std::fs::read_to_string(default_repo().join("sandbox/agent.Dockerfile")).unwrap();
        assert!(
            agent_dockerfile.contains("FROM ${SANDBOX_BASE} AS otterflo-agent")
                && agent_dockerfile.contains("fd-find")
        );
        // Pi's folder is root's in both, made before the agent's user takes over: a command can't
        // plant the fd or rg Pi's tools run, or put a folder first on bash's PATH.
        let built_in = env_of(&format!("otterflo-agent:{OTTERFLO_AGENT_VERSION}"));
        assert_eq!(built_in["PI_CODING_AGENT_DIR"], PI_AGENT_DIR);
        assert!(agent_dockerfile.contains(&format!("PI_CODING_AGENT_DIR={PI_AGENT_DIR}")));
        assert!(agent_dockerfile.contains(&format!("mkdir -m 0755 -p {PI_AGENT_DIR}")));
        let made = all[2]
            .steps
            .iter()
            .position(|step| matches!(step, Step::Run { command, .. } if command.contains(&format!("mkdir -m 0755 -p {PI_AGENT_DIR}"))))
            .expect("the template makes Pi's folder");
        assert!(made < n_last(&all[2]) - 1, "as root, before USER agent");
        // No template installs third-party software under its own license.
        assert!(all.iter().all(|definition| !definition.third_party));
        // The Dockerfiles pin the same base image.
        for dockerfile in ["Dockerfile", "agent.Dockerfile"] {
            let path = default_repo().join("sandbox").join(dockerfile);
            let text = std::fs::read_to_string(&path).unwrap();
            assert!(
                text.contains(&format!("ARG NODE_IMAGE={NODE_IMAGE}")),
                "{dockerfile}"
            );
        }
    }

    /// The `RUN` commands and `ENV` pairs of a Dockerfile's stage, continuation lines joined and
    /// whitespace collapsed.
    fn dockerfile_stage(text: &str, stage: &str) -> (Vec<String>, Vec<String>) {
        let mut joined = Vec::new();
        let mut current = String::new();
        for line in text.lines() {
            let line = line.trim();
            if current.is_empty() && (line.is_empty() || line.starts_with('#')) {
                continue;
            }
            match line.strip_suffix('\\') {
                Some(head) => {
                    current.push_str(head);
                    current.push(' ');
                }
                None => {
                    current.push_str(line);
                    joined.push(current.split_whitespace().collect::<Vec<_>>().join(" "));
                    current.clear();
                }
            }
        }
        let (mut runs, mut envs, mut inside) = (Vec::new(), Vec::new(), false);
        for line in joined {
            if let Some(from) = line.strip_prefix("FROM ") {
                inside = from.ends_with(&format!(" AS {stage}"));
            } else if inside && let Some(command) = line.strip_prefix("RUN ") {
                runs.push(command.to_string());
            } else if inside && let Some(pairs) = line.strip_prefix("ENV ") {
                envs.extend(pairs.split_whitespace().map(str::to_string));
            }
        }
        (runs, envs)
    }

    fn collapsed(text: &str) -> String {
        text.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    /// The sources of each plain `COPY` (not `COPY --from`) in a Dockerfile's stage.
    fn dockerfile_copies(text: &str, stage: &str) -> Vec<String> {
        let mut inside = false;
        let mut sources = Vec::new();
        for line in text.lines().map(str::trim) {
            if let Some(from) = line.strip_prefix("FROM ") {
                inside = from.ends_with(&format!(" AS {stage}"));
            } else if inside && let Some(args) = line.strip_prefix("COPY ") {
                if args.starts_with("--") {
                    continue;
                }
                let parts: Vec<&str> = args.split_whitespace().collect();
                sources.extend(
                    parts[..parts.len() - 1]
                        .iter()
                        .map(|source| source.trim_end_matches('/').to_string()),
                );
            }
        }
        sources
    }

    #[test]
    fn the_built_in_agents_template_copies_what_its_dockerfiles_build_stage_copies() {
        // E2B has no stages, so the template repeats the build stage's COPY steps by hand. A
        // package the Dockerfile copies and the template doesn't fails only in the deploy's
        // template build (0.23.3: @otterflo/policy), so pin them here.
        let dockerfile =
            std::fs::read_to_string(default_repo().join("sandbox/agent.Dockerfile")).unwrap();
        let wanted = dockerfile_copies(&dockerfile, "build");
        assert!(
            wanted.iter().any(|source| source == "packages/policy"),
            "{wanted:?}"
        );
        let built_in = definitions()
            .into_iter()
            .find(|definition| definition.harness == BUILT_IN_HARNESS)
            .expect("the built-in agent's template");
        let copied: Vec<&str> = built_in
            .steps
            .iter()
            .filter_map(|step| match step {
                Step::Copy { source, .. } => Some(*source),
                _ => None,
            })
            .collect();
        for source in &wanted {
            assert!(
                copied.contains(&source.as_str()),
                "agent.Dockerfile's build stage copies {source}, and the E2B template doesn't"
            );
        }
    }

    #[test]
    fn the_coding_base_mirrors_the_dockerfiles_base_stage() {
        let text = std::fs::read_to_string(default_repo().join("sandbox/Dockerfile")).unwrap();
        let (runs, envs) = dockerfile_stage(&text, "base");
        let base = coding_base();
        // The last step renames the user and makes the runner's folders, which on Docker are
        // volumes: it differs on purpose.
        for step in &base[..base.len() - 1] {
            match step {
                Step::Run { command, .. } => assert!(
                    runs.contains(&collapsed(command)),
                    "not in sandbox/Dockerfile's base stage: {command}"
                ),
                Step::Env(pairs) => {
                    for (key, value) in pairs.iter().filter(|(key, _)| *key != "PATH") {
                        assert!(
                            envs.contains(&format!("{key}={value}")),
                            "ENV {key}={value}"
                        );
                    }
                }
                Step::Copy { source, .. } => {
                    let name = source.trim_start_matches("sandbox/");
                    assert!(text.contains(&format!("COPY {name} ")), "COPY {name}");
                }
                _ => {}
            }
        }
        assert!(text.contains(&format!("corepack@{COREPACK_VERSION}")));
        // The toolchain is this repository's, so a repo pinning it needs no download.
        let pinned = std::fs::read_to_string(default_repo().join("rust-toolchain.toml")).unwrap();
        assert!(
            pinned.contains(&format!("channel = \"{RUST_TOOLCHAIN}\"")),
            "rust-toolchain.toml pins {RUST_TOOLCHAIN}"
        );
        for component in ["rustfmt", "clippy"] {
            assert!(pinned.contains(component) && text.contains("--component rustfmt,clippy"));
        }
    }

    #[test]
    fn every_template_gets_fuse_and_never_the_docker_images() {
        let repo = default_repo();
        // The built-in agent's too: it works in the workspace view as coding agents do.
        for definition in definitions() {
            let text = describe(&definition);
            for needed in [
                "fuse3",
                "user_allow_other",
                "test -u",
                "useradd --system --no-create-home --shell /usr/sbin/nologin otterflo-view",
                "install -m 0755 /opt/otterflo-fuse-build/target/release/otterflo-fuse /usr/local/bin/otterflo-fuse",
                "rm -rf /opt/otterflo-fuse-build",
            ] {
                assert!(
                    text.contains(needed),
                    "{}: {needed}",
                    definition.reference()
                );
            }
            if definition.harness != BUILT_IN_HARNESS {
                assert_eq!(definition.ignore, vec!["target", "node_modules"]);
            }
            for krate in FUSE_CRATES {
                assert!(
                    text.contains(&format!("COPY {krate} {FUSE_BUILD_DIR}/{krate}")),
                    "{krate}"
                );
                assert!(repo.join(krate).join("Cargo.toml").exists(), "{krate}");
            }
            // FUSE comes before the agent: the agent's own steps are last.
            let fuse = definition
                .steps
                .iter()
                .position(
                    |step| matches!(step, Step::Run { command, .. } if command.contains("fuse3")),
                )
                .unwrap();
            assert_eq!(fuse, coding_base().len());
        }
        // The members line the build rewrites is there to rewrite.
        let manifest = std::fs::read_to_string(repo.join("Cargo.toml")).unwrap();
        assert!(manifest.lines().any(|line| line.starts_with("members = ")));
        for step in &definitions()[0].steps {
            if let Step::Copy { source, .. } = step {
                assert!(repo.join(source).exists(), "{source}");
            }
        }
        // Docker sandboxes keep no devices and no capabilities: their images have no FUSE.
        let dockerfile = std::fs::read_to_string(repo.join("sandbox/Dockerfile")).unwrap();
        for word in ["fuse3", "fusermount", "otterflo-fuse", "user_allow_other"] {
            assert!(!dockerfile.contains(word), "sandbox/Dockerfile: {word}");
        }
    }

    #[test]
    fn fingerprints_a_template_by_its_steps() {
        let all = definitions();
        let opencode = fingerprint(&all[0].reference()).unwrap();
        assert_eq!(opencode.len(), 12);
        assert!(opencode.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(fingerprint(&all[0].reference()), Some(opencode.clone()));
        assert_ne!(fingerprint(&all[1].reference()), Some(opencode.clone()));
        assert_eq!(fingerprint("otterflo-opencode:0.0.0"), None);
        assert_eq!(fingerprint("otterflo-deps-0123456789abcdef01234567"), None);
    }

    #[test]
    fn never_removes_the_folder_its_steps_run_in() {
        for definition in definitions() {
            let mut workdir = "/";
            for step in &definition.steps {
                match step {
                    Step::Workdir(path) => workdir = path,
                    Step::Run { command, .. } if workdir != "/" => assert!(
                        !command.contains(&format!("rm -rf {workdir}")),
                        "{}: {command}",
                        definition.reference()
                    ),
                    _ => {}
                }
            }
        }
    }

    fn n_last(definition: &Definition) -> usize {
        definition.steps.len() - 1
    }

    #[test]
    fn the_runner_starts_each_agent_from_its_template() {
        let templates = crate::e2b::default_templates();
        assert_eq!(
            templates.get("opencode").map(String::as_str),
            Some(format!("otterflo-opencode:{OPENCODE_TEMPLATE_TAG}").as_str())
        );
        assert_eq!(
            templates.get(BUILT_IN_HARNESS).map(String::as_str),
            Some(format!("otterflo-agent:{OTTERFLO_AGENT_VERSION}").as_str())
        );
        for id in crate::coding::SANDBOXED {
            assert!(templates.contains_key(id), "{id}");
        }
    }

    fn scratch() -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("otterflo-e2b-templates-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("app/src")).unwrap();
        std::fs::create_dir_all(dir.join("app/node_modules/left-pad")).unwrap();
        std::fs::create_dir_all(dir.join("app/test")).unwrap();
        std::fs::write(dir.join("app/package.json"), "{}").unwrap();
        std::fs::write(dir.join("app/src/main.ts"), "export {};\n").unwrap();
        std::fs::write(dir.join("app/node_modules/left-pad/index.js"), "x").unwrap();
        std::fs::write(dir.join("app/test/a.spec.ts"), "x").unwrap();
        std::fs::write(
            dir.join("package.json"),
            "{\"packageManager\":\"pnpm@12.22.0\"}",
        )
        .unwrap();
        dir
    }

    /// The data in a gzip stream of stored blocks, checked against its trailer.
    fn gunzip_stored(stream: &[u8]) -> Vec<u8> {
        assert_eq!(&stream[..4], &[0x1f, 0x8b, 8, 0]);
        let mut at = 10;
        let mut data = Vec::new();
        loop {
            let last = stream[at] & 1 == 1;
            assert_eq!(stream[at] & 0b110, 0, "a stored block");
            let length = u16::from_le_bytes([stream[at + 1], stream[at + 2]]);
            let check = u16::from_le_bytes([stream[at + 3], stream[at + 4]]);
            assert_eq!(length, !check);
            data.extend_from_slice(&stream[at + 5..at + 5 + length as usize]);
            at += 5 + length as usize;
            if last {
                break;
            }
        }
        let crc = u32::from_le_bytes(stream[at..at + 4].try_into().unwrap());
        let size = u32::from_le_bytes(stream[at + 4..at + 8].try_into().unwrap());
        assert_eq!(
            (crc, size as usize, at + 8),
            (crc32(&data), data.len(), stream.len())
        );
        data
    }

    #[test]
    fn gzips_in_stored_blocks_that_any_gzip_reader_takes() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
        assert_eq!(crc32(b""), 0);
        for size in [0usize, 1, 65_535, 65_536, 200_000] {
            let data: Vec<u8> = (0..size).map(|i| (i * 31 % 251) as u8).collect();
            assert_eq!(gunzip_stored(&gzip(&data)), data, "{size} bytes");
        }
        // The system's gzip, where there is one, reads it as E2B's builder's `tar -xz` does.
        let data = b"hello from a COPY step\n".repeat(5000);
        let child = std::process::Command::new("gzip")
            .arg("-dc")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .spawn();
        if let Ok(mut child) = child {
            use std::io::Write;
            child.stdin.take().unwrap().write_all(&gzip(&data)).unwrap();
            let out = child.wait_with_output().unwrap();
            assert!(out.status.success());
            assert_eq!(out.stdout, data);
        }
    }

    #[test]
    fn packs_copy_steps_without_ignored_files_and_hashes_them_stably() {
        let dir = scratch();
        let ignore = ["node_modules", "app/test"];
        let (packed, hash) = copy_archive(&dir, "app", "/opt/app", &ignore).unwrap();
        // As E2B's builder unpacks it: `tar -xzvf <archive> -C <folder>`, where there is a tar.
        let unpack = dir.join("unpack");
        std::fs::create_dir_all(&unpack).unwrap();
        std::fs::write(dir.join("packed.tar.gz"), &packed).unwrap();
        if let Ok(status) = std::process::Command::new("tar")
            .arg("-xzf")
            .arg(dir.join("packed.tar.gz"))
            .arg("-C")
            .arg(&unpack)
            .status()
        {
            assert!(status.success());
            assert_eq!(
                std::fs::read_to_string(unpack.join("app/src/main.ts")).unwrap(),
                "export {};\n"
            );
            assert!(!unpack.join("app/node_modules").exists());
        }
        let archive = gunzip_stored(&packed);
        let mut names: Vec<String> = tar::Archive::new(archive.as_slice())
            .entries()
            .unwrap()
            .map(|e| {
                e.unwrap()
                    .path()
                    .unwrap()
                    .display()
                    .to_string()
                    .trim_end_matches('/')
                    .to_string()
            })
            .collect();
        names.sort();
        assert_eq!(
            names,
            vec!["app", "app/package.json", "app/src", "app/src/main.ts"]
        );
        assert_eq!(hash.len(), 64);
        let (_, again) = copy_archive(&dir, "app", "/opt/app", &ignore).unwrap();
        assert_eq!(hash, again);
        let (_, elsewhere) = copy_archive(&dir, "app", "/opt/other", &ignore).unwrap();
        assert_ne!(hash, elsewhere);
        std::fs::write(dir.join("app/src/main.ts"), "export const changed = 1;\n").unwrap();
        let (_, changed) = copy_archive(&dir, "app", "/opt/app", &ignore).unwrap();
        assert_ne!(hash, changed);
        let (one, _) = copy_archive(&dir, "package.json", "/opt/package.json", &ignore).unwrap();
        let one = gunzip_stored(&one);
        assert_eq!(
            tar::Archive::new(one.as_slice()).entries().unwrap().count(),
            1
        );
        assert!(copy_archive(&dir, "missing", "/opt/missing", &ignore).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn builds_a_template_uploading_its_files_once_and_waits_for_it() {
        let e2b = FakeE2b::start().await;
        let dir = scratch();
        let definition = Definition {
            harness: "test",
            name: "otterflo-test",
            version: "1.0.0",
            mirrors: "a test",
            from_image: NODE_IMAGE,
            steps: vec![
                run("apt-get update"),
                Step::Copy {
                    source: "app",
                    dest: "/opt/app".into(),
                },
                Step::Env(vec![("A", "1".into())]),
                Step::User("agent"),
                Step::Workdir("/opt/app"),
            ],
            cpu_count: 2,
            memory_mb: 2048,
            ignore: vec!["node_modules"],
            third_party: false,
        };
        let mut lines = Vec::new();
        let built = build(
            &e2b.settings(),
            &definition,
            &dir,
            Some(8192),
            Duration::from_millis(10),
            &mut |line: &str| lines.push(line.to_string()),
        )
        .await
        .unwrap();
        assert_eq!(built.template_id, "tpl-otterflo-test");
        let request = e2b.with(|s| s.template_requests[0].clone());
        assert_eq!(
            request,
            json!({ "name": "otterflo-test:1.0.0", "cpuCount": 2, "memoryMB": 2048, "maxMemoryMB": 8192 })
        );
        let (id, body) = e2b.with(|s| s.builds[0].clone());
        assert_eq!(id, "tpl-otterflo-test");
        assert_eq!(body["fromImage"], NODE_IMAGE);
        let steps = body["steps"].as_array().unwrap();
        assert_eq!(
            steps[0],
            json!({ "type": "RUN", "args": ["apt-get update", "root"], "force": false })
        );
        assert_eq!(steps[1]["type"], "COPY");
        assert_eq!(steps[1]["args"], json!(["app", "/opt/app", "root", ""]));
        let hash = steps[1]["filesHash"].as_str().unwrap().to_string();
        assert!(e2b.with(|s| s.uploads.contains_key(&hash)));
        assert_eq!(
            steps[2],
            json!({ "type": "ENV", "args": ["A", "1"], "force": false })
        );
        assert_eq!(
            steps[3],
            json!({ "type": "USER", "args": ["agent"], "force": false })
        );
        assert!(lines.iter().any(|l| l.contains("uploaded")));
        assert!(lines.iter().any(|l| l.contains("Build finished")));
        // The same files again: already there, not sent twice.
        build(
            &e2b.settings(),
            &definition,
            &dir,
            None,
            Duration::from_millis(10),
            &mut |_| {},
        )
        .await
        .unwrap();
        assert_eq!(e2b.with(|s| s.uploads.len()), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn prunes_all_but_the_newest_tags_and_never_the_one_it_starts_from() {
        let tags = |list: &[(&str, &str)]| -> Vec<(String, String)> {
            list.iter()
                .map(|(t, at)| (t.to_string(), at.to_string()))
                .collect()
        };
        let listed = tags(&[
            ("2.1.0", "2026-10-01T10:00:00Z"),
            ("2.3.2", "2026-11-20T10:00:00Z"),
            ("default", "2026-11-20T10:00:00Z"),
            ("2.2.0", "2026-11-01T10:00:00Z"),
            ("2.3.1", "2026-11-10T10:00:00Z"),
        ]);
        // Keep 2: the current one and the newest other; E2B's `default` always stays.
        assert_eq!(tags_to_remove(&listed, "2.3.2", 2), ["2.2.0", "2.1.0"]);
        assert_eq!(
            tags_to_remove(&listed, "2.3.2", 1),
            ["2.3.1", "2.2.0", "2.1.0"]
        );
        // A runner still on an older release keeps its own tag, whatever its age.
        assert_eq!(tags_to_remove(&listed, "2.1.0", 2), ["2.3.1", "2.2.0"]);
        assert!(tags_to_remove(&listed, "2.3.2", 10).is_empty());
        // Not built yet: the newest 2 others stay.
        assert_eq!(tags_to_remove(&listed, "2.4.0", 2), ["2.2.0", "2.1.0"]);
    }

    #[tokio::test]
    async fn prune_lists_each_templates_tags_and_removes_the_old_ones() {
        use axum::routing::get;
        let removed: Arc<std::sync::Mutex<Vec<Value>>> = Arc::default();
        let app = axum::Router::new()
            .route(
                "/templates/aliases/{alias}",
                get(|axum::extract::Path(alias): axum::extract::Path<String>| async move {
                    if alias == "otterflo-opencode" {
                        (axum::http::StatusCode::OK, json!({ "templateID": "tpl-opencode" }).to_string())
                    } else {
                        (axum::http::StatusCode::NOT_FOUND, json!({ "code": 404, "message": "not found" }).to_string())
                    }
                }),
            )
            .route(
                "/templates/{id}/tags",
                get(|| async {
                    json!([
                        { "tag": "1.0.0", "buildID": "b1", "createdAt": "2026-10-01T10:00:00Z" },
                        { "tag": "1.1.0", "buildID": "b2", "createdAt": "2026-11-01T10:00:00Z" },
                        { "tag": OPENCODE_TEMPLATE_TAG, "buildID": "b3", "createdAt": "2026-11-20T10:00:00Z" },
                    ])
                    .to_string()
                }),
            )
            .route(
                "/templates/tags",
                axum::routing::delete({
                    let removed = removed.clone();
                    move |body: String| {
                        let removed = removed.clone();
                        async move {
                            removed.lock().unwrap().push(serde_json::from_str(&body).unwrap());
                            axum::http::StatusCode::NO_CONTENT
                        }
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let mut settings = E2bSettings::new("e2b_test");
        settings.api_url = url;
        let all = definitions();
        // A dry run removes nothing.
        let dry = prune(&settings, &all, 2, true).await.unwrap();
        assert!(removed.lock().unwrap().is_empty());
        assert_eq!(dry.len(), 1, "templates E2B doesn't have are skipped");
        assert_eq!(dry[0].removed, ["1.0.0"]);
        let done = prune(&settings, &all, 2, false).await.unwrap();
        assert_eq!(done[0].name, "otterflo-opencode");
        assert_eq!(done[0].kept.len(), 2);
        assert_eq!(
            *removed.lock().unwrap(),
            [json!({ "name": "otterflo-opencode", "tags": ["1.0.0"] })]
        );
    }

    /// A release's deploy asks for every template; one whose tag E2B has already isn't built again.
    #[tokio::test]
    async fn builds_only_the_templates_whose_tag_e2b_lacks() {
        let e2b = FakeE2b::start().await;
        let dir = scratch();
        let definition = |name: &'static str| Definition {
            harness: "test",
            name,
            version: "1.0.0",
            mirrors: "a test",
            from_image: NODE_IMAGE,
            steps: vec![run("true")],
            cpu_count: 2,
            memory_mb: 2048,
            ignore: vec![],
            third_party: false,
        };
        let (built, missing) = (definition("otterflo-built"), definition("otterflo-missing"));
        // E2B has the first's tag, and only an older tag of the second.
        e2b.template("otterflo-built:1.0.0");
        e2b.template("otterflo-missing:0.9.0");
        let mut lines = Vec::new();
        build_missing(
            &e2b.settings(),
            &[&built, &missing],
            &dir,
            None,
            false,
            Duration::from_millis(10),
            &mut |line: &str| lines.push(line.to_string()),
        )
        .await
        .unwrap();
        let names: Vec<Value> = e2b.with(|s| {
            s.template_requests
                .iter()
                .map(|r| r["name"].clone())
                .collect()
        });
        assert_eq!(names, [json!("otterflo-missing:1.0.0")]);
        assert!(
            lines
                .iter()
                .any(|l| l == "otterflo-built:1.0.0: already built (E2B has its tag); skipped. --force builds it again."),
            "{lines:?}"
        );
        // --force builds it all the same.
        build_missing(
            &e2b.settings(),
            &[&built],
            &dir,
            None,
            true,
            Duration::from_millis(10),
            &mut |_| {},
        )
        .await
        .unwrap();
        assert_eq!(e2b.with(|s| s.template_requests.len()), 2);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_built_in_agents_template_builds_with_the_bases_pnpm() {
        // E2B has no stages: the coding base's Corepack shim is the template's only pnpm. Installing
        // pnpm from npm over it fails (EEXIST), and uninstalling it would take the shim away from
        // every agent in the sandbox.
        let built_in = definitions()
            .into_iter()
            .find(|d| d.harness == BUILT_IN_HARNESS)
            .unwrap();
        let runs: Vec<&str> = built_in
            .steps
            .iter()
            .filter_map(|step| match step {
                Step::Run { command, .. } => Some(command.as_str()),
                _ => None,
            })
            .collect();
        let shim = runs
            .iter()
            .position(|command| command.contains("corepack enable pnpm"))
            .expect("the base enables Corepack's pnpm");
        let mut built = 0;
        for (at, command) in runs.iter().enumerate() {
            assert!(!command.contains("npm uninstall"), "{command}");
            for part in command.split("&&").map(str::trim) {
                assert!(
                    !(part.starts_with("npm install") && part.contains("pnpm")),
                    "pnpm from npm: {command}"
                );
                // The command a part runs: its first word after any `NAME=value`.
                let runs_pnpm =
                    part.split_whitespace().find(|word| !word.contains('=')) == Some("pnpm");
                if runs_pnpm {
                    // Never a prompt before Corepack fetches the version package.json names.
                    assert!(part.starts_with(BUILD_PNPM), "{part}");
                    assert!(at > shim, "pnpm before the shim: {part}");
                    built += 1;
                }
            }
        }
        // The design kinds' CLIs add an install and a build each (design_clis).
        let design = if DESIGN_CLIS.is_empty() {
            0
        } else {
            1 + DESIGN_CLIS.len()
        };
        assert_eq!(
            built,
            3 + design,
            "install, build and deploy, and the design CLIs'"
        );
    }

    #[test]
    fn the_built_in_agents_copies_are_in_the_repository() {
        let repo = default_repo();
        let built_in = definitions()
            .into_iter()
            .find(|d| d.harness == BUILT_IN_HARNESS)
            .unwrap();
        for step in &built_in.steps {
            if let Step::Copy { source, .. } = step {
                assert!(repo.join(source).exists(), "{source}");
            }
        }
    }

    /// The design CLIs a template installs, by their wrapper's name (a script that runs a `cli.js`).
    fn wrapped(steps: &[Step]) -> Vec<String> {
        steps
            .iter()
            .filter_map(|step| match step {
                Step::Run { command, .. } if command.contains("/cli.js") => {
                    command.split("> /usr/local/bin/").nth(1).map(|rest| {
                        rest.split_whitespace()
                            .next()
                            .unwrap_or_default()
                            .to_string()
                    })
                }
                _ => None,
            })
            .collect()
    }

    #[test]
    fn builds_the_design_clis_in_a_folder_of_their_own_with_the_bases_pnpm() {
        assert!(design_clis(&[]).is_empty());
        let clis = [
            DesignCli {
                package: "packages/cad",
                filter: "@otterflo/cad",
                bin: "otterflo-cad",
            },
            DesignCli {
                package: "packages/pcb",
                filter: "@otterflo/pcb",
                bin: "otterflo-pcb",
            },
        ];
        let steps = design_clis(&clis);
        let copies: Vec<&str> = steps
            .iter()
            .filter_map(|step| match step {
                Step::Copy { source, dest } => {
                    assert_eq!(dest, &format!("{DESIGN_BUILD_DIR}/{source}"));
                    Some(*source)
                }
                _ => None,
            })
            .collect();
        assert_eq!(
            copies,
            [
                "package.json",
                "pnpm-lock.yaml",
                "pnpm-workspace.yaml",
                "packages/typescript-config",
                "packages/cad",
                "packages/pcb"
            ]
        );
        let runs: Vec<&str> = steps
            .iter()
            .filter_map(|step| match step {
                Step::Run { command, user } => {
                    assert_eq!(*user, Some("root"));
                    Some(command.as_str())
                }
                _ => None,
            })
            .collect();
        assert_eq!(
            runs[0],
            format!(
                "{BUILD_PNPM} install --frozen-lockfile --filter @otterflo/cad... --filter @otterflo/pcb..."
            )
        );
        assert!(runs[1].starts_with(&format!("{BUILD_PNPM} --filter @otterflo/cad build && test -f {DESIGN_BUILD_DIR}/packages/cad/dist/cli.js")));
        assert!(
            runs[1]
                .contains("cp -R /opt/otterflo-design-build/packages/cad/dist /opt/otterflo-cad")
        );
        assert!(runs[1].contains("exec node /opt/otterflo-cad/cli.js"));
        assert_eq!(wrapped(&steps), ["otterflo-cad", "otterflo-pcb"]);
        // The build tree goes, from outside it.
        assert_eq!(steps[steps.len() - 2], Step::Workdir("/"));
        assert!(
            runs.last()
                .unwrap()
                .starts_with(&format!("rm -rf {DESIGN_BUILD_DIR} "))
        );
    }

    #[test]
    fn every_template_and_the_built_in_agents_dockerfile_get_the_same_design_clis() {
        let dockerfile =
            std::fs::read_to_string(default_repo().join("sandbox/agent.Dockerfile")).unwrap();
        let build = dockerfile_copies(&dockerfile, "build");
        let ignore =
            std::fs::read_to_string(default_repo().join("sandbox/agent.Dockerfile.dockerignore"))
                .unwrap();
        for cli in DESIGN_CLIS {
            assert!(
                build.iter().any(|source| source == cli.package),
                "agent.Dockerfile's build stage copies {}",
                cli.package
            );
            assert!(
                ignore
                    .lines()
                    .any(|line| line.trim() == format!("!{}", cli.package)),
                "agent.Dockerfile.dockerignore lets {} in",
                cli.package
            );
            let wrapper = format!("> /usr/local/bin/{}", cli.bin);
            assert!(
                dockerfile
                    .lines()
                    .any(|line| !line.trim_start().starts_with('#') && line.contains(&wrapper)),
                "agent.Dockerfile puts {} on PATH",
                cli.bin
            );
        }
        let wanted: Vec<String> = DESIGN_CLIS.iter().map(|cli| cli.bin.to_string()).collect();
        for definition in definitions() {
            assert_eq!(wrapped(&definition.steps), wanted, "{}", definition.name);
        }
    }
}
