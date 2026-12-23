// @vitest-environment happy-dom
import { act, createElement, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  toast: { warning: vi.fn(), dismiss: vi.fn() },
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

function Harness({ path = 'C:\\p\\a.rs' }: { path?: string }) {
  const doc = useDocument({ path });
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

// Holds the next invoke open; the returned function resolves it.
const deferred = () => {
  let finish: (value: unknown) => void = () => {};
  mocks.invoke.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  return (value: unknown) => act(async () => finish(value));
};

beforeEach(async () => {
  mocks.invoke.mockReset();
  mocks.invoke.mockResolvedValue({ kind: 'text', content: 'fn main() {}', size: 12, mtime: 1 });
  mocks.toast.warning.mockReset();
  mocks.toast.dismiss.mockReset();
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

describe('useDocument when edits start while the reload reads', () => {
  it('warns instead of dropping the read in silence', async () => {
    let finish: (value: unknown) => void = () => {};
    mocks.invoke.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    act(() => current().savedElsewhere());
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    expect(mocks.toast.warning).not.toHaveBeenCalled();
    await act(async () => finish({ kind: 'text', content: 'fn other() {}', size: 13, mtime: 2 }));
    await settle();
    expect(mocks.toast.warning).toHaveBeenCalledWith(
      'File changed on disk',
      expect.objectContaining({ id: 'save-conflict:C:\\p\\a.rs' }),
    );
    expect(current().doc).toMatchObject({ content: 'fn main() {}' });
  });
});

describe('useDocument saving', () => {
  const writes = () => mocks.invoke.mock.calls.filter(([command]) => command === 'fs_write_file');

  it('sends the mtime it loaded, so the backend can withhold a write over a newer file', async () => {
    mocks.invoke.mockResolvedValueOnce({ kind: 'written', mtime: 5 });
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    let saved = false;
    await act(async () => {
      saved = await current().save();
    });
    expect(saved).toBe(true);
    expect(writes()[0][1]).toMatchObject({ expectedMtime: 1, source: 'editor' });
  });

  it('warns on a conflict, and Overwrite writes without the check', async () => {
    mocks.invoke.mockResolvedValueOnce({ kind: 'conflict' });
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    let saved = true;
    await act(async () => {
      saved = await current().save();
    });
    expect(saved).toBe(false);
    const [, options] = mocks.toast.warning.mock.calls[0];
    mocks.invoke.mockResolvedValueOnce({ kind: 'written', mtime: 6 });
    await act(async () => options.action.onClick());
    await settle();
    expect(writes()[1][1]).toMatchObject({ expectedMtime: null });
  });
});

describe('useDocument queued work', () => {
  const writes = () => mocks.invoke.mock.calls.filter(([command]) => command === 'fs_write_file');

  it('starts a save after the one in flight, with the mtime that one wrote', async () => {
    let finish: (value: unknown) => void = () => {};
    mocks.invoke.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    act(() => current().onChange('fn main() { 1 }'));
    await settle();
    let first: Promise<boolean> = Promise.resolve(false);
    act(() => {
      first = current().save();
    });
    await settle();
    act(() => current().onChange('fn main() { 2 }'));
    await settle();
    mocks.invoke.mockResolvedValueOnce({ kind: 'written', mtime: 6 });
    let second: Promise<boolean> = Promise.resolve(false);
    act(() => {
      second = current().save();
    });
    await settle();
    expect(writes()).toHaveLength(1);
    await act(async () => finish({ kind: 'written', mtime: 5 }));
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(writes()[1][1]).toMatchObject({ expectedMtime: 5, content: 'fn main() { 2 }' });
    expect(mocks.toast.warning).not.toHaveBeenCalled();
  });

  it('drops a reload read that a newer reload started after', async () => {
    let finishOld: (value: unknown) => void = () => {};
    mocks.invoke.mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve)));
    mocks.invoke.mockResolvedValueOnce({ kind: 'text', content: 'new', size: 3, mtime: 3 });
    act(() => current().savedElsewhere());
    act(() => current().savedElsewhere());
    await settle();
    await act(async () => finishOld({ kind: 'text', content: 'old', size: 3, mtime: 2 }));
    await settle();
    expect(current().doc).toMatchObject({ content: 'new' });
  });

  it('closes the warning when the file is renamed, and its Overwrite writes nowhere', async () => {
    mocks.invoke.mockResolvedValueOnce({ kind: 'conflict' });
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    await act(async () => {
      await current().save();
    });
    const [, options] = mocks.toast.warning.mock.calls[0];
    act(() => root.render(createElement(Harness, { path: 'C:\\p\\b.rs' })));
    await settle();
    expect(mocks.toast.dismiss).toHaveBeenCalledWith('save-conflict:C:\\p\\a.rs');
    await act(async () => options.action.onClick());
    await settle();
    expect(writes()).toHaveLength(1);
  });
});

describe('useDocument across a rename', () => {
  const writes = () => mocks.invoke.mock.calls.filter(([command]) => command === 'fs_write_file');

  it('drops a save queued for the old path, and the renamed document stays unsaved', async () => {
    const finishFirst = deferred();
    act(() => current().onChange('fn main() { 1 }'));
    await settle();
    let first: Promise<boolean> = Promise.resolve(false);
    act(() => {
      first = current().save();
    });
    await settle();
    act(() => current().onChange('fn main() { 2 }'));
    await settle();
    let second: Promise<boolean> = Promise.resolve(true);
    act(() => {
      second = current().save();
    });
    act(() => root.render(createElement(Harness, { path: 'C:\\p\\b.rs' })));
    await settle();
    act(() => current().onChange('fn b() {}'));
    await settle();
    await finishFirst({ kind: 'written', mtime: 5 });
    expect(await first).toBe(true);
    expect(await second).toBe(false);
    expect(writes()).toHaveLength(1);
    expect(current().dirty).toBe(true);
    expect(mocks.toast.warning).not.toHaveBeenCalled();
  });

  it('drops a reload read of the old path', async () => {
    const finishOld = deferred();
    act(() => current().savedElsewhere());
    mocks.invoke.mockResolvedValueOnce({ kind: 'text', content: 'fn b() {}', size: 9, mtime: 4 });
    act(() => root.render(createElement(Harness, { path: 'C:\\p\\b.rs' })));
    await settle();
    await finishOld({ kind: 'text', content: 'fn a() {}', size: 9, mtime: 3 });
    await settle();
    expect(current().doc).toMatchObject({ content: 'fn b() {}' });
  });
});

describe('useDocument when a watcher reload follows another window save', () => {
  it('still warns when edits start before either read lands', async () => {
    const finishSaved = (() => {
      let finish: (value: unknown) => void = () => {};
      mocks.invoke.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
      return (value: unknown) => act(async () => finish(value));
    })();
    let finishWatcher: (value: unknown) => void = () => {};
    mocks.invoke.mockReturnValueOnce(new Promise((resolve) => (finishWatcher = resolve)));
    act(() => current().savedElsewhere());
    act(() => {
      current().reload();
    });
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    const disk = { kind: 'text', content: 'fn other() {}', size: 13, mtime: 2 };
    await finishSaved(disk);
    await act(async () => finishWatcher(disk));
    await settle();
    expect(mocks.toast.warning).toHaveBeenCalledTimes(1);
  });

  it('warns when a save of its own lands over a reload that owed the warning', async () => {
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    const finishWrite = deferred();
    let saved: Promise<boolean> = Promise.resolve(false);
    act(() => {
      saved = current().save();
    });
    await settle();
    // Undone back to the saved text while the save is in flight: clean, so the reload runs.
    act(() => current().onChange('fn main() {}'));
    await settle();
    const finishRead = deferred();
    act(() => current().savedElsewhere());
    await finishWrite({ kind: 'written', mtime: 5 });
    expect(await saved).toBe(true);
    await finishRead({ kind: 'text', content: 'fn other() {}', size: 13, mtime: 6 });
    await settle();
    expect(current().dirty).toBe(true);
    expect(mocks.toast.warning).toHaveBeenCalledTimes(1);
    expect(mocks.toast.warning.mock.calls[0][1].description).toContain('another lut window');
  });
});

describe('useDocument when a save lands over a reload in flight', () => {
  it('reads again and shows the newer file on a clean buffer', async () => {
    mocks.invoke.mockResolvedValueOnce({ kind: 'conflict' });
    act(() => current().onChange('fn main() { todo!() }'));
    await settle();
    await act(async () => {
      await current().save();
    });
    const [, options] = mocks.toast.warning.mock.calls[0];
    act(() => current().onChange('fn main() {}'));
    await settle();
    const finishOld = deferred();
    act(() => current().savedElsewhere());
    mocks.invoke.mockResolvedValueOnce({ kind: 'written', mtime: 7 });
    mocks.invoke.mockResolvedValueOnce({ kind: 'text', content: 'fn theirs() {}', size: 14, mtime: 8 });
    await act(async () => options.action.onClick());
    await settle();
    await finishOld({ kind: 'text', content: 'fn stale() {}', size: 13, mtime: 6 });
    await settle();
    expect(current().doc).toMatchObject({ content: 'fn theirs() {}' });
    expect(current().dirty).toBe(false);
    expect(mocks.toast.warning).toHaveBeenCalledTimes(1);
  });
});

describe('useDocument when a read lands before the first load', () => {
  it('drops the first load once a newer read showed the file', async () => {
    const finishLoad = deferred();
    act(() => root.render(createElement(Harness, { path: 'C:\\p\\b.rs' })));
    mocks.invoke.mockResolvedValueOnce({ kind: 'text', content: 'fn newer() {}', size: 13, mtime: 4 });
    act(() => current().savedElsewhere());
    await settle();
    expect(current().doc).toMatchObject({ content: 'fn newer() {}' });
    act(() => current().onChange('fn edited() {}'));
    await settle();
    await finishLoad({ kind: 'text', content: 'fn older() {}', size: 13, mtime: 3 });
    await settle();
    expect(current().dirty).toBe(true);
    expect(current().doc).toMatchObject({ content: 'fn newer() {}' });
  });

  it('shows a newer read with the previous path text, and drops the first load after it', async () => {
    const finishLoad = deferred();
    act(() => root.render(createElement(Harness, { path: 'C:\\p\\b.rs' })));
    mocks.invoke.mockResolvedValueOnce({ kind: 'text', content: 'fn main() {}', size: 12, mtime: 4 });
    act(() => current().savedElsewhere());
    await settle();
    expect(current().doc).toMatchObject({ status: 'ready', content: 'fn main() {}' });
    await finishLoad({ kind: 'text', content: 'fn older() {}', size: 13, mtime: 3 });
    await settle();
    expect(current().doc).toMatchObject({ content: 'fn main() {}' });
  });

  it('drops an Open anyway read once the document moved to another path', async () => {
    const finishForced = deferred();
    act(() => current().openAnyway());
    const finishLoad = deferred();
    act(() => root.render(createElement(Harness, { path: 'C:\\p\\b.rs' })));
    await settle();
    await finishForced({ kind: 'text', content: 'fn a() {}', size: 9, mtime: 3 });
    await settle();
    expect(current().doc).toMatchObject({ status: 'loading' });
    await finishLoad({ kind: 'text', content: 'fn b() {}', size: 9, mtime: 4 });
    await settle();
    expect(current().doc).toMatchObject({ status: 'ready', content: 'fn b() {}' });
  });
});
