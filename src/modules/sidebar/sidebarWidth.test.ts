import { describe, expect, it } from 'vitest';
import { sidebarFit, sidebarMinWidth } from './sidebarWidth';

describe('the sidebar width', () => {
  it('lets only the Spaces view narrow to the rail', () => {
    expect(sidebarMinWidth('spaces')).toBe(32);
    expect(sidebarMinWidth('explorer')).toBe(200);
    expect(sidebarMinWidth('source-control')).toBe(200);
  });

  it.each([
    [260, { switcher: 'labels', spacesCompact: false }],
    [200, { switcher: 'labels', spacesCompact: false }],
    [199, { switcher: 'icons', spacesCompact: false }],
    [110, { switcher: 'icons', spacesCompact: false }],
    [109, { switcher: 'stacked', spacesCompact: false }],
    [90, { switcher: 'stacked', spacesCompact: false }],
    [89, { switcher: 'stacked', spacesCompact: true }],
    [32, { switcher: 'stacked', spacesCompact: true }],
  ])('lays out step by step as it narrows: %ipx', (width, fit) =>
    expect(sidebarFit(width)).toEqual(fit),
  );
});
