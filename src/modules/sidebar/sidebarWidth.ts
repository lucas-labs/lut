import type { SidebarViewId } from './types';

/** The compact rail's narrowest width, its buttons' column; it widens up to the sidebar's widest. */
export const RAIL_MIN_WIDTH = 32;
/** The Files and Git views' narrowest width: their rows and actions need it. */
const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 480;
/** The Spaces view narrows to the compact rail's width, its rows turning into the rail's buttons. */
const SPACES_MIN_WIDTH = RAIL_MIN_WIDTH;

/** How narrow the sidebar can be on a view. */
export function sidebarMinWidth(view: SidebarViewId): number {
  return view === 'spaces' ? SPACES_MIN_WIDTH : SIDEBAR_MIN_WIDTH;
}

/** The narrowest any view can be: a saved width is kept down to it. */
export const SIDEBAR_FLOOR_WIDTH = SPACES_MIN_WIDTH;

/**
 * How the sidebar lays out at a width, one step at a time as it narrows: the view switcher drops its labels, then
 * stacks its buttons; the Spaces view turns into the compact rail's buttons.
 */
export type SidebarFit = { switcher: 'labels' | 'icons' | 'stacked'; spacesCompact: boolean };

const ICONS_BELOW = 200;
const STACKED_BELOW = 110;
const SPACES_COMPACT_BELOW = 90;

export function sidebarFit(width: number): SidebarFit {
  return {
    switcher: width < STACKED_BELOW ? 'stacked' : width < ICONS_BELOW ? 'icons' : 'labels',
    spacesCompact: width < SPACES_COMPACT_BELOW,
  };
}

/** How the compact rail lays out at a width: Spaces and tabs as buttons or rows, and the Files and Git buttons. */
export type RailFit = { names: boolean; views: SidebarFit['switcher'] };

const RAIL_VIEWS_ROW_FROM = 96;

export function railFit(width: number): RailFit {
  return {
    names: width >= SPACES_COMPACT_BELOW,
    views: width < RAIL_VIEWS_ROW_FROM ? 'stacked' : width < ICONS_BELOW ? 'icons' : 'labels',
  };
}
