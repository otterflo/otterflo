// The agents' versions come from sandbox/versions.ts, the one place they are set: the Makefile
// builds the sandbox images from the same lines, so the runner looks for the images that were
// built. Read at build time, and the runner is rebuilt when the file changes.
use std::path::Path;

/// Each version's name in sandbox/versions.ts, and the variable the runner reads it from.
const SOURCES: [(&str, &str); 4] = [
    ("OPENCODE_VERSION", "OTTERFLO_OPENCODE_VERSION"),
    ("CLAUDE_CODE_VERSION", "OTTERFLO_CLAUDE_CODE_VERSION"),
    ("CODEX_VERSION", "OTTERFLO_CODEX_VERSION"),
    ("OTTERFLO_AGENT_VERSION", "OTTERFLO_BUILT_IN_VERSION"),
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
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sandbox/versions.ts");
    println!("cargo:rerun-if-changed={}", path.display());
    let text = std::fs::read_to_string(&path).unwrap_or_else(|error| {
        panic!(
            "Can't read the agent versions from {}: {error}",
            path.display()
        )
    });
    for (name, variable) in SOURCES {
        let value = version(&text, name)
            .unwrap_or_else(|| panic!("{} sets no {name} the runner can read.", path.display()));
        println!("cargo:rustc-env={variable}={value}");
    }
}
