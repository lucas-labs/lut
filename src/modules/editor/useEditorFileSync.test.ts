import type { Tab } from '@/modules/tabs';
import { describe, expect, it, vi } from 'vitest';
import type { EditorPaneHandle } from './EditorPane';
import { applyFileWritten } from './useEditorFileSync';

vi.mock('@/modules/navigation', () => ({ useNavigationStore: { getState: () => ({ tabs: [] }) } }));
vi.mock('@/modules/explorer/lib/watch', () => ({}));
vi.mock('@tauri-apps/api/webviewWindow', () => ({}));

function editorTab(id: number, path: string): Tab {
  return { kind: 'editor', id, path } as unknown as Tab;
}

function editor() {
  return { reload: vi.fn(() => true), savedElsewhere: vi.fn() };
}

function setup() {
  const open = editor();
  const other = editor();
  const tabs = [editorTab(1, 'C:\\p\\a.rs'), editorTab(2, 'C:\\p\\b.rs')];
  const editors = new Map([
    [1, open],
    [2, other],
  ]) as unknown as Map<number, EditorPaneHandle>;
  return { open, other, tabs, editors };
}

describe('applyFileWritten', () => {
  it("skips this window's own editor saves", () => {
    const { open, tabs, editors } = setup();
    applyFileWritten(
      { path: 'C:/p/a.rs', source: 'editor', window: 'main' },
      'main',
      tabs,
      editors,
    );
    expect(open.reload).not.toHaveBeenCalled();
    expect(open.savedElsewhere).not.toHaveBeenCalled();
  });

  it("hands another window's save to the tabs of that file only", () => {
    const { open, other, tabs, editors } = setup();
    applyFileWritten(
      { path: 'C:/p/a.rs', source: 'editor', window: 'window-1' },
      'main',
      tabs,
      editors,
    );
    expect(open.savedElsewhere).toHaveBeenCalledOnce();
    expect(open.reload).not.toHaveBeenCalled();
    expect(other.savedElsewhere).not.toHaveBeenCalled();
  });

  it('reloads the tabs of a file another part of lut wrote', () => {
    const { open, tabs, editors } = setup();
    applyFileWritten(
      { path: 'C:\\p\\a.rs', source: 'theme', window: 'main' },
      'main',
      tabs,
      editors,
    );
    expect(open.reload).toHaveBeenCalledOnce();
    expect(open.savedElsewhere).not.toHaveBeenCalled();
  });
});
