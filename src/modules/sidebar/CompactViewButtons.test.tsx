// @vitest-environment happy-dom
import { TooltipProvider } from '@/components/ui/tooltip';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CompactViewButtons } from './CompactViewButtons';
import type { RailFit } from './sidebarWidth';
import type { SidebarViewId } from './types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const onSelectView = vi.fn<(view: SidebarViewId) => void>();

function render(activeView: SidebarViewId | null, changedCount: number, layout?: RailFit['views']) {
  act(() =>
    root.render(
      <TooltipProvider>
        <CompactViewButtons
          activeView={activeView}
          onSelectView={onSelectView}
          changedCount={changedCount}
          layout={layout}
        />
      </TooltipProvider>,
    ),
  );
}

const button = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label^="${name}"]`);
const tooltip = () => document.querySelector('[data-slot="tooltip-content"]')?.textContent;

beforeEach(() => {
  onSelectView.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('CompactViewButtons', () => {
  it('shows the open view pressed, and none while the views are closed', () => {
    render('source-control', 0);
    expect(button('Files')?.getAttribute('aria-pressed')).toBe('false');
    expect(button('Git')?.getAttribute('aria-pressed')).toBe('true');
    render(null, 0);
    expect(button('Git')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('asks for its view on a click', () => {
    render(null, 0);
    act(() => button('Files')?.click());
    act(() => button('Git')?.click());
    expect(onSelectView.mock.calls).toEqual([['explorer'], ['source-control']]);
  });

  it('marks Git with a dot and the count while there are changes', async () => {
    render(null, 0);
    expect(button('Git')?.getAttribute('aria-label')).toBe('Git');
    expect(host.querySelector('[data-slot="changes-dot"]')).toBeNull();
    render(null, 3);
    expect(button('Git')?.getAttribute('aria-label')).toBe('Git, 3 changes');
    expect(button('Git')?.querySelector('[data-slot="changes-dot"]')).not.toBeNull();
    await act(async () => button('Git')?.focus());
    expect(tooltip()).toBe('Git · 3 changes');
    render(null, 1);
    expect(button('Git')?.getAttribute('aria-label')).toBe('Git, 1 change');
  });

  it('is one named Tab stop, on the open view, and the arrows move between the two', () => {
    render('source-control', 0);
    expect(host.querySelector('legend')?.textContent).toBe('Sidebar views');
    expect(button('Files')?.tabIndex).toBe(-1);
    expect(button('Git')?.tabIndex).toBe(0);
    act(() => button('Git')?.focus());
    act(() => {
      button('Git')?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowUp' }));
    });
    expect(document.activeElement).toBe(button('Files'));
    // Moving only moves the focus: Enter or Space opens the view, as a click.
    expect(onSelectView).not.toHaveBeenCalled();
  });

  it('sits in a row on a widened rail, with the count, and with the labels once there is room', () => {
    render('explorer', 3, 'icons');
    const group = host.querySelector('fieldset');
    expect(group?.classList.contains('flex-col')).toBe(false);
    expect(button('Files')?.classList.contains('flex-1')).toBe(true);
    expect(button('Git')?.textContent).toBe('3');
    expect(host.querySelector('[data-slot="changes-dot"]')).toBeNull();
    render('explorer', 3, 'labels');
    expect(button('Files')?.textContent).toBe('Files');
    expect(button('Git')?.textContent).toBe('Git3');
    expect(button('Git')?.getAttribute('aria-label')).toBe('Git, 3 changes');
    // In a row, the arrows across move between them.
    act(() => button('Files')?.focus());
    act(() => {
      button('Files')?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    });
    expect(document.activeElement).toBe(button('Git'));
  });

  it('keeps the focused button, and its focus, when the rail crosses to the labels and back', async () => {
    render('explorer', 0, 'icons');
    const git = button('Git');
    act(() => git?.focus());
    render('explorer', 0, 'labels');
    expect(button('Git')).toBe(git);
    expect(document.activeElement).toBe(git);
    // With their labels they name themselves: no tooltip.
    await act(async () => git?.dispatchEvent(new FocusEvent('focus')));
    expect(tooltip()).toBeUndefined();
    render('explorer', 0, 'stacked');
    expect(button('Git')).toBe(git);
    expect(document.activeElement).toBe(git);
  });
});
