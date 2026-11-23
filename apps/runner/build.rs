// The coding agents' versions come from packages/sandbox, the one place they are set: the
// Makefile builds the sandbox images from the same lines, so the runner looks for the images
// that were built. Read at build time, and the runner is rebuilt when one changes.
use std::path::Path;

const SOURCES: [(&str, &str, &str); 3] = [
    (
        "OPENCODE_VERSION",
        "opencode/version.ts",
        "OTTERFLO_OPENCODE_VERSION",
    ),
    (
        "CLAUDE_CODE_VERSION",
        "agents/acp-agents.ts",
        "OTTERFLO_CLAUDE_CODE_VERSION",
    ),
    (
        "CODEX_VERSION",
        "agents/acp-agents.ts",
        "OTTERFLO_CODEX_VERSION",
    ),
];

/// The value of `export const NAME = '1.2.3';` in a TypeScript file.
fn version(text: &str, name: &str) -> Option<String> {
    let prefix = format!("export const {name} = '");
    text.lines()
        .find_map(|line| {
            line.trim()
                .strip_prefix(&prefix)?
                .split_once('\'')
                .map(|(v, _)| v.to_string())
        })
        .filter(|v| {
            !v.is_empty()
                && v.chars()
                    .all(|c| c.is_ascii_alphanumeric() || ".-+".contains(c))
        })
}

fn main() {
    let sandbox = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/sandbox/src");
    for (name, file, variable) in SOURCES {
        let path = sandbox.join(file);
        println!("cargo:rerun-if-changed={}", path.display());
        let text = std::fs::read_to_string(&path).unwrap_or_else(|error| {
            panic!(
                "Can't read the agent versions from {}: {error}",
                path.display()
            )
        });
        let value = version(&text, name)
            .unwrap_or_else(|| panic!("{} sets no {name} the runner can read.", path.display()));
        println!("cargo:rustc-env={variable}={value}");
    }
}
