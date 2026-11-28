use tauri::{AppHandle, Manager};

use crate::modules::git::operations;
use crate::modules::git::types::{
    DiscardEntry, GitBranchListResult, GitCommitFileChange, GitCommitResult, GitDiffContentResult,
    GitDiffResult, GitLogEntry, GitLogScope, GitPanelSnapshot, GitPushResult, GitRepoInfo,
    GitStatusSnapshot,
};
use crate::modules::git::watch::{GitWatchInfo, GitWatchState};
use crate::modules::host_paths::ToolRuntime;
use crate::modules::workspace::WorkspaceRegistry;

async fn blocking<F, T>(app: AppHandle, f: F) -> Result<T, String>
where
    F: FnOnce(&WorkspaceRegistry) -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || {
        let registry = app.state::<WorkspaceRegistry>();
        f(&registry)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_resolve_repo(
    cwd: String,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<Option<GitRepoInfo>, String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::resolve_repo(r, &cwd, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_panel_snapshot(
    cwd: String,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<GitPanelSnapshot, String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::panel_snapshot(r, &cwd, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_status(
    repo_root: String,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<GitStatusSnapshot, String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::status(r, &repo_root, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_diff(
    repo_root: String,
    path: Option<String>,
    staged: bool,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<GitDiffResult, String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::diff(r, &repo_root, path.as_deref(), staged, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_diff_content(
    repo_root: String,
    path: String,
    staged: bool,
    original_path: Option<String>,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<GitDiffContentResult, String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::diff_content(
            r,
            &repo_root,
            &path,
            staged,
            original_path.as_deref(),
            &runtime,
        )
        .map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_stage(
    repo_root: String,
    paths: Vec<String>,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<(), String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::stage(r, &repo_root, &paths, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_unstage(
    repo_root: String,
    paths: Vec<String>,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<(), String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::unstage(r, &repo_root, &paths, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_discard(
    repo_root: String,
    entries: Vec<DiscardEntry>,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<(), String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::discard(r, &repo_root, &entries, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_commit(
    repo_root: String,
    message: String,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<GitCommitResult, String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::commit(r, &repo_root, &message, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_fetch(
    repo_root: String,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<(), String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::fetch(r, &repo_root, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_pull_ff_only(
    repo_root: String,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<(), String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::pull_ff_only(r, &repo_root, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_push(
    repo_root: String,
    set_upstream: Option<bool>,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<GitPushResult, String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::push(r, &repo_root, set_upstream.unwrap_or(false), &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_log(
    repo_root: String,
    limit: Option<u32>,
    skip: Option<u32>,
    scope: Option<GitLogScope>,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<Vec<GitLogEntry>, String> {
    let runtime = ToolRuntime::from_option(runtime);
    let scope = scope.unwrap_or_default();
    blocking(app, move |r| {
        operations::log(
            r,
            &repo_root,
            limit.unwrap_or(30),
            skip.unwrap_or(0),
            &scope,
            &runtime,
        )
        .map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_commit_count(
    repo_root: String,
    scope: Option<GitLogScope>,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<u32, String> {
    let runtime = ToolRuntime::from_option(runtime);
    let scope = scope.unwrap_or_default();
    blocking(app, move |r| {
        operations::commit_count(r, &repo_root, &scope, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_commit_files(
    repo_root: String,
    sha: String,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<Vec<GitCommitFileChange>, String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::commit_files(r, &repo_root, &sha, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_commit_file_diff(
    repo_root: String,
    sha: String,
    path: String,
    original_path: Option<String>,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<GitDiffContentResult, String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::commit_file_diff(
            r,
            &repo_root,
            &sha,
            &path,
            original_path.as_deref(),
            &runtime,
        )
        .map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_remote_url(
    repo_root: String,
    name: Option<String>,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<Option<String>, String> {
    let remote = name.unwrap_or_else(|| "origin".to_string());
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::remote_url(r, &repo_root, &remote, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_list_branches(
    repo_root: String,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<GitBranchListResult, String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::list_branches(r, &repo_root, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_checkout_branch(
    repo_root: String,
    branch: String,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<(), String> {
    let runtime = ToolRuntime::from_option(runtime);
    blocking(app, move |r| {
        operations::checkout_branch(r, &repo_root, &branch, &runtime).map_err(Into::into)
    })
    .await
}

#[tauri::command]
pub async fn git_watch(
    repo_root: String,
    runtime: Option<ToolRuntime>,
    app: AppHandle,
) -> Result<GitWatchInfo, String> {
    let runtime = ToolRuntime::from_option(runtime);
    let handle = app.clone();
    blocking(app, move |r| {
        handle
            .state::<GitWatchState>()
            .subscribe(&handle, r, &repo_root, &runtime)
            .map_err(Into::into)
    })
    .await
}

/// `repo` is the `repo` key `git_watch` returned. Nothing is resolved or run:
/// the worktree may already be gone, and its watch must still be released.
#[tauri::command]
pub async fn git_unwatch(repo: String, app: AppHandle) -> Result<(), String> {
    app.state::<GitWatchState>().unsubscribe(&repo);
    Ok(())
}
