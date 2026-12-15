import { readFile } from 'node:fs/promises';
import { LutGhostty } from '@lut/ghostty-core/adapted';
import { beforeAll, describe, expect, it } from 'vitest';
import { AdaptedGhosttyTerminalModel } from './AdaptedGhosttyTerminalModel';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// A program that turns on in-band size reports (mode 2048), like Neovim, stops listening to
// the PTY's resize: it only learns a new size from the reply the terminal sends it.
describe('in-band size reports', () => {
  let core: LutGhostty;
  beforeAll(async () => {
    const file = await readFile(
      new URL('../../../../packages/ghostty-core/adapted/ghostty-vt.wasm', import.meta.url),
    );
    core = await LutGhostty.loadBytes(Uint8Array.from(file).buffer);
  });

  function open() {
    const replies: string[] = [];
    const model = new AdaptedGhosttyTerminalModel(core, {
      backend: 'ghostty-webgpu',
      cols: 80,
      rows: 24,
      onReply: (bytes) => replies.push(decoder.decode(bytes)),
    });
    // Cells of 9 x 18 pixels.
    model.setPixelSize(720, 432);
    return { model, replies };
  }

  it('sends the size when a program turns them on', () => {
    const { model, replies } = open();
    try {
      model.write(encoder.encode('\x1b[?2048h'));
      expect(replies).toEqual(['\x1b[48;24;80;432;720t']);
    } finally {
      model.dispose();
    }
  });

  it('sends each new size once, after the grid and its pixels are both current', () => {
    const { model, replies } = open();
    try {
      model.write(encoder.encode('\x1b[?2048h'));
      replies.length = 0;

      model.resize(100, 30);
      expect(replies).toEqual([]);
      model.setPixelSize(900, 540);
      expect(replies).toEqual(['\x1b[48;30;100;540;900t']);

      model.setPixelSize(900, 540);
      expect(replies).toEqual(['\x1b[48;30;100;540;900t']);
    } finally {
      model.dispose();
    }
  });

  it('sends nothing to a program that did not turn them on, or turned them off', () => {
    const { model, replies } = open();
    try {
      model.resize(100, 30);
      model.setPixelSize(900, 540);
      expect(replies).toEqual([]);

      model.write(encoder.encode('\x1b[?2048h\x1b[?2048l'));
      replies.length = 0;
      model.resize(120, 40);
      model.setPixelSize(1080, 720);
      expect(replies).toEqual([]);
    } finally {
      model.dispose();
    }
  });
});
