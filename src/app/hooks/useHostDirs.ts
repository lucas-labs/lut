import { normalizeHostPath, workspaceNative } from '@/modules/workspace';
import { homeDir } from '@tauri-apps/api/path';
import { useEffect, useState } from 'react';

/** The host's home and the folder lut was launched in, as host paths; home is authorized for the tools. */
export function useHostDirs() {
  const [home, setHome] = useState<string | null>(null);
  const [launchCwd, setLaunchCwd] = useState<string | null>(null);
  const [launchCwdResolved, setLaunchCwdResolved] = useState(false);

  useEffect(() => {
    homeDir()
      .then(async (p) => {
        const normalized = normalizeHostPath(p);
        setHome(normalized);
        try {
          await workspaceNative.workspaceAuthorize(normalized);
        } catch {
          // Bootstrap already authorizes home from Rust; ignore.
        }
      })
      .catch(() => setHome(null));
  }, []);

  useEffect(() => {
    workspaceNative
      .workspaceCurrentDir()
      .then(setLaunchCwd)
      .catch(() => setLaunchCwd(null))
      .finally(() => setLaunchCwdResolved(true));
  }, []);

  return { home, launchCwd, launchCwdResolved };
}
