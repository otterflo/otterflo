//! The local connection between the app and its helpers, on every OS (`otterflo_hook::Endpoint`):
//! a Unix socket in the helpers' folder on macOS and Linux, a named pipe on Windows.
//!
//! - **macOS and Linux.** The socket is 0600 in the 0700 helpers' folder, and the app answers only a
//!   caller of its own user (`peer_cred`).
//! - **Windows.** The app makes a pipe with a new random name at each start
//!   (`\\.\pipe\otterflo-<endpoint>-<random>`), as its first instance, so nobody can hold the name
//!   before it, and writes the name to `<endpoint>.pipe` in `%LOCALAPPDATA%\Otterflo`, which only
//!   this user can read. A pipe's default security lets other users open it for reading only, so
//!   they can't ask anything; remote callers are refused.
//!
//! The same code serves the app (`Listener`), the helpers (`connect`) and the tests, so the
//! helpers' tests run against the real transport on every OS.

use std::io;
use std::path::Path;

pub use otterflo_hook::Endpoint;

#[cfg(unix)]
pub type Stream = tokio::net::UnixStream;
#[cfg(windows)]
pub type Stream = tokio::net::windows::named_pipe::NamedPipeClient;

/// The app's side of one connection.
#[cfg(unix)]
pub type Served = tokio::net::UnixStream;
#[cfg(windows)]
pub type Served = tokio::net::windows::named_pipe::NamedPipeServer;

/// Whether a failed [`connect`] means the app isn't there (no socket, a stale one, no pipe).
pub fn app_missing(error: &io::Error) -> bool {
    matches!(error.kind(), io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused | io::ErrorKind::InvalidData)
}

/// A helper's connection to the app.
#[cfg(unix)]
pub async fn connect(endpoint: &Endpoint) -> io::Result<Stream> {
    tokio::net::UnixStream::connect(&endpoint.path).await
}

/// A helper's connection to the app: the pipe the app named. A busy pipe (every instance taken
/// for a moment) is tried again for up to a second.
#[cfg(windows)]
pub async fn connect(endpoint: &Endpoint) -> io::Result<Stream> {
    use tokio::net::windows::named_pipe::ClientOptions;
    /// `ERROR_PIPE_BUSY`.
    const PIPE_BUSY: i32 = 231;
    let name = endpoint.pipe_name()?;
    for _ in 0..20 {
        match ClientOptions::new().open(&name) {
            Err(error) if error.raw_os_error() == Some(PIPE_BUSY) => tokio::time::sleep(std::time::Duration::from_millis(50)).await,
            other => return other,
        }
    }
    Err(io::Error::new(io::ErrorKind::TimedOut, "Otterflo's pipe stayed busy"))
}

/// The app's listener on an endpoint, made when it starts.
pub struct Listener {
    #[cfg(unix)]
    inner: tokio::net::UnixListener,
    #[cfg(unix)]
    uid: u32,
    #[cfg(windows)]
    name: String,
    #[cfg(windows)]
    next: tokio::net::windows::named_pipe::NamedPipeServer,
}

impl Listener {
    /// Listens at `endpoint`, replacing what an app before it left there.
    #[cfg(unix)]
    pub fn bind(endpoint: &Endpoint) -> io::Result<Self> {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let _ = std::fs::remove_file(&endpoint.path);
        let inner = tokio::net::UnixListener::bind(&endpoint.path)?;
        std::fs::set_permissions(&endpoint.path, std::fs::Permissions::from_mode(0o600))?;
        // The socket is ours: its owner is this user.
        let uid = std::fs::metadata(&endpoint.path)?.uid();
        Ok(Self { inner, uid })
    }

    /// Listens on a new pipe, and names it in the endpoint's file.
    #[cfg(windows)]
    pub fn bind(endpoint: &Endpoint) -> io::Result<Self> {
        let stem = endpoint.path.file_stem().and_then(|stem| stem.to_str()).unwrap_or("app").to_string();
        let mut last = None;
        for _ in 0..5 {
            let name = format!(r"\\.\pipe\otterflo-{stem}-{}", random_hex());
            match first_instance(&name) {
                Ok(next) => {
                    write_name(&endpoint.path, &name)?;
                    return Ok(Self { name, next });
                }
                Err(error) => last = Some(error),
            }
        }
        Err(last.unwrap_or_else(|| io::Error::other("no pipe")))
    }

    /// The next caller of this user. Callers of another user are turned away here (macOS, Linux).
    #[cfg(unix)]
    pub async fn accept(&mut self) -> io::Result<Served> {
        loop {
            let (stream, _) = self.inner.accept().await?;
            match stream.peer_cred() {
                Ok(cred) if cred.uid() == self.uid => return Ok(stream),
                Ok(cred) => tracing::warn!("local socket: a caller of user {} was turned away", cred.uid()),
                Err(error) => tracing::warn!("local socket: {error}"),
            }
        }
    }

    /// The next caller: the waiting instance, with a new one made for the caller after it.
    #[cfg(windows)]
    pub async fn accept(&mut self) -> io::Result<Served> {
        use tokio::net::windows::named_pipe::ServerOptions;
        self.next.connect().await?;
        let fresh = ServerOptions::new().reject_remote_clients(true).create(&self.name)?;
        Ok(std::mem::replace(&mut self.next, fresh))
    }
}

#[cfg(windows)]
fn first_instance(name: &str) -> io::Result<tokio::net::windows::named_pipe::NamedPipeServer> {
    tokio::net::windows::named_pipe::ServerOptions::new().first_pipe_instance(true).reject_remote_clients(true).create(name)
}

/// 16 hex digits nobody guesses before the app makes the pipe: std seeds each `RandomState` from
/// the system's random source.
#[cfg(windows)]
fn random_hex() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|time| time.as_nanos()).unwrap_or(0));
    hasher.write_u32(std::process::id());
    format!("{:016x}", hasher.finish())
}

/// The pipe's name, written through a temporary file so a helper never reads half of it.
#[cfg(windows)]
fn write_name(path: &Path, name: &str) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let temp = path.with_extension(format!("pipe.{}.tmp", std::process::id()));
    std::fs::write(&temp, format!("{name}\n"))?;
    std::fs::rename(&temp, path)
}

/// For callers that only need the folder: the helpers' folder under `home`.
pub fn helper_dir(home: &Path) -> std::path::PathBuf {
    otterflo_hook::helper_dir(home)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    #[tokio::test]
    async fn a_helper_reaches_the_app_and_the_app_answers() {
        let dir = tempfile::tempdir().unwrap();
        let endpoint = Endpoint::in_dir(dir.path(), "test");
        assert!(connect(&endpoint).await.is_err_and(|error| app_missing(&error)));
        let mut listener = Listener::bind(&endpoint).unwrap();
        let server = tokio::spawn(async move {
            for _ in 0..2 {
                let stream = listener.accept().await.unwrap();
                let (read, mut write) = tokio::io::split(stream);
                let mut line = String::new();
                BufReader::new(read).read_line(&mut line).await.unwrap();
                write.write_all(format!("you said {line}").as_bytes()).await.unwrap();
                write.shutdown().await.unwrap();
            }
        });
        for word in ["hello", "again"] {
            let stream = connect(&endpoint).await.unwrap();
            let (read, mut write) = tokio::io::split(stream);
            write.write_all(format!("{word}\n").as_bytes()).await.unwrap();
            let mut answer = String::new();
            BufReader::new(read).read_line(&mut answer).await.unwrap();
            assert_eq!(answer, format!("you said {word}\n"));
        }
        server.await.unwrap();
    }
}
