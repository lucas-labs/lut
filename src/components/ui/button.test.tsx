// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from './button';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Button', () => {
  it('is not a submit button unless it says so', () => {
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    act(() =>
      root.render(
        createElement(
          'form',
          { onSubmit },
          createElement(Button, { id: 'action' }, 'Reset'),
          createElement(Button, { id: 'submit', type: 'submit' }, 'Launch'),
        ),
      ),
    );
    const action = host.querySelector<HTMLButtonElement>('#action')!;
    const submit = host.querySelector<HTMLButtonElement>('#submit')!;
    expect(action.type).toBe('button');
    expect(submit.type).toBe('submit');
    act(() => action.click());
    expect(onSubmit).not.toHaveBeenCalled();
    act(() => submit.click());
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('leaves the type of an asChild element alone', () => {
    act(() => root.render(createElement(Button, { asChild: true }, createElement('a', { href: '#x' }, 'Link'))));
    expect(host.querySelector('a')?.hasAttribute('type')).toBe(false);
  });
});

/** The value each `--tint-*` variable ends with, once the classes are merged as `Button` merges them. */
function tintOf(classes: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [, name, value] of cn(classes).matchAll(/\[(--tint-[\w-]+):([^\]]+)\]/g)) vars[name] = value;
  return vars;
}

describe('buttonVariants', () => {
  it('gives every form the default tint when none is set: a primary fill, neutral text elsewhere', () => {
    expect(tintOf(buttonVariants({}))).toMatchObject({
      '--tint-solid-bg': 'var(--color-primary)',
      '--tint-ghost-fg': 'var(--color-muted-foreground)',
    });
    expect(tintOf(buttonVariants({ variant: 'rail' }))['--tint-ghost-fg-hover']).toBe('var(--color-foreground)');
  });

  it('sets every variable a form can use, for each tint', () => {
    const names = (tint: 'default' | 'secondary' | 'destructive') => Object.keys(tintOf(buttonVariants({ tint }))).sort();
    expect(names('secondary')).toEqual(names('default'));
    expect(names('destructive')).toEqual(names('default'));
  });

  it('turns a ghost button red with the destructive tint', () => {
    expect(tintOf(buttonVariants({ variant: 'ghost', tint: 'destructive' }))).toMatchObject({
      '--tint-ghost-fg': 'var(--color-destructive)',
      '--tint-ghost-fg-hover': 'var(--color-destructive)',
    });
  });
});
