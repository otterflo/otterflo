//! A local server (`otterflo-mcp … --local <serverId>`): one of the person's own MCP servers on
//! this computer, which the app keeps (its command, arguments and environment; secret values in
//! the keychain) and adds to the pointer files beside Otterflo's own entry. The pointer file names
//! only this helper and the server's id, so no secret is ever written there: the helper asks the
//! app how to start the server on the same socket the tokens come from, and the app answers only
//! while the server is on and the workspace allows local servers. Then the helper becomes the
//! server (`exec` on macOS and Linux; on Windows it starts it with the same stdio and waits).

use crate::bridge::{self, Options};
use crate::{Launch, TokenRequest, VERSION};

/// Asks the app how to start the server `--local` names.
pub async fn resolve(options: &Options) -> Result<Launch, String> {
    let Some(server) = options.args.local.clone() else { return Err("--local is missing".into()) };
    let request = TokenRequest {
        v: VERSION,
        user_id: options.args.user.clone(),
        workspace_id: options.args.workspace.clone(),
        agent: options.args.agent.clone(),
        cwd: options.cwd.clone(),
        refresh: false,
        local: Some(server),
    };
    bridge::ask(options, &request).await?.into_launch()
}

/// The server's command: its program and arguments, with the app's environment added to the
/// agent's own (the app's wins: it holds the person's values and the login shell's `PATH`).
pub fn command(launch: &Launch) -> std::process::Command {
    let mut command = std::process::Command::new(&launch.command);
    command.args(&launch.args).envs(&launch.env);
    command
}

/// Becomes the server: never returns unless it couldn't start, with why.
#[cfg(unix)]
pub fn run(launch: &Launch) -> String {
    use std::os::unix::process::CommandExt;
    let error = command(launch).exec();
    format!("{} couldn't start: {error}", launch.command)
}

/// Starts the server with this helper's stdio and exits with its code.
#[cfg(windows)]
pub fn run(launch: &Launch) -> String {
    match command(launch).status() {
        Ok(status) => std::process::exit(status.code().unwrap_or(1)),
        Err(error) => format!("{} couldn't start: {error}", launch.command),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn adds_the_apps_environment_to_the_agents() {
        let launch = Launch { command: "/bin/echo".into(), args: vec!["hi".into()], env: BTreeMap::from([("ACME_TOKEN".to_string(), "t".to_string())]) };
        let command = command(&launch);
        assert_eq!(command.get_program(), "/bin/echo");
        assert_eq!(command.get_args().collect::<Vec<_>>(), ["hi"]);
        assert_eq!(command.get_envs().collect::<Vec<_>>(), [(std::ffi::OsStr::new("ACME_TOKEN"), Some(std::ffi::OsStr::new("t")))]);
    }
}
