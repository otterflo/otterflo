//! `otterflo-fuse`: mounts a person's lazy view of a workspace (Linux), and talks to a mounted
//! view through its control socket. See the crate's README and `contracts/workspace-view.md`.

use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use otterflo_fuse::config::{Hole, ViewConfig, VirtualFile, VirtualSource};
use otterflo_fuse::credentials::{CallbackCredentials, TokenSource, WithStorageUrl};
use otterflo_sync::{ApiCredentials, Credentials};
use serde_json::{Value, json};

const USAGE: &str = "\
Mount a person's view of an Otterflo workspace: listed on demand, read by chunk, written to a
draft that saves back as versions.

Usage:
  otterflo-fuse mount [options] <mountpoint>
  otterflo-fuse status|changes|save-back|discard-all|roots|unmount --control <socket>
  otterflo-fuse discard --control <socket> <path>...
  otterflo-fuse hole --control <socket> <path> [<local folder>]
  otterflo-fuse unhole --control <socket> <path>

Mount options:
  --workspace <id>        The workspace (required)
  --cache <dir>           The chunk cache and the engine's state (required)
  --draft <dir>           Where changes go until save-back (required)
  --token-url <url>       Storage tokens: POST <url> answers { token, storageUrl? }
  --token-file <file>     Storage tokens: the file holds { token, storageUrl? } or the token
  --api-url <url>         Development only: mint tokens with OTTERFLO_API_KEY
  --storage-url <url>     The storage service, in place of the tokens' storageUrl
  --cache-mb <n>          The chunk cache's cap [default: 2000]
  --max-draft-mb <n>      The draft's cap [default: 1024]
  --uid <n>, --gid <n>    The owner every entry shows [default: this process's]
  --folder-ttl <s>        List a folder again after this long [default: 30]
  --access-ttl <s>        Check the person's access again after this long [default: 30]
  --hide <name>           Never show or save this name from storage (repeatable)
  --hole <path>[=<dir>]   A repo folder: <dir> passed through, or an empty mount point
  --virtual <name>=<file> A read-only file at the root (AGENTS.md=..., CLAUDE.md=...)
  --write-under <path>    Changes only at or under this view path (repeatable)
  --control <socket>      Serve the control socket here
  --allow-other           Let other users (the agent's) use the mount
  --threads <n>           Threads reading FUSE requests [default: 4]

On mount it prints one JSON line to stdout: { \"mounted\": <path>, \"ms\": <time taken> }.
It unmounts on SIGINT, SIGTERM or the control socket's unmount.";

fn main() -> ExitCode {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "otterflo_fuse=info,otterflo_sync=warn".into()),
        )
        .with_writer(std::io::stderr)
        .init();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(command) = args.first().cloned() else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("a Tokio runtime");
    let result = match command.as_str() {
        "mount" => parse_mount(&args[1..]).and_then(|options| mount(&runtime, options)),
        "-h" | "--help" | "help" => {
            println!("{USAGE}");
            Ok(())
        }
        _ => runtime.block_on(control(&command, &args[1..])),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("otterflo-fuse: {message}");
            ExitCode::FAILURE
        }
    }
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
struct MountOptions {
    mountpoint: PathBuf,
    workspace: String,
    cache: PathBuf,
    cache_mb: u64,
    tokens: Tokens,
    storage_url: Option<String>,
    config: ViewConfig,
    control: Option<PathBuf>,
    allow_other: bool,
    threads: usize,
}

enum Tokens {
    Callback(TokenSource),
    Api(String),
}

fn number<T: std::str::FromStr>(name: &str, value: String) -> Result<T, String> {
    value.parse().map_err(|_| format!("{name} is a number"))
}

fn parse_mount(args: &[String]) -> Result<MountOptions, String> {
    let mut args = args.iter().cloned();
    let (mut workspace, mut cache, mut draft, mut tokens, mut storage_url) =
        (None, None, None, None, None);
    let mut mountpoint = None;
    let mut cache_mb = 2000;
    let mut max_draft_mb = 1024;
    let mut config = ViewConfig::new("");
    let mut control = None;
    let mut allow_other = false;
    let mut threads = 4;
    while let Some(arg) = args.next() {
        let mut value = |name: &str| args.next().ok_or(format!("{name} needs a value"));
        match arg.as_str() {
            "--workspace" => workspace = Some(value("--workspace")?),
            "--cache" => cache = Some(PathBuf::from(value("--cache")?)),
            "--draft" => draft = Some(PathBuf::from(value("--draft")?)),
            "--token-url" => {
                tokens = Some(Tokens::Callback(TokenSource::Url(value("--token-url")?)))
            }
            "--token-file" => {
                tokens = Some(Tokens::Callback(TokenSource::File(PathBuf::from(value(
                    "--token-file",
                )?))))
            }
            "--api-url" => tokens = Some(Tokens::Api(value("--api-url")?)),
            "--storage-url" => storage_url = Some(value("--storage-url")?),
            "--cache-mb" => cache_mb = number("--cache-mb", value("--cache-mb")?)?,
            "--max-draft-mb" => max_draft_mb = number("--max-draft-mb", value("--max-draft-mb")?)?,
            "--uid" => config.uid = number("--uid", value("--uid")?)?,
            "--gid" => config.gid = number("--gid", value("--gid")?)?,
            "--folder-ttl" => {
                config.folder_ttl =
                    Duration::from_secs_f64(number("--folder-ttl", value("--folder-ttl")?)?)
            }
            "--access-ttl" => {
                config.access_ttl =
                    Duration::from_secs_f64(number("--access-ttl", value("--access-ttl")?)?)
            }
            "--hide" => config.hidden.push(value("--hide")?),
            "--hole" => {
                let spec = value("--hole")?;
                let (path, local) = match spec.split_once('=') {
                    Some((path, dir)) => (path.to_string(), Some(PathBuf::from(dir))),
                    None => (spec, None),
                };
                config.holes.push(Hole { path, local });
            }
            "--virtual" => {
                let spec = value("--virtual")?;
                let (name, file) = spec.split_once('=').ok_or("--virtual is <name>=<file>")?;
                config.virtual_files.push(VirtualFile {
                    name: name.to_string(),
                    source: VirtualSource::File(PathBuf::from(file)),
                });
            }
            "--write-under" => {
                let path = otterflo_fuse::config::normalize_path(&value("--write-under")?)
                    .map_err(|err| format!("--write-under: {err}"))?;
                config.write_under.push(path);
            }
            "--control" => control = Some(PathBuf::from(value("--control")?)),
            "--allow-other" => allow_other = true,
            "--threads" => threads = number("--threads", value("--threads")?)?,
            other if other.starts_with("--") => {
                return Err(format!("unknown option {other}\n\n{USAGE}"));
            }
            other => mountpoint = Some(PathBuf::from(other)),
        }
    }
    config.draft_dir = draft.ok_or("--draft is required")?;
    config.limits.max_draft_bytes = max_draft_mb * 1024 * 1024;
    Ok(MountOptions {
        mountpoint: mountpoint.ok_or("the mount point is required")?,
        workspace: workspace.ok_or("--workspace is required")?,
        cache: cache.ok_or("--cache is required")?,
        cache_mb,
        tokens: tokens.ok_or("--token-url, --token-file or --api-url is required")?,
        storage_url,
        config,
        control,
        allow_other,
        threads,
    })
}

fn credentials(options: &MountOptions) -> Result<Arc<dyn Credentials>, String> {
    Ok(match &options.tokens {
        Tokens::Callback(source) => Arc::new(CallbackCredentials::new(
            source.clone(),
            options.storage_url.clone(),
        )),
        Tokens::Api(api) => {
            let key = std::env::var("OTTERFLO_API_KEY")
                .map_err(|_| "--api-url needs OTTERFLO_API_KEY".to_string())?;
            let inner: Arc<dyn Credentials> =
                Arc::new(ApiCredentials::new(api, &options.workspace, &key));
            match &options.storage_url {
                Some(url) => Arc::new(WithStorageUrl {
                    inner,
                    storage_url: url.clone(),
                }),
                None => inner,
            }
        }
    })
}

#[cfg(target_os = "linux")]
fn mount(runtime: &tokio::runtime::Runtime, options: MountOptions) -> Result<(), String> {
    use fuser::{Config, MountOption, SessionACL};
    use otterflo_fuse::View;
    use otterflo_fuse::fs::Fs;
    use otterflo_sync::{Engine, EngineConfig};

    let started = std::time::Instant::now();
    let engine = Engine::open(
        EngineConfig {
            workspace_id: options.workspace.clone(),
            state_dir: options.cache.to_string_lossy().into_owned(),
            temp_dir: None,
            device_name: None,
            cache_max_bytes: Some(options.cache_mb * 1_000_000),
            display_name: None,
        },
        credentials(&options)?,
    )
    .map_err(|err| format!("the cache: {err}"))?;
    let view = runtime
        .block_on(View::open(engine, options.config.clone()))
        .map_err(|err| format!("the view: {err}"))?;
    let (unmount, mut unmounted) = tokio::sync::watch::channel(false);
    if let Some(socket) = &options.control {
        runtime
            .block_on(otterflo_fuse::control::serve(view.clone(), socket, unmount))
            .map_err(|err| format!("the control socket {}: {err}", socket.display()))?;
    }
    let mut config = Config::default();
    config.mount_options = vec![
        MountOption::FSName("otterflo".into()),
        MountOption::Subtype("otterflo".into()),
        MountOption::DefaultPermissions,
        MountOption::NoSuid,
        MountOption::NoDev,
        MountOption::NoAtime,
    ];
    config.acl = if options.allow_other {
        SessionACL::All
    } else {
        SessionACL::Owner
    };
    config.n_threads = Some(options.threads.max(1));
    let fs = Fs::new(
        view.clone(),
        runtime.handle().clone(),
        Duration::from_secs(1),
    );
    let session = fuser::spawn_mount(fs, &options.mountpoint, &config)
        .map_err(|err| format!("mounting {}: {err}", options.mountpoint.display()))?;
    println!(
        "{}",
        json!({
            "mounted": options.mountpoint,
            "ms": started.elapsed().as_secs_f64() * 1000.0,
        })
    );
    runtime.block_on(async {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("a SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
            _ = unmounted.wait_for(|done| *done) => {}
        }
    });
    tracing::info!(stats = ?view.stats(), "unmounting");
    session
        .umount_and_join()
        .map_err(|err| format!("unmounting: {err}"))?;
    if let Some(socket) = &options.control {
        let _ = std::fs::remove_file(socket);
    }
    Ok(())
}

#[cfg(not(target_os = "linux"))]
fn mount(_: &tokio::runtime::Runtime, options: MountOptions) -> Result<(), String> {
    credentials(&options)?;
    Err("mounting needs Linux (FUSE); the view's library builds everywhere".into())
}

async fn control(command: &str, args: &[String]) -> Result<(), String> {
    let mut socket = None;
    let mut rest = Vec::new();
    let mut args = args.iter().cloned();
    while let Some(arg) = args.next() {
        if arg == "--control" {
            socket = args.next();
        } else {
            rest.push(arg);
        }
    }
    let socket = PathBuf::from(socket.ok_or(format!("{command} needs --control <socket>"))?);
    let request: Value = match command {
        "status" | "changes" | "save-back" | "discard-all" | "roots" | "unmount" => {
            json!({ "op": command })
        }
        "discard" => json!({ "op": "discard", "paths": rest }),
        "hole" => match rest.as_slice() {
            [path] => json!({ "op": "hole", "path": path }),
            [path, local] => json!({ "op": "hole", "path": path, "local": local }),
            _ => return Err("hole takes <path> [<local folder>]".into()),
        },
        "unhole" => match rest.as_slice() {
            [path] => json!({ "op": "unhole", "path": path }),
            _ => return Err("unhole takes <path>".into()),
        },
        other => return Err(format!("unknown command {other}\n\n{USAGE}")),
    };
    let answer = otterflo_fuse::control::call(&socket, &request)
        .await
        .map_err(|err| format!("{}: {err}", socket.display()))?;
    println!("{answer}");
    match answer.get("error") {
        Some(error) => Err(error.to_string()),
        None => Ok(()),
    }
}
