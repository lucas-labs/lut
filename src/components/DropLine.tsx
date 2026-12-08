import type { DropEdge } from '@/lib/usePointerDrag';
import { cn } from '@/lib/utils';

/** Draws where a dragged item lands: a line on the top or bottom edge of a `relative` drop target. */
export function DropLine({ edge }: { edge: DropEdge }) {
  return (
    <span
      aria-hidden
      className={cn(
        'pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary',
        edge === 'top' ? 'top-0 -translate-y-1/2' : 'bottom-0 translate-y-1/2',
      )}
    />
  );
}
