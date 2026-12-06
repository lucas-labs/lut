import { initLaunchDir, initWindowFrame, showHiddenWindow } from '@/modules/platform';
import { startSessionReconciler } from '@/modules/sessions';
import { terminalDiagnosticsEnabled } from '@/modules/terminal/lib/terminalDiagnosticsEnabled';
import { invoke } from '@tauri-apps/api/core';

/** Starts the main window. The order of the steps matters. */
export async function bootstrap(render: () => void): Promise<void> {
  initWindowFrame();

  // Render-instrumentation overlay, opt-in: `VITE_REACT_SCAN=true pnpm dev`.
  // Dev-only dynamic import so it never reaches the production bundle.
  if (import.meta.env.DEV && import.meta.env.VITE_REACT_SCAN === 'true') {
    const { scan } = await import('react-scan');
    scan({ enabled: true });
  }

  // Real-application benchmark (scripts/app-lab): scenario flags must be in force before any
  // terminal module reads them. Removed entirely unless the build sets LUT_BENCH=1.
  if (__LUT_BENCH__) {
    const { installBenchEarly } = await import('@/bench/early');
    await installBenchEarly();
  }

  // Ends the sessions a previous page load left running, before any tab spawns one.
  await invoke('pty_close_all').catch(() => {});
  // Before the first paint, so the first tab opens there.
  await initLaunchDir();
  startSessionReconciler();

  render();
  // The window starts hidden until React paints.
  showHiddenWindow('window.show');

  if (terminalDiagnosticsEnabled()) {
    void import('@/modules/terminal/lib/terminalDiagnostics').then((diagnostics) =>
      diagnostics.installTerminalDiagnostics(),
    );
  }
}
