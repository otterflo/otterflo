//! Development settings files (docs/development.md, "Environment variables"): the repository's
//! root `.env`, then, while people still have one, the runner's old `apps/runner/.env`. Debug
//! builds and the opt-in E2B tests read them; a value already in the environment wins, and the
//! root file wins over the old one. The root file is skipped with `OTTERFLO_ROOT_ENV=off`, which
//! the dev stack's containers set: they get their settings by name (the E2B key among them), never
//! the whole root file, which holds the API's secrets too.

/// The root `.env`.
pub const ENV_FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../.env");

/// The old per-app file, read after the root one as a fallback. Remove once nobody keeps
/// apps/runner/.env (settings moved to the root .env on 2026-11-30).
pub const OLD_ENV_FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/.env");

/// Reads the files into the environment; the root one unless `OTTERFLO_ROOT_ENV=off`.
pub fn load() {
    if !off(std::env::var("OTTERFLO_ROOT_ENV").ok().as_deref()) {
        let _ = dotenvy::from_path(ENV_FILE);
    }
    let _ = dotenvy::from_path(OLD_ENV_FILE);
}

fn off(value: Option<&str>) -> bool {
    value.is_some_and(|v| v.trim().eq_ignore_ascii_case("off"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_root_file_comes_first_and_off_skips_it() {
        assert!(ENV_FILE.ends_with("/apps/runner/../../.env"));
        assert!(OLD_ENV_FILE.ends_with("/apps/runner/.env"));
        assert!(off(Some("off")) && off(Some(" OFF ")));
        assert!(!off(None) && !off(Some("")) && !off(Some("on")));
    }
}
