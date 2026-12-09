//! Zoom, as a browser does it (contracts/desktop.md, "Zoom"): ⌘+ / ⌘− / ⌘0 on a Mac, Ctrl on
//! Windows and Linux (⌘= and the numpad's keys count as +), and View › Zoom In, Zoom Out and Actual
//! Size (the Mac's menu bar; the tray's menu on Windows and Linux). The steps are Chrome's, 50% to
//! 200%. The level is this computer's, kept in `zoom.json` in the app's data folder, and every
//! window of the app has it (the webview's own zoom, `set_zoom`).
//!
//! The keys are heard in the page (src/bridge.js, `shell.zoom`), so they work on every OS and in
//! every window; on a Mac the menu's shortcuts are the same keys, and whichever hears them first
//! zooms once.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

/// Chrome's steps, in percent.
pub const STEPS: [u32; 11] = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
/// Actual size.
pub const ACTUAL: u32 = 100;

/// The menu items' ids.
pub const MENU_IN: &str = "zoom-in";
pub const MENU_OUT: &str = "zoom-out";
pub const MENU_ACTUAL: &str = "zoom-actual";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    In,
    Out,
    Actual,
}

impl Step {
    /// `shell.zoom`'s argument: `in`, `out` or `actual`.
    pub fn parse(value: &str) -> Option<Step> {
        match value {
            "in" => Some(Step::In),
            "out" => Some(Step::Out),
            "actual" => Some(Step::Actual),
            _ => None,
        }
    }

    /// A menu item's.
    pub fn from_menu(id: &str) -> Option<Step> {
        match id {
            MENU_IN => Some(Step::In),
            MENU_OUT => Some(Step::Out),
            MENU_ACTUAL => Some(Step::Actual),
            _ => None,
        }
    }
}

/// The level after `step` from `percent`: the next step up or down (a level between two steps,
/// as an old file may hold, goes to the nearest one that way), never past 50% or 200%.
pub fn next(percent: u32, step: Step) -> u32 {
    match step {
        Step::Actual => ACTUAL,
        Step::In => STEPS.iter().copied().find(|level| *level > percent).unwrap_or(STEPS[STEPS.len() - 1]),
        Step::Out => STEPS.iter().rev().copied().find(|level| *level < percent).unwrap_or(STEPS[0]),
    }
}

/// A level read back: one of the steps, else actual size.
pub fn valid(percent: u32) -> u32 {
    if STEPS.contains(&percent) { percent } else { ACTUAL }
}

#[derive(Serialize, Deserialize)]
struct Saved {
    version: u32,
    percent: u32,
}

/// This computer's level, and where it is kept.
pub struct Zoom {
    file: PathBuf,
    percent: Mutex<u32>,
}

impl Zoom {
    /// The level saved in `data_dir`, or actual size.
    pub fn load(data_dir: &Path) -> Self {
        let file = data_dir.join("zoom.json");
        let percent = std::fs::read(&file).ok().and_then(|bytes| serde_json::from_slice::<Saved>(&bytes).ok()).map(|saved| valid(saved.percent)).unwrap_or(ACTUAL);
        Self { file, percent: Mutex::new(percent) }
    }

    pub fn percent(&self) -> u32 {
        *self.percent.lock().unwrap()
    }

    /// Takes `step` and saves the level; returns it.
    pub fn step(&self, step: Step) -> u32 {
        let percent = {
            let mut percent = self.percent.lock().unwrap();
            *percent = next(*percent, step);
            *percent
        };
        if let Ok(bytes) = serde_json::to_vec(&Saved { version: 1, percent }) {
            let _ = crate::files::write_atomic(&self.file, &bytes, None);
        }
        percent
    }
}

/// Every window of the app at this computer's level.
pub fn apply<R: Runtime>(app: &AppHandle<R>) {
    let Some(zoom) = app.try_state::<Zoom>() else { return };
    let scale = f64::from(zoom.percent()) / 100.0;
    for window in app.webview_windows().values() {
        let _ = window.set_zoom(scale);
    }
}

/// A step from the keys or the menu: taken, saved and applied everywhere.
pub fn take<R: Runtime>(app: &AppHandle<R>, step: Step) -> u32 {
    let Some(zoom) = app.try_state::<Zoom>() else { return ACTUAL };
    let percent = zoom.step(step);
    apply(app);
    percent
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_as_chrome_does_and_stops_at_the_ends() {
        assert_eq!(next(100, Step::In), 110);
        assert_eq!(next(110, Step::In), 125);
        assert_eq!(next(175, Step::In), 200);
        assert_eq!(next(200, Step::In), 200);
        assert_eq!(next(100, Step::Out), 90);
        assert_eq!(next(67, Step::Out), 50);
        assert_eq!(next(50, Step::Out), 50);
        assert_eq!(next(150, Step::Actual), 100);
        // A level between steps goes to the nearest step that way.
        assert_eq!(next(130, Step::In), 150);
        assert_eq!(next(130, Step::Out), 125);
        // Every step up, then every step down, visits each step once.
        let mut level = 50;
        let mut up = vec![level];
        while level < 200 {
            level = next(level, Step::In);
            up.push(level);
        }
        assert_eq!(up, STEPS);
    }

    #[test]
    fn reads_the_steps_and_menu_ids() {
        assert_eq!(Step::parse("in"), Some(Step::In));
        assert_eq!(Step::parse("actual"), Some(Step::Actual));
        assert_eq!(Step::parse("reset"), None);
        assert_eq!(Step::from_menu(MENU_OUT), Some(Step::Out));
        assert_eq!(Step::from_menu("quit"), None);
    }

    #[test]
    fn the_level_is_kept_across_starts() {
        let dir = tempfile::tempdir().unwrap();
        let zoom = Zoom::load(dir.path());
        assert_eq!(zoom.percent(), 100);
        assert_eq!(zoom.step(Step::In), 110);
        assert_eq!(zoom.step(Step::In), 125);
        assert_eq!(Zoom::load(dir.path()).percent(), 125);
        // A level that isn't a step, or a file that isn't ours, is actual size.
        std::fs::write(dir.path().join("zoom.json"), br#"{"version":1,"percent":333}"#).unwrap();
        assert_eq!(Zoom::load(dir.path()).percent(), 100);
        std::fs::write(dir.path().join("zoom.json"), b"not json").unwrap();
        assert_eq!(Zoom::load(dir.path()).percent(), 100);
    }
}
