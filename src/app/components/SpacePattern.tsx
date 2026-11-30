import boxes from '@/assets/space-patterns/boxes.svg';
import prompts from '@/assets/space-patterns/prompts.svg';
import promptsAccent from '@/assets/space-patterns/prompts-accent.svg';
import truchet from '@/assets/space-patterns/truchet.svg';
import { cn } from '@/lib/utils';
import { type CSSProperties, useState } from 'react';

/** One drawn layer: an SVG used as a mask, so it takes its colour from the theme. */
type Layer = { url: string; size: string; repeat: string; color: string };

const STROKE = 'bg-foreground/[7.5%] dark:bg-foreground/5';

/**
 * The three backgrounds of an empty Space (the design's): the isotype's hook as truchet tiles, a box-drawing maze, and
 * a field of prompts swirling to the centre, a few in the accent colour.
 */
const SPACE_PATTERNS = {
  truchet: [{ url: truchet, size: '448px 448px', repeat: 'repeat', color: STROKE }],
  boxes: [{ url: boxes, size: '364px 384px', repeat: 'repeat', color: STROKE }],
  prompts: [
    { url: prompts, size: 'cover', repeat: 'no-repeat', color: STROKE },
    { url: promptsAccent, size: 'cover', repeat: 'no-repeat', color: 'bg-primary/30' },
  ],
} satisfies Record<string, Layer[]>;

type SpacePatternId = keyof typeof SPACE_PATTERNS;

const IDS = Object.keys(SPACE_PATTERNS) as SpacePatternId[];

/** Faded out towards the centre, where the empty state's text sits. */
const FADE = 'radial-gradient(ellipse 50% 60% at 50% 50%, transparent 45%, rgba(0, 0, 0, 0.85) 100%)';

function layerStyle({ url, size, repeat }: Layer): CSSProperties {
  return {
    maskImage: `url("${url}")`,
    maskSize: size,
    maskRepeat: repeat,
    maskPosition: 'center',
  };
}

/** One of the patterns, picked at random when it mounts. */
export function SpacePattern() {
  const [id] = useState(() => IDS[Math.floor(Math.random() * IDS.length)]);
  return (
    <div
      aria-hidden="true"
      data-pattern={id}
      className="pointer-events-none absolute inset-0"
      style={{ maskImage: FADE }}
    >
      {SPACE_PATTERNS[id].map((layer) => (
        <div key={layer.url} className={cn('absolute inset-0', layer.color)} style={layerStyle(layer)} />
      ))}
    </div>
  );
}
