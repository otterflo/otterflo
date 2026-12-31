//! Windows' side of the platform services: Credential Manager for saved sign-ins, toasts,
//! `SetThreadExecutionState` to keep the PC awake during runs, the folder picker
//! (`IFileOpenDialog`), File Explorer, directory junctions, and start at login (the `Run` key).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use windows::Win32::Foundation::{CloseHandle, GENERIC_WRITE};
use windows::core::{HSTRING, PCWSTR};

use crate::accounts::keychain::SecretStore;
use crate::power::{Power, Reading, Source};

/// The id Windows knows the app by (toasts, the taskbar): the installer gives the Start menu
/// shortcut the same one.
pub const APP_USER_MODEL_ID: &str = crate::config::BUNDLE_ID;

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

/// A path as Windows' own APIs take it: without the `\\?\` that `canonicalize` adds.
pub fn plain(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\UNC\") {
        Some(rest) => PathBuf::from(format!(r"\\{rest}")),
        None => PathBuf::from(text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()),
    }
}

// --- Folder links ------------------------------------------------------------------------------

/// A directory junction at `link` to `target`: a mount point reparse point, which any user may
/// make (symbolic links need Developer Mode). `link` must not exist.
pub fn junction(target: &Path, link: &Path) -> std::io::Result<()> {
    use windows::Win32::Storage::FileSystem::{CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_MODE, OPEN_EXISTING};
    use windows::Win32::System::IO::DeviceIoControl;
    const FSCTL_SET_REPARSE_POINT: u32 = 0x0009_00A4;
    const IO_REPARSE_TAG_MOUNT_POINT: u32 = 0xA000_0003;

    let target = plain(&std::path::absolute(target)?);
    let substitute: Vec<u16> = format!(r"\??\{}", target.display()).encode_utf16().collect();
    let print: Vec<u16> = target.display().to_string().encode_utf16().collect();
    // The reparse data: the substitute name and the print name, each ended by a NUL.
    let names_len = (substitute.len() + 1 + print.len() + 1) * 2;
    let data_len = 8 + names_len;
    let mut buffer: Vec<u8> = Vec::with_capacity(8 + data_len);
    buffer.extend_from_slice(&IO_REPARSE_TAG_MOUNT_POINT.to_le_bytes());
    buffer.extend_from_slice(&(data_len as u16).to_le_bytes());
    buffer.extend_from_slice(&0u16.to_le_bytes());
    buffer.extend_from_slice(&0u16.to_le_bytes());
    buffer.extend_from_slice(&((substitute.len() * 2) as u16).to_le_bytes());
    buffer.extend_from_slice(&(((substitute.len() + 1) * 2) as u16).to_le_bytes());
    buffer.extend_from_slice(&((print.len() * 2) as u16).to_le_bytes());
    for unit in substitute.iter().chain([&0u16]).chain(print.iter()).chain([&0u16]) {
        buffer.extend_from_slice(&unit.to_le_bytes());
    }

    std::fs::create_dir(link)?;
    let made = (|| unsafe {
        let name = wide(&link.display().to_string());
        let handle = CreateFileW(
            PCWSTR(name.as_ptr()),
            GENERIC_WRITE.0,
            FILE_SHARE_MODE(0),
            None,
            OPEN_EXISTING,
            FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS,
            None,
        )
        .map_err(std::io::Error::other)?;
        let mut returned = 0u32;
        let set = DeviceIoControl(handle, FSCTL_SET_REPARSE_POINT, Some(buffer.as_ptr().cast()), buffer.len() as u32, None, 0, Some(&mut returned), None);
        let _ = CloseHandle(handle);
        set.map_err(std::io::Error::other)
    })();
    if made.is_err() {
        let _ = std::fs::remove_dir(link);
    }
    made
}

// --- File Explorer -----------------------------------------------------------------------------

/// A folder opens in File Explorer; a file shows selected in its folder.
pub fn reveal(path: &Path, is_dir: bool) -> anyhow::Result<()> {
    use std::os::windows::process::CommandExt;
    let path = plain(path);
    // Explorer reads its own command line: the path quoted as one piece (a Windows path can't
    // hold a quote).
    let argument = if is_dir { format!("\"{}\"", path.display()) } else { format!("/select,\"{}\"", path.display()) };
    let mut explorer = std::process::Command::new(explorer());
    explorer.raw_arg(argument).spawn()?;
    Ok(())
}

fn explorer() -> PathBuf {
    let root = std::env::var_os("SystemRoot").map(PathBuf::from).filter(|root| root.is_absolute()).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    root.join("explorer.exe")
}

// --- Saved sign-ins: Credential Manager --------------------------------------------------------

/// Session and runner tokens in Windows Credential Manager, as generic credentials named
/// `<service>:<account>` (`com.otterflo.desktop.session:<userId>`), kept for this user on this PC
/// (`CRED_PERSIST_LOCAL_MACHINE`, never roamed to other PCs). Windows encrypts them for the user.
pub struct CredentialStore {
    service: &'static str,
}

impl CredentialStore {
    pub fn new(service: &'static str) -> Self {
        Self { service }
    }

    fn target(&self, account: &str) -> String {
        format!("{}:{account}", self.service)
    }
}

impl SecretStore for CredentialStore {
    fn get(&self, account: &str) -> anyhow::Result<Option<String>> {
        use windows::Win32::Foundation::ERROR_NOT_FOUND;
        use windows::Win32::Security::Credentials::{CREDENTIALW, CRED_TYPE_GENERIC, CredFree, CredReadW};
        let target = HSTRING::from(self.target(account));
        let mut found: *mut CREDENTIALW = std::ptr::null_mut();
        unsafe {
            match CredReadW(&target, CRED_TYPE_GENERIC, None, &mut found) {
                Ok(()) => {}
                Err(error) if error.code() == ERROR_NOT_FOUND.to_hresult() => return Ok(None),
                Err(error) => anyhow::bail!("Credential Manager read failed ({})", error.code().0),
            }
            // Windows owns what it answered until CredFree: the token is copied out first, and a
            // missing answer or an empty blob is no token.
            let Some(credential) = found.as_ref() else { return Ok(None) };
            let (blob, size) = (credential.CredentialBlob, credential.CredentialBlobSize as usize);
            let bytes = if blob.is_null() || size == 0 { Vec::new() } else { std::slice::from_raw_parts(blob, size).to_vec() };
            CredFree(found.cast());
            if bytes.is_empty() {
                return Ok(None);
            }
            Ok(Some(String::from_utf8(bytes)?))
        }
    }

    fn set(&self, account: &str, label: &str, token: &str) -> anyhow::Result<()> {
        use windows::Win32::Security::Credentials::{CREDENTIALW, CRED_FLAGS, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CredWriteW};
        use windows::core::PWSTR;
        let mut target = wide(&self.target(account));
        let mut comment = wide(label);
        let mut user = wide(account);
        let mut blob = token.as_bytes().to_vec();
        let credential = CREDENTIALW {
            Flags: CRED_FLAGS(0),
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_mut_ptr()),
            Comment: PWSTR(comment.as_mut_ptr()),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            UserName: PWSTR(user.as_mut_ptr()),
            ..Default::default()
        };
        unsafe { CredWriteW(&credential, 0) }.map_err(|error| anyhow::anyhow!("Credential Manager write failed ({})", error.code().0))
    }

    fn delete(&self, account: &str) -> anyhow::Result<()> {
        use windows::Win32::Foundation::ERROR_NOT_FOUND;
        use windows::Win32::Security::Credentials::{CRED_TYPE_GENERIC, CredDeleteW};
        let target = HSTRING::from(self.target(account));
        match unsafe { CredDeleteW(&target, CRED_TYPE_GENERIC, None) } {
            Ok(()) => Ok(()),
            Err(error) if error.code() == ERROR_NOT_FOUND.to_hresult() => Ok(()),
            Err(error) => anyhow::bail!("Credential Manager delete failed ({})", error.code().0),
        }
    }
}

// --- Keeping the PC awake ----------------------------------------------------------------------

/// `SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)` keeps the PC from idle sleep while
/// a run goes. The state belongs to the thread that set it, so each hold is a thread of its own,
/// which clears it when released or when its backstop passes. The display may still sleep;
/// closing the lid or the power button still sleep the PC. `powercfg /requests` lists it under
/// the app.
#[derive(Default)]
pub struct ExecutionState {
    holds: Mutex<HashMap<u32, mpsc::Sender<()>>>,
    next: Mutex<u32>,
}

impl Power for ExecutionState {
    fn read(&self) -> Reading {
        use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
        let mut status = SYSTEM_POWER_STATUS::default();
        if unsafe { GetSystemPowerStatus(&mut status) }.is_err() {
            return Reading { source: Source::Unknown, battery_percent: None };
        }
        let source = match status.ACLineStatus {
            1 => Source::Ac,
            0 => Source::Battery,
            _ => Source::Unknown,
        };
        // 128: no battery; 255: unknown.
        let battery_percent = (status.BatteryFlag & 128 == 0 && status.BatteryLifePercent <= 100).then_some(status.BatteryLifePercent);
        Reading { source, battery_percent }
    }

    fn hold(&self, _name: &str, _reason: &str, timeout: Duration) -> Result<u32, String> {
        use windows::Win32::System::Power::{ES_CONTINUOUS, ES_SYSTEM_REQUIRED, SetThreadExecutionState};
        let (release, released) = mpsc::channel::<()>();
        let (started, set) = mpsc::channel::<bool>();
        std::thread::Builder::new()
            .name("otterflo-keep-awake".into())
            .spawn(move || {
                // It answers the state before, which a new thread may not have: set it twice, and the
                // second answer is the first's state, or 0 when Windows refused.
                unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
                let now = unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
                let _ = started.send(now.0 != 0);
                // Released, the app gone, or the backstop passed.
                let _ = released.recv_timeout(timeout);
                unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
            })
            .map_err(|error| error.to_string())?;
        if !set.recv_timeout(Duration::from_secs(2)).unwrap_or(false) {
            return Err("SetThreadExecutionState refused".into());
        }
        let id = {
            let mut next = self.next.lock().unwrap();
            *next += 1;
            *next
        };
        self.holds.lock().unwrap().insert(id, release);
        Ok(id)
    }

    fn release(&self, id: u32) {
        if let Some(release) = self.holds.lock().unwrap().remove(&id) {
            let _ = release.send(());
        }
    }
}

// --- Notifications: toasts ---------------------------------------------------------------------

/// Toasts from the app's id. A toast's tag (at most 64 characters) is a hash of the page's id, so a
/// second notice with the same id replaces the first.
pub struct Toasts;

static ON_CLICK: OnceLock<Box<dyn Fn(String) + Send + Sync>> = OnceLock::new();

impl Toasts {
    pub fn start(on_click: Box<dyn Fn(String) + Send + Sync>) {
        use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
        let _ = ON_CLICK.set(on_click);
        let _ = unsafe { SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(APP_USER_MODEL_ID)) };
    }

    pub fn show(notice: &crate::notifications::Notice) -> crate::state::BridgeResult<()> {
        use windows::Data::Xml::Dom::XmlDocument;
        use windows::Foundation::TypedEventHandler;
        use windows::UI::Notifications::{NotificationSetting, ToastNotification, ToastNotificationManager};
        use windows::core::{IInspectable, Ref};

        use crate::state::BridgeError;
        let failed = |error: windows::core::Error| BridgeError::new("failed", format!("Windows didn't show the notification ({}).", error.code().0));
        let notifier = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(APP_USER_MODEL_ID))
            .map_err(|_| BridgeError::new("unavailable", "Notifications need the installed Otterflo app."))?;
        match notifier.Setting() {
            Ok(NotificationSetting::Enabled) => {}
            Ok(_) => {
                return Err(BridgeError::new("not_allowed", "Notifications are turned off for Otterflo. Turn them on in Settings › System › Notifications."));
            }
            Err(_) => return Err(BridgeError::new("unavailable", "Notifications need the installed Otterflo app.")),
        }
        let xml = XmlDocument::new().map_err(failed)?;
        xml.LoadXml(&HSTRING::from(toast_xml(&notice.title, &notice.body))).map_err(failed)?;
        let toast = ToastNotification::CreateToastNotification(&xml).map_err(failed)?;
        toast.SetTag(&HSTRING::from(tag(&notice.id))).map_err(failed)?;
        toast.SetGroup(&HSTRING::from("otterflo")).map_err(failed)?;
        let id = notice.id.clone();
        let clicked = TypedEventHandler::<ToastNotification, IInspectable>::new(move |_: Ref<ToastNotification>, _: Ref<IInspectable>| {
            if let Some(on_click) = ON_CLICK.get() {
                on_click(id.clone());
            }
            Ok(())
        });
        toast.Activated(&clicked).map_err(failed)?;
        notifier.Show(&toast).map_err(failed)
    }
}

/// A toast's tag: 16 hex digits of the id's SHA-256 (tags are at most 64 characters).
pub fn tag(id: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(id.as_bytes()).iter().take(8).map(|byte| format!("{byte:02x}")).collect()
}

/// The toast: the title and the body, as text (escaped XML).
pub fn toast_xml(title: &str, body: &str) -> String {
    let escape = |text: &str| text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;");
    let body = if body.is_empty() { String::new() } else { format!("<text>{}</text>", escape(body)) };
    format!("<toast><visual><binding template=\"ToastGeneric\"><text>{}</text>{body}</binding></visual></toast>", escape(title))
}

// --- The folder picker -------------------------------------------------------------------------

/// `IFileOpenDialog` picking folders, starting at `start`. Runs on the main thread (COM is set up
/// there by the window's event loop).
pub fn pick(start: Option<&Path>, what: crate::folders::picker::Pick) -> Option<PathBuf> {
    use windows::Win32::System::Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree};
    use windows::Win32::UI::Shell::{FOS_FORCEFILESYSTEM, FOS_FORCESHOWHIDDEN, FOS_PICKFOLDERS, FileOpenDialog, IFileOpenDialog, IShellItem, SHCreateItemFromParsingName, SIGDN_FILESYSPATH};
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
        let options = dialog.GetOptions().ok()?;
        let kind = match what {
            crate::folders::picker::Pick::WorkspaceFolder => FOS_PICKFOLDERS,
            crate::folders::picker::Pick::PrivateFile => FOS_FORCESHOWHIDDEN,
        };
        dialog.SetOptions(options | kind | FOS_FORCEFILESYSTEM).ok()?;
        let _ = dialog.SetTitle(&HSTRING::from(what.title()));
        let _ = dialog.SetOkButtonLabel(&HSTRING::from("Choose"));
        if let Some(start) = start {
            let start = HSTRING::from(plain(start).display().to_string());
            if let Ok(item) = SHCreateItemFromParsingName::<_, _, IShellItem>(&start, None) {
                let _ = dialog.SetFolder(&item);
            }
        }
        // Cancel answers an error.
        dialog.Show(None).ok()?;
        let item = dialog.GetResult().ok()?;
        let name = item.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let path = name.to_string().ok();
        CoTaskMemFree(Some(name.0 as *const _));
        path.map(PathBuf::from)
    }
}

// --- Start at login: the Run key ---------------------------------------------------------------

const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const RUN_VALUE: &str = "Otterflo";

/// `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, value `Otterflo`: the app, quoted, with
/// `--background` so it starts in the tray. Settings › Apps › Startup lists it.
pub struct RunKey;

impl crate::platform::login::StartAtLogin for RunKey {
    fn enabled(&self) -> bool {
        windows_registry::CURRENT_USER.open(RUN_KEY).and_then(|key| key.get_string(RUN_VALUE)).is_ok()
    }

    fn set(&self, on: bool, app: &Path) -> anyhow::Result<()> {
        let key = windows_registry::CURRENT_USER.create(RUN_KEY)?;
        if on {
            key.set_string(RUN_VALUE, format!("\"{}\" {}", plain(app).display(), crate::platform::login::BACKGROUND_ARG))?;
        } else if key.get_string(RUN_VALUE).is_ok() {
            key.remove_value(RUN_VALUE)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toasts_carry_the_words_as_text() {
        assert_eq!(
            toast_xml("Agents finished", "3 of 3 <done> & \"checked\""),
            "<toast><visual><binding template=\"ToastGeneric\"><text>Agents finished</text><text>3 of 3 &lt;done&gt; &amp; &quot;checked&quot;</text></binding></visual></toast>"
        );
        assert!(!toast_xml("Title", "").contains("<text></text>"));
        assert_eq!(tag("agents:w1:lead").len(), 16);
        assert_eq!(tag("agents:w1:lead"), tag("agents:w1:lead"));
        assert_ne!(tag("a"), tag("b"));
    }

    #[test]
    fn paths_lose_the_verbatim_prefix() {
        assert_eq!(plain(Path::new(r"\\?\C:\Users\alex")), PathBuf::from(r"C:\Users\alex"));
        assert_eq!(plain(Path::new(r"\\?\UNC\server\share")), PathBuf::from(r"\\server\share"));
        assert_eq!(plain(Path::new(r"C:\Users\alex")), PathBuf::from(r"C:\Users\alex"));
    }

    #[test]
    fn credentials_round_trip_and_delete() {
        let store = CredentialStore::new("com.otterflo.desktop.test");
        let account = format!("u-{}", std::process::id());
        store.set(&account, "Otterflo test", "ofd_secret").unwrap();
        assert_eq!(store.get(&account).unwrap().as_deref(), Some("ofd_secret"));
        store.set(&account, "Otterflo test", "ofd_other").unwrap();
        assert_eq!(store.get(&account).unwrap().as_deref(), Some("ofd_other"));
        store.delete(&account).unwrap();
        assert_eq!(store.get(&account).unwrap(), None);
        store.delete(&account).unwrap();
    }

    #[test]
    fn holds_and_releases_the_execution_state() {
        let power = ExecutionState::default();
        let _ = power.read();
        let id = power.hold("Otterflo", "test", Duration::from_secs(30)).unwrap();
        power.release(id);
        power.release(id);
    }
}
