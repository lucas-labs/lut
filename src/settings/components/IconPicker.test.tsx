// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type IconKind, IconPicker } from './IconPicker';

vi.mock('@tauri-apps/api/core', () => ({ invoke: () => Promise.reject(new Error('no native in tests')) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const onChoose = vi.fn();

beforeEach(() => {
  onChoose.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (kinds: IconKind[], value?: string) =>
  act(async () => root.render(createElement(IconPicker, { value, trigger: 'icon', kinds, onChoose })));
const popover = () => document.querySelector('[data-slot="popover-content"]') as HTMLElement;
const buttonNamed = (name: string) => {
  const found = [...popover().querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name);
  if (!found) throw new Error(`no button "${name}"`);
  return found;
};
const titles = () => [...popover().querySelectorAll('h3')].map((h) => h.textContent);
const open = () =>
  act(async () => (host.querySelector('button[aria-label="Change icon"]') as HTMLButtonElement).click());
const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
async function type(input: HTMLInputElement, text: string) {
  await act(async () => {
    setValue?.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const press = (input: HTMLInputElement, key: string) =>
  act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
const emojiField = () => popover().querySelector('input[aria-label="Emoji"]') as HTMLInputElement;
async function typeEmoji(text: string) {
  await act(async () => buttonNamed('Another emoji').click());
  await type(emojiField(), text);
  await press(emojiField(), 'Enter');
}

describe('IconPicker', () => {
  it('shows only the sections in kinds, in their order', async () => {
    await render(['general', 'emojis']);
    await open();
    expect(titles()).toEqual(['General', 'Emoji']);
    expect(() => buttonNamed('PowerShell')).toThrow();
  });

  it('fits the window and scrolls the icons, keeping the search and the image actions in view', async () => {
    await render(['emojis', 'shells', 'general']);
    await open();
    expect(popover().classList.contains('max-h-(--radix-popover-content-available-height)')).toBe(true);
    const icons = popover().querySelector('[data-slot="icon-picker-icons"]') as HTMLElement;
    expect(icons.classList.contains('overflow-y-auto')).toBe(true);
    expect(icons.classList.contains('min-h-0')).toBe(true);
    expect(icons.contains(buttonNamed('Rocket emoji'))).toBe(true);
    expect(icons.contains(buttonNamed('PowerShell'))).toBe(true);
    expect(icons.contains(popover().querySelector('input[aria-label="Search icons"]'))).toBe(false);
    const chooseImage = [...popover().querySelectorAll('button')].find((b) => b.textContent === 'Choose image…');
    expect(chooseImage && icons.contains(chooseImage)).toBe(false);
  });

  it('shows an error after the icons, in their scroll, so a long one never hides them', async () => {
    await render(['emojis']);
    await open();
    await typeEmoji('ab');
    const alert = popover().querySelector('[role="alert"]') as HTMLElement;
    const icons = popover().querySelector('[data-slot="icon-picker-icons"]') as HTMLElement;
    expect(icons.lastElementChild).toBe(alert);
  });

  it('saves a listed emoji and marks it', async () => {
    await render(['emojis']);
    await open();
    await act(async () => buttonNamed('Rocket emoji').click());
    expect(onChoose).toHaveBeenCalledWith('emoji:🚀');
    await render(['emojis'], 'emoji:🚀');
    await open();
    expect(buttonNamed('Rocket emoji').getAttribute('aria-pressed')).toBe('true');
    expect(buttonNamed('Another emoji').getAttribute('aria-pressed')).toBe('false');
  });

  it.each([
    ['🦊', 'emoji:🦊'],
    ['👨‍💻', 'emoji:👨‍💻'],
    ['🇦🇷', 'emoji:🇦🇷'],
    [' 🛠 ', 'emoji:🛠️'],
  ])('takes %s typed after +', async (typed, saved) => {
    await render(['emojis']);
    await open();
    await typeEmoji(typed);
    expect(onChoose).toHaveBeenCalledWith(saved);
  });

  it.each(['ab', '🚀🚀', '', '1'])('refuses %j typed after +', async (typed) => {
    await render(['emojis']);
    await open();
    await typeEmoji(typed);
    expect(onChoose).not.toHaveBeenCalled();
    expect(popover().querySelector('[role="alert"]')?.textContent).toBe('Type a single emoji.');
  });

  it('puts the caret in the emoji field as + opens it', async () => {
    await render(['emojis']);
    await open();
    await act(async () => buttonNamed('Another emoji').click());
    expect(document.activeElement).toBe(emojiField());
  });

  it('shows an emoji typed earlier on the + button, pressed', async () => {
    await render(['emojis'], 'emoji:🦊');
    await open();
    const plus = buttonNamed('Another emoji');
    expect(plus.getAttribute('aria-pressed')).toBe('true');
    expect(plus.textContent).toBe('🦊');
  });

  it('finds emojis and icons by their label', async () => {
    await render(['emojis', 'shells', 'general']);
    await open();
    await type(popover().querySelector('input[aria-label="Search icons"]') as HTMLInputElement, 'cloud');
    expect(titles()).toEqual(['Emoji', 'General']);
    expect(buttonNamed('Cloud emoji')).toBeTruthy();
    expect(buttonNamed('Cloud')).toBeTruthy();
    expect(() => buttonNamed('Rocket emoji')).toThrow();
  });
});
