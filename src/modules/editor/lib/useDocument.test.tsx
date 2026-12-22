// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  toast: { warning: vi.fn() },
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/modules/lsp', () => ({ notifyDocumentSaved: vi.fn() }));
vi.mock('@/modules/settings/preferences', () => ({
  usePreferencesStore: (pick: (s: { editorAutoSave: boolean; editorAutoSaveDelay: number }) => unknown) =>
    pick({ editorAutoSave: false, editorAutoSaveDelay: 1000 }),
}));

const { useDocument } = await import('./useDocument');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Doc = ReturnType<typeof useDocument>;
const probe: { current: Doc | null } = { current: null };
let root: Root;

function Harness() {
  const doc = useDocument({ path: 'C:\\p\\a.rs' });
  useLayoutEffect(() => {
    probe.current = doc;
  });
  return null;
}

const current = () => probe.current as Doc;

const reads = () => mocks.invoke.mock.calls.filter(([command]) => command === 'fs_read_file').length;

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(async () => {
  mocks.invoke.mockReset();
  mocks.invoke.mockResolvedValue({ kind: 'text', content: 'fn main() {}', size: 12, mtime: 1 });
  mocks.toast.warning.mockReset();
  root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(Harness)));
  await settle();
});

afterEach(() => {
  act(() => root.unmount());
});

describe('useDocument when another window saves the file', () => {
  it('reloads a buffer with no unsaved edits', async () => {
    expect(reads()).toBe(1);
    act(() => current().savedElsewhere());
    await settle();
    expect(reads()).toBe(2);
    expect(mocks.toast.warning).not.toHaveBeenCalled();
  });

  it('keeps unsaved edits and warns at once', async () => {
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    act(() => current().savedElsewhere());
    await settle();
    expect(reads()).toBe(1);
    expect(mocks.toast.warning).toHaveBeenCalledWith(
      'File changed on disk',
      expect.objectContaining({ id: 'save-conflict:C:\\p\\a.rs' }),
    );
  });
});
