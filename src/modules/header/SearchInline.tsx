import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { EditorPaneHandle } from '@/modules/editor';
import { ShortcutKeys, useShortcutHint, useShortcutLabel } from '@/modules/shortcuts';
import type { TerminalSearchController } from '@/modules/terminal/search/TerminalSearchController';
import { SearchIcon, XIcon } from '@lut/lut-icons';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';

const TERM_DECORATIONS = {
  matchBackground: '#515c6a',
  activeMatchBackground: '#d18616',
  matchOverviewRuler: '#d18616',
  activeMatchColorOverviewRuler: '#d18616',
};

export type SearchTarget =
  | { kind: 'terminal'; addon: TerminalSearchController; focus: () => void }
  | { kind: 'editor'; handle: EditorPaneHandle; focus: () => void }
  | {
      kind: 'git-history';
      handle: { setQuery: (q: string) => void; clearQuery: () => void };
      focus: () => void;
    }
  | null;

export type SearchInlineHandle = { focus: () => void };

/** The field's width while it shows. */
const FIELD_WIDTH = 168;

type Props = {
  target: SearchTarget;
  /**
   * The bar is short of room and holds it in its "⋯" menu: nothing shows until the menu (or the shortcut) opens it,
   * then the field over the bar's end, leftwards, until it is left empty.
   */
  inMenu?: boolean;
};

export const SearchInline = forwardRef<SearchInlineHandle, Props>(function SearchInline(
  { target, inMenu: compact = false },
  ref,
) {
  const [q, setQ] = useState('');
  // In the menu the field shows only once opened; otherwise it is always there.
  const [openInCompact, setOpenInCompact] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const pendingFocusRef = useRef(false);
  const setInputRef = useCallback((el: HTMLInputElement | null) => {
    inputRef.current = el;
    if (!el || !pendingFocusRef.current) return;
    pendingFocusRef.current = false;
    el.focus();
  }, []);

  const shortcutLabel = useShortcutLabel('search.focus');
  const shortcutText = useShortcutHint('search.focus');

  // One label for every target: the shortcut hint beside it leaves no room for a longer one.
  const baseLabel = 'Search';

  const tooltipTitle = useMemo(() => {
    return shortcutText ? `${baseLabel} (${shortcutText})` : baseLabel;
  }, [shortcutText]);

  const expanded = !compact || openInCompact;

  // A field on screen takes the focus at once; one still to show takes it as it mounts.
  const focus = useCallback(() => {
    if (inputRef.current) {
      inputRef.current.focus();
      return;
    }
    pendingFocusRef.current = true;
    if (compact) setOpenInCompact(true);
  }, [compact]);

  useImperativeHandle(ref, () => ({ focus }), [focus]);

  const clearTarget = useCallback(() => {
    if (!target) return;
    if (target.kind === 'terminal') target.addon.clearDecorations();
    else target.handle.clearQuery();
  }, [target]);

  const restoreTargetFocus = useCallback(() => {
    if (!target) return;
    target.focus();
  }, [target]);

  // Target switched (terminal ↔ editor) or removed → drop highlights.
  useEffect(() => clearTarget, [clearTarget]);

  const applyIncremental = (next: string) => {
    if (!target) return;
    if (target.kind === 'terminal') {
      if (next) {
        target.addon.findNext(next, {
          incremental: true,
          decorations: TERM_DECORATIONS,
        });
      } else {
        target.addon.clearDecorations();
      }
    } else {
      target.handle.setQuery(next);
    }
  };

  const findDirection = (forward: boolean) => {
    if (!target || !q) return;
    if (target.kind === 'terminal') {
      const opts = { decorations: TERM_DECORATIONS };
      if (forward) target.addon.findNext(q, opts);
      else target.addon.findPrevious(q, opts);
    } else if (target.kind === 'editor') {
      if (forward) target.handle.findNext();
      else target.handle.findPrevious();
    }
    // git-history: the list filters live; Enter has no next/prev semantics.
  };

  return (
    <div className="relative h-[22px] shrink-0" style={{ width: compact ? 0 : FIELD_WIDTH }}>
      {expanded ? (
        <div
          className={cn(
            'absolute inset-y-0 right-0 animate-in fade-in-0 duration-150',
            // Over the bar, the tabs must not show through it.
            compact && 'z-10 rounded-md bg-background',
          )}
          style={{ width: FIELD_WIDTH }}
        >
          <SearchIcon
            size="sm"
            className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted-foreground"
          />
          {!q && shortcutText ? (
            <span className="pointer-events-none absolute top-1/2 right-1 -translate-y-1/2 rounded-sm bg-accent px-1 font-mono text-[11px] leading-4 text-muted-foreground">
              <ShortcutKeys label={shortcutLabel} />
            </span>
          ) : null}
          <Input
            variant="subtle"
            size="xs"
            ref={setInputRef}
            value={q}
            placeholder={baseLabel}
            aria-label={tooltipTitle}
            title={tooltipTitle}
            className="pr-6 pl-[26px] hover:border-ring/60"
            onChange={(e) => {
              const next = e.target.value;
              setQ(next);
              applyIncremental(next);
            }}
            onBlur={() => {
              if (compact && !q) setOpenInCompact(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                findDirection(!e.shiftKey);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                clearTarget();
                setQ('');
                if (compact) {
                  setOpenInCompact(false);
                }
                restoreTargetFocus();
              }
            }}
          />
          {q && (
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => {
                setQ('');
                clearTarget();
                inputRef.current?.focus();
              }}
              className="absolute top-1/2 right-0.5 -translate-y-1/2"
              aria-label="Clear search"
            >
              <XIcon size="xs" />
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
});
