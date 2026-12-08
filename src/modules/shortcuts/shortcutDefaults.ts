import type { KeyBinding, ShortcutId } from './shortcuts';

/**
 * Default bindings, one table per platform family. A shortcut means the same
 * thing wherever focus is: nothing here depends on what has focus.
 *
 * macOS keeps Command as the primary modifier, which no terminal program uses.
 *
 * On Windows and Linux Ctrl is also the modifier of every readline and TUI
 * binding (Ctrl+P/N history, R search, E/A line ends, W/U/K/Y kill and yank, D
 * end of input, Ctrl+[ for Escape, Ctrl+] tag jump, Ctrl+- undo ...), so an
 * application default there is never a plain Ctrl chord that is a control
 * byte, never an Alt or Alt+Shift chord (Meta bindings of readline, emacs,
 * nano and tmux), never an unmodified or Shift function key (mc, htop, vim)
 * except F11 for full screen, which terminals already take,
 * and never Ctrl+Alt+<character> (AltGr on many layouts). Commands take
 * Ctrl+Shift+<key> as Windows Terminal and VS Code's terminal do, plus Ctrl
 * with a comma or an equals sign. Chords also avoid what the editor's
 * CodeMirror keymaps bind (shortcutDefaults.test.ts reads them from the
 * packages), and Jump to tab takes Ctrl+Shift+1 to 9 (Ctrl+2 to 8 are control
 * bytes). Ctrl+Shift+Space switches the Space group: a terminal reads it as
 * the NUL of Ctrl+Space, which keeps that function. Ctrl+Shift+C/V are the
 * clipboard, and Ctrl+Shift+U/E belong to the GTK and IBus input methods. Editor
 * shortcuts keep their plain Ctrl chords: the host only runs them in editor
 * tabs, which never hold a terminal.
 *
 * Zoom is the one exception to the control-byte rule: Ctrl+- and Ctrl++ zoom
 * out and in as in Windows Terminal, from the main row of any layout and from
 * the numpad (`+` is its own key on Spanish or German layouts, so Ctrl+= alone
 * misses it).
 *
 * Pane focus and resize take Alt+arrows and Alt+Shift+arrows, as in Windows
 * Terminal, but only act in a tab split into panes
 * (shouldDisablePaneLayoutShortcut): anywhere else the keys reach the terminal
 * or the editor, where CodeMirror moves and copies lines with them.
 */

export const MAC_DEFAULTS: Readonly<Record<ShortcutId, readonly KeyBinding[]>> = {
  'terminal.clear': [{ meta: true, key: 'k' }],
  'commandPalette.open': [
    { shift: true, meta: true, key: 'p' },
    { meta: true, key: 'k' },
  ],
  'commandPalette.files': [{ meta: true, key: 'p' }],
  'commandPalette.content': [{ shift: true, meta: true, key: 'h' }],
  'settings.open': [{ meta: true, key: ',' }],
  'tab.new': [{ meta: true, key: 't' }],
  'tab.newWithProfile': [{ shift: true, meta: true, key: 't' }],
  'tab.newPrivate': [{ meta: true, key: 'r' }],
  'tab.newPreview': [{ shift: true, meta: true, key: 'o' }],
  'tab.newEditor': [{ meta: true, key: 'e' }],
  'tab.close': [{ meta: true, key: 'w' }],
  'pane.splitRight': [{ meta: true, key: 'd' }],
  'pane.splitDown': [{ shift: true, meta: true, key: 'd' }],
  'pane.focusNext': [{ meta: true, key: ']' }],
  'pane.focusPrev': [{ meta: true, key: '[' }],
  'pane.swapLeft': [{ alt: true, meta: true, key: 'ArrowLeft' }],
  'pane.swapRight': [{ alt: true, meta: true, key: 'ArrowRight' }],
  'pane.swapUp': [{ alt: true, meta: true, key: 'ArrowUp' }],
  'pane.swapDown': [{ alt: true, meta: true, key: 'ArrowDown' }],
  'pane.focusLeft': [{ alt: true, key: 'ArrowLeft' }],
  'pane.focusRight': [{ alt: true, key: 'ArrowRight' }],
  'pane.focusUp': [{ alt: true, key: 'ArrowUp' }],
  'pane.focusDown': [{ alt: true, key: 'ArrowDown' }],
  'pane.resizeLeft': [{ alt: true, shift: true, key: 'ArrowLeft' }],
  'pane.resizeRight': [{ alt: true, shift: true, key: 'ArrowRight' }],
  'pane.resizeUp': [{ alt: true, shift: true, key: 'ArrowUp' }],
  'pane.resizeDown': [{ alt: true, shift: true, key: 'ArrowDown' }],
  'pane.moveToNewTab': [],
  'pane.moveToNextTab': [],
  'pane.moveToPrevTab': [],
  'pane.source': [{ meta: true, key: 'g' }],
  'tab.next': [{ ctrl: true, key: 'Tab' }],
  'tab.prev': [{ ctrl: true, shift: true, key: 'Tab' }],
  'tab.selectByIndex': [{ meta: true, key: '1' }],
  'space.next': [{ shift: true, meta: true, key: ']' }],
  'space.prev': [{ shift: true, meta: true, key: '[' }],
  'space.overview': [{ shift: true, meta: true, key: 's' }],
  'space.switchGroup': [{ shift: true, meta: true, key: ' ' }],
  'explorer.search': [{ shift: true, meta: true, key: 'f' }],
  'search.focus': [{ meta: true, key: 'f' }],
  'agent.focusAttention': [{ shift: true, meta: true, key: 'a' }],
  'sidebar.toggle': [
    { meta: true, key: 'b' },
    { shift: true, meta: true, key: 'b' },
  ],
  'explorer.focus': [{ shift: true, meta: true, key: 'e' }],
  'explorer.toggleHidden': [{ shift: true, meta: true, key: '.' }],
  'view.zoomIn': [
    { meta: true, key: '=' },
    { meta: true, key: '+' },
    { shift: true, meta: true, key: '+' },
  ],
  'view.zoomOut': [
    { meta: true, key: '-' },
    { shift: true, meta: true, key: '_' },
  ],
  'view.zoomReset': [{ meta: true, key: '0' }],
  'view.focusMode': [{ shift: true, meta: true, key: "'" }],
  'view.fullScreen': [{ ctrl: true, meta: true, key: 'f' }],
  'view.tabOrientation': [{ shift: true, meta: true, key: 'y' }],
  'view.tabsColumn': [{ shift: true, meta: true, key: 'j' }],
  'view.compactSidebar': [],
  'editor.undo': [{ meta: true, key: 'z' }],
  'editor.redo': [
    { meta: true, key: 'y' },
    { shift: true, meta: true, key: 'z' },
  ],
  'editor.save': [{ meta: true, key: 's' }],
  'editor.codeComplete': [{ ctrl: true, key: ' ' }],
};

const CS = { ctrl: true, shift: true } as const;

export const WIN_LINUX_DEFAULTS: Readonly<Record<ShortcutId, readonly KeyBinding[]>> = {
  'commandPalette.open': [{ ...CS, key: 'p' }],
  'commandPalette.files': [{ ...CS, key: 'o' }],
  'commandPalette.content': [{ ...CS, key: 'h' }],
  'settings.open': [{ ctrl: true, key: ',' }],
  'tab.new': [{ ...CS, key: 't' }],
  'tab.newWithProfile': [{ ...CS, key: 'q' }],
  'tab.newPrivate': [{ ...CS, key: 'r' }],
  'tab.newPreview': [{ ...CS, key: '`' }],
  'tab.newEditor': [{ ...CS, key: 'n' }],
  'tab.close': [{ ...CS, key: 'w' }],
  'pane.splitRight': [{ ...CS, key: 'd' }],
  'pane.splitDown': [{ ...CS, key: 'Enter' }],
  'pane.focusNext': [{ ...CS, key: 'PageDown' }],
  'pane.focusPrev': [{ ...CS, key: 'PageUp' }],
  'pane.swapLeft': [{ ctrl: true, alt: true, key: 'ArrowLeft' }],
  'pane.swapRight': [{ ctrl: true, alt: true, key: 'ArrowRight' }],
  'pane.swapUp': [{ ctrl: true, alt: true, key: 'ArrowUp' }],
  'pane.swapDown': [{ ctrl: true, alt: true, key: 'ArrowDown' }],
  'pane.focusLeft': [{ alt: true, key: 'ArrowLeft' }],
  'pane.focusRight': [{ alt: true, key: 'ArrowRight' }],
  'pane.focusUp': [{ alt: true, key: 'ArrowUp' }],
  'pane.focusDown': [{ alt: true, key: 'ArrowDown' }],
  'pane.resizeLeft': [{ alt: true, shift: true, key: 'ArrowLeft' }],
  'pane.resizeRight': [{ alt: true, shift: true, key: 'ArrowRight' }],
  'pane.resizeUp': [{ alt: true, shift: true, key: 'ArrowUp' }],
  'pane.resizeDown': [{ alt: true, shift: true, key: 'ArrowDown' }],
  'pane.moveToNewTab': [],
  'pane.moveToNextTab': [],
  'pane.moveToPrevTab': [],
  'pane.source': [{ ...CS, key: ';' }],
  'terminal.clear': [],
  'tab.next': [{ ctrl: true, key: 'Tab' }],
  'tab.prev': [{ ...CS, key: 'Tab' }],
  'tab.selectByIndex': [{ ...CS, key: '1' }],
  'space.next': [{ ctrl: true, alt: true, key: 'PageDown' }],
  'space.prev': [{ ctrl: true, alt: true, key: 'PageUp' }],
  'space.overview': [{ ...CS, key: 's' }],
  'space.switchGroup': [{ ...CS, key: ' ' }],
  'explorer.search': [{ ...CS, key: '/' }],
  'search.focus': [{ ...CS, key: 'f' }],
  'agent.focusAttention': [{ ...CS, key: 'a' }],
  'sidebar.toggle': [{ ...CS, key: 'b' }],
  'explorer.focus': [{ ...CS, key: 'x' }],
  'explorer.toggleHidden': [{ ...CS, key: '.' }],
  'view.zoomIn': [
    { ctrl: true, key: '=' },
    { ctrl: true, key: '+' },
    { ...CS, key: '+' },
  ],
  'view.zoomOut': [
    { ctrl: true, key: '-' },
    { ...CS, key: '-' },
  ],
  'view.zoomReset': [{ ctrl: true, key: '0' }],
  'view.focusMode': [{ ...CS, key: "'" }],
  // The one function key: F11 is full screen in Windows Terminal, GNOME Terminal and Konsole alike.
  'view.fullScreen': [{ key: 'F11' }],
  'view.tabOrientation': [{ ...CS, key: 'y' }],
  'view.tabsColumn': [{ ...CS, key: 'j' }],
  'view.compactSidebar': [],
  'editor.undo': [{ ctrl: true, key: 'z' }],
  'editor.redo': [
    { ctrl: true, key: 'y' },
    { ...CS, key: 'z' },
  ],
  'editor.save': [{ ctrl: true, key: 's' }],
  'editor.codeComplete': [{ ctrl: true, key: ' ' }],
};
