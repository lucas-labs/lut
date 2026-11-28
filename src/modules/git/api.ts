import { runtimeFor } from '@/modules/workspace';
import { invoke } from '@tauri-apps/api/core';
import type {
  GitBranchListResult,
  GitCommitFileChange,
  GitCommitResult,
  GitDiffContentResult,
  GitDiffResult,
  GitDiscardEntry,
  GitLogEntry,
  GitLogScope,
  GitPanelSnapshot,
  GitPushResult,
  GitRepoInfo,
  GitStatusSnapshot,
  GitWatchInfo,
} from './types';

/** Git runs where the tools for its folder run (`runtimeFor`); paths in and out are host paths. */
export const git = {
  resolveRepo: (cwd: string) =>
    invoke<GitRepoInfo | null>('git_resolve_repo', {
      cwd,
      runtime: runtimeFor(cwd),
    }),
  panelSnapshot: (cwd: string) =>
    invoke<GitPanelSnapshot>('git_panel_snapshot', {
      cwd,
      runtime: runtimeFor(cwd),
    }),
  status: (repoRoot: string) =>
    invoke<GitStatusSnapshot>('git_status', {
      repoRoot,
      runtime: runtimeFor(repoRoot),
    }),
  diff: (repoRoot: string, path: string | null, staged: boolean) =>
    invoke<GitDiffResult>('git_diff', {
      repoRoot,
      path,
      staged,
      runtime: runtimeFor(repoRoot),
    }),
  diffContent: (repoRoot: string, path: string, staged: boolean, originalPath?: string | null) =>
    invoke<GitDiffContentResult>('git_diff_content', {
      repoRoot,
      path,
      staged,
      originalPath: originalPath ?? null,
      runtime: runtimeFor(repoRoot),
    }),
  stage: (repoRoot: string, paths: string[]) =>
    invoke<void>('git_stage', {
      repoRoot,
      paths,
      runtime: runtimeFor(repoRoot),
    }),
  unstage: (repoRoot: string, paths: string[]) =>
    invoke<void>('git_unstage', {
      repoRoot,
      paths,
      runtime: runtimeFor(repoRoot),
    }),
  discard: (repoRoot: string, entries: GitDiscardEntry[]) =>
    invoke<void>('git_discard', {
      repoRoot,
      entries,
      runtime: runtimeFor(repoRoot),
    }),
  commit: (repoRoot: string, message: string) =>
    invoke<GitCommitResult>('git_commit', {
      repoRoot,
      message,
      runtime: runtimeFor(repoRoot),
    }),
  fetch: (repoRoot: string) =>
    invoke<void>('git_fetch', {
      repoRoot,
      runtime: runtimeFor(repoRoot),
    }),
  pullFfOnly: (repoRoot: string) =>
    invoke<void>('git_pull_ff_only', {
      repoRoot,
      runtime: runtimeFor(repoRoot),
    }),
  push: (repoRoot: string, options?: { setUpstream?: boolean }) =>
    invoke<GitPushResult>('git_push', {
      repoRoot,
      setUpstream: options?.setUpstream ?? null,
      runtime: runtimeFor(repoRoot),
    }),
  log: (repoRoot: string, options?: { limit?: number; skip?: number; scope?: GitLogScope }) =>
    invoke<GitLogEntry[]>('git_log', {
      repoRoot,
      limit: options?.limit ?? null,
      skip: options?.skip ?? null,
      scope: options?.scope ?? null,
      runtime: runtimeFor(repoRoot),
    }),
  commitCount: (repoRoot: string, scope?: GitLogScope) =>
    invoke<number>('git_commit_count', {
      repoRoot,
      scope: scope ?? null,
      runtime: runtimeFor(repoRoot),
    }),
  commitFiles: (repoRoot: string, sha: string) =>
    invoke<GitCommitFileChange[]>('git_commit_files', {
      repoRoot,
      sha,
      runtime: runtimeFor(repoRoot),
    }),
  commitFileDiff: (repoRoot: string, sha: string, path: string, originalPath?: string | null) =>
    invoke<GitDiffContentResult>('git_commit_file_diff', {
      repoRoot,
      sha,
      path,
      originalPath: originalPath ?? null,
      runtime: runtimeFor(repoRoot),
    }),
  remoteUrl: (repoRoot: string, name?: string) =>
    invoke<string | null>('git_remote_url', {
      repoRoot,
      name: name ?? null,
      runtime: runtimeFor(repoRoot),
    }),
  listBranches: (repoRoot: string) =>
    invoke<GitBranchListResult>('git_list_branches', {
      repoRoot,
      runtime: runtimeFor(repoRoot),
    }),
  checkoutBranch: (repoRoot: string, branch: string) =>
    invoke<void>('git_checkout_branch', {
      repoRoot,
      branch,
      runtime: runtimeFor(repoRoot),
    }),

  // ---- change notifications (see ./changes.ts for the subscription helper)
  watch: (repoRoot: string) =>
    invoke<GitWatchInfo>('git_watch', {
      repoRoot,
      runtime: runtimeFor(repoRoot),
    }),
  /** `repo` is the key `watch` returned; it resolves nothing, so it also works once the worktree is gone. */
  unwatch: (repo: string) => invoke<void>('git_unwatch', { repo }),
};
