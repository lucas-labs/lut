import { invoke } from '@tauri-apps/api/core';

/** Largest image an icon may be, as native checks it (`modules/icons.rs`). */
export const MAX_ICON_BYTES = 1024 * 1024;

/** Copies an image into lut's icons and returns the copy's name, for `image:<name>`. */
export async function importIcon(file: File): Promise<string> {
  const extension = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());
  return invoke<string>('icon_import', bytes, {
    headers: { 'x-icon-extension': extension },
  });
}

/** Reads the bytes of a copy `importIcon` made. */
export function readIcon(name: string): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>('icon_read', { name });
}
