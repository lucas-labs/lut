import type { Preferences } from './store';

/** A layer of preference overrides: global values are overridden by a profile's, then a space's. */
export type PreferenceLayer = Partial<Preferences>;

/** Applies the layers over `global`, last wins. `undefined` keys are skipped; objects are replaced, not merged. */
export function resolvePreferences(
  global: Preferences,
  profile?: PreferenceLayer,
  space?: PreferenceLayer,
): Preferences {
  const layers = [profile, space];
  const resolved: Preferences = { ...global };
  for (const layer of layers) {
    if (!layer) continue;
    for (const key of Object.keys(layer) as (keyof Preferences)[]) {
      const value = layer[key];
      if (value !== undefined) Object.assign(resolved, { [key]: value });
    }
  }
  return resolved;
}
