// @vitest-environment happy-dom
import { act, type ComponentProps, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => ({
  actionFirst: true,
  optOut: vi.fn(() => Promise.resolve()),
  saveSpace: vi.fn(async (_id: string) => true),
  waitSave: vi.fn(async () => {}),
}));

vi.mock('@/modules/settings/store', async (original) => ({
  ...(await original<typeof import('@/modules/settings/store')>()),
  setConfirmCloseRunningTerminal: harness.optOut,
}));
vi.mock('@/modules/platform', async (original) => ({
  ...(await original<typeof import('@/modules/platform')>()),
  get IS_WINDOWS() {
    return harness.actionFirst;
  },
}));

vi.mock('@/modules/spaces', async (original) => ({
  ...(await original<typeof import('@/modules/spaces')>()),
  saveEphemeralSpace: harness.saveSpace,
  waitForSpaceSave: harness.waitSave,
}));

const { CloseDialogs } = await import('./CloseDialogs');
const { confirmEphemeralSpace } = await import('@/app/hooks/ephemeralSpacePrompt');
const { useSpaces } = await import('@/modules/spaces');

type Props = ComponentProps<typeof CloseDialogs>;
const closed: Props = {
  tabs: [],
  pendingCloseTab: null,
  onCancelClose: vi.fn(),
  onConfirmClose: vi.fn(),
  pendingTerminalCloseTab: null,
  onCancelTerminalClose: vi.fn(),
  onConfirmTerminalClose: vi.fn(),
  pendingDeleteTabs: null,
  onCancelDeleteClose: vi.fn(),
  onConfirmDeleteClose: vi.fn(),
  pendingCloseMany: null,
  closeManyConfirming: false,
  onCancelCloseMany: vi.fn(),
  onConfirmCloseMany: vi.fn(),
  pendingAppClose: null,
  onCancelAppClose: vi.fn(),
  onConfirmAppClose: vi.fn(),
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.clearAllMocks();
  harness.actionFirst = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (props: Partial<Props>) => act(() => root.render(createElement(CloseDialogs, { ...closed, ...props })));
const dialog = () => {
  const el = document.querySelector('[role="alertdialog"]');
  if (!el) throw new Error('no dialog');
  return el as HTMLElement;
};
const button = (name: string) => {
  const el = [...dialog().querySelectorAll('button')].find((b) => b.textContent === name);
  if (!el) throw new Error(`no ${name} button`);
  return el;
};

describe('the app close dialog', () => {
  const busy = { pendingAppClose: { dirtyEditors: 0, busyTerminal: true } };

  it('says lut and shows the warning mark', () => {
    render(busy);
    expect(dialog().querySelector('h2')?.textContent).toBe('Quit lut?');
    expect(dialog().textContent).toContain('A process is still running in a terminal');
    expect(dialog().querySelector('[data-slot="alert-dialog-media"] svg')).not.toBeNull();
  });

  it('stores the opt-out before quitting when it is ticked', async () => {
    render(busy);
    await act(async () => (dialog().querySelector('[role="checkbox"]') as HTMLElement).click());
    await act(async () => button('Quit Anyway').click());
    expect(harness.optOut).toHaveBeenCalledWith(false);
    expect(closed.onConfirmAppClose).toHaveBeenCalledTimes(1);
    expect(harness.optOut.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(closed.onConfirmAppClose).mock.invocationCallOrder[0],
    );
  });

  it('offers no opt-out when unsaved changes would be discarded too', () => {
    render({ pendingAppClose: { dirtyEditors: 2, busyTerminal: true } });
    expect(dialog().querySelector('[role="checkbox"]')).toBeNull();
  });
});

describe('the renamed ephemeral Space question', () => {
  const base = { root: null, toolsFollow: 'pane' as const, groupId: 'default', createdAt: 0, updatedAt: 0 };
  const hydrate = (name: string) =>
    useSpaces.getState().hydrate([{ ...base, id: 'eph', name, ephemeral: { name: 'Scratch' } }], 'eph');

  /** Asks, then answers with `answer` once the dialog shows; what lut may do next. */
  async function ask(answer: () => void): Promise<boolean> {
    render({});
    let asked!: Promise<boolean>;
    await act(async () => {
      asked = confirmEphemeralSpace();
    });
    expect(dialog().querySelector('h2')?.textContent).toBe('Save the ephemeral Space?');
    expect(dialog().textContent).toContain(
      'You renamed the ephemeral Space "App". It will be lost when lut closes. Save it as a Space?',
    );
    await act(async () => answer());
    return asked;
  }

  it('gives a second request made while it asks the same answer', async () => {
    hydrate('App');
    render({});
    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    await act(async () => {
      first = confirmEphemeralSpace();
      second = confirmEphemeralSpace();
    });
    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1);
    await act(async () => button("Don't save").click());
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(true);
  });

  it('waits for a Save still running before it looks', async () => {
    hydrate('App');
    let done = () => {};
    harness.waitSave.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        done = resolve;
      }),
    );
    render({});
    let asked!: Promise<boolean>;
    await act(async () => {
      asked = confirmEphemeralSpace();
    });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    // The Save ended with the Space saved: nothing is left to ask.
    useSpaces.getState().hydrate([{ ...base, id: 'eph', name: 'App' }], 'eph');
    await act(async () => done());
    await expect(asked).resolves.toBe(true);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("asks about each group's renamed ephemeral Space in turn, and stops at a cancel", async () => {
    const eph = (id: string, name: string, groupId: string) => ({
      ...base,
      id,
      name,
      groupId,
      ephemeral: { name: 'Scratch' },
    });
    useSpaces.getState().hydrate([eph('e1', 'App', 'default'), eph('e2', 'Api', 'work')], 'e1', {}, undefined, [
      { id: 'default', name: 'Default' },
      { id: 'work', name: 'Work' },
    ]);
    render({});
    let asked!: Promise<boolean>;
    await act(async () => {
      asked = confirmEphemeralSpace();
    });
    expect(dialog().textContent).toContain('"App"');
    await act(async () => button("Don't save").click());
    expect(dialog().textContent).toContain('"Api"');
    await act(async () => button('Save').click());
    await expect(asked).resolves.toBe(true);
    expect(harness.saveSpace).toHaveBeenCalledWith('e2');

    await act(async () => {
      asked = confirmEphemeralSpace();
    });
    await act(async () => button('Cancel').click());
    await expect(asked).resolves.toBe(false);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('asks nothing while the ephemeral Space keeps its name', async () => {
    hydrate('Scratch');
    render({});
    await expect(confirmEphemeralSpace()).resolves.toBe(true);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('saves it, then lets lut go on', async () => {
    hydrate('App');
    await expect(ask(() => button('Save').click())).resolves.toBe(true);
    expect(harness.saveSpace).toHaveBeenCalledWith('eph');
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("lets lut go on without saving on Don't save", async () => {
    hydrate('App');
    await expect(ask(() => button("Don't save").click())).resolves.toBe(true);
    expect(harness.saveSpace).not.toHaveBeenCalled();
  });

  it('keeps lut open on Cancel and on Escape', async () => {
    hydrate('App');
    await expect(ask(() => button('Cancel').click())).resolves.toBe(false);
    await expect(
      ask(() => dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))),
    ).resolves.toBe(false);
    expect(harness.saveSpace).not.toHaveBeenCalled();
  });

  it('keeps lut open when saving fails', async () => {
    hydrate('App');
    harness.saveSpace.mockResolvedValueOnce(false);
    await expect(ask(() => button('Save').click())).resolves.toBe(false);
  });

  it("lists Cancel, then Don't save, then Save", async () => {
    hydrate('App');
    await ask(() => {
      const footer = dialog().querySelector('[data-slot="alert-dialog-footer"]');
      expect([...(footer?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual([
        'Cancel',
        "Don't save",
        'Save',
      ]);
      button('Cancel').click();
    });
  });
});

describe('the terminal close dialog', () => {
  it('closes anyway without storing an unticked opt-out', async () => {
    render({ pendingTerminalCloseTab: 3 });
    await act(async () => button('Close Anyway').click());
    expect(closed.onConfirmTerminalClose).toHaveBeenCalledTimes(1);
    expect(harness.optOut).not.toHaveBeenCalled();
  });

  it('cancels', async () => {
    render({ pendingTerminalCloseTab: 3 });
    await act(async () => button('Cancel').click());
    expect(closed.onCancelTerminalClose).toHaveBeenCalled();
    expect(closed.onConfirmTerminalClose).not.toHaveBeenCalled();
  });
});

it.each([
  [true, 'flex-row-reverse'],
  [false, 'justify-end'],
])('orders the buttons for the platform (action first: %s)', (actionFirst, layout) => {
  harness.actionFirst = actionFirst;
  render({ pendingCloseTab: 1 });
  const footer = dialog().querySelector('[data-slot="alert-dialog-footer"]');
  expect(footer?.className).toContain(layout);
  // Cancel stays first in the tab order either way.
  expect([...(footer?.querySelectorAll('button') ?? [])].map((b) => b.textContent)).toEqual(['Cancel', 'Close Anyway']);
});

describe('the archive Space dialog', () => {
  const archiving = (dirty: number, busy: number) => ({
    kind: 'archive' as const,
    spaceId: 'b',
    spaceName: 'Back end',
    closeIds: [1, 2],
    dirtyIds: Array.from({ length: dirty }, (_, i) => i + 1),
    busyLeafIds: Array.from({ length: busy }, (_, i) => i + 10),
  });

  it('names the Space and what archiving it loses, and archives anyway', () => {
    render({ pendingCloseMany: archiving(0, 2) });
    expect(dialog().querySelector('h2')?.textContent).toBe('Archive Space');
    expect(dialog().textContent).toContain(
      '"Back end" has 2 running processes. Archiving closes its tabs, which terminates the processes. Archive anyway?',
    );
    button('Archive Anyway').click();
    expect(closed.onConfirmCloseMany).toHaveBeenCalledOnce();
  });

  it('says both when its tabs hold unsaved changes and a running process', () => {
    render({ pendingCloseMany: archiving(1, 1) });
    expect(dialog().textContent).toContain(
      '"Back end" has 1 tab with unsaved changes and a running process. Archiving closes its tabs, which discards the changes and terminates the process. Archive anyway?',
    );
  });
});
