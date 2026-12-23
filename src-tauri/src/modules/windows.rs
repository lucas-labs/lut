//! lut's windows: the terminal windows (`main`, then `window-<n>`) and Settings (`settings`).
//!
//! Events follow one rule. Tauri delivers `emit_to(label)` to that window and also to every
//! global `listen()`, and `emit` reaches every window. So an event meant for one window is sent
//! with `emit_to(label)` and heard with a window-scoped listener
//! (`getCurrentWebviewWindow().listen`):
//! - `lut:control-request`: a CLI request, sent to the window that answers it;
//! - `lut:agent-event`, `lut:agent-signal` and `lut:terminal-notification`: sent to the window
//!   that owns the terminal;
//! - `lut:window-presentation`: each window's occlusion, sleep and live resize (macOS);
//! - `lut:open-file`: files opened from Finder, sent to the last focused window;
//! - `lut:settings-tab`: sent to Settings;
//! - `lut:spaces-request`: a Spaces request from Settings, sent to its host window, and
//!   `lut:spaces-list`: the host's list, sent to Settings.
//!
//! These stay app-wide on purpose, because every window shows the same thing:
//! `lut://prefs-changed`, `lut://custom-themes-changed`, `lut:profiles-changed`,
//! `lut://spaces-changed`, `lut:git-changed`, `fs:changed` and `fs:file-written` (which names
//! the window that saved). The other messages between Settings and the terminal windows
//! (`lut:updates-*`, `lut://theme-edit`) are still broadcasts.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewWindow, WebviewWindowBuilder};

/// The first terminal window's label, and the window entry of the configuration.
pub const MAIN: &str = "main";
const TERMINAL_PREFIX: &str = "window-";

/// Whether `label` names a terminal window, not Settings.
pub fn is_terminal_window(label: &str) -> bool {
    label == MAIN
        || label
            .strip_prefix(TERMINAL_PREFIX)
            .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// The terminal windows in the order they were focused, the last focused first.
#[derive(Default)]
pub struct FocusedWindows {
    order: Mutex<Vec<String>>,
    next: AtomicU32,
}

impl FocusedWindows {
    fn order(&self) -> std::sync::MutexGuard<'_, Vec<String>> {
        self.order.lock().unwrap_or_else(|error| error.into_inner())
    }

    /// Records that the terminal window `label` got the focus.
    pub fn focused(&self, label: &str) {
        if !is_terminal_window(label) {
            return;
        }
        let mut order = self.order();
        order.retain(|known| known != label);
        order.insert(0, label.to_string());
    }

    /// Forgets a window that is gone.
    pub fn forget(&self, label: &str) {
        self.order().retain(|known| known != label);
    }

    /// Returns the terminal windows, the last focused first.
    pub fn by_focus(&self) -> Vec<String> {
        self.order().clone()
    }

    /// Returns the label for a new terminal window.
    fn next_label(&self) -> String {
        format!(
            "{TERMINAL_PREFIX}{}",
            self.next.fetch_add(1, Ordering::Relaxed) + 1
        )
    }
}

/// Builds the terminal window `label` from the configuration's `main` window (decorations,
/// transparency, shadow, drag and drop, the macOS title bar), with the browser features off and
/// the window icon installed. It starts hidden; the page shows it after its first paint.
pub fn build_terminal_window(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN)
        .cloned()
        .ok_or_else(|| tauri::Error::WindowNotFound)?;
    config.label = label.to_string();
    let window = WebviewWindowBuilder::from_config(app, &config)?.build()?;
    super::browser_features::disable(&window);
    super::window_icon::install(&window);
    #[cfg(target_os = "macos")]
    super::window_presentation::macos::observe(&window);
    if window.is_focused().unwrap_or(false) {
        app.state::<FocusedWindows>().focused(label);
    }
    Ok(window)
}

/// Opens another terminal window. Development builds only, until lut has a New window command.
#[cfg(debug_assertions)]
#[tauri::command]
pub async fn window_open_dev(app: AppHandle) -> Result<String, String> {
    let label = app.state::<FocusedWindows>().next_label();
    build_terminal_window(&app, &label).map_err(|error| error.to_string())?;
    Ok(label)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_windows_are_main_and_numbered_windows() {
        assert!(is_terminal_window("main"));
        assert!(is_terminal_window("window-2"));
        assert!(!is_terminal_window("settings"));
        assert!(!is_terminal_window("window-"));
        assert!(!is_terminal_window("window-x"));
    }

    #[test]
    fn the_last_focused_terminal_window_comes_first() {
        let focus = FocusedWindows::default();
        focus.focused("main");
        focus.focused("window-1");
        focus.focused("settings");
        assert_eq!(focus.by_focus(), ["window-1", "main"]);
        focus.focused("main");
        assert_eq!(focus.by_focus(), ["main", "window-1"]);
        focus.forget("main");
        assert_eq!(focus.by_focus(), ["window-1"]);
    }

    #[test]
    fn new_windows_get_numbered_labels() {
        let focus = FocusedWindows::default();
        assert_eq!(focus.next_label(), "window-1");
        assert_eq!(focus.next_label(), "window-2");
    }
}
