import { describe, expect, it } from 'vitest';
import { visibleTabs } from './useVisibleTabs';

// Five tabs at their smallest: 44 px each, 2 px apart (228 px side by side); the arrows take 48 px of the room.
const five = [44, 44, 44, 44, 44];

describe('visibleTabs', () => {
  it('shows every tab, with no arrows, when they fit', () => {
    expect(visibleTabs(five, 228, 0, null)).toBeNull();
    expect(visibleTabs([], 0, 0, null)).toBeNull();
  });

  it('shows the whole tabs that fit beside the arrows from the first one', () => {
    // 200 px less the arrows: 152 px, three tabs (136 px).
    expect(visibleTabs(five, 200, 0, null)).toEqual({ start: 0, end: 3 });
    expect(visibleTabs(five, 200, 1, null)).toEqual({ start: 1, end: 4 });
  });

  it('never leaves empty room after the last tab', () => {
    expect(visibleTabs(five, 200, 4, null)).toEqual({ start: 2, end: 5 });
  });

  it('moves as little as needed to show the tab it must', () => {
    expect(visibleTabs(five, 200, 0, 4)).toEqual({ start: 2, end: 5 });
    expect(visibleTabs(five, 200, 3, 0)).toEqual({ start: 0, end: 3 });
    expect(visibleTabs(five, 200, 1, 2)).toEqual({ start: 1, end: 4 });
  });

  it('counts the active tab wider', () => {
    // 152 px: 64 + 44 + 2 gaps = 110, a third tab would need 156.
    expect(visibleTabs([64, 44, 44, 44, 44], 200, 0, null)).toEqual({ start: 0, end: 2 });
  });

  it('shows one tab when there is room for none', () => {
    expect(visibleTabs(five, 60, 2, null)).toEqual({ start: 2, end: 3 });
  });
});
