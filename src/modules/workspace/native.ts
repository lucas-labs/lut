import { invoke } from '@tauri-apps/api/core';

/** Workspace and path commands shared by the app shell, Spaces and the explorer. Paths are host paths. */
export const workspaceNative = {
  workspaceCurrentDir: () => invoke<string>('workspace_current_dir'),
  workspaceAuthorize: (path: string) => invoke<string>('workspace_authorize', { path }),
  canonicalize: (path: string) => invoke<string>('fs_canonicalize', { path }),
};

/** The distro's home as a host path. */
export function getWslHome(distro: string): Promise<string> {
  return invoke<string>('wsl_home', { distro });
}
