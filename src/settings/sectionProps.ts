import type { SettingsTab } from '@/modules/settings/openSettingsWindow';

/** What `SettingsApp` hands every section. */
export type SectionProps = {
  /** Switches the window to another section, e.g. a link from General to Themes. */
  openTab: (tab: SettingsTab) => void;
  /** The item a deep link asked for in this section, e.g. a Space's id in Spaces. */
  item?: string;
};
