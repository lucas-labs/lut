import { normalizeHostPath } from '@/modules/workspace/paths';
import { invoke } from '@tauri-apps/api/core';

/** Whether `path` names a folder lut can open. */
async function isFolder(path: string): Promise<boolean> {
  const stat = await invoke<{ kind: string }>('fs_stat', { path }).catch(() => null);
  return stat?.kind === 'dir';
}

/**
 * A typed Space root, checked: the folder's normalized path, null when empty (no root), or `'missing'` when there is no
 * folder at that path, which is not saved.
 */
export async function readRoot(typed: string): Promise<string | null | 'missing'> {
  const root = typed.trim();
  if (!root) return null;
  if (!(await isFolder(root))) return 'missing';
  return normalizeHostPath(root);
}
