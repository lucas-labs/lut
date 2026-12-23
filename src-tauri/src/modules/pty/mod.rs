pub(crate) mod agent_detect;
mod da_filter;
mod foreground;
mod gate;
mod hub;
mod output;
mod presentation;
mod program_name;
mod protocol;
mod queue;
mod session;
pub(crate) mod shell_init;
mod terminal_colors;
#[cfg(unix)]
mod unix_reader;
mod wake;
mod wire;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::thread;

use portable_pty::PtySize;
use tauri::Manager;

use crate::modules::control::ControlState;
use crate::modules::host_paths::{host_to_linux, linux_to_host, ToolRuntime};
use crate::modules::profiles::commands::resolve_launch;
use crate::modules::profiles::store::ProfilesState;
use crate::modules::profiles::LaunchCwd;
use crate::modules::workspace::{user_spawn_cwd, SpawnCwd, WorkspaceRegistry};
use hub::{Command, Hub};
pub use presentation::PresentationClass;
pub use protocol::stream_protocol;
use session::Session;
use shell_init::{LaunchError, LaunchSpec, LaunchTarget};
use terminal_colors::TerminalColors;

/// Largest `pty_set_presentation` batch accepted; a window never has more
/// terminals than this, so anything larger is a malformed request.
const MAX_PRESENTATION_BATCH: usize = 4096;

/// A live terminal resolved from a frontend pane id.
#[derive(Clone)]
pub struct PaneTarget {
    pub pty_id: u32,
    pub owner: Arc<str>,
    pub link: Arc<agent_detect::AgentLink>,
    /// The pane, by its id in the owner window.
    pub leaf: u32,
}

pub struct PtyState {
    sessions: RwLock<HashMap<u32, Arc<Session>>>,
    // Starts at 1 so freshly-handed-out ids are never 0, which the frontend
    // sometimes treats as "unset". Increments monotonically; never reused.
    next_id: AtomicU32,
    hub: Hub,
    /// Resolved from the app's config on the first `lut-pty` request.
    origins: OnceLock<gate::AllowedOrigins>,
    /// How many times each window's terminals were closed (reload, close). A terminal that was
    /// still starting then is not registered: nothing would be left to close it.
    closings: Mutex<HashMap<String, u64>>,
}

impl Default for PtyState {
    fn default() -> Self {
        Self {
            sessions: RwLock::new(HashMap::new()),
            next_id: AtomicU32::new(1),
            hub: Hub::new(),
            origins: OnceLock::new(),
            closings: Mutex::new(HashMap::new()),
        }
    }
}

impl PtyState {
    /// Removes a session from the registry and from the hub's delivery set.
    pub(super) fn take(&self, id: u32) -> Option<Arc<Session>> {
        let session = self.sessions.write().unwrap().remove(&id);
        if session.is_some() {
            self.hub.submit(Command::Unregister { id });
        }
        session
    }

    /// The live terminal `pty_id` when it runs in a frontend pane. Its id is the pane id the
    /// control server knows (`LUT_PANE_ID`): unique in the process, unlike the pane's own id,
    /// which only its window knows. Finished sessions are not live.
    pub fn pane_target(&self, pty_id: u32) -> Option<PaneTarget> {
        let sessions = self.sessions.read().unwrap();
        let session = sessions.get(&pty_id)?;
        let leaf = session.pane_id?;
        if session.finished.load(Ordering::Acquire) {
            return None;
        }
        Some(PaneTarget {
            pty_id,
            owner: session.owner.clone(),
            link: session.link.clone(),
            leaf,
        })
    }

    /// How many times the window `label`'s terminals were closed.
    fn closings(&self, label: &str) -> u64 {
        let closings = self.closings.lock().unwrap_or_else(|e| e.into_inner());
        closings.get(label).copied().unwrap_or(0)
    }

    /// Registers a terminal that started, unless its window's terminals were closed since it
    /// began (`closings` is the count it saw); then closes it and returns false.
    fn publish(&self, id: u32, session: Arc<Session>, closings: u64) -> bool {
        let mut sessions = self.sessions.write().unwrap();
        if self.closings(&session.owner) != closings {
            drop(sessions);
            self.hub.submit(Command::Unregister { id });
            reap(id, session, "window closed while it started");
            return false;
        }
        sessions.insert(id, session);
        true
    }

    /// Removes from the registry every terminal the window `label` owns. Counted first, so a
    /// terminal still starting is closed when it finishes (`publish`).
    fn remove_owned(&self, label: &str) -> Vec<(u32, Arc<Session>)> {
        *self
            .closings
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(label.to_string())
            .or_default() += 1;
        let mut sessions = self.sessions.write().unwrap();
        let ids: Vec<u32> = sessions
            .iter()
            .filter(|(_, session)| &*session.owner == label)
            .map(|(id, _)| *id)
            .collect();
        ids.into_iter()
            .filter_map(|id| sessions.remove(&id).map(|session| (id, session)))
            .collect()
    }

    /// Closes every terminal the window `label` owns and returns how many.
    pub fn close_owner(&self, label: &str) -> usize {
        let owned = self.remove_owned(label);
        let count = owned.len();
        for (id, session) in owned {
            self.hub.submit(Command::Unregister { id });
            reap(id, session, "close_all");
        }
        count
    }

    /// The window's page navigated away (reload, HMR): its stream token dies
    /// and its terminals stop producing output until the new page's
    /// `pty_close_all` reaps them, exactly as when their channel went away.
    pub fn reset_webview(&self, label: &str) {
        self.hub.submit(Command::ResetWebview {
            label: Arc::from(label),
        });
        for session in self.sessions.read().unwrap().values() {
            if &*session.owner == label {
                session.close_output();
            }
        }
    }

    /// The webview is gone: close every terminal it owned.
    pub fn destroy_webview(&self, label: &str) {
        self.hub.submit(Command::RemoveWebview {
            label: Arc::from(label),
        });
        for (id, session) in self.remove_owned(label) {
            reap(id, session, "webview destroyed");
        }
    }

    /// Native window occlusion or system sleep: every terminal of the window
    /// drops to the occluded cadence without a frontend round trip.
    pub fn set_window_hidden(&self, label: &str, hidden: bool) {
        self.hub.submit(Command::WindowHidden {
            label: Arc::from(label),
            hidden,
        });
    }
}

fn check_presentation_batch(ids: &[u32]) -> Result<(), String> {
    if ids.len() > MAX_PRESENTATION_BATCH {
        return Err(format!(
            "pty_set_presentation: at most {MAX_PRESENTATION_BATCH} ids per call"
        ));
    }
    Ok(())
}

/// Closes output, kills the child and drops the session off the caller's
/// thread (`ClosePseudoConsole` can block until conhost drains).
fn reap(id: u32, session: Arc<Session>, reason: &str) {
    session.close_output();
    if let Err(e) = session.killer.lock().unwrap().kill() {
        // Non-fatal: the child may already have exited on its own (e.g. the
        // user ran `exit`). Log so this isn't invisible during debugging.
        log::debug!("pty {reason}: kill id={id} returned {e}");
    }
    thread::Builder::new()
        .name(format!("lut-pty-drop-{id}"))
        .spawn(move || {
            let t0 = std::time::Instant::now();
            session::drop_session(session);
            log::info!(
                "pty session id={id} dropped in {}ms",
                t0.elapsed().as_millis()
            );
        })
        .expect("spawn pty drop thread");
}

/// What `pty_open` answers: the terminal, the profile it opened (`None` only when no profile is
/// listed), where it runs (so its reported directories become host paths), the directory it
/// started in (`~` is the distro's home) and, when the requested one could not be used, why
/// (`LaunchError::CwdUnavailable`).
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyOpened {
    pub id: u32,
    pub profile_id: Option<String>,
    pub runtime: ToolRuntime,
    pub cwd: Option<String>,
    pub warning: Option<LaunchError>,
}

/// The requested directory as a host path (to check and authorize) and as the launch sees it.
/// The pane's directory is a host path; a profile's starting directory is written in the
/// profile's own filesystem. A host folder a distro cannot reach (another distro's) is unusable.
fn requested_dir(cwd: &LaunchCwd, runtime: &ToolRuntime) -> Result<(String, String), String> {
    match (cwd, runtime) {
        (LaunchCwd::Pane(dir) | LaunchCwd::Profile(dir), ToolRuntime::Host) => {
            Ok((dir.clone(), dir.clone()))
        }
        (LaunchCwd::Pane(host), ToolRuntime::Wsl { distro }) => {
            Ok((host.clone(), host_to_linux(distro, host)?))
        }
        (LaunchCwd::Profile(inner), ToolRuntime::Wsl { distro }) => {
            Ok((linux_to_host(distro, inner)?, inner.clone()))
        }
    }
}

/// Checks and authorizes the requested directory; a usable one is given as the launch sees it.
fn spawn_cwd(
    registry: &WorkspaceRegistry,
    cwd: Option<&LaunchCwd>,
    runtime: &ToolRuntime,
) -> SpawnCwd {
    let Some(cwd) = cwd else {
        return SpawnCwd::Default;
    };
    match requested_dir(cwd, runtime) {
        Ok((host, launch)) => match user_spawn_cwd(registry, Some(&host)) {
            SpawnCwd::Requested(_) => SpawnCwd::Requested(launch),
            other => other,
        },
        Err(reason) => SpawnCwd::Unusable {
            requested: cwd.as_str().to_string(),
            reason,
        },
    }
}

/// The directory a launch starts in, and the warning when the requested one could not be used.
/// Unusable falls back to home; none asked for is the default (`default_cwd`). In WSL both are
/// left to `wsl.exe`, which starts in the distro's home.
fn launch_cwd(spawn: SpawnCwd, wsl: bool) -> (Option<String>, Option<LaunchError>) {
    match spawn {
        SpawnCwd::Requested(cwd) => (Some(cwd), None),
        SpawnCwd::Default => ((!wsl).then(shell_init::default_cwd).flatten(), None),
        SpawnCwd::Unusable { requested, reason } => (
            (!wsl).then(shell_init::home_cwd).flatten(),
            Some(LaunchError::CwdUnavailable {
                cwd: requested,
                reason,
            }),
        ),
    }
}

/// The filesystem a launch's directory is checked in: the host's, or the distro's. A WSL launch
/// without a distro gets the default one named here, so the check and the launch agree on it.
fn launch_env(spec: &mut LaunchSpec) -> Result<ToolRuntime, LaunchError> {
    match &mut spec.target {
        LaunchTarget::Native => Ok(ToolRuntime::Host),
        LaunchTarget::Wsl { distro } => {
            let name = shell_init::wsl_distro(distro.take())?;
            *distro = Some(name.clone());
            Ok(ToolRuntime::Wsl { distro: name })
        }
    }
}

/// Opens a terminal with the profile `profile_id`, or the default profile when `None`; `cwd`
/// overrides the profile's starting directory. The profile is resolved here.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn pty_open(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    state: tauri::State<'_, PtyState>,
    control: tauri::State<'_, ControlState>,
    cols: u16,
    rows: u16,
    profile_id: Option<String>,
    cwd: Option<String>,
    pane_id: Option<u32>,
    presentation: Option<PresentationClass>,
    colors: Option<TerminalColors>,
) -> Result<PtyOpened, LaunchError> {
    let id = state.next_id.fetch_add(1, Ordering::Relaxed);
    let closings = state.closings(webview.label());
    let shell_control = control.inner().clone();
    let control_app = app.clone();
    let owner: Arc<str> = Arc::from(webview.label());
    let hub = state.hub.clone();
    let class = presentation.unwrap_or_default();
    let (session, opened_profile, runtime, opened_cwd, warning, credential, pending_credential) =
        tauri::async_runtime::spawn_blocking(move || {
            // Waiting for the first profile detection, naming the default distro (the registry)
            // and authorizing the directory (a network volume, or wsl.exe) all touch the disk:
            // never on a worker.
            let resolved =
                resolve_launch(&app.state::<ProfilesState>(), profile_id.as_deref(), cwd)?;
            let mut launch = resolved.spec;
            let env = launch_env(&mut launch)?;
            let wsl = env.is_wsl();
            // A Windows helper cannot execute inside WSL without explicit path and
            // network translation. Do not inject credentials for a broken command.
            let control_env = if wsl {
                None
            } else {
                // The terminal's own id is its pane id for the CLI and agent hooks.
                pane_id.and_then(|_| shell_control.shell_env(id))
            };
            let credential = control_env.clone();
            let pending = credential
                .as_ref()
                .map(|env| shell_control.pending_shell(env));
            let requested = spawn_cwd(
                &app.state::<WorkspaceRegistry>(),
                resolved.cwd.as_ref(),
                &env,
            );
            let (cwd, warning) = launch_cwd(requested, wsl);
            let opened_cwd = cwd.clone().or_else(|| wsl.then(|| "~".to_string()));
            launch.cwd = cwd;
            let session = session::spawn(
                id,
                app,
                owner,
                hub,
                class,
                cols,
                rows,
                launch,
                control_env,
                colors,
                pane_id,
            )?;
            let (opened_cwd, warning) = match opened_cwd {
                // `portable-pty` checks the directory again at spawn and starts in home when it is
                // gone, which a directory removed since `user_spawn_cwd` is: report that.
                Some(gone) if !wsl && !std::path::Path::new(&gone).is_dir() => {
                    let warning = warning.or(Some(LaunchError::CwdUnavailable {
                        cwd: gone,
                        reason: "removed before the shell started".into(),
                    }));
                    (shell_init::home_cwd(), warning)
                }
                cwd => (cwd, warning),
            };
            Ok::<_, LaunchError>((
                session,
                resolved.profile_id,
                env,
                opened_cwd,
                warning,
                credential,
                pending,
            ))
        })
        .await
        .map_err(|e| {
            log::error!("pty_open join failed: {e}");
            LaunchError::spawn_failed(e)
        })?
        .map_err(|e| {
            log::error!("pty_open failed: {e}");
            e
        })?;
    if !state.publish(id, session, closings) {
        return Err(LaunchError::spawn_failed("the window closed or reloaded"));
    }
    if let Some(env) = credential {
        control.activate_shell(
            &env,
            id,
            &crate::modules::agent_events::TauriAgentHost(&control_app),
        );
    }
    drop(pending_credential);
    // The shell can exit before this insert (instant failure, `exit` in an rc
    // file); the waiter's reap then ran with the id absent. Re-check and reap
    // so the pseudoconsole isn't stranded.
    let finished = state
        .sessions
        .read()
        .unwrap()
        .get(&id)
        .map(|s| s.finished.load(Ordering::Acquire))
        .unwrap_or(false);
    if finished {
        if let Some(s) = state.take(id) {
            thread::Builder::new()
                .name(format!("lut-pty-drop-{id}"))
                .spawn(move || session::drop_session(s))
                .expect("spawn pty drop thread");
        }
    }
    log::info!("pty opened id={id} cols={cols} rows={rows}");
    Ok(PtyOpened {
        id,
        profile_id: opened_profile,
        runtime,
        cwd: opened_cwd,
        warning,
    })
}

// Input is the latency-critical path: raw body + id header skips JSON
// serialization of every keystroke on both sides of the IPC boundary.
#[tauri::command]
pub async fn pty_write(
    state: tauri::State<'_, PtyState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let id: u32 = request
        .headers()
        .get("x-pty-id")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| "pty_write: missing x-pty-id header".to_string())?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("pty_write: expected raw body".to_string());
    };
    let session = state
        .sessions
        .read()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| {
            log::warn!("pty_write: unknown id={id}");
            "no session".to_string()
        })?;
    // One ordered queue per session feeds a dedicated writer thread: no task
    // spawn or lock per keystroke, and the result is the real pipe write's.
    session.write(bytes.clone()).await.map_err(|e| {
        log::debug!("pty_write id={id} failed: {e}");
        e
    })
}

#[tauri::command]
pub fn pty_resize(
    state: tauri::State<PtyState>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let session = state
        .sessions
        .read()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| {
            log::warn!("pty_resize: unknown id={id}");
            "no session".to_string()
        })?;
    let result = session
        .resize(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| {
            log::warn!("pty_resize id={id} failed: {e}");
            e
        });
    result
}

/// Pushes the terminal's theme so colour queries (`OSC 4/10/11/12`,
/// `CSI ? 996 n`) are answered by the reader without a webview round trip.
#[tauri::command]
pub fn pty_set_colors(
    state: tauri::State<PtyState>,
    id: u32,
    colors: TerminalColors,
) -> Result<(), String> {
    let session = state
        .sessions
        .read()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| "no session".to_string())?;
    session.set_colors(colors);
    Ok(())
}

#[tauri::command]
pub fn pty_close(state: tauri::State<PtyState>, id: u32) -> Result<(), String> {
    // Detached drop: on Windows `ClosePseudoConsole` can block until conhost
    // drains, which would freeze this Tauri worker thread and stall IPC.
    match state.take(id) {
        Some(session) => {
            log::info!("pty closed id={id}");
            reap(id, session, "close");
        }
        None => log::debug!("pty_close: unknown id={id}"),
    }
    Ok(())
}

#[tauri::command]
pub fn pty_has_foreground_process(state: tauri::State<PtyState>, id: u32) -> Result<bool, String> {
    let sessions = state.sessions.read().unwrap();
    let session = sessions.get(&id).ok_or_else(|| {
        log::warn!("pty_has_foreground_process: unknown session id={id}");
        "no session".to_string()
    })?;
    // A program run directly (an editor, a REPL) is the running process until it exits.
    if !session.program_is_shell {
        return Ok(!session.exited.load(Ordering::Acquire));
    }
    let shell_pid = session.shell_pid;
    if shell_pid == 0 {
        return Ok(false);
    }
    #[cfg(unix)]
    {
        Ok(foreground::shell_has_children(shell_pid))
    }
    #[cfg(windows)]
    {
        Ok(foreground::shell_has_children(
            shell_pid,
            session.git_bash_launcher,
        ))
    }
}

/// The programs running in a terminal, by `program_name`: its first process unless that is a
/// shell, and everything below it. Walks the process tree, so it runs off the main thread.
#[tauri::command]
pub async fn pty_running_programs(
    state: tauri::State<'_, PtyState>,
    id: u32,
) -> Result<Vec<String>, String> {
    let session = state
        .sessions
        .read()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| {
            log::warn!("pty_running_programs: unknown session id={id}");
            "no session".to_string()
        })?;
    tauri::async_runtime::spawn_blocking(move || running_programs(&session))
        .await
        .map_err(|e| e.to_string())
}

fn running_programs(session: &Session) -> Vec<String> {
    #[cfg(windows)]
    let git_bash_launcher = session.git_bash_launcher;
    #[cfg(unix)]
    let git_bash_launcher = false;
    if session.shell_pid == 0 {
        // No pid to look under: only the program the terminal started is known.
        return if session.program_is_shell {
            Vec::new()
        } else {
            vec![program_name::program_name(&session.shell_program)]
        };
    }
    foreground::running_programs(session.shell_pid, git_bash_launcher)
}

/// Closes the terminals the calling window's previous page left running, before its new page
/// opens any. Other windows' terminals are not touched.
#[tauri::command]
pub fn pty_close_all(
    webview: tauri::Webview,
    state: tauri::State<PtyState>,
) -> Result<usize, String> {
    let count = state.close_owner(webview.label());
    if count > 0 {
        log::info!("pty_close_all: reaped {count} orphaned session(s)");
    }
    Ok(count)
}

/// Opens (or reopens) this webview's output stream and returns the secret
/// that authorizes its `lut-pty` requests. Only the page's own frame can
/// invoke commands, so other frames and origins cannot read terminal output
/// even though the custom protocol is reachable from any frame. Reopening
/// supersedes the previous stream and detaches its terminals.
#[tauri::command]
pub async fn pty_stream_open(
    webview: tauri::Webview,
    state: tauri::State<'_, PtyState>,
) -> Result<String, String> {
    let (reply, token) = tokio::sync::oneshot::channel();
    state.hub.submit(Command::OpenStream {
        label: Arc::from(webview.label()),
        reply: Box::new(move |token| {
            let _ = reply.send(token);
        }),
    });
    let token = token
        .await
        .map_err(|_| "PTY stream is unavailable".to_string())?
        .map_err(|reason| {
            log::error!("pty_stream_open refused: {reason}");
            reason.to_string()
        })?;
    Ok(format!("{token:016x}"))
}

/// Reports which presentation class terminals are in. Called only when a
/// class changes; unknown ids are ignored (the terminal may have just closed).
///
/// This stays `async`, off the main thread, but async commands run on a
/// multi-threaded runtime and two reports can be applied in either order.
/// `seq` is the page's counter of reports (it only grows): a terminal ignores
/// any report not newer than the last one that named it, so the final class
/// is always the latest one sent. Making the command synchronous would order
/// arrivals only if the webview delivered separate requests in order, and
/// would put every report on the main thread for nothing.
#[tauri::command]
pub async fn pty_set_presentation(
    webview: tauri::Webview,
    state: tauri::State<'_, PtyState>,
    ids: Vec<u32>,
    class: PresentationClass,
    seq: u64,
) -> Result<(), String> {
    check_presentation_batch(&ids)?;
    state.hub.submit(Command::SetPresentation {
        label: Arc::from(webview.label()),
        ids,
        class,
        seq,
    });
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyDiagnostics {
    host_pid: u32,
    host_rss_bytes: Option<u64>,
    hub: hub::HubDiagnostics,
    sessions: Vec<PtySessionDiagnostics>,
}

#[derive(serde::Serialize)]
struct PtySessionDiagnostics {
    id: u32,
    #[serde(flatten)]
    output: session::OutputDiagnostics,
}

#[tauri::command]
pub fn pty_diagnostics(state: tauri::State<PtyState>) -> PtyDiagnostics {
    let host_pid = std::process::id();
    let sessions = state
        .sessions
        .read()
        .unwrap()
        .iter()
        .map(|(id, session)| PtySessionDiagnostics {
            id: *id,
            output: session.diagnostics(),
        })
        .collect();
    PtyDiagnostics {
        host_pid,
        host_rss_bytes: crate::modules::proc::rss::rss_bytes(host_pid),
        hub: state.hub.diagnostics(),
        sessions,
    }
}

#[tauri::command]
pub fn pty_session_shell(
    state: tauri::State<PtyState>,
    webview: tauri::Webview,
    id: u32,
) -> Result<String, String> {
    let sessions = state.sessions.read().unwrap();
    let session = sessions.get(&id).ok_or("no session")?;
    if session.owner.as_ref() != webview.label() {
        return Err("session belongs to another webview".into());
    }
    Ok(session.shell_program.clone())
}

#[tauri::command]
pub fn pty_list_shells() -> Vec<shell_init::ShellInfo> {
    shell_init::list_shells()
}

#[cfg(test)]
mod launch_tests {
    use super::*;

    #[test]
    fn a_pane_directory_is_translated_into_the_profile_filesystem() {
        let ubuntu = ToolRuntime::Wsl {
            distro: "Ubuntu".into(),
        };
        let pane = |dir: &str| LaunchCwd::Pane(dir.into());
        assert_eq!(
            requested_dir(&pane("C:/dev/x"), &ubuntu),
            Ok(("C:/dev/x".into(), "/mnt/c/dev/x".into()))
        );
        assert_eq!(
            requested_dir(&pane("//wsl.localhost/Ubuntu/home/u"), &ubuntu),
            Ok(("//wsl.localhost/Ubuntu/home/u".into(), "/home/u".into()))
        );
        assert!(requested_dir(&pane("//wsl.localhost/Debian/home/u"), &ubuntu).is_err());
        assert_eq!(
            requested_dir(&pane("//wsl.localhost/Ubuntu/home/u"), &ToolRuntime::Host),
            Ok((
                "//wsl.localhost/Ubuntu/home/u".into(),
                "//wsl.localhost/Ubuntu/home/u".into()
            ))
        );
    }

    #[test]
    fn a_profile_starting_directory_is_in_the_profile_filesystem() {
        let ubuntu = ToolRuntime::Wsl {
            distro: "Ubuntu".into(),
        };
        assert_eq!(
            requested_dir(&LaunchCwd::Profile("/home/u/code".into()), &ubuntu),
            Ok((
                "//wsl.localhost/Ubuntu/home/u/code".into(),
                "/home/u/code".into()
            ))
        );
        assert_eq!(
            requested_dir(&LaunchCwd::Profile(r"D:\repo".into()), &ToolRuntime::Host),
            Ok((r"D:\repo".into(), r"D:\repo".into()))
        );
    }

    #[test]
    fn a_directory_out_of_the_distro_reach_opens_elsewhere_with_a_warning() {
        let registry = WorkspaceRegistry::default();
        let ubuntu = ToolRuntime::Wsl {
            distro: "Ubuntu".into(),
        };
        let cwd = LaunchCwd::Pane("//wsl.localhost/Debian/home".into());
        assert!(matches!(
            spawn_cwd(&registry, Some(&cwd), &ubuntu),
            SpawnCwd::Unusable { requested, .. } if requested == "//wsl.localhost/Debian/home"
        ));
        assert_eq!(spawn_cwd(&registry, None, &ubuntu), SpawnCwd::Default);
    }

    #[test]
    fn the_directory_is_checked_where_the_profile_runs() {
        let mut native = LaunchSpec::new();
        assert!(matches!(launch_env(&mut native), Ok(ToolRuntime::Host)));
        assert_eq!(native.target, LaunchTarget::Native);
        let mut ubuntu = LaunchSpec {
            target: LaunchTarget::Wsl {
                distro: Some("Ubuntu".into()),
            },
            ..LaunchSpec::new()
        };
        let env = launch_env(&mut ubuntu);
        #[cfg(windows)]
        {
            assert!(matches!(env, Ok(ToolRuntime::Wsl { distro }) if distro == "Ubuntu"));
            assert_eq!(
                ubuntu.target,
                LaunchTarget::Wsl {
                    distro: Some("Ubuntu".into())
                }
            );
        }
        #[cfg(not(windows))]
        assert!(matches!(env, Err(LaunchError::SpawnFailed { .. })));
    }

    #[test]
    fn an_unusable_directory_opens_home_with_a_warning() {
        let unusable = || SpawnCwd::Unusable {
            requested: r"D:\gone".into(),
            reason: "cwd not accessible".into(),
        };
        let warning = Some(LaunchError::CwdUnavailable {
            cwd: r"D:\gone".into(),
            reason: "cwd not accessible".into(),
        });
        assert_eq!(
            launch_cwd(unusable(), false),
            (shell_init::home_cwd(), warning.clone())
        );
        // `wsl.exe` starts in the distro's home.
        assert_eq!(launch_cwd(unusable(), true), (None, warning));
    }

    #[test]
    fn a_usable_or_absent_directory_has_no_warning() {
        assert_eq!(
            launch_cwd(SpawnCwd::Requested("/repo".into()), true),
            (Some("/repo".to_string()), None)
        );
        assert_eq!(
            launch_cwd(SpawnCwd::Default, false),
            (shell_init::default_cwd(), None)
        );
        assert_eq!(launch_cwd(SpawnCwd::Default, true), (None, None));
    }
}

#[cfg(test)]
mod closing_tests {
    use super::*;

    #[test]
    fn closing_a_windows_terminals_is_counted_for_that_window_only() {
        let state = PtyState::default();
        state.close_owner("window-1");
        state.destroy_webview("window-1");
        assert_eq!((state.closings("window-1"), state.closings("main")), (2, 0));
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::session::{spawn_with, Host};
    use super::*;
    use portable_pty::CommandBuilder;
    use std::time::{Duration, Instant};

    fn open(state: &Arc<PtyState>, id: u32, owner: &str) -> Arc<Session> {
        open_in_pane(state, id, owner, None)
    }

    fn open_in_pane(
        state: &Arc<PtyState>,
        id: u32,
        owner: &str,
        pane_id: Option<u32>,
    ) -> Arc<Session> {
        let reaper = state.clone();
        let session = spawn_with(
            Host {
                id,
                owner: Arc::from(owner),
                hub: state.hub.clone(),
                class: PresentationClass::Hidden,
                signal: Arc::new(|_| {}),
                notify: Arc::new(|_| {}),
                pane_id,
                link: agent_detect::AgentLink::new(),
                reap: Box::new(move || {
                    if let Some(session) = reaper.take(id) {
                        session::drop_session(session);
                    }
                }),
                colors: None,
            },
            PtySize::default(),
            || {
                let mut command = CommandBuilder::new("/bin/sh");
                command.arg("-c");
                command.arg("sleep 30");
                Ok(command)
            },
        )
        .unwrap();
        state.sessions.write().unwrap().insert(id, session.clone());
        session
    }

    fn wait_for(what: &str, condition: impl Fn() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !condition() {
            assert!(Instant::now() < deadline, "timed out waiting for {what}");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    fn presentation_batches_are_bounded_at_the_boundary() {
        assert!(check_presentation_batch(&[]).is_ok());
        assert!(check_presentation_batch(&vec![1; MAX_PRESENTATION_BATCH]).is_ok());
        assert!(check_presentation_batch(&vec![1; MAX_PRESENTATION_BATCH + 1]).is_err());
    }

    #[test]
    fn reloading_a_page_stops_its_terminals_streaming_but_leaves_them_for_pty_close_all() {
        let state = Arc::new(PtyState::default());
        let main = open(&state, 1, "main");
        let other = open(&state, 2, "settings");
        state.reset_webview("main");
        wait_for("main's output to close", || main.queue_closed());
        assert!(!other.queue_closed());
        // Both sessions are still registered: only pty_close_all reaps them.
        assert_eq!(state.sessions.read().unwrap().len(), 2);
        for id in [1, 2] {
            if let Some(session) = state.take(id) {
                reap(id, session, "test cleanup");
            }
        }
    }

    #[test]
    fn a_pane_terminal_is_found_by_its_own_id_in_any_window() {
        let state = Arc::new(PtyState::default());
        // Two windows whose panes have the same id.
        let first = open_in_pane(&state, 1, "main", Some(7));
        let other = open_in_pane(&state, 2, "window-1", Some(7));
        let unbound = open(&state, 3, "main");
        let target = state.pane_target(1).unwrap();
        assert_eq!((&*target.owner, target.leaf), ("main", 7));
        assert!(std::sync::Arc::ptr_eq(&target.link, &first.link));
        let target = state.pane_target(2).unwrap();
        assert_eq!((&*target.owner, target.leaf), ("window-1", 7));
        // A terminal outside a pane, or unknown, is no pane.
        assert!(state.pane_target(3).is_none());
        assert!(state.pane_target(9).is_none());

        // A closed or finished terminal is no longer reachable.
        drop(state.take(2));
        assert!(state.pane_target(2).is_none());
        first.finished.store(true, Ordering::Release);
        assert!(state.pane_target(1).is_none());
        let _ = (other, unbound);
        for id in [1, 3] {
            if let Some(session) = state.take(id) {
                reap(id, session, "test cleanup");
            }
        }
    }

    #[test]
    fn a_window_booting_closes_only_its_own_terminals() {
        let state = Arc::new(PtyState::default());
        let _mine = open(&state, 1, "window-1");
        let theirs = open(&state, 2, "main");
        assert_eq!(state.close_owner("window-1"), 1);
        assert!(state.sessions.read().unwrap().get(&1).is_none());
        assert!(state.sessions.read().unwrap().get(&2).is_some());
        assert!(!theirs.queue_closed());
        if let Some(session) = state.take(2) {
            reap(2, session, "test cleanup");
        }
    }

    #[test]
    fn a_terminal_that_finishes_starting_after_its_window_closed_is_closed() {
        let state = Arc::new(PtyState::default());
        let closings = state.closings("window-1");
        let late = open(&state, 1, "window-1");
        let session = state.take(1).unwrap();
        state.close_owner("window-1");
        assert!(!state.publish(1, session, closings));
        assert!(state.sessions.read().unwrap().get(&1).is_none());
        wait_for("the late terminal to close", || late.queue_closed());
        // A terminal that started after the closing is registered.
        let fresh = open(&state, 2, "window-1");
        let session = state.take(2).unwrap();
        assert!(state.publish(2, session, state.closings("window-1")));
        drop(fresh);
        if let Some(session) = state.take(2) {
            reap(2, session, "test cleanup");
        }
    }

    #[test]
    fn destroying_a_webview_closes_exactly_its_terminals() {
        let state = Arc::new(PtyState::default());
        let doomed = open(&state, 1, "main");
        let survivor = open(&state, 2, "settings");
        let pid = doomed.shell_pid as i32;
        drop(doomed);
        state.destroy_webview("main");
        assert!(state.sessions.read().unwrap().get(&1).is_none());
        assert!(state.sessions.read().unwrap().get(&2).is_some());
        wait_for("the shell to be killed", || unsafe {
            let mut status = 0;
            libc::waitpid(pid, &mut status, libc::WNOHANG) == pid || libc::kill(pid, 0) != 0
        });
        assert!(!survivor.queue_closed());
        if let Some(session) = state.take(2) {
            reap(2, session, "test cleanup");
        }
    }
}
