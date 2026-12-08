//! Keeping this Mac awake while runs go (contracts/run-locations.md, "Keeping a Mac awake"):
//! a power assertion that keeps the Mac from idle sleep, named "Otterflo is running a task for
//! you", held only while the person's `keepAwake` setting says so and released when that ends.
//!
//! - **The assertion** is `PreventUserIdleSystemSleep` (`IOPMAssertionCreateWithName`). It needs
//!   no privileges and works on battery. The display may still sleep. People see it in Activity
//!   Monitor's Energy tab ("Preventing Sleep") and in `pmset -g assertions`.
//! - **A backstop:** its `TimeoutSeconds` is the longest run's `maxMinutes` plus 5, from when the
//!   run started, with `TimeoutActionRelease`, so power management drops it on its own if the app
//!   never does. A run past that time no longer keeps the Mac awake.
//! - **What it can't do:** closing the lid, the Apple menu, low battery and heat still put the Mac
//!   to sleep. The app never uses `pmset disablesleep` or scheduled wakes (they need root).
//!
//! [`Awake`] decides, behind [`Power`] (IOKit on a Mac, a fake in tests) and [`Clock`]. `mac_runs`
//! gives it each Mac's setting (one per account and workspace, from `mac-runs.json`, and
//! `setKeepAwake`), tells it when runs start and end, and calls [`Awake::tick`] with each
//! heartbeat, so a Mac plugged in or unplugged mid-run is seen within 15 seconds. It holds while
//! any Mac's setting says so. [`Awake::report`] is the heartbeat's `power`; quitting releases it.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// The assertion's name, as `pmset -g assertions` and Activity Monitor show it.
pub const ASSERTION_NAME: &str = "Otterflo is running a task for you";
/// Its reason, beside the name.
pub const ASSERTION_REASON: &str = "A task or chat is running on this computer.";
/// Added to a run's `maxMinutes` for the backstop.
const BACKSTOP_EXTRA: Duration = Duration::from_secs(5 * 60);
/// A run's `maxMinutes` when its context doesn't say (the default budget, contracts/agent-runs.md).
pub const DEFAULT_MAX_MINUTES: u64 = 30;
/// `running` holds on battery while the battery is above this.
pub const LOW_BATTERY_PERCENT: u8 = 20;
/// `on_power` with no run: the backstop, renewed by [`Awake::tick`] while the app is alive.
const ON_POWER_BACKSTOP: Duration = Duration::from_secs(30 * 60);
/// Renewed when less than this is left of it.
const RENEW_BEFORE: Duration = Duration::from_secs(10 * 60);

/// "Keep this Mac awake for runs", `keepAwake` on the Mac's runner row.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KeepAwake {
    /// While a run goes here and the Mac is plugged in (the default).
    #[default]
    RunningOnPower,
    /// While a run goes here, on battery too, until the battery is at 20%.
    Running,
    /// Whenever it is plugged in, runs or not: a Mac left at home as a server.
    OnPower,
    Never,
}

impl KeepAwake {
    pub fn parse(value: &str) -> Option<KeepAwake> {
        match value {
            "running_on_power" => Some(KeepAwake::RunningOnPower),
            "running" => Some(KeepAwake::Running),
            "on_power" => Some(KeepAwake::OnPower),
            "never" => Some(KeepAwake::Never),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            KeepAwake::RunningOnPower => "running_on_power",
            KeepAwake::Running => "running",
            KeepAwake::OnPower => "on_power",
            KeepAwake::Never => "never",
        }
    }
}

/// Where the Mac's power comes from now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Ac,
    Battery,
    /// It couldn't be read. Counts as not plugged in.
    Unknown,
}

/// The power source and, on a Mac with a battery, its charge.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Reading {
    pub source: Source,
    pub battery_percent: Option<u8>,
}

/// Whether the setting holds the Mac awake now: the contract's `keepAwake` table.
pub fn should_hold(setting: KeepAwake, reading: Reading, runs_going: bool) -> bool {
    let on_power = reading.source == Source::Ac;
    match setting {
        KeepAwake::RunningOnPower => runs_going && on_power,
        KeepAwake::Running => {
            runs_going && (on_power || reading.battery_percent.is_none_or(|p| p > LOW_BATTERY_PERCENT))
        }
        KeepAwake::OnPower => on_power,
        KeepAwake::Never => false,
    }
}

/// What holds and releases assertions, and reads the power source: IOKit on a Mac.
pub trait Power: Send + Sync {
    fn read(&self) -> Reading;
    /// Holds a `PreventUserIdleSystemSleep` assertion that power management releases by itself
    /// after `timeout`. Returns its id.
    fn hold(&self, name: &str, reason: &str, timeout: Duration) -> Result<u32, String>;
    fn release(&self, id: u32);
}

pub trait Clock: Send + Sync {
    fn now(&self) -> Instant;
}

pub struct SystemClock;

impl Clock for SystemClock {
    fn now(&self) -> Instant {
        Instant::now()
    }
}

/// A clock tests move by hand.
pub struct FakeClock {
    start: Instant,
    offset_ms: AtomicU64,
}

impl FakeClock {
    pub fn new() -> Arc<FakeClock> {
        Arc::new(FakeClock {
            start: Instant::now(),
            offset_ms: AtomicU64::new(0),
        })
    }

    pub fn advance(&self, by: Duration) {
        self.offset_ms.fetch_add(by.as_millis() as u64, Ordering::SeqCst);
    }
}

impl Clock for FakeClock {
    fn now(&self) -> Instant {
        self.start + Duration::from_millis(self.offset_ms.load(Ordering::SeqCst))
    }
}

/// The heartbeat's `power` (Macs only): `{ source, batteryPercent, keepingAwake }`. `source` is
/// null when it couldn't be read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerReport {
    pub source: Option<&'static str>,
    pub battery_percent: Option<u8>,
    pub keeping_awake: bool,
}

#[derive(Debug, Clone, Copy)]
struct Held {
    id: u32,
    /// When power management drops it.
    until: Instant,
}

struct State {
    /// Each Mac's setting, by its key (`<userId>.<workspaceId>`): one app can be several Macs.
    settings: HashMap<String, KeepAwake>,
    /// Runs going here, by id: their Mac's key, and when they stop counting (`maxMinutes` plus 5).
    runs: HashMap<String, (String, Instant)>,
    held: Option<Held>,
    reading: Reading,
}

/// Holds the assertion while a Mac's setting, the power source and that Mac's runs say so. With
/// several Macs on one app, it holds while any of them says so.
pub struct Awake {
    power: Arc<dyn Power>,
    clock: Arc<dyn Clock>,
    state: Mutex<State>,
}

impl Awake {
    pub fn new(power: Arc<dyn Power>, clock: Arc<dyn Clock>) -> Arc<Awake> {
        let reading = power.read();
        Arc::new(Awake {
            power,
            clock,
            state: Mutex::new(State {
                settings: HashMap::new(),
                runs: HashMap::new(),
                held: None,
                reading,
            }),
        })
    }

    /// The app's own: IOKit on a Mac, `SetThreadExecutionState` on Windows, logind's inhibitor
    /// on Linux (`platform`).
    pub fn mac() -> Arc<Awake> {
        #[cfg(target_os = "macos")]
        let power: Arc<dyn Power> = Arc::new(iokit::IoKit);
        #[cfg(windows)]
        let power: Arc<dyn Power> = Arc::new(crate::platform::windows::ExecutionState::default());
        #[cfg(target_os = "linux")]
        let power: Arc<dyn Power> = Arc::new(crate::platform::linux::Logind::default());
        Awake::new(power, Arc::new(SystemClock))
    }

    /// A Mac's setting; the default for one it wasn't told about.
    pub fn setting(&self, mac: &str) -> KeepAwake {
        self.state
            .lock()
            .unwrap()
            .settings
            .get(mac)
            .copied()
            .unwrap_or_default()
    }

    /// A Mac's "Keep this Mac awake for runs": when it is turned on or the app starts with it, and
    /// when the person changes it.
    pub fn set_setting(&self, mac: &str, setting: KeepAwake) {
        let mut state = self.state.lock().unwrap();
        state.settings.insert(mac.to_string(), setting);
        self.apply(&mut state);
    }

    /// A Mac was turned off: its setting no longer counts.
    pub fn forget(&self, mac: &str) {
        let mut state = self.state.lock().unwrap();
        state.settings.remove(mac);
        self.apply(&mut state);
    }

    /// A run started on a Mac. `max_minutes` is its budget's (`budget.maxMinutes`); without one,
    /// the default budget's.
    pub fn run_started(&self, run_id: &str, mac: &str, max_minutes: Option<u64>) {
        let minutes = max_minutes.filter(|m| *m > 0).unwrap_or(DEFAULT_MAX_MINUTES);
        let until = self.clock.now() + Duration::from_secs(minutes.saturating_mul(60)) + BACKSTOP_EXTRA;
        let mut state = self.state.lock().unwrap();
        state.runs.insert(run_id.to_string(), (mac.to_string(), until));
        self.apply(&mut state);
    }

    /// A run here ended, however it ended.
    pub fn run_ended(&self, run_id: &str) {
        let mut state = self.state.lock().unwrap();
        state.runs.remove(run_id);
        self.apply(&mut state);
    }

    /// Reads the power source again and holds or releases to match: with each heartbeat.
    pub fn tick(&self) {
        let mut state = self.state.lock().unwrap();
        state.reading = self.power.read();
        self.apply(&mut state);
    }

    pub fn keeping_awake(&self) -> bool {
        let state = self.state.lock().unwrap();
        state.held.is_some_and(|held| held.until > self.clock.now())
    }

    pub fn report(&self) -> PowerReport {
        let state = self.state.lock().unwrap();
        PowerReport {
            source: match state.reading.source {
                Source::Ac => Some("ac"),
                Source::Battery => Some("battery"),
                Source::Unknown => None,
            },
            battery_percent: state.reading.battery_percent,
            keeping_awake: state.held.is_some_and(|held| held.until > self.clock.now()),
        }
    }

    /// Releases the assertion whatever the settings: the app is quitting.
    pub fn release_all(&self) {
        let mut state = self.state.lock().unwrap();
        state.runs.clear();
        state.settings.clear();
        if let Some(held) = state.held.take() {
            self.power.release(held.id);
        }
    }

    fn apply(&self, state: &mut State) {
        let now = self.clock.now();
        // Power management dropped it at its timeout: the id is gone.
        if state.held.is_some_and(|held| held.until <= now) {
            state.held = None;
        }
        // Each Mac with a setting or a run: whether it holds, until when its runs need it, and
        // whether it holds without runs (`on_power`).
        let mut macs: Vec<&String> = state
            .settings
            .keys()
            .chain(state.runs.values().map(|(mac, _)| mac))
            .collect();
        macs.sort();
        macs.dedup();
        let (mut last_run, mut on_power) = (None::<Instant>, false);
        for mac in macs {
            let setting = state.settings.get(mac).copied().unwrap_or_default();
            let last = state
                .runs
                .values()
                .filter(|(of, until)| of == mac && *until > now)
                .map(|(_, until)| *until)
                .max();
            if should_hold(setting, state.reading, last.is_some()) {
                last_run = last_run.max(last);
                on_power |= setting == KeepAwake::OnPower;
            }
        }
        if last_run.is_none() && !on_power {
            if let Some(held) = state.held.take() {
                self.power.release(held.id);
            }
            return;
        }
        // Until when it must hold: the last run's backstop, or `on_power`'s own, renewed.
        let needed = match (last_run, on_power) {
            (Some(until), false) => until,
            (Some(until), true) => until.max(now + ON_POWER_BACKSTOP),
            (None, _) => now + ON_POWER_BACKSTOP,
        };
        let fresh = match state.held {
            None => true,
            // A later run, or `on_power` running low: a new one first, then the old one goes, so
            // there is no moment without one.
            Some(held) => {
                last_run.is_some_and(|until| until > held.until)
                    || (on_power && held.until.saturating_duration_since(now) < RENEW_BEFORE)
            }
        };
        if !fresh {
            return;
        }
        let timeout = needed.saturating_duration_since(now).max(Duration::from_secs(1));
        match self.power.hold(ASSERTION_NAME, ASSERTION_REASON, timeout) {
            Ok(id) => {
                if let Some(old) = state.held.replace(Held {
                    id,
                    until: now + timeout,
                }) {
                    self.power.release(old.id);
                }
            }
            Err(error) => tracing::warn!("This computer couldn't be kept awake: {error}"),
        }
    }
}

impl Drop for Awake {
    fn drop(&mut self) {
        self.release_all();
    }
}

/// Nothing to hold (tests).
#[allow(dead_code)]
pub struct NoPower;

impl Power for NoPower {
    fn read(&self) -> Reading {
        Reading {
            source: Source::Unknown,
            battery_percent: None,
        }
    }

    fn hold(&self, _name: &str, _reason: &str, _timeout: Duration) -> Result<u32, String> {
        Err("nothing keeps this computer awake here".into())
    }

    fn release(&self, _id: u32) {}
}

#[cfg(target_os = "macos")]
pub mod iokit {
    //! IOKit's power assertions and power sources, through their C functions: no privileges, no
    //! crate.

    use std::ffi::{CStr, CString, c_char, c_void};
    use std::time::Duration;

    use super::{Power, Reading, Source};

    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFArrayRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFNumberRef = *const c_void;
    type CFIndex = isize;
    type CFTypeID = usize;
    type IOReturn = i32;

    const UTF8: u32 = 0x0800_0100;
    const SUCCESS: IOReturn = 0;
    /// `kIOPMAssertionLevelOn`.
    const LEVEL_ON: u32 = 255;
    const CF_NUMBER_SINT32: CFIndex = 3;
    const CF_NUMBER_FLOAT64: CFIndex = 6;

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFStringCreateWithCString(alloc: CFTypeRef, s: *const c_char, encoding: u32) -> CFStringRef;
        fn CFStringGetCString(s: CFStringRef, buf: *mut c_char, size: CFIndex, encoding: u32) -> u8;
        fn CFNumberCreate(alloc: CFTypeRef, kind: CFIndex, value: *const c_void) -> CFNumberRef;
        fn CFNumberGetValue(number: CFNumberRef, kind: CFIndex, value: *mut c_void) -> u8;
        fn CFNumberGetTypeID() -> CFTypeID;
        fn CFStringGetTypeID() -> CFTypeID;
        fn CFGetTypeID(cf: CFTypeRef) -> CFTypeID;
        fn CFArrayGetCount(array: CFArrayRef) -> CFIndex;
        fn CFArrayGetValueAtIndex(array: CFArrayRef, index: CFIndex) -> CFTypeRef;
        fn CFDictionaryGetValue(dict: CFDictionaryRef, key: CFTypeRef) -> CFTypeRef;
        fn CFRelease(cf: CFTypeRef);
    }

    #[link(name = "IOKit", kind = "framework")]
    unsafe extern "C" {
        fn IOPMAssertionCreateWithName(kind: CFStringRef, level: u32, name: CFStringRef, id: *mut u32) -> IOReturn;
        fn IOPMAssertionSetProperty(id: u32, key: CFStringRef, value: CFTypeRef) -> IOReturn;
        fn IOPMAssertionRelease(id: u32) -> IOReturn;
        fn IOPSCopyPowerSourcesInfo() -> CFTypeRef;
        fn IOPSCopyPowerSourcesList(blob: CFTypeRef) -> CFArrayRef;
        fn IOPSGetPowerSourceDescription(blob: CFTypeRef, source: CFTypeRef) -> CFDictionaryRef;
        fn IOPSGetProvidingPowerSourceType(blob: CFTypeRef) -> CFStringRef;
    }

    /// A CoreFoundation object this code made, released when dropped.
    struct Owned(CFTypeRef);

    impl Owned {
        fn string(text: &str) -> Owned {
            let c = CString::new(text).unwrap_or_default();
            Owned(unsafe { CFStringCreateWithCString(std::ptr::null(), c.as_ptr(), UTF8) })
        }

        fn float(value: f64) -> Owned {
            Owned(unsafe { CFNumberCreate(std::ptr::null(), CF_NUMBER_FLOAT64, (&value as *const f64).cast()) })
        }
    }

    impl Drop for Owned {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) }
            }
        }
    }

    fn text(value: CFTypeRef) -> Option<String> {
        if value.is_null() || unsafe { CFGetTypeID(value) != CFStringGetTypeID() } {
            return None;
        }
        let mut buf = [0 as c_char; 128];
        let ok = unsafe { CFStringGetCString(value, buf.as_mut_ptr(), buf.len() as CFIndex, UTF8) };
        (ok != 0).then(|| unsafe { CStr::from_ptr(buf.as_ptr()) }.to_string_lossy().into_owned())
    }

    fn number(value: CFTypeRef) -> Option<i32> {
        if value.is_null() || unsafe { CFGetTypeID(value) != CFNumberGetTypeID() } {
            return None;
        }
        let mut out: i32 = 0;
        let ok = unsafe { CFNumberGetValue(value, CF_NUMBER_SINT32, (&mut out as *mut i32).cast()) };
        (ok != 0).then_some(out)
    }

    /// The internal battery's charge, from its description's current and maximum capacity.
    fn battery_percent(blob: CFTypeRef) -> Option<u8> {
        let list = Owned(unsafe { IOPSCopyPowerSourcesList(blob) });
        if list.0.is_null() {
            return None;
        }
        let (kind_key, current_key, max_key) = (
            Owned::string("Type"),
            Owned::string("Current Capacity"),
            Owned::string("Max Capacity"),
        );
        for index in 0..unsafe { CFArrayGetCount(list.0) } {
            let source = unsafe { CFArrayGetValueAtIndex(list.0, index) };
            let description = unsafe { IOPSGetPowerSourceDescription(blob, source) };
            if description.is_null() {
                continue;
            }
            if text(unsafe { CFDictionaryGetValue(description, kind_key.0) }).as_deref() != Some("InternalBattery") {
                continue;
            }
            let current = number(unsafe { CFDictionaryGetValue(description, current_key.0) })?;
            let max = number(unsafe { CFDictionaryGetValue(description, max_key.0) })?;
            if max <= 0 {
                return None;
            }
            return Some((i64::from(current.max(0)) * 100 / i64::from(max)).min(100) as u8);
        }
        None
    }

    pub struct IoKit;

    impl Power for IoKit {
        /// `IOPSGetProvidingPowerSourceType`: "AC Power", "Battery Power" or "UPS Power".
        fn read(&self) -> Reading {
            let blob = Owned(unsafe { IOPSCopyPowerSourcesInfo() });
            if blob.0.is_null() {
                return Reading {
                    source: Source::Unknown,
                    battery_percent: None,
                };
            }
            let source = match text(unsafe { IOPSGetProvidingPowerSourceType(blob.0) }).as_deref() {
                Some("AC Power") => Source::Ac,
                Some("Battery Power") => Source::Battery,
                _ => Source::Unknown,
            };
            Reading {
                source,
                battery_percent: battery_percent(blob.0),
            }
        }

        fn hold(&self, name: &str, reason: &str, timeout: Duration) -> Result<u32, String> {
            let kind = Owned::string("PreventUserIdleSystemSleep");
            let name = Owned::string(name);
            let mut id: u32 = 0;
            let status = unsafe { IOPMAssertionCreateWithName(kind.0, LEVEL_ON, name.0, &mut id) };
            if status != SUCCESS {
                return Err(format!("IOPMAssertionCreateWithName answered {status:#x}"));
            }
            // The backstop, then the reason Activity Monitor shows. A backstop that won't set
            // means an assertion that could outlive its runs: release it and say so.
            let set = |key: &str, value: &Owned| unsafe { IOPMAssertionSetProperty(id, Owned::string(key).0, value.0) };
            let timed = set("TimeoutSeconds", &Owned::float(timeout.as_secs_f64()));
            let action = set("TimeoutAction", &Owned::string("TimeoutActionRelease"));
            if timed != SUCCESS || action != SUCCESS {
                unsafe { IOPMAssertionRelease(id) };
                return Err(format!("its timeout didn't set ({timed:#x}, {action:#x})"));
            }
            let _ = set("HumanReadableReason", &Owned::string(reason));
            Ok(id)
        }

        fn release(&self, id: u32) {
            unsafe { IOPMAssertionRelease(id) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What the fake was asked to do, in order.
    #[derive(Debug, Clone, PartialEq)]
    enum Call {
        Hold { id: u32, seconds: u64 },
        Release(u32),
    }

    struct FakePower {
        reading: Mutex<Reading>,
        calls: Mutex<Vec<Call>>,
        next: Mutex<u32>,
        fail: Mutex<bool>,
    }

    impl FakePower {
        fn new(source: Source, battery_percent: Option<u8>) -> Arc<FakePower> {
            Arc::new(FakePower {
                reading: Mutex::new(Reading {
                    source,
                    battery_percent,
                }),
                calls: Mutex::default(),
                next: Mutex::new(0),
                fail: Mutex::new(false),
            })
        }

        fn set(&self, source: Source, battery_percent: Option<u8>) {
            *self.reading.lock().unwrap() = Reading {
                source,
                battery_percent,
            };
        }

        fn calls(&self) -> Vec<Call> {
            std::mem::take(&mut *self.calls.lock().unwrap())
        }
    }

    impl Power for FakePower {
        fn read(&self) -> Reading {
            *self.reading.lock().unwrap()
        }

        fn hold(&self, name: &str, reason: &str, timeout: Duration) -> Result<u32, String> {
            assert_eq!(name, ASSERTION_NAME);
            assert_eq!(reason, ASSERTION_REASON);
            if *self.fail.lock().unwrap() {
                return Err("refused".into());
            }
            let mut next = self.next.lock().unwrap();
            *next += 1;
            self.calls.lock().unwrap().push(Call::Hold {
                id: *next,
                seconds: timeout.as_secs(),
            });
            Ok(*next)
        }

        fn release(&self, id: u32) {
            self.calls.lock().unwrap().push(Call::Release(id));
        }
    }

    fn awake(source: Source, battery: Option<u8>) -> (Arc<Awake>, Arc<FakePower>, Arc<FakeClock>) {
        let power = FakePower::new(source, battery);
        let clock = FakeClock::new();
        (Awake::new(power.clone(), clock.clone()), power, clock)
    }

    /// The Mac most tests use: one account's workspace.
    const MAC: &str = "u1.w1";

    const AC: Reading = Reading {
        source: Source::Ac,
        battery_percent: None,
    };

    #[test]
    fn the_rule_follows_each_setting() {
        let battery = |p| Reading {
            source: Source::Battery,
            battery_percent: Some(p),
        };
        let unknown = Reading {
            source: Source::Unknown,
            battery_percent: None,
        };
        assert!(should_hold(KeepAwake::RunningOnPower, AC, true));
        assert!(!should_hold(KeepAwake::RunningOnPower, battery(90), true));
        assert!(!should_hold(KeepAwake::RunningOnPower, AC, false));
        assert!(!should_hold(KeepAwake::RunningOnPower, unknown, true));
        assert!(should_hold(KeepAwake::Running, battery(21), true));
        assert!(!should_hold(KeepAwake::Running, battery(20), true));
        assert!(should_hold(
            KeepAwake::Running,
            Reading {
                source: Source::Battery,
                battery_percent: None
            },
            true
        ));
        assert!(!should_hold(KeepAwake::Running, AC, false));
        assert!(should_hold(KeepAwake::OnPower, AC, false));
        assert!(!should_hold(KeepAwake::OnPower, battery(100), true));
        assert!(!should_hold(KeepAwake::Never, AC, true));
    }

    #[test]
    fn reads_and_writes_the_settings_wire_names() {
        for setting in [
            KeepAwake::RunningOnPower,
            KeepAwake::Running,
            KeepAwake::OnPower,
            KeepAwake::Never,
        ] {
            assert_eq!(KeepAwake::parse(setting.as_str()), Some(setting));
            assert_eq!(serde_json::to_value(setting).unwrap(), setting.as_str());
        }
        assert_eq!(KeepAwake::parse("always"), None);
        assert_eq!(KeepAwake::default(), KeepAwake::RunningOnPower);
    }

    #[test]
    fn holds_while_a_run_goes_on_power_and_releases_when_it_ends() {
        let (awake, power, _clock) = awake(Source::Ac, None);
        assert!(!awake.keeping_awake());
        awake.run_started("run-1", MAC, Some(30));
        assert_eq!(
            power.calls(),
            vec![Call::Hold {
                id: 1,
                seconds: 35 * 60
            }]
        );
        assert!(awake.keeping_awake());
        assert_eq!(
            awake.report(),
            PowerReport {
                source: Some("ac"),
                battery_percent: None,
                keeping_awake: true
            }
        );
        awake.run_ended("run-1");
        assert_eq!(power.calls(), vec![Call::Release(1)]);
        assert!(!awake.keeping_awake());
    }

    #[test]
    fn holds_one_assertion_for_runs_at_once_and_lengthens_it_for_a_later_one() {
        let (awake, power, clock) = awake(Source::Ac, None);
        awake.run_started("run-1", MAC, Some(60));
        assert_eq!(
            power.calls(),
            vec![Call::Hold {
                id: 1,
                seconds: 65 * 60
            }]
        );
        // A shorter run within the first one's time: nothing changes.
        clock.advance(Duration::from_secs(10 * 60));
        awake.run_started("run-2", MAC, Some(20));
        assert_eq!(power.calls(), vec![]);
        // A longer one: a new assertion first, then the old one goes.
        awake.run_started("run-3", MAC, Some(120));
        assert_eq!(
            power.calls(),
            vec![
                Call::Hold {
                    id: 2,
                    seconds: 125 * 60
                },
                Call::Release(1)
            ]
        );
        awake.run_ended("run-3");
        awake.run_ended("run-1");
        assert_eq!(power.calls(), vec![], "run-2 still goes");
        awake.run_ended("run-2");
        assert_eq!(power.calls(), vec![Call::Release(2)]);
    }

    #[test]
    fn a_run_without_a_budget_gets_the_default_one() {
        let (awake, power, _clock) = awake(Source::Ac, None);
        awake.run_started("run-1", MAC, None);
        awake.run_started("run-2", MAC, Some(0));
        assert_eq!(
            power.calls(),
            vec![Call::Hold {
                id: 1,
                seconds: (DEFAULT_MAX_MINUTES + 5) * 60
            }]
        );
    }

    #[test]
    fn follows_the_power_cord_on_each_tick() {
        let (awake, power, _clock) = awake(Source::Battery, Some(80));
        awake.run_started("run-1", MAC, Some(30));
        assert_eq!(power.calls(), vec![], "on battery, the default setting doesn't hold");
        power.set(Source::Ac, Some(80));
        awake.tick();
        assert_eq!(
            power.calls(),
            vec![Call::Hold {
                id: 1,
                seconds: 35 * 60
            }]
        );
        awake.tick();
        assert_eq!(power.calls(), vec![], "a tick with nothing new changes nothing");
        power.set(Source::Battery, Some(79));
        awake.tick();
        assert_eq!(power.calls(), vec![Call::Release(1)]);
        assert_eq!(
            awake.report(),
            PowerReport {
                source: Some("battery"),
                battery_percent: Some(79),
                keeping_awake: false
            }
        );
    }

    #[test]
    fn running_holds_on_battery_until_twenty_percent() {
        let (awake, power, _clock) = awake(Source::Battery, Some(50));
        awake.set_setting(MAC, KeepAwake::Running);
        awake.run_started("run-1", MAC, Some(30));
        assert_eq!(
            power.calls(),
            vec![Call::Hold {
                id: 1,
                seconds: 35 * 60
            }]
        );
        power.set(Source::Battery, Some(20));
        awake.tick();
        assert_eq!(power.calls(), vec![Call::Release(1)]);
    }

    #[test]
    fn on_power_holds_without_runs_and_renews_its_own_backstop() {
        let (awake, power, clock) = awake(Source::Ac, None);
        awake.set_setting(MAC, KeepAwake::OnPower);
        assert_eq!(
            power.calls(),
            vec![Call::Hold {
                id: 1,
                seconds: 30 * 60
            }]
        );
        clock.advance(Duration::from_secs(15 * 60));
        awake.tick();
        assert_eq!(power.calls(), vec![], "15 minutes are left");
        clock.advance(Duration::from_secs(6 * 60));
        awake.tick();
        assert_eq!(
            power.calls(),
            vec![
                Call::Hold {
                    id: 2,
                    seconds: 30 * 60
                },
                Call::Release(1)
            ]
        );
        awake.set_setting(MAC, KeepAwake::Never);
        assert_eq!(power.calls(), vec![Call::Release(2)]);
    }

    #[test]
    fn a_run_past_its_backstop_no_longer_keeps_the_mac_awake() {
        let (awake, power, clock) = awake(Source::Ac, None);
        awake.run_started("run-1", MAC, Some(10));
        assert_eq!(
            power.calls(),
            vec![Call::Hold {
                id: 1,
                seconds: 15 * 60
            }]
        );
        clock.advance(Duration::from_secs(15 * 60));
        // Power management dropped it; the app doesn't hold a new one for that run.
        assert!(!awake.keeping_awake());
        awake.tick();
        assert_eq!(power.calls(), vec![]);
        // A new run holds again; the old one's end changes nothing.
        awake.run_started("run-2", MAC, Some(10));
        assert_eq!(
            power.calls(),
            vec![Call::Hold {
                id: 2,
                seconds: 15 * 60
            }]
        );
        awake.run_ended("run-1");
        assert_eq!(power.calls(), vec![]);
    }

    #[test]
    fn never_holds_and_a_refused_assertion_is_tried_again_next_tick() {
        let (awake, power, _clock) = awake(Source::Ac, None);
        awake.set_setting(MAC, KeepAwake::Never);
        awake.run_started("run-1", MAC, Some(30));
        assert_eq!(power.calls(), vec![]);
        *power.fail.lock().unwrap() = true;
        awake.set_setting(MAC, KeepAwake::RunningOnPower);
        assert!(!awake.keeping_awake());
        *power.fail.lock().unwrap() = false;
        awake.tick();
        assert_eq!(
            power.calls(),
            vec![Call::Hold {
                id: 1,
                seconds: 35 * 60
            }]
        );
    }

    #[test]
    fn quitting_releases_it() {
        let (awake, power, _clock) = awake(Source::Ac, None);
        awake.run_started("run-1", MAC, Some(30));
        power.calls();
        awake.release_all();
        assert_eq!(power.calls(), vec![Call::Release(1)]);
        drop(awake);
        assert_eq!(power.calls(), vec![], "nothing left to release");
    }

    #[test]
    fn each_mac_keeps_its_own_setting_and_any_of_them_can_hold() {
        let (awake, power, _clock) = awake(Source::Battery, Some(60));
        awake.set_setting("u1.acme", KeepAwake::Never);
        awake.set_setting("u1.globex", KeepAwake::Running);
        assert_eq!(
            (
                awake.setting("u1.acme"),
                awake.setting("u1.globex"),
                awake.setting("u2.other")
            ),
            (KeepAwake::Never, KeepAwake::Running, KeepAwake::RunningOnPower)
        );
        // Acme's run doesn't hold the Mac awake; Globex's does, on battery too.
        awake.run_started("run-acme", "u1.acme", Some(30));
        assert_eq!(power.calls(), vec![]);
        awake.run_started("run-globex", "u1.globex", Some(10));
        assert_eq!(
            power.calls(),
            vec![Call::Hold {
                id: 1,
                seconds: 15 * 60
            }]
        );
        awake.run_ended("run-globex");
        assert_eq!(
            power.calls(),
            vec![Call::Release(1)],
            "Acme's run still goes, but Acme says never"
        );
        // A Mac left at home: `on_power` on one Mac holds without runs once it is plugged in.
        awake.set_setting("u1.acme", KeepAwake::OnPower);
        assert_eq!(power.calls(), vec![]);
        power.set(Source::Ac, Some(60));
        awake.tick();
        assert_eq!(
            power.calls(),
            vec![Call::Hold {
                id: 2,
                seconds: 35 * 60
            }],
            "Acme's run's backstop is longer than on_power's"
        );
        // Turned off, a Mac's setting no longer counts.
        awake.run_ended("run-acme");
        awake.forget("u1.acme");
        assert_eq!(power.calls(), vec![Call::Release(2)]);
        assert_eq!(awake.setting("u1.acme"), KeepAwake::RunningOnPower);
    }

    /// The live checks hold a real assertion for a moment and look for it with `pmset`. Holding
    /// one only keeps the Mac awake; releasing it doesn't put the Mac to sleep.
    #[cfg(target_os = "macos")]
    mod live {
        use super::super::iokit::IoKit;
        use super::super::*;
        use std::process::Command;

        fn assertions() -> String {
            let out = Command::new("pmset")
                .args(["-g", "assertions"])
                .output()
                .expect("pmset runs");
            String::from_utf8_lossy(&out.stdout).into_owned()
        }

        fn line_with(text: &str, name: &str) -> Option<String> {
            text.lines()
                .find(|line| line.contains(name))
                .map(|line| line.trim().to_string())
        }

        #[test]
        fn reads_the_power_source_without_privileges() {
            let reading = IoKit.read();
            assert_ne!(reading.source, Source::Unknown, "{reading:?}");
            if let Some(percent) = reading.battery_percent {
                assert!(percent <= 100);
            }
        }

        #[test]
        fn an_assertion_shows_in_pmset_while_held_and_goes_when_released() {
            let name = format!("{ASSERTION_NAME} (test {})", std::process::id());
            let id = IoKit
                .hold(&name, ASSERTION_REASON, Duration::from_secs(60))
                .expect("no privileges needed");
            let during = assertions();
            let line = line_with(&during, &name).unwrap_or_default();
            let next = during
                .lines()
                .skip_while(|l| !l.contains(&name))
                .nth(1)
                .unwrap_or("")
                .trim()
                .to_string();
            IoKit.release(id);
            assert!(line.contains("PreventUserIdleSystemSleep"), "listed by type: {line}");
            assert!(
                next.contains("Timeout will fire in 60 secs") && next.contains("TimeoutActionRelease"),
                "with its backstop: {next}"
            );
            assert!(
                during.contains(&format!("pid {}(", std::process::id())),
                "listed under this process"
            );
            assert_eq!(line_with(&assertions(), &name), None, "released");
        }

        /// About 4 seconds: power management drops an assertion at its timeout by itself.
        #[test]
        #[ignore = "live, about 4 seconds: cargo test power -- --ignored"]
        fn power_management_drops_it_at_its_timeout() {
            let name = format!("Otterflo backstop test {}", std::process::id());
            let id = IoKit
                .hold(&name, ASSERTION_REASON, Duration::from_secs(2))
                .expect("held");
            assert!(line_with(&assertions(), &name).is_some());
            std::thread::sleep(Duration::from_secs(4));
            let after = line_with(&assertions(), &name);
            IoKit.release(id);
            assert!(
                after.as_deref().is_none_or(|line| line.contains("TimedOut")),
                "dropped at its timeout: {after:?}"
            );
        }
    }
}
