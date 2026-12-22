use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::State;

#[derive(Clone, Copy, Default, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresentationSnapshot {
    revision: u64,
    occluded: bool,
    sleeping: bool,
    /// The user is dragging the window's edge or corner. Renderers keep their canvas backing
    /// stores stable for the duration instead of reallocating on every step.
    live_resize: bool,
}

#[cfg(any(target_os = "macos", test))]
impl PresentationSnapshot {
    /// The window is not being looked at: occluded, or the machine is asleep.
    fn hidden(&self) -> bool {
        self.occluded || self.sleeping
    }

    fn update(&mut self, change: Change) -> Option<Self> {
        let occluded = change.occluded.unwrap_or(self.occluded);
        let sleeping = change.sleeping.unwrap_or(self.sleeping);
        let live_resize = change.live_resize.unwrap_or(self.live_resize);
        if self.occluded == occluded && self.sleeping == sleeping && self.live_resize == live_resize
        {
            return None;
        }
        self.occluded = occluded;
        self.sleeping = sleeping;
        self.live_resize = live_resize;
        self.revision += 1;
        Some(*self)
    }
}

/// What a notification reports; fields it does not know stay as they are.
#[cfg(any(target_os = "macos", test))]
#[derive(Clone, Copy, Default)]
struct Change {
    occluded: Option<bool>,
    sleeping: Option<bool>,
    live_resize: Option<bool>,
}

#[derive(Default)]
struct Presentations {
    windows: HashMap<String, PresentationSnapshot>,
    /// The machine is asleep: shared by every window, and the starting value of a new one.
    sleeping: bool,
}

/// Each terminal window's presentation, by window label.
#[derive(Default)]
pub struct WindowPresentationState(Mutex<Presentations>);

/// A window whose presentation changed, and whether it was hidden before.
#[cfg(any(target_os = "macos", test))]
struct Changed {
    label: String,
    was_hidden: bool,
    next: PresentationSnapshot,
}

impl WindowPresentationState {
    fn lock(&self) -> std::sync::MutexGuard<'_, Presentations> {
        self.0.lock().unwrap_or_else(|error| error.into_inner())
    }

    /// Returns the presentation of the window `label`; a window not observed yet shows the
    /// machine's sleep state only.
    pub fn snapshot(&self, label: &str) -> PresentationSnapshot {
        let presentations = self.lock();
        presentations
            .windows
            .get(label)
            .copied()
            .unwrap_or(PresentationSnapshot {
                sleeping: presentations.sleeping,
                ..PresentationSnapshot::default()
            })
    }

    /// Drops the presentation of a window that is gone.
    pub fn forget(&self, label: &str) {
        self.lock().windows.remove(label);
    }

    /// Applies a change of one window's own state (occlusion, live resize).
    #[cfg(any(target_os = "macos", test))]
    fn apply(&self, label: &str, change: Change) -> Option<Changed> {
        let mut presentations = self.lock();
        // A new window starts shown, as its terminals do natively; the machine's sleep then
        // arrives as a change, so a window first seen asleep is hidden natively too.
        let change = Change {
            sleeping: Some(presentations.sleeping),
            ..change
        };
        let snapshot = presentations.windows.entry(label.to_string()).or_default();
        let was_hidden = snapshot.hidden();
        snapshot.update(change).map(|next| Changed {
            label: label.to_string(),
            was_hidden,
            next,
        })
    }

    /// Applies the machine going to sleep or waking to every window.
    #[cfg(any(target_os = "macos", test))]
    fn apply_sleep(&self, sleeping: bool) -> Vec<Changed> {
        let mut presentations = self.lock();
        presentations.sleeping = sleeping;
        let change = Change {
            sleeping: Some(sleeping),
            ..Change::default()
        };
        presentations
            .windows
            .iter_mut()
            .filter_map(|(label, snapshot)| {
                let was_hidden = snapshot.hidden();
                snapshot.update(change).map(|next| Changed {
                    label: label.clone(),
                    was_hidden,
                    next,
                })
            })
            .collect()
    }
}

/// Returns the calling window's presentation.
#[tauri::command]
pub fn window_presentation_state(
    webview: tauri::Webview,
    state: State<'_, WindowPresentationState>,
) -> PresentationSnapshot {
    state.snapshot(webview.label())
}

#[cfg(target_os = "macos")]
pub mod macos {
    use super::{Change, Changed, WindowPresentationState};
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::ProtocolObject;
    use objc2_app_kit::{
        NSWindow, NSWindowDidChangeOcclusionStateNotification,
        NSWindowDidEndLiveResizeNotification, NSWindowOcclusionState,
        NSWindowWillStartLiveResizeNotification, NSWorkspace, NSWorkspaceDidWakeNotification,
        NSWorkspaceWillSleepNotification,
    };
    use objc2_foundation::{
        NSNotification, NSNotificationCenter, NSObjectProtocol, NSOperationQueue,
    };
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::ptr::NonNull;
    use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

    struct Observer {
        center: Retained<NSNotificationCenter>,
        token: Retained<ProtocolObject<dyn NSObjectProtocol>>,
    }

    impl Drop for Observer {
        fn drop(&mut self) {
            unsafe { self.center.removeObserver((*self.token).as_ref()) };
        }
    }

    thread_local! {
        /// Sleep and wake, observed once for every window.
        static SYSTEM: RefCell<Vec<Observer>> = const { RefCell::new(Vec::new()) };
        /// Each window's own notifications, by label.
        static WINDOWS: RefCell<HashMap<String, Vec<Observer>>> = RefCell::new(HashMap::new());
    }

    fn occluded(app: &AppHandle, label: &str) -> Option<bool> {
        let window = app.get_webview_window(label)?;
        let pointer = window.ns_window().ok()?;
        // Tauri owns this NSWindow; notification callbacks run on the main queue.
        let native = unsafe { &*pointer.cast::<NSWindow>() };
        Some(
            !native
                .occlusionState()
                .contains(NSWindowOcclusionState::Visible),
        )
    }

    fn publish(app: &AppHandle, changed: Changed) {
        // Applied natively, with no frontend round trip: hidden terminals
        // switch to the occluded delivery cadence the moment the OS says so.
        if changed.was_hidden != changed.next.hidden() {
            if let Some(pty) = app.try_state::<crate::modules::pty::PtyState>() {
                pty.set_window_hidden(&changed.label, changed.next.hidden());
            }
        }
        let _ = app.emit_to(&changed.label, "lut:window-presentation", changed.next);
    }

    fn update(app: &AppHandle, label: &str, live_resize: Option<bool>) {
        let change = Change {
            occluded: occluded(app, label),
            sleeping: None,
            live_resize,
        };
        if let Some(changed) = app.state::<WindowPresentationState>().apply(label, change) {
            publish(app, changed);
        }
    }

    fn sleep(app: &AppHandle, sleeping: bool) {
        for changed in app.state::<WindowPresentationState>().apply_sleep(sleeping) {
            publish(app, changed);
        }
    }

    /// Observes the machine going to sleep and waking, for every window.
    pub fn install(app: &AppHandle) {
        SYSTEM.with_borrow_mut(Vec::clear);
        let queue = NSOperationQueue::mainQueue();
        let center = NSWorkspace::sharedWorkspace().notificationCenter();
        for (name, sleeping) in unsafe {
            [
                (NSWorkspaceWillSleepNotification, true),
                (NSWorkspaceDidWakeNotification, false),
            ]
        } {
            let handle = app.clone();
            let block = RcBlock::new(move |_: NonNull<NSNotification>| sleep(&handle, sleeping));
            let token = unsafe {
                center.addObserverForName_object_queue_usingBlock(
                    Some(name),
                    None,
                    Some(&queue),
                    &block,
                )
            };
            SYSTEM.with_borrow_mut(|observers| {
                observers.push(Observer {
                    center: center.clone(),
                    token,
                })
            });
        }
    }

    /// Observes the occlusion and live resize of `window`, on the main thread.
    pub fn observe(window: &WebviewWindow) {
        let app = window.app_handle().clone();
        let label = window.label().to_string();
        let _ = window.run_on_main_thread(move || observe_now(&app, &label));
    }

    fn observe_now(app: &AppHandle, label: &str) {
        let Some(window) = app.get_webview_window(label) else {
            return;
        };
        let Ok(pointer) = window.ns_window() else {
            return;
        };
        let native = unsafe { &*pointer.cast::<NSWindow>() };
        let queue = NSOperationQueue::mainQueue();
        let center = NSNotificationCenter::defaultCenter();
        let mut observers = Vec::new();
        // Live resize brackets one user drag of an edge or corner (not programmatic setFrame
        // calls), exactly the span in which WebKit holds on to every swapchain a resizing
        // canvas retires.
        for (name, live_resize) in unsafe {
            [
                (NSWindowDidChangeOcclusionStateNotification, None),
                (NSWindowWillStartLiveResizeNotification, Some(true)),
                (NSWindowDidEndLiveResizeNotification, Some(false)),
            ]
        } {
            let handle = app.clone();
            let owner = label.to_string();
            let block = RcBlock::new(move |_: NonNull<NSNotification>| {
                update(&handle, &owner, live_resize)
            });
            let token = unsafe {
                center.addObserverForName_object_queue_usingBlock(
                    Some(name),
                    Some(native),
                    Some(&queue),
                    &block,
                )
            };
            observers.push(Observer {
                center: center.clone(),
                token,
            });
        }
        WINDOWS.with_borrow_mut(|windows| windows.insert(label.to_string(), observers));
        update(app, label, None);
    }

    /// Stops observing a window that is gone. Runs on the main thread (the run loop).
    pub fn forget(label: &str) {
        WINDOWS.with_borrow_mut(|windows| windows.remove(label));
    }

    pub fn uninstall() {
        WINDOWS.with_borrow_mut(HashMap::clear);
        SYSTEM.with_borrow_mut(Vec::clear);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_notifications_are_deduplicated_and_ordered() {
        let mut state = PresentationSnapshot::default();
        assert_eq!(state.update(occluded(true)).unwrap().revision, 1);
        for _ in 0..10_000 {
            assert!(state.update(occluded(true)).is_none());
        }
        assert_eq!(state.update(sleeping(true)).unwrap().revision, 2);
        let wake = Change {
            occluded: Some(false),
            sleeping: Some(false),
            live_resize: None,
        };
        assert_eq!(state.update(wake).unwrap().revision, 3);
        assert!(!state.occluded && !state.sleeping);
    }

    #[test]
    fn terminals_slow_down_when_the_window_is_occluded_or_the_machine_sleeps() {
        let mut state = PresentationSnapshot::default();
        assert!(!state.hidden());
        assert!(state.update(occluded(true)).unwrap().hidden());
        // Waking while still occluded keeps terminals on the slow cadence.
        assert!(state.update(sleeping(true)).unwrap().hidden());
        assert!(state.update(sleeping(false)).unwrap().hidden());
        assert!(state.update(sleeping(false)).is_none());
        assert!(!state.update(occluded(false)).unwrap().hidden());
        assert!(state.update(sleeping(true)).unwrap().hidden());
    }

    #[test]
    fn live_resize_is_reported_once_per_drag_and_never_hides_terminals() {
        let mut state = PresentationSnapshot::default();
        let start = state.update(live_resize(true)).unwrap();
        assert!(start.live_resize && !start.hidden());
        // AppKit sends the start notification once per drag, but a repeat must be harmless.
        assert!(state.update(live_resize(true)).is_none());
        // Occlusion changes during a drag keep the flag.
        let occluded = state.update(occluded(true)).unwrap();
        assert!(occluded.live_resize && occluded.hidden());
        let end = state.update(live_resize(false)).unwrap();
        assert!(!end.live_resize);
        assert_eq!(end.revision, 3);
    }

    #[test]
    fn each_window_has_its_own_presentation_and_sleep_reaches_every_window() {
        let state = WindowPresentationState::default();
        let changed = state.apply("main", occluded(true)).unwrap();
        assert!(!changed.was_hidden && changed.next.hidden());
        assert!(!state.snapshot("window-1").hidden());
        assert!(state.apply("window-1", live_resize(true)).is_some());

        let slept = state.apply_sleep(true);
        let mut labels: Vec<&str> = slept.iter().map(|c| c.label.as_str()).collect();
        labels.sort_unstable();
        assert_eq!(labels, ["main", "window-1"]);
        // A window first seen while the machine sleeps starts asleep, and is hidden natively.
        assert!(state.snapshot("window-2").sleeping);
        let changed = state.apply("window-2", occluded(false)).unwrap();
        assert!(!changed.was_hidden && changed.next.hidden());

        state.forget("main");
        assert!(!state.snapshot("main").occluded);
    }

    #[test]
    fn snapshot_serializes_camel_case_for_the_frontend() {
        let mut state = PresentationSnapshot::default();
        let json = serde_json::to_value(state.update(live_resize(true)).unwrap()).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "revision": 1,
                "occluded": false,
                "sleeping": false,
                "liveResize": true,
            })
        );
    }

    fn occluded(value: bool) -> Change {
        Change {
            occluded: Some(value),
            ..Change::default()
        }
    }

    fn sleeping(value: bool) -> Change {
        Change {
            sleeping: Some(value),
            ..Change::default()
        }
    }

    fn live_resize(value: bool) -> Change {
        Change {
            live_resize: Some(value),
            ..Change::default()
        }
    }
}
