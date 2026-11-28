import { ColorPicker, ColorSwatch } from '@/components/ui/color-picker';
import { RadioGroup, RadioGroupSwatchItem } from '@/components/ui/radio-group';
import { THEME_COLORS, useColorChoice } from '@/modules/theme';
import type { ReactNode } from 'react';
import { SettingRow } from './SettingRow';

type Props = {
  description?: ReactNode;
  /** The colour: a theme colour's name or a `#rrggbb` hex; null for none. */
  color: string | null;
  /** Picking a swatch or applying a custom colour; null removes it. */
  onChoose: (color: string | null) => void;
};

/**
 * The colour row of a tab's or a Space's menu (`ColorMenu`), as a setting: "No color", the theme's colours and a
 * custom one, whose picker opens under the row; Apply keeps its hex.
 */
export function ColorSetting({ description, color, onChoose }: Props) {
  const { value, custom, picking, setPicking, startHex } = useColorChoice(color);
  return (
    <SettingRow
      title="Color"
      description={description}
      details={
        picking ? (
          <ColorPicker
            initial={startHex()}
            onApply={(hex) => {
              onChoose(hex);
              setPicking(false);
            }}
          />
        ) : undefined
      }
    >
      {(a11y) => (
        <RadioGroup
          {...a11y}
          orientation="horizontal"
          className="flex w-auto gap-1"
          value={value}
          onValueChange={(v) => {
            if (v === 'custom') return;
            setPicking(false);
            onChoose(v === 'none' ? null : v);
          }}
        >
          <RadioGroupSwatchItem value="none" aria-label="No color" title="No color">
            <ColorSwatch kind="none" />
          </RadioGroupSwatchItem>
          {THEME_COLORS.map((theme) => (
            <RadioGroupSwatchItem key={theme.name} value={theme.name} aria-label={theme.label} title={theme.label}>
              <ColorSwatch kind="color" color={theme.css} />
            </RadioGroupSwatchItem>
          ))}
          <RadioGroupSwatchItem
            value="custom"
            aria-label="Custom color"
            aria-expanded={picking}
            title="Custom color"
            onClick={() => setPicking((open) => !open)}
          >
            <ColorSwatch kind="custom" color={custom} />
          </RadioGroupSwatchItem>
        </RadioGroup>
      )}
    </SettingRow>
  );
}
