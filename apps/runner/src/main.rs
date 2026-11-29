//! `otterflo-runner` carries out every agent run in server mode, and serves data sources beside
//! them. `otterflo-runner sources` serves data sources alone (`--until-stdin-closes`: until its
//! standard input closes, for a parent process). `otterflo-runner remote` is a remote runner: on
//! a customer's machine, dialing out to the API with a runner token (contracts/remote-runners.md).
//! `otterflo-runner e2b-templates` prints the agents' E2B templates, and builds them with
//! `--build`. README.md has the setup.

use otterflo_runner::config::Config;
use otterflo_runner::git_reads::GitReadWorker;
use otterflo_runner::remote::RemoteRunner;
use otterflo_runner::runner::Runner;
use otterflo_runner::sources::{SourceWorker, SourcesConfig, serve_alone};
use tracing_subscriber::EnvFilter;

fn main() -> anyhow::Result<()> {
    // Debug builds read the `.env` next to Cargo.toml; variables already set win.
    if cfg!(debug_assertions) {
        let _ = dotenvy::from_path(concat!(env!("CARGO_MANIFEST_DIR"), "/.env"));
    }
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,otterflo_runner=debug")),
        )
        .init();
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(code) = otterflo_runner::cli::dispatch(&args, &runtime) {
        std::process::exit(code);
    }
    if args.first().map(String::as_str) == Some("sources") {
        let config =
            SourcesConfig::from_vars(&std::env::vars().collect()).map_err(anyhow::Error::msg)?;
        let until_stdin_closes = args.iter().any(|arg| arg == "--until-stdin-closes");
        return runtime.block_on(serve_alone(config, until_stdin_closes));
    }
    if args.first().map(String::as_str) == Some("e2b-templates") {
        return runtime.block_on(otterflo_runner::e2b_templates::main(&args[1..]));
    }
    if args.first().map(String::as_str) == Some("remote") {
        let vars = otterflo_runner::cli::remote_vars(std::env::vars().collect())?;
        let config = Config::remote_from_vars(&vars).map_err(anyhow::Error::msg)?;
        return runtime.block_on(remote(config));
    }
    let config = Config::from_env().map_err(anyhow::Error::msg)?;
    let sources = SourcesConfig::from_runner(&config);
    let (redis_url, service_token, consumer) = (
        config.redis_url.clone(),
        config.service_token.clone(),
        config.consumer.clone(),
    );
    runtime.block_on(async move {
        let runner = Runner::connect(config).await?;
        runner.start().await?;
        let sources = SourceWorker::connect(sources).await?;
        sources.start().await?;
        // Mirror reads for the API (contracts/github.md, "Mirror reads"), from the git proxy's mirrors.
        let git_reads = match runner.git_mirrors() {
            Some(mirrors) => {
                let worker =
                    GitReadWorker::connect(&redis_url, &service_token, &consumer, mirrors).await?;
                worker.start().await?;
                Some(worker)
            }
            None => None,
        };
        shutdown_signal().await;
        tracing::info!("Stopping the runner");
        if let Some(worker) = &git_reads {
            worker.stop().await;
        }
        sources.stop().await;
        runner.stop().await;
        Ok(())
    })
}

/// A remote runner until SIGINT or SIGTERM, or until the API refuses its token.
async fn remote(config: Config) -> anyhow::Result<()> {
    let runner = tokio::select! {
        runner = RemoteRunner::connect(config) => runner?,
        _ = shutdown_signal() => return Ok(()),
    };
    runner.start().await?;
    let refused = tokio::select! {
        _ = shutdown_signal() => None,
        reason = runner.revoked() => Some(reason),
    };
    tracing::info!("Stopping the remote runner");
    runner.stop().await;
    match refused {
        Some(reason) => Err(anyhow::Error::msg(reason)),
        None => Ok(()),
    }
}

async fn shutdown_signal() {
    let interrupt = tokio::signal::ctrl_c();
    #[cfg(unix)]
    {
        let mut terminate =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                .expect("a SIGTERM handler");
        tokio::select! {
            _ = interrupt => {}
            _ = terminate.recv() => {}
        }
    }
    #[cfg(not(unix))]
    let _ = interrupt.await;
}
