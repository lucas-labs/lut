import { consumeLaunchFiles } from '@/modules/platform';
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect } from 'react';

type LaunchFilesArgs = {
  booted: boolean;
  openFile: (path: string, pin: boolean) => void;
};

/** Opens the files lut was launched with, once the spaces are restored, and those the OS sends while it runs. */
export function useLaunchFiles({ booted, openFile }: LaunchFilesArgs): void {
  const openLaunchFiles = useCallback(
    (paths: string[]) => {
      for (const path of paths) openFile(path, true);
    },
    [openFile],
  );

  // Files the OS sends while lut runs. Listens from mount so one sent during the restore isn't dropped.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    (async () => {
      const off = await listen<string[]>('lut:open-file', (e) => {
        openLaunchFiles(e.payload);
      });
      if (disposed) off();
      else unlisten = off;
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [openLaunchFiles]);

  // Files lut was launched with. Waits for `booted`: the restore replaces every tab, so earlier tabs would vanish.
  useEffect(() => {
    if (!booted) return;
    void (async () => {
      openLaunchFiles(await consumeLaunchFiles());
    })();
  }, [booted, openLaunchFiles]);
}
