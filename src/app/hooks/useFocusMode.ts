import { isWindowFullScreen, setWindowFullScreen } from '@/modules/platform';
import { useCallback, useRef, useState } from 'react';

function logWindowError(action: string) {
  return (error: unknown) => console.error(`[focus mode] ${action} failed`, error);
}

/**
 * Toggles focus mode: hides the chrome and goes full screen. Leaving exits full screen unless the
 * window was already full screen, or the user toggled it (`toggleFullScreen`) meanwhile.
 */
export function useFocusMode() {
  const [focusMode, setFocusMode] = useState(false);
  // The source of truth for the toggles: two presses before React re-renders must still alternate.
  const activeRef = useRef(false);
  // Whether focus mode put the window in full screen, so leaving takes it out again.
  const enteredFullScreenRef = useRef(false);
  // Window changes run one after another, in the order they were asked for, each reading the window as the
  // previous one left it.
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  const enqueue = useCallback((action: string, change: () => Promise<unknown>) => {
    queueRef.current = queueRef.current.then(change).then(() => {}, logWindowError(action));
  }, []);

  const toggleFocusMode = useCallback(() => {
    const entering = !activeRef.current;
    activeRef.current = entering;
    setFocusMode(entering);
    enqueue(entering ? 'entering full screen' : 'leaving full screen', async () => {
      if (entering) {
        if (await isWindowFullScreen()) return;
        await setWindowFullScreen(true);
        enteredFullScreenRef.current = true;
      } else if (enteredFullScreenRef.current) {
        enteredFullScreenRef.current = false;
        await setWindowFullScreen(false);
      }
    });
  }, [enqueue]);

  const toggleFullScreen = useCallback(() => {
    enqueue('toggling full screen', async () => {
      enteredFullScreenRef.current = false;
      await setWindowFullScreen(!(await isWindowFullScreen()));
    });
  }, [enqueue]);

  return { focusMode, toggleFocusMode, toggleFullScreen };
}
