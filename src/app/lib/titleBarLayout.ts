import type { TitleBarCorner, TitleBarPlacement } from '@/modules/header';

type Chrome = {
  mac: boolean;
  verticalTabs: boolean;
  focusMode: boolean;
  /** The compact sidebar. */
  compact: boolean;
  /** The sidebar, or in compact mode the rail, is hidden. */
  sidebarHidden: boolean;
  /** The sidebar's views are closed: in compact mode, those beside the rail. */
  viewsClosed: boolean;
  /** The sidebar or the vertical tab column is open (full mode). */
  sidePanelsOpen: boolean;
};

/**
 * Computes the title bar's layout: it floats in focus mode, and with vertical tabs unless it's macOS with the compact
 * sidebar. `corner` is what lies left of an inline bar.
 */
export function titleBarLayout(c: Chrome): {
  placement: TitleBarPlacement;
  tabStrip: boolean;
  corner: TitleBarCorner;
} {
  const floats = c.focusMode || (c.verticalTabs && !(c.mac && c.compact));
  let corner: TitleBarCorner;
  if (c.compact) corner = !c.viewsClosed ? 'panel' : c.sidebarHidden ? 'window' : 'rail';
  else corner = c.sidePanelsOpen ? 'panel' : 'window';
  return { placement: floats ? 'overlay' : 'inline', tabStrip: !c.verticalTabs, corner };
}
