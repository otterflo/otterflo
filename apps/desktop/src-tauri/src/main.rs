// No console window on Windows in release builds (later; macOS first).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    otterflo_desktop::run();
}
