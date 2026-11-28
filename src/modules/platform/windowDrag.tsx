import { createContext, type ReactNode, useContext } from 'react';

/** The `data-tauri-drag-region` value of the window's background drag areas: "false" while it is full screen. */
const DragRegionContext = createContext<'' | 'false'>('');

/** Sets whether the sidebars' and rail's backgrounds drag the main window (`dragRegion(fullScreen)`). */
export function DragRegionProvider({ value, children }: { value: '' | 'false'; children: ReactNode }) {
  return <DragRegionContext value={value}>{children}</DragRegionContext>;
}

/**
 * The value a background puts in `data-tauri-drag-region`: bare, so only a press on the background itself drags the
 * window, never one on a row or a button inside it.
 */
export function useDragRegion(): '' | 'false' {
  return useContext(DragRegionContext);
}
