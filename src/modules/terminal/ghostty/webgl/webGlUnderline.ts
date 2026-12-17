import type { UnderlineSpan } from '../gpu/terminalGeometry';
import type { TerminalFontMetrics } from '../gpu/terminalVisuals';

/** A single underline's top and height in the WebGL renderer, in fractions of the cell height. */
export const UNDERLINE_TOP = 0.88;
export const UNDERLINE_HEIGHT = 0.05;

/** Returns where the WebGL renderer draws a single underline, in CSS pixels. */
export function webGlUnderlineSpan(metrics: TerminalFontMetrics): UnderlineSpan {
  const height = Math.max(1 / metrics.deviceCellHeight, UNDERLINE_HEIGHT);
  return { top: UNDERLINE_TOP * metrics.cellHeight, height: height * metrics.cellHeight };
}
