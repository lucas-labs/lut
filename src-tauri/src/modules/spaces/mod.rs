//! The Spaces store, `lut-spaces.json`: one copy for every window, kept here.
//!
//! The file is loaded once per process. Windows and Settings change it with the generic operations
//! of [`doc`]; each batch is applied to the one copy, sent to every window as
//! `lut://spaces-changed`, and saved a moment later with an atomic write. The rules about Spaces
//! stay in the frontend.
//!
//! A file that is not a JSON object is moved aside, and the frontend moves aside one that does not
//! have the Spaces shape, or copies aside one whose tabs it could not restore, before they are
//! written over. When neither can be done, nothing is saved for the rest of the process.
//!
//! Settings sends its Spaces requests to one terminal window, its host (the last focused), which
//! applies them with the same checks as its own sidebar and sends Settings its list.

pub mod doc;

use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter, Manager, Webview};

use crate::modules::fs;
use crate::modules::fs::atomic::write_atomic;
use crate::modules::fs::recover::{copy_aside, move_aside, RecoveredFile};
use crate::modules::windows;
use doc::{apply_all, Doc, Op};

/// The store's file name, inside the app data dir.
pub const SPACES_FILE: &str = "lut-spaces.json";

/// Start of the name an unusable store file is moved aside under.
pub const BACKUP_PREFIX: &str = "lut-spaces.corrupt-";

/// Sent to every window after each applied batch.
const CHANGED_EVENT: &str = "lut://spaces-changed";

/// A request from Settings, sent to its host window.
const REQUEST_EVENT: &str = "lut:spaces-request";

/// The host window's list, sent to Settings.
const LIST_EVENT: &str = "lut:spaces-list";

const SETTINGS: &str = "settings";

/// How long after a change the file is saved; changes meanwhile are saved together.
const SAVE_DELAY: Duration = Duration::from_millis(500);

/// What a refused batch answers when the document moved on since `base_revision`.
const STALE: &str = "stale";

/// The document as loaded, for a window that starts.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Loaded {
    doc: Doc,
    revision: u64,
    /// True when nothing is saved for the rest of the process.
    blocked: bool,
    /// What was wrong with the file; handed to the first window only, which reports it.
    notice: Option<RecoveredFile>,
}

/// The outcome of moving or copying the file aside.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Aside {
    /// What was done; `None` when another window already did it, and reported it.
    recovered: Option<RecoveredFile>,
    revision: u64,
    blocked: bool,
}

/// A batch another window, or this one, applied.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Changed<'a> {
    revision: u64,
    /// The label of the window that sent it.
    origin: &'a str,
    /// The id the window gave the batch.
    batch: &'a str,
    ops: &'a [Op],
}

#[derive(Default)]
struct Inner {
    loaded: bool,
    doc: Doc,
    revision: u64,
    saved_revision: u64,
    blocked: bool,
    notice: Option<RecoveredFile>,
    moved_aside: bool,
    copied_aside: bool,
    save_scheduled: bool,
    settings_host: Option<String>,
}

/// The one copy of the Spaces document.
#[derive(Default)]
pub struct SpacesStore {
    inner: Mutex<Inner>,
    /// Held while a save writes, so saves land in order.
    saving: Mutex<()>,
}

/// Reads the file. A missing one is empty; one that is not a JSON object is moved aside; one that
/// cannot be read is left in place, and blocks saving.
fn read(path: &Path) -> (Doc, Option<RecoveredFile>) {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return (Doc::new(), None),
        Err(error) => {
            let reason = format!("could not read {}: {error}", path.display());
            return (Doc::new(), Some(RecoveredFile::left_in_place(reason)));
        }
    };
    match serde_json::from_slice::<Map<String, Value>>(&bytes) {
        Ok(doc) => (doc, None),
        Err(error) => (
            Doc::new(),
            Some(move_aside(path, BACKUP_PREFIX, error.to_string())),
        ),
    }
}

impl SpacesStore {
    fn inner(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|error| error.into_inner())
    }

    /// Returns the document, reading the file the first time.
    fn load(&self, path: &Path) -> Loaded {
        let mut inner = self.inner();
        if !inner.loaded {
            let (doc, notice) = read(path);
            inner.loaded = true;
            inner.doc = doc;
            inner.blocked = notice.as_ref().is_some_and(|n| n.backup_path.is_empty());
            inner.notice = notice;
        }
        Loaded {
            doc: inner.doc.clone(),
            revision: inner.revision,
            blocked: inner.blocked,
            notice: inner.notice.take(),
        }
    }

    /// Moves the file aside, once, when its content does not have the Spaces shape: the document
    /// starts empty. A file left in place blocks saving.
    fn move_aside(&self, path: &Path, reason: String) -> Aside {
        let mut inner = self.inner();
        let recovered = (!inner.moved_aside).then(|| {
            inner.moved_aside = true;
            let recovered = move_aside(path, BACKUP_PREFIX, reason);
            inner.blocked |= recovered.backup_path.is_empty();
            inner.doc = Doc::new();
            inner.revision += 1;
            // The file is gone or kept as it is: an empty document needs no save.
            inner.saved_revision = inner.revision;
            recovered
        });
        Aside {
            recovered,
            revision: inner.revision,
            blocked: inner.blocked,
        }
    }

    /// Copies the file aside, once, before tabs the frontend could not restore are written over.
    /// Without a copy, saving is blocked.
    fn copy_aside(&self, path: &Path, reason: String) -> Aside {
        let mut inner = self.inner();
        let recovered = (!inner.copied_aside).then(|| {
            inner.copied_aside = true;
            let recovered = copy_aside(path, BACKUP_PREFIX, reason);
            inner.blocked |= recovered.backup_path.is_empty();
            recovered
        });
        Aside {
            recovered,
            revision: inner.revision,
            blocked: inner.blocked,
        }
    }

    /// Applies a batch, refused as stale when `base_revision` is given and the document moved on,
    /// and calls `applied` with the new revision before another batch can land. Returns the
    /// revision and whether a save must be scheduled.
    fn apply(
        &self,
        ops: &[Op],
        base_revision: Option<u64>,
        applied: impl FnOnce(u64),
    ) -> Result<(u64, bool), String> {
        let mut inner = self.inner();
        if base_revision.is_some_and(|base| base != inner.revision) {
            return Err(STALE.into());
        }
        apply_all(&mut inner.doc, ops)?;
        inner.revision += 1;
        applied(inner.revision);
        let schedule = !inner.blocked && !inner.save_scheduled;
        inner.save_scheduled |= schedule;
        Ok((inner.revision, schedule))
    }

    /// Writes the document when it changed since the last save. A write that fails leaves the file
    /// as it was, and the next save tries again.
    fn save(&self, path: &Path) -> Result<(), String> {
        let _saving = self
            .saving
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let (bytes, revision) = {
            let mut inner = self.inner();
            inner.save_scheduled = false;
            if inner.blocked || inner.saved_revision == inner.revision {
                return Ok(());
            }
            let bytes = serde_json::to_vec_pretty(&inner.doc).map_err(|e| e.to_string())?;
            (bytes, inner.revision)
        };
        match write_atomic(path, &bytes) {
            Ok(()) => {}
            // The new content is in place; only making the rename durable failed. Reporting a
            // failure would have the caller undo a change the file already holds.
            Err(error) if error.committed => log::warn!("[spaces] saved, but {error}"),
            Err(error) => return Err(error.to_string()),
        }
        let mut inner = self.inner();
        inner.saved_revision = inner.saved_revision.max(revision);
        Ok(())
    }

    /// Picks the window Settings' requests go to: the last focused terminal window, else any.
    fn host_for_settings(&self, by_focus: &[String], open: &[String]) -> Option<String> {
        let host = by_focus
            .first()
            .or_else(|| open.iter().filter(|l| windows::is_terminal_window(l)).min())
            .cloned();
        self.inner().settings_host.clone_from(&host);
        host
    }

    fn is_settings_host(&self, label: &str) -> bool {
        self.inner().settings_host.as_deref() == Some(label)
    }

    /// Forgets a window that is gone, so it no longer answers Settings.
    pub fn forget_window(&self, label: &str) {
        let mut inner = self.inner();
        if inner.settings_host.as_deref() == Some(label) {
            inner.settings_host = None;
        }
    }
}

fn store_path(app: &AppHandle) -> Result<PathBuf, String> {
    tauri_plugin_store::resolve_store_path(app, SPACES_FILE).map_err(|e| e.to_string())
}

/// Saves after [`SAVE_DELAY`], with the changes made meanwhile.
fn schedule_save(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SAVE_DELAY).await;
        if let Err(error) = flush(app).await {
            log::warn!("could not save the Spaces: {error}");
        }
    });
}

async fn flush(app: AppHandle) -> Result<(), String> {
    let path = store_path(&app)?;
    fs::blocking(move || app.state::<SpacesStore>().save(&path)).await
}

/// Saves what changed since the last save; called on exit.
pub fn save_now(app: &AppHandle) {
    let Some(state) = app.try_state::<SpacesStore>() else {
        return;
    };
    if let Err(error) = store_path(app).and_then(|path| state.save(&path)) {
        log::warn!("could not save the Spaces on exit: {error}");
    }
}

/// Returns the Spaces document, loading the file the first time.
#[tauri::command]
pub async fn spaces_load(app: AppHandle) -> Result<Loaded, String> {
    let path = store_path(&app)?;
    fs::blocking(move || Ok(app.state::<SpacesStore>().load(&path))).await
}

/// Moves the file aside when its content does not have the Spaces shape (`reason`).
#[tauri::command]
pub async fn spaces_move_aside(app: AppHandle, reason: String) -> Result<Aside, String> {
    let path = store_path(&app)?;
    fs::blocking(move || Ok(app.state::<SpacesStore>().move_aside(&path, reason))).await
}

/// Keeps a copy of the file when some of its tabs could not be restored (`reason`), before they
/// are written over.
#[tauri::command]
pub async fn spaces_copy_aside(app: AppHandle, reason: String) -> Result<Aside, String> {
    let path = store_path(&app)?;
    fs::blocking(move || Ok(app.state::<SpacesStore>().copy_aside(&path, reason))).await
}

/// Applies a batch of operations named `batch` and sends it to every window. With
/// `base_revision`, a document that moved on refuses it with `"stale"`. Returns the new revision.
#[tauri::command]
pub async fn spaces_apply(
    app: AppHandle,
    webview: Webview,
    batch: String,
    ops: Vec<Op>,
    base_revision: Option<u64>,
) -> Result<u64, String> {
    let state = app.state::<SpacesStore>();
    let (revision, schedule) = state.apply(&ops, base_revision, |revision| {
        let changed = Changed {
            revision,
            origin: webview.label(),
            batch: &batch,
            ops: &ops,
        };
        if let Err(error) = app.emit(CHANGED_EVENT, changed) {
            log::warn!("could not send a Spaces change: {error}");
        }
    })?;
    if schedule {
        schedule_save(app.clone());
    }
    Ok(revision)
}

/// Saves the changes now; the error says why they could not be.
#[tauri::command]
pub async fn spaces_flush(app: AppHandle) -> Result<(), String> {
    flush(app).await
}

/// Sends a request from Settings to its host window.
#[tauri::command]
pub async fn spaces_request(app: AppHandle, request: Value) -> Result<(), String> {
    let by_focus = app.state::<windows::FocusedWindows>().by_focus();
    let open: Vec<String> = app.webview_windows().into_keys().collect();
    let host = app
        .state::<SpacesStore>()
        .host_for_settings(&by_focus, &open)
        .ok_or("no lut window is open")?;
    app.emit_to(host.as_str(), REQUEST_EVENT, request)
        .map_err(|error| error.to_string())
}

/// Sends a window's list to Settings when the window is Settings' host.
#[tauri::command]
pub async fn spaces_settings_list(
    app: AppHandle,
    webview: Webview,
    list: Value,
) -> Result<(), String> {
    if !app.state::<SpacesStore>().is_settings_host(webview.label()) {
        return Ok(());
    }
    app.emit_to(SETTINGS, LIST_EVENT, list)
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn backups(dir: &Path) -> Vec<PathBuf> {
        std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| {
                p.file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with(BACKUP_PREFIX)
            })
            .collect()
    }

    fn ops(value: Value) -> Vec<Op> {
        serde_json::from_value(value).unwrap()
    }

    fn rename(id: &str, name: &str) -> Vec<Op> {
        ops(json!([{ "op": "patch", "list": "spaces", "id": id, "fields": { "name": name } }]))
    }

    fn saved(path: &Path) -> Value {
        serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap()
    }

    #[test]
    fn a_missing_file_loads_empty() {
        let dir = tempfile::tempdir().unwrap();
        let loaded = SpacesStore::default().load(&dir.path().join(SPACES_FILE));
        assert!(loaded.doc.is_empty());
        assert_eq!(
            (loaded.revision, loaded.blocked, loaded.notice),
            (0, false, None)
        );
    }

    #[test]
    fn the_file_is_read_once_per_process() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(SPACES_FILE);
        std::fs::write(&path, r#"{"spaces":[{"id":"a"}]}"#).unwrap();
        let store = SpacesStore::default();
        assert_eq!(store.load(&path).doc["spaces"], json!([{ "id": "a" }]));
        std::fs::write(&path, "{}").unwrap();
        assert_eq!(store.load(&path).doc["spaces"], json!([{ "id": "a" }]));
    }

    #[test]
    fn a_file_that_is_not_a_json_object_is_moved_aside_and_reported_once() {
        for content in ["{ not json", "[]", "", "{\"x\":\"\u{fffd}\"", "\u{0}"] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join(SPACES_FILE);
            std::fs::write(&path, content).unwrap();
            let store = SpacesStore::default();
            let first = store.load(&path);
            let notice = first.notice.unwrap();
            assert_eq!(
                std::fs::read_to_string(&notice.backup_path).unwrap(),
                content
            );
            assert!(!path.exists() && first.doc.is_empty() && !first.blocked);
            assert_eq!(store.load(&path).notice, None);
        }
    }

    #[test]
    fn invalid_utf8_is_moved_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(SPACES_FILE);
        std::fs::write(&path, b"{\"x\":\"\xff\"}").unwrap();
        let notice = SpacesStore::default().load(&path).notice.unwrap();
        assert!(!notice.backup_path.is_empty());
    }

    #[test]
    fn a_file_that_cannot_be_read_is_left_in_place_and_nothing_is_saved() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(SPACES_FILE);
        std::fs::create_dir(&path).unwrap();
        let store = SpacesStore::default();
        let loaded = store.load(&path);
        let notice = loaded.notice.unwrap();
        assert!(loaded.blocked && notice.backup_path.is_empty());
        assert!(notice.reason.starts_with("could not read"));
        let (_, schedule) = store.apply(&rename("a", "A"), None, |_| {}).unwrap();
        assert!(!schedule);
        store.save(&path).unwrap();
        assert!(path.is_dir());
    }

    #[test]
    fn a_shape_error_moves_the_file_aside_once_and_empties_the_document() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(SPACES_FILE);
        std::fs::write(&path, r#"{"spaces":"not a list"}"#).unwrap();
        let store = SpacesStore::default();
        store.load(&path);
        let first = store.move_aside(&path, "spaces is not a list".into());
        assert!(!first.recovered.unwrap().backup_path.is_empty());
        assert_eq!((first.revision, first.blocked), (1, false));
        let second = store.move_aside(&path, "spaces is not a list".into());
        assert_eq!((second.recovered, second.revision), (None, 1));
        assert_eq!(backups(dir.path()).len(), 1);
        assert!(store.load(&path).doc.is_empty());
        // Nothing to write until something changes.
        store.save(&path).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn a_file_that_cannot_be_moved_aside_blocks_saving() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("missing").join(SPACES_FILE);
        let store = SpacesStore::default();
        store.load(&path);
        let aside = store.move_aside(&path, "bad".into());
        assert!(aside.blocked && aside.recovered.unwrap().backup_path.is_empty());
    }

    #[test]
    fn broken_tabs_copy_the_file_aside_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(SPACES_FILE);
        std::fs::write(&path, "{}").unwrap();
        let store = SpacesStore::default();
        store.load(&path);
        let first = store.copy_aside(&path, "1 saved tab could not be restored".into());
        assert!(!first.blocked && !first.recovered.unwrap().backup_path.is_empty());
        assert_eq!(store.copy_aside(&path, "again".into()).recovered, None);
        assert_eq!(backups(dir.path()).len(), 1);
        assert!(path.is_file());
    }

    #[test]
    fn a_copy_that_fails_blocks_saving() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(SPACES_FILE);
        let store = SpacesStore::default();
        store.load(&path);
        let aside = store.copy_aside(&path, "broken tabs".into());
        assert!(aside.blocked && aside.recovered.unwrap().backup_path.is_empty());
    }

    #[test]
    fn batches_bump_the_revision_and_a_stale_base_is_refused() {
        let store = SpacesStore::default();
        let insert = ops(json!([{ "op": "insert", "list": "spaces", "item": { "id": "a" } }]));
        let mut seen = Vec::new();
        let (revision, schedule) = store.apply(&insert, Some(0), |r| seen.push(r)).unwrap();
        assert_eq!((revision, schedule), (1, true));
        assert_eq!(
            store.apply(&insert, Some(0), |r| seen.push(r)),
            Err(STALE.into())
        );
        let (revision, schedule) = store
            .apply(&rename("a", "A"), None, |r| seen.push(r))
            .unwrap();
        // One save is already on its way.
        assert_eq!((revision, schedule), (2, false));
        assert_eq!(seen, [1, 2]);
    }

    #[test]
    fn a_refused_batch_changes_nothing() {
        let store = SpacesStore::default();
        let bad = ops(json!([
            { "op": "insert", "list": "spaces", "item": { "id": "a" } },
            { "op": "insert", "list": "spaces", "item": { "id": "a" } },
        ]));
        let mut called = false;
        assert!(store.apply(&bad, None, |_| called = true).is_err());
        assert!(!called);
        assert_eq!(store.inner().revision, 0);
        assert!(store.inner().doc.is_empty());
    }

    #[test]
    fn two_windows_editing_different_spaces_keep_both_edits() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(SPACES_FILE);
        std::fs::write(
            &path,
            r#"{"spaces":[{"id":"a","name":"A"},{"id":"b","name":"B"}]}"#,
        )
        .unwrap();
        let store = SpacesStore::default();
        store.load(&path);
        store.apply(&rename("a", "A2"), None, |_| {}).unwrap();
        let recolour = ops(
            json!([{ "op": "patch", "list": "spaces", "id": "b", "fields": { "color": "red" } }]),
        );
        store.apply(&recolour, None, |_| {}).unwrap();
        store.save(&path).unwrap();
        assert_eq!(
            saved(&path)["spaces"],
            json!([{ "id": "a", "name": "A2" }, { "id": "b", "name": "B", "color": "red" }])
        );
    }

    #[test]
    fn a_save_writes_only_what_changed_since_the_last_one() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(SPACES_FILE);
        let store = SpacesStore::default();
        store.load(&path);
        store.save(&path).unwrap();
        assert!(!path.exists());
        store.apply(&rename("a", "A"), None, |_| {}).unwrap();
        store.save(&path).unwrap();
        assert_eq!(saved(&path), json!({ "spaces": [] }));
        std::fs::remove_file(&path).unwrap();
        store.save(&path).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn a_failed_save_leaves_nothing_half_written_and_is_tried_again() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(SPACES_FILE);
        let store = SpacesStore::default();
        store.load(&path);
        let insert = ops(json!([{ "op": "insert", "list": "spaces", "item": { "id": "a" } }]));
        store.apply(&insert, None, |_| {}).unwrap();
        // The rename fails: a folder holds the file's place.
        std::fs::create_dir(&path).unwrap();
        std::fs::write(path.join("keep"), "x").unwrap();
        assert!(store.save(&path).is_err());
        assert!(path.join("keep").is_file());
        let names: Vec<_> = std::fs::read_dir(dir.path()).unwrap().collect();
        assert_eq!(names.len(), 1, "no temporary file is left");
        std::fs::remove_dir_all(&path).unwrap();
        store.save(&path).unwrap();
        assert_eq!(saved(&path), json!({ "spaces": [{ "id": "a" }] }));
    }

    #[test]
    fn settings_goes_to_the_last_focused_window_else_any_terminal_window() {
        let store = SpacesStore::default();
        let open = ["settings".to_string(), "window-2".into(), "main".into()];
        let by_focus = ["window-2".to_string(), "main".into()];
        assert_eq!(
            store.host_for_settings(&by_focus, &open).as_deref(),
            Some("window-2")
        );
        assert!(store.is_settings_host("window-2") && !store.is_settings_host("main"));
        assert_eq!(store.host_for_settings(&[], &open).as_deref(), Some("main"));
        store.forget_window("main");
        assert!(!store.is_settings_host("main"));
        assert_eq!(store.host_for_settings(&[], &["settings".into()]), None);
    }
}
