import { usePreferencesStore } from '@/modules/settings/preferences';
import { coerceFileIconColors } from '@/modules/settings/store';
import { useEffect } from 'react';

/** Sets `data-file-icons` on the root from the "File icon colors" setting. */
export function useApplyFileIconColors(): void {
  const colors = usePreferencesStore((s) => coerceFileIconColors(s.fileIconColors));

  useEffect(() => {
    document.documentElement.dataset.fileIcons = colors;
  }, [colors]);
}
