import { describe, expect, it } from 'vitest';
import type { TerminalGpuTheme } from '../gpu/terminalVisuals';
import {
  COLOR_FRAGMENT_SHADER,
  COLOR_VERTEX_SHADER,
  GLYPH_FRAGMENT_SHADER,
  GLYPH_VERTEX_SHADER,
  gridToCanvasScale,
  nextWebGlCellCapacity,
  rendererProfileKey,
  resetGlyphGrid,
  type WebGlRendererProfile,
} from './WebGlCellRenderer';
import { webGlUnderlineSpan } from './webGlUnderline';

const theme: TerminalGpuTheme = {
  background: [0, 0, 0],
  foreground: [255, 255, 255],
  cursor: [255, 255, 255],
  cursorText: [0, 0, 0],
  selection: { color: [80, 100, 200], alpha: 0.4 },
  palette: [],
};

function profile(scale = 2): WebGlRendererProfile {
  return {
    metrics: {
      font: {
        family: 'JetBrains Mono',
        size: 14,
        lineHeight: 1.2,
        letterSpacing: 0,
        weight: '400',
      },
      scale,
      deviceCellWidth: 9 * scale,
      deviceCellHeight: 18 * scale,
      deviceBaseline: 14 * scale,
      cellWidth: 9,
      cellHeight: 18,
      baseline: 14,
    },
    theme,
    scale,
  };
}

describe('rendererProfileKey', () => {
  it('reuses monochrome atlases across terminal color themes', () => {
    const first = profile();
    const second: WebGlRendererProfile = {
      ...first,
      theme: {
        ...theme,
        foreground: [120, 200, 40],
        background: [20, 25, 30],
      },
    };

    expect(rendererProfileKey(first)).toBe(rendererProfileKey(second));
  });

  it('separates atlases when device scale or font geometry changes', () => {
    expect(rendererProfileKey(profile(1))).not.toBe(rendererProfileKey(profile(2)));
    expect(rendererProfileKey(profile())).not.toBe(
      rendererProfileKey({
        ...profile(),
        metrics: {
          ...profile().metrics,
          deviceCellWidth: 20,
          cellWidth: 10,
        },
      }),
    );
  });
});

describe('resetGlyphGrid', () => {
  it('restores every static cell position after renderer reuse', () => {
    const attributes = new Float32Array(4 * 15);
    attributes.fill(7);

    resetGlyphGrid(attributes, 2, 2);

    expect([...attributes.subarray(0, 13)]).toEqual(Array(13).fill(0));
    expect([...attributes.subarray(13, 15)]).toEqual([0, 0]);
    expect([...attributes.subarray(28, 30)]).toEqual([0.5, 0]);
    expect([...attributes.subarray(43, 45)]).toEqual([0, 0.5]);
    expect([...attributes.subarray(58, 60)]).toEqual([0.5, 0.5]);
  });

  it('rejects a grid whose retained storage does not match its dimensions', () => {
    expect(() => resetGlyphGrid(new Float32Array(13), 1, 1)).toThrow(RangeError);
  });

  it('accepts retained capacity larger than the active terminal grid', () => {
    const attributes = new Float32Array(8 * 15);
    attributes.fill(7);

    resetGlyphGrid(attributes, 2, 2);

    expect([...attributes.subarray(0, 13)]).toEqual(Array(13).fill(0));
    expect([...attributes.subarray(58, 60)]).toEqual([0.5, 0.5]);
    expect([...attributes.subarray(60)]).toEqual(Array(60).fill(7));
  });
});

describe('nextWebGlCellCapacity', () => {
  it('retains adjacent resize capacity instead of reallocating every step', () => {
    const initial = nextWebGlCellCapacity(0, 80 * 24);
    const wider = nextWebGlCellCapacity(initial, 81 * 24);
    const smaller = nextWebGlCellCapacity(wider, 79 * 23);

    expect(initial).toBeGreaterThanOrEqual(80 * 24);
    expect(wider).toBe(initial);
    expect(smaller).toBe(initial);
  });

  it('grows with bounded headroom and enforces the surface limit', () => {
    const initial = nextWebGlCellCapacity(0, 1_000);
    expect(initial).toBe(1_280);
    expect(nextWebGlCellCapacity(initial, 2_000)).toBe(2_048);
    expect(() => nextWebGlCellCapacity(0, 262_145)).toThrow(RangeError);
  });
});

describe('gridToCanvasScale', () => {
  it('is the share of the canvas the grid covers, so cells stay one cell apart', () => {
    // A 60 x 20 grid of 8 x 16 cells left on a 960 x 640 canvas by a shrink during a drag.
    const [x, y] = gridToCanvasScale(60 * 8, 20 * 16, 960, 640);
    expect([x, y]).toEqual([0.5, 0.5]);
    // Column 59 starts at 59/60 of the grid: 472 px on that canvas, not 944.
    expect((59 / 60) * x * 960).toBe(472);
    expect((19 / 20) * y * 640).toBe(304);
  });

  it('is one when the canvas fits the grid, and when the canvas is not sized yet', () => {
    expect(gridToCanvasScale(960, 640, 960, 640)).toEqual([1, 1]);
    expect(gridToCanvasScale(960, 640, 0, 0)).toEqual([1, 1]);
  });
});

describe('WebGL shaders', () => {
  const fragments = [COLOR_FRAGMENT_SHADER, GLYPH_FRAGMENT_SHADER];

  it('draws dotted and dashed underlines in strokes counted along the canvas', () => {
    expect(COLOR_FRAGMENT_SHADER).toMatch(/float stroke = floor\(gl_FragCoord\.x \/ u_stroke\);/);
    expect(COLOR_FRAGMENT_SHADER).toMatch(/style == 4 && mod\(stroke, 2\.0\) >= 1\.0/);
    expect(COLOR_FRAGMENT_SHADER).toMatch(/style == 5 && mod\(stroke, 5\.0\) >= 3\.0/);
    expect(COLOR_FRAGMENT_SHADER).not.toMatch(/v_unitquad\.x \* 4\.0/);
  });

  it('places the single underline where the hover underline must cover it', () => {
    // 18 px cells at scale 2: 0.88 of the cell, and 0.05 of it since that beats one device pixel.
    expect(webGlUnderlineSpan(profile(2).metrics)).toEqual({ top: 15.84, height: 0.9 });
    // A 10 px device cell: one device pixel (0.1) is taller than 0.05 of the cell.
    expect(webGlUnderlineSpan({ ...profile(1).metrics, deviceCellHeight: 10 }).height).toBeCloseTo(
      1.8,
    );
  });

  it('scales grid positions to the canvas, and leaves pixel offsets and sizes alone', () => {
    expect(GLYPH_VERTEX_SHADER).toMatch(
      /\(a_offset \/ u_resolution\) \+ a_cellpos \* u_grid_scale \+ a_unitquad \* a_size/,
    );
    expect(COLOR_VERTEX_SHADER).toMatch(/\(a_position \+ a_unitquad \* a_size\) \* u_grid_scale/);
  });

  it('never lowers fragment precision, which collapses colours on Mesa and WebKitGTK', () => {
    for (const source of [...fragments, COLOR_VERTEX_SHADER, GLYPH_VERTEX_SHADER]) {
      expect(source).not.toMatch(/\blowp\b/);
      expect(source).not.toMatch(/\bmediump\b/);
    }
    for (const source of fragments) {
      expect(source).toMatch(/precision highp float;/);
    }
    expect(GLYPH_FRAGMENT_SHADER).toMatch(/precision highp sampler2D;/);
  });

  it('passes the text colour through unquantised and blends it by glyph coverage', () => {
    expect(GLYPH_FRAGMENT_SHADER).toMatch(/outColor = vec4\(rgb, alpha \* coverage\);/);
    expect(GLYPH_FRAGMENT_SHADER).toMatch(/vec3 rgb = v_color\.rgb;/);
  });

  it('recolours only the ink inside the block, so a roomy glyph keeps its own colour past it', () => {
    // The vertex stage only marks the glyphs of the cells the block covers; the fragment stage
    // tests each pixel against the block's box.
    expect(GLYPH_VERTEX_SHADER).toMatch(/uniform vec4 u_cursor;/);
    expect(GLYPH_VERTEX_SHADER).toMatch(/v_cursor_on = 1\.0;/);
    expect(GLYPH_VERTEX_SHADER).not.toMatch(/u_cursor_text/);
    expect(GLYPH_FRAGMENT_SHADER).toMatch(/uniform vec4 u_cursor_box;/);
    expect(GLYPH_FRAGMENT_SHADER).toMatch(/uniform vec3 u_cursor_text;/);
    expect(GLYPH_FRAGMENT_SHADER).toMatch(
      /at\.x < u_cursor_box\.z && at\.y < u_cursor_box\.w\) \{\s*rgb = u_cursor_text;/,
    );
    // Window coordinates run bottom-up; the box is top-down.
    expect(GLYPH_FRAGMENT_SHADER).toMatch(/u_resolution\.y - gl_FragCoord\.y/);
  });

  it('keeps a blinking character under the cursor blinking, as the WebGPU shader does', () => {
    // Blink is carried by the sign of the colour alpha, which the fragment stage reads.
    // The blink test runs after the cursor recolour, so it wins over the forced alpha.
    const recolour = GLYPH_FRAGMENT_SHADER.indexOf('alpha = 1.0;');
    const blink = GLYPH_FRAGMENT_SHADER.indexOf(
      'if (v_color.a < 0.0 && !u_text_blink_visible) alpha = 0.0;',
    );
    expect(recolour).toBeGreaterThan(0);
    expect(blink).toBeGreaterThan(recolour);
  });
});
