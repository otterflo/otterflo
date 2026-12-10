//! The app's notifications (contracts/desktop.md, "The bridge", `notify`): a page asks the app to
//! show one, the OS shows it from Otterflo (UNUserNotificationCenter on a Mac, a toast on Windows,
//! a freedesktop notification on Linux: `platform`), and a click brings the
//! workbench forward and tells the page which one it was (`notification`, with its id). The page
//! decides when to ask and what a click opens: the app keeps no addresses.

use std::path::Path;

use serde::Deserialize;
use serde_json::Value;

use crate::state::{BridgeError, BridgeResult};

/// The most characters of each part a page may send; a longer body is cut, never refused.
pub const MAX_ID: usize = 200;
pub const MAX_TITLE: usize = 200;
pub const MAX_BODY: usize = 1000;

/// A notification as a page asks for it, checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    /// Names it: a second notice with the same id replaces the one still showing.
    pub id: String,
    pub title: String,
    pub body: String,
}

#[derive(Deserialize)]
struct Asked {
    id: String,
    title: String,
    #[serde(default)]
    body: Option<String>,
}

fn invalid(message: &str) -> BridgeError {
    BridgeError::new("invalid", message)
}

/// An id is 1 to 200 letters, digits, `-`, `_`, `:` and `.`: `agents:<workspace>:<lead>`.
pub fn valid_id(id: &str) -> bool {
    let count = id.chars().count();
    (1..=MAX_ID).contains(&count) && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.'))
}

/// `text` in at most `max` characters, the last one "…" when it was longer.
pub fn cut(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut kept: String = text.chars().take(max.saturating_sub(1)).collect();
    kept.push('…');
    kept
}

/// `notify`'s argument, `{ id, title, body }`, checked: `invalid` for a bad id or title, and a
/// body longer than 1,000 characters cut to fit.
pub fn notice(value: Option<&Value>) -> BridgeResult<Notice> {
    let asked: Asked = value
        .cloned()
        .and_then(|value| serde_json::from_value(value).ok())
        .ok_or_else(|| invalid("notify takes { id, title, body }."))?;
    if !valid_id(&asked.id) {
        return Err(invalid("A notification's id is 1 to 200 letters, digits, -, _, : and ."));
    }
    if asked.title.trim().is_empty() || asked.title.chars().count() > MAX_TITLE {
        return Err(invalid("A notification's title is 1 to 200 characters."));
    }
    Ok(Notice { id: asked.id, title: asked.title, body: cut(asked.body.as_deref().unwrap_or(""), MAX_BODY) })
}

/// Whether `exe` runs inside an app bundle: `<…>.app/Contents/MacOS/<exe>`. macOS posts
/// notifications only for a bundle; a binary from a build folder (or a test) has none.
pub fn in_app_bundle(exe: &Path) -> bool {
    let Some(macos) = exe.parent() else { return false };
    if !macos.ends_with("Contents/MacOS") {
        return false;
    }
    macos
        .parent()
        .and_then(Path::parent)
        .and_then(Path::extension)
        .is_some_and(|extension| extension.eq_ignore_ascii_case("app"))
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn unavailable() -> BridgeError {
    BridgeError::new("unavailable", "Notifications need the Otterflo app, running from its bundle.")
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn not_allowed() -> BridgeError {
    BridgeError::new("not_allowed", "Notifications are turned off for Otterflo. Turn them on in System Settings › Notifications.")
}

/// Hands the clicks on Otterflo's notifications to `on_click`, with each one's id. Called once,
/// at start, on the main thread: macOS wants the delegate before launching ends.
pub fn start(on_click: impl Fn(String) + Send + Sync + 'static) {
    #[cfg(target_os = "macos")]
    mac::start(Box::new(on_click));
    #[cfg(windows)]
    crate::platform::windows::Toasts::start(Box::new(on_click));
    #[cfg(target_os = "linux")]
    crate::platform::linux::start_notifications(Box::new(on_click));
}

/// Shows `notice`, asking the person to allow Otterflo's notifications the first time. Resolves
/// once macOS has it: `not_allowed` when they are off or the person said no, `unavailable`
/// outside the app's bundle.
pub async fn show(notice: &Notice) -> BridgeResult<()> {
    #[cfg(target_os = "macos")]
    {
        mac::show(notice).await
    }
    // A toast on Windows: it replaces the one with the same id still showing.
    #[cfg(windows)]
    {
        crate::platform::windows::Toasts::show(notice)
    }
    // A freedesktop notification on Linux, from the thread that hears its clicks.
    #[cfg(target_os = "linux")]
    {
        crate::platform::linux::show_notification(notice).await
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use std::ptr::NonNull;
    use std::sync::{Mutex, OnceLock};
    use std::time::Duration;

    use block2::{DynBlock, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{AllocAnyThread, define_class, msg_send};
    use objc2_foundation::{NSBundle, NSError, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNAuthorizationStatus, UNErrorCode, UNErrorDomain, UNMutableNotificationContent, UNNotification,
        UNNotificationDefaultActionIdentifier, UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse, UNNotificationSettings,
        UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };
    use tokio::sync::oneshot;

    use super::{Notice, in_app_bundle, not_allowed, unavailable};
    use crate::state::{BridgeError, BridgeResult};

    /// How long macOS may take to answer: its settings and a post, and the person to answer the
    /// first time it asks.
    const ANSWER: Duration = Duration::from_secs(10);
    const ASKING: Duration = Duration::from_secs(120);

    type OnClick = Box<dyn Fn(String) + Send + Sync>;
    static ON_CLICK: OnceLock<OnClick> = OnceLock::new();
    /// One notification at a time, so the first ones don't ask the person twice.
    static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    /// Only inside the app's bundle with its identifier: `currentNotificationCenter` raises (and
    /// the app aborts) anywhere else.
    fn available() -> bool {
        let exe = std::env::current_exe().unwrap_or_default();
        in_app_bundle(&exe) && NSBundle::mainBundle().bundleIdentifier().is_some()
    }

    define_class!(
        // SAFETY:
        // - NSObject has no subclassing requirements.
        // - `Delegate` has no ivars and doesn't implement `Drop`.
        #[unsafe(super(NSObject))]
        #[name = "OtterfloNotificationsDelegate"]
        struct Delegate;

        // SAFETY: `NSObjectProtocol` has no safety requirements.
        unsafe impl NSObjectProtocol for Delegate {}

        // SAFETY: the methods' signatures are the protocol's.
        unsafe impl UNUserNotificationCenterDelegate for Delegate {
            // The page asked only while the person isn't looking at what it is about, so it
            // shows even while Otterflo is in front.
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(&self, _center: &UNUserNotificationCenter, _notification: &UNNotification, done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>) {
                done.call((UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List | UNNotificationPresentationOptions::Sound,));
            }

            // A click on the notification itself (not a dismissal) goes to the pages, with its id.
            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive(&self, _center: &UNUserNotificationCenter, response: &UNNotificationResponse, done: &DynBlock<dyn Fn()>) {
                // SAFETY: a constant string of the framework's.
                let default_action = unsafe { UNNotificationDefaultActionIdentifier };
                if response.actionIdentifier().isEqualToString(default_action) {
                    let id = response.notification().request().identifier().to_string();
                    if let Some(on_click) = ON_CLICK.get() {
                        on_click(id);
                    }
                }
                done.call(());
            }
        }
    );

    impl Delegate {
        fn new() -> Retained<Self> {
            let this = Self::alloc().set_ivars(());
            // SAFETY: NSObject's `init`.
            unsafe { msg_send![super(this), init] }
        }
    }

    pub fn start(on_click: OnClick) {
        if ON_CLICK.set(on_click).is_err() || !available() {
            return;
        }
        let delegate = Delegate::new();
        UNUserNotificationCenter::currentNotificationCenter().setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        // The center holds its delegate weakly, and the app needs this one while it runs.
        std::mem::forget(delegate);
    }

    /// A block that sends what macOS answers, once, on whatever thread it answers on.
    fn once<T: Send + 'static>() -> (Mutex<Option<oneshot::Sender<T>>>, oneshot::Receiver<T>) {
        let (sender, receiver) = oneshot::channel();
        (Mutex::new(Some(sender)), receiver)
    }

    fn send<T>(sender: &Mutex<Option<oneshot::Sender<T>>>, value: T) {
        if let Some(sender) = sender.lock().ok().and_then(|mut sender| sender.take()) {
            let _ = sender.send(value);
        }
    }

    async fn answer<T>(receiver: oneshot::Receiver<T>, within: Duration) -> Option<T> {
        tokio::time::timeout(within, receiver).await.ok().and_then(Result::ok)
    }

    /// The person's setting for Otterflo's notifications now. Nothing non-`Send` crosses an
    /// `.await`: each call to macOS is made here and only its answer is awaited.
    fn ask_status() -> oneshot::Receiver<UNAuthorizationStatus> {
        let (sender, receiver) = once();
        let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            // SAFETY: macOS passes valid settings for the callback's duration.
            send(&sender, unsafe { settings.as_ref() }.authorizationStatus());
        });
        // macOS copies the block, so it lives until it is called.
        UNUserNotificationCenter::currentNotificationCenter().getNotificationSettingsWithCompletionHandler(&block);
        receiver
    }

    /// Asks the person to allow alerts and sounds (macOS shows its prompt the first time only).
    fn ask_permission() -> oneshot::Receiver<bool> {
        let (sender, receiver) = once();
        let block = RcBlock::new(move |granted: Bool, error: *mut NSError| {
            // SAFETY: null or a valid NSError for the callback's duration.
            if let Some(error) = unsafe { error.as_ref() } {
                tracing::warn!("notifications: asking to allow them failed: {}", error.localizedDescription());
            }
            send(&sender, granted.as_bool());
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound, &block);
        receiver
    }

    /// Posts the notification now: the same identifier replaces the one still showing.
    fn post(notice: &Notice) -> oneshot::Receiver<Result<(), BridgeError>> {
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&notice.title));
        content.setBody(&NSString::from_str(&notice.body));
        content.setThreadIdentifier(&NSString::from_str(&notice.id));
        content.setSound(Some(&*UNNotificationSound::defaultSound()));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&notice.id), &content, None);
        let (sender, receiver) = once();
        let block = RcBlock::new(move |error: *mut NSError| {
            // SAFETY: null or a valid NSError for the callback's duration.
            let outcome = match unsafe { error.as_ref() } {
                None => Ok(()),
                // SAFETY: a constant string of the framework's.
                Some(error) if unsafe { UNErrorDomain }.is_some_and(|domain| error.domain().isEqualToString(domain)) && error.code() == UNErrorCode::NotificationsNotAllowed.0 => {
                    Err(not_allowed())
                }
                Some(error) => {
                    tracing::warn!("notifications: macOS refused one: {}", error.localizedDescription());
                    Err(BridgeError::new("failed", "The notification couldn't be shown."))
                }
            };
            send(&sender, outcome);
        });
        UNUserNotificationCenter::currentNotificationCenter().addNotificationRequest_withCompletionHandler(&request, Some(&*block));
        receiver
    }

    pub async fn show(notice: &Notice) -> BridgeResult<()> {
        if !available() {
            return Err(unavailable());
        }
        let _turn = ONE_AT_A_TIME.lock().await;
        let status = answer(ask_status(), ANSWER).await.ok_or_else(|| BridgeError::new("failed", "macOS didn't say whether notifications are on."))?;
        if status == UNAuthorizationStatus::Denied {
            return Err(not_allowed());
        }
        if status == UNAuthorizationStatus::NotDetermined && !answer(ask_permission(), ASKING).await.unwrap_or(false) {
            return Err(not_allowed());
        }
        answer(post(notice), ANSWER).await.unwrap_or_else(|| Err(BridgeError::new("failed", "macOS didn't take the notification.")))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_notice_needs_an_id_and_a_title() {
        let asked = json!({ "id": "agents:ws-1:run_2.a", "title": "2 subagents Claude Code started need you", "body": "Push otterflo/DEV-13" });
        assert_eq!(
            notice(Some(&asked)).unwrap(),
            Notice { id: "agents:ws-1:run_2.a".into(), title: "2 subagents Claude Code started need you".into(), body: "Push otterflo/DEV-13".into() }
        );
        // No body is an empty one.
        assert_eq!(notice(Some(&json!({ "id": "a", "title": "Hi" }))).unwrap().body, "");
        for bad in [
            json!(null),
            json!("agents:1"),
            json!({ "title": "Hi" }),
            json!({ "id": "a" }),
            json!({ "id": 3, "title": "Hi" }),
            json!({ "id": "", "title": "Hi" }),
            json!({ "id": "has space", "title": "Hi" }),
            json!({ "id": "a/b", "title": "Hi" }),
            json!({ "id": "café", "title": "Hi" }),
            json!({ "id": "a", "title": "   " }),
            json!({ "id": "a", "title": "Hi", "body": 4 }),
        ] {
            assert_eq!(notice(Some(&bad)).unwrap_err().code, "invalid", "{bad}");
        }
        assert_eq!(notice(None).unwrap_err().code, "invalid");
    }

    #[test]
    fn ids_and_titles_go_up_to_200_characters() {
        assert!(valid_id(&"a".repeat(200)));
        assert!(!valid_id(&"a".repeat(201)));
        assert!(notice(Some(&json!({ "id": "a", "title": "é".repeat(200) }))).is_ok());
        assert_eq!(notice(Some(&json!({ "id": "a", "title": "é".repeat(201) }))).unwrap_err().code, "invalid");
    }

    #[test]
    fn a_long_body_is_cut_never_refused() {
        let fits = "b".repeat(1000);
        assert_eq!(notice(Some(&json!({ "id": "a", "title": "Hi", "body": fits }))).unwrap().body, fits);
        let long = notice(Some(&json!({ "id": "a", "title": "Hi", "body": "é".repeat(1500) }))).unwrap().body;
        assert_eq!(long.chars().count(), 1000);
        assert!(long.ends_with('…'));
        assert_eq!(cut("abc", 2), "a…");
        assert_eq!(cut("ab", 2), "ab");
    }

    #[test]
    fn only_an_app_bundle_posts() {
        assert!(in_app_bundle(Path::new("/Applications/Otterflo.app/Contents/MacOS/otterflo-desktop")));
        assert!(in_app_bundle(Path::new("/Users/alex/src/apps/desktop/src-tauri/target/debug/bundle/macos/Otterflo.app/Contents/MacOS/otterflo-desktop")));
        assert!(!in_app_bundle(Path::new("/Users/alex/src/apps/desktop/src-tauri/target/debug/otterflo-desktop")));
        assert!(!in_app_bundle(Path::new("/Users/alex/src/apps/desktop/src-tauri/target/debug/deps/otterflo_desktop-0123")));
        assert!(!in_app_bundle(Path::new("/Applications/Otterflo/Contents/MacOS/otterflo-desktop")));
        assert!(!in_app_bundle(Path::new("otterflo-desktop")));
    }

    #[tokio::test]
    async fn outside_a_bundle_it_is_unavailable() {
        // A test runs from target/debug/deps: macOS's notification center is never asked.
        let shown = show(&Notice { id: "a".into(), title: "Hi".into(), body: String::new() }).await;
        assert_eq!(shown.unwrap_err().code, "unavailable");
        // Starting hands clicks over without touching the center either.
        start(|_| {});
    }
}
