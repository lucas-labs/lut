// @vitest-environment happy-dom
import { TooltipProvider } from '@/components/ui/tooltip';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarRail } from './SidebarRail';
import type { SidebarViewId } from './types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const onSelectView = vi.fn<(view: SidebarViewId) => void>();

const tab = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((el) => el.textContent?.startsWith(name));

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

describe('SidebarRail', () => {
  it('is one Tab stop, on the active view, and the side arrows move between the views (E27-13)', () => {
    act(() => root.render(<SidebarRail activeView="explorer" onSelectView={onSelectView} changedCount={0} />));
    expect(host.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Sidebar view');
    expect([tab('Spaces'), tab('Files'), tab('Git')].map((el) => el?.tabIndex)).toEqual([-1, 0, -1]);
    act(() => tab('Files')?.focus());
    act(() => {
      tab('Files')?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    });
    expect(document.activeElement).toBe(tab('Git'));
    expect(onSelectView).not.toHaveBeenCalled();
  });

  it('drags the window from the strip between its buttons, not from the buttons', () => {
    act(() => root.render(<SidebarRail activeView="spaces" onSelectView={onSelectView} changedCount={0} />));
    expect(host.querySelector('[role="tablist"]')?.getAttribute('data-tauri-drag-region')).toBe('');
    expect(tab('Files')?.hasAttribute('data-tauri-drag-region')).toBe(false);
  });

  it('drops the labels when narrow, keeping each view named, then stacks the buttons with a dot for the changes', () => {
    act(() =>
      root.render(
        <TooltipProvider>
          <SidebarRail layout="icons" activeView="spaces" onSelectView={onSelectView} changedCount={3} />
        </TooltipProvider>,
      ),
    );
    const strip = host.querySelector('[role="tablist"]');
    expect(tab('Files')?.querySelector('.sr-only')?.textContent).toBe('Files');
    expect(tab('Git')?.textContent).toBe('Git3');
    expect(strip?.classList.contains('flex-col')).toBe(false);
    act(() =>
      root.render(
        <TooltipProvider>
          <SidebarRail layout="stacked" activeView="spaces" onSelectView={onSelectView} changedCount={3} />
        </TooltipProvider>,
      ),
    );
    expect(strip?.classList.contains('flex-col')).toBe(true);
    expect(tab('Git')?.textContent).toBe('Git');
    expect(tab('Git')?.querySelector('.bg-warning')).not.toBeNull();
  });
});
