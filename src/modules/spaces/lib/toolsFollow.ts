/**
 * Where a Space's tools (Files, Git, editor, LSP) look (E16-13, ADR-009): the focused pane's folder, or the Space's
 * root.
 */
export type ToolsFollow = 'pane' | 'space';

export const TOOLS_FOLLOW_DEFAULT: ToolsFollow = 'pane';

export function isToolsFollow(value: unknown): value is ToolsFollow {
  return value === 'pane' || value === 'space';
}
