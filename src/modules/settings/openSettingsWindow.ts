import { invoke } from '@tauri-apps/api/core';

export type SettingsTab =
  'general' | 'terminal' | 'profiles' | 'spaces' | 'editor' | 'themes' | 'shortcuts' | 'about';

/** Opens Settings on a section and, for a section that lists items (a Space), on one of them. */
export async function openSettingsWindow(tab?: SettingsTab, item?: string): Promise<void> {
  await invoke('open_settings_window', { tab: tab ?? null, item: item ?? null });
}
