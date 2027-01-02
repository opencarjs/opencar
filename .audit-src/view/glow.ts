import type { Color } from 'three';

import type { CarConfig } from '../config/index.js';
import { clamp01 } from '../physics/math.js';

/** Second radiation constant, in nm*K. */
const C2 = 1.4388e7;
/** Planck's law for one wavelength, relative to 610 nm red. */
const relativeToRed = (nanometres: number, kelvin: number): number =>
  (610 / nanometres) ** 5 * Math.exp((-C2 / kelvin) * (1 / nanometres - 1 / 610));

/** Sets `color` to the light of a hot disc and returns its emissive intensity, 0 when cold. */
export function brakeGlow(temperature: number, glow: CarConfig['brakes']['glow'], color: Color): number {
  const heat = clamp01((temperature - glow.startTemperature) / (glow.fullTemperature - glow.startTemperature));
  if (!glow.enabled || heat === 0) return 0;
  if (glow.mode === 'fixed') color.set(glow.color);
  else {
    const kelvin = temperature + 273.15;
    color.setRGB(1, Math.min(1, relativeToRed(550, kelvin)), Math.min(1, relativeToRed(465, kelvin)));
  }
  return glow.intensity * heat * heat;
}
