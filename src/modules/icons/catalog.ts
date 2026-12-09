import {
  AgentClaudeIcon,
  AgentCodexIcon,
  AgentGeminiIcon,
  AgentGrokIcon,
  AgentPiIcon,
  BookIcon,
  BoxIcon,
  BugIcon,
  CloudIcon,
  CodeIcon,
  FlashIcon,
  FolderIcon,
  GlobeIcon,
  HeartIcon,
  KeyIcon,
  type LutIconComponent,
  PackageIcon,
  RocketIcon,
  ServerIcon,
  ShellBashIcon,
  ShellCmdIcon,
  ShellDebianIcon,
  ShellFishIcon,
  ShellGitbashIcon,
  ShellLinuxIcon,
  ShellNuIcon,
  ShellPwshIcon,
  ShellUbuntuIcon,
  ShellWslIcon,
  ShellZshIcon,
  SpaceContainerIcon,
  SpaceDatabaseIcon,
  StarIcon,
  TerminalIcon,
  TestIcon,
} from '@lut/lut-icons';

/** An icon that is an image: this prefix, then the name of lut's copy. */
export const IMAGE_ICON_PREFIX = 'image:';

/** An icon that is an emoji: this prefix, then the emoji. */
export const EMOJI_ICON_PREFIX = 'emoji:';

export type BuiltInIcon = {
  /** The value an icon is stored as: the icon's name in lut-icons. */
  id: string;
  label: string;
  group: 'shells' | 'general';
  Icon: LutIconComponent;
};

export const BUILT_IN_ICONS: readonly BuiltInIcon[] = [
  { id: 'terminal', label: 'Terminal', group: 'shells', Icon: TerminalIcon },
  { id: 'shell-pwsh', label: 'PowerShell', group: 'shells', Icon: ShellPwshIcon },
  { id: 'shell-cmd', label: 'Command Prompt', group: 'shells', Icon: ShellCmdIcon },
  { id: 'shell-bash', label: 'Bash', group: 'shells', Icon: ShellBashIcon },
  { id: 'shell-gitbash', label: 'Git Bash', group: 'shells', Icon: ShellGitbashIcon },
  { id: 'shell-zsh', label: 'Zsh', group: 'shells', Icon: ShellZshIcon },
  { id: 'shell-fish', label: 'fish', group: 'shells', Icon: ShellFishIcon },
  { id: 'shell-nu', label: 'Nushell', group: 'shells', Icon: ShellNuIcon },
  { id: 'shell-wsl', label: 'WSL', group: 'shells', Icon: ShellWslIcon },
  { id: 'shell-linux', label: 'Linux', group: 'shells', Icon: ShellLinuxIcon },
  { id: 'shell-ubuntu', label: 'Ubuntu', group: 'shells', Icon: ShellUbuntuIcon },
  { id: 'shell-debian', label: 'Debian', group: 'shells', Icon: ShellDebianIcon },
  { id: 'agent-claude', label: 'Claude', group: 'shells', Icon: AgentClaudeIcon },
  { id: 'agent-codex', label: 'Codex', group: 'shells', Icon: AgentCodexIcon },
  { id: 'agent-gemini', label: 'Gemini', group: 'shells', Icon: AgentGeminiIcon },
  { id: 'agent-grok', label: 'Grok', group: 'shells', Icon: AgentGrokIcon },
  { id: 'agent-pi', label: 'Pi', group: 'shells', Icon: AgentPiIcon },
  { id: 'server', label: 'Server', group: 'general', Icon: ServerIcon },
  { id: 'space-database', label: 'Database', group: 'general', Icon: SpaceDatabaseIcon },
  { id: 'space-container', label: 'Container', group: 'general', Icon: SpaceContainerIcon },
  { id: 'package', label: 'Package', group: 'general', Icon: PackageIcon },
  { id: 'box', label: 'Box', group: 'general', Icon: BoxIcon },
  { id: 'cloud', label: 'Cloud', group: 'general', Icon: CloudIcon },
  { id: 'globe', label: 'Web', group: 'general', Icon: GlobeIcon },
  { id: 'rocket', label: 'Rocket', group: 'general', Icon: RocketIcon },
  { id: 'test', label: 'Test', group: 'general', Icon: TestIcon },
  { id: 'bug', label: 'Debug', group: 'general', Icon: BugIcon },
  { id: 'key', label: 'Key', group: 'general', Icon: KeyIcon },
  { id: 'book', label: 'Docs', group: 'general', Icon: BookIcon },
  { id: 'folder', label: 'Folder', group: 'general', Icon: FolderIcon },
  { id: 'code', label: 'Code', group: 'general', Icon: CodeIcon },
  { id: 'star', label: 'Star', group: 'general', Icon: StarIcon },
  { id: 'heart', label: 'Heart', group: 'general', Icon: HeartIcon },
  { id: 'flash', label: 'Flash', group: 'general', Icon: FlashIcon },
];

const BY_ID = new Map(BUILT_IN_ICONS.map((icon) => [icon.id, icon]));

/** The built-in icon stored as `id`, if lut has one by that name. */
export function builtInIcon(id: string): BuiltInIcon | undefined {
  return BY_ID.get(id);
}

export type EmojiIcon = { emoji: string; label: string };

/** Emojis that suit a Space or a group; the picker takes any other one typed by hand. */
export const EMOJIS: readonly EmojiIcon[] = [
  { emoji: '🚀', label: 'Rocket' },
  { emoji: '💼', label: 'Work' },
  { emoji: '🏠', label: 'Home' },
  { emoji: '🧪', label: 'Lab' },
  { emoji: '🛠️', label: 'Tools' },
  { emoji: '📦', label: 'Package' },
  { emoji: '🌐', label: 'Web' },
  { emoji: '☁️', label: 'Cloud' },
  { emoji: '🐛', label: 'Bug' },
  { emoji: '📚', label: 'Docs' },
  { emoji: '🎨', label: 'Design' },
  { emoji: '🎮', label: 'Games' },
  { emoji: '🔥', label: 'Fire' },
  { emoji: '💡', label: 'Idea' },
  { emoji: '🔒', label: 'Secure' },
];
