import { Color, type MeshStandardMaterial } from 'three';

import { clamp01 } from '../physics/math.js';
import { SIDEWALL, TILES } from './treadTexture.js';

/** Relief of a clean tread, and how much of it is left once dirt fills it. */
const RELIEF = 3,
  FILLED = 0.35;
/** The colour changes to that of other ground over this turn of the wheel, in radians. */
const BLEND = 12;

const TOOLS = /* glsl */ `
uniform float coat, coatSmear;
uniform vec3 coatColor;
float coatDot(vec2 cell, float around) {
  return fract(sin(dot(vec2(mod(cell.x, around), cell.y), vec2(12.9898, 78.233))) * 43758.5453);
}
// Soft patches that close around the tire without a seam.
float coatPatches(vec2 at, float around) {
  vec2 cell = floor(at), f = fract(at);
  f *= f * (3.0 - 2.0 * f);
  return mix(
    mix(coatDot(cell, around), coatDot(cell + vec2(1.0, 0.0), around), f.x),
    mix(coatDot(cell + vec2(0.0, 1.0), around), coatDot(cell + vec2(1.0), around), f.x),
    f.y);
}
`;
const PAINT = /* glsl */ `
#ifdef USE_BUMPMAP
if (coat > 0.0) {
  vec2 at = vBumpMapUv;
  float deep = 1.0 - texture2D(bumpMap, at).x,
    edge = min(at.y, 1.0 - at.y),
    tread = smoothstep(${(SIDEWALL - 0.02).toFixed(3)}, ${(SIDEWALL + 0.02).toFixed(3)}, edge),
    patches = mix(
      0.6 * coatPatches(at * vec2(2.0, 13.0), ${(TILES * 2).toFixed(1)}) +
        0.4 * coatPatches(at * vec2(5.0, 33.0), ${(TILES * 5).toFixed(1)}),
      0.5, coatSmear);
  // It fills the grooves first. The road rubs it off the blocks, and sidewalls only get what is thrown at them.
  float room = mix(0.5 + 1.6 * edge, 0.65 + 1.5 * deep, tread),
    // Turning fast, patches and gaps blur into what they are on average.
    blur = 0.3 * coatSmear * min(1.0, 3.0 * coat),
    covered = smoothstep(0.4 - blur, 0.72 + blur, coat * room + 0.8 * (patches - 0.5) * min(1.0, 3.0 * coat));
  covered = max(covered, 0.55 * coat);
  diffuseColor.rgb = mix(diffuseColor.rgb, coatColor * (0.6 + 0.6 * patches), covered);
}
#endif
`;

/** Shows dirt and snow on a tire, by adding to its material. Costs nothing but this, however often it changes. */
export class CoatLook {
  private readonly uniforms = { coat: { value: 0 }, coatSmear: { value: 0 }, coatColor: { value: new Color() } };
  private readonly goal = new Color();
  private name = '';

  constructor(private readonly material: MeshStandardMaterial) {
    const { uniforms } = this;
    material.bumpScale = RELIEF;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', (all) => all + TOOLS)
        .replace('#include <color_fragment>', (all) => all + PAINT);
    };
  }

  /**
   * @param amount how full the tread is, 0 to 1
   * @param color of what sticks to it
   * @param turned how far the wheel has turned since the last picture, in radians
   * @param smeared whether the wheel turns too fast to see single patches
   */
  show(amount: number, color: string, turned: number, smeared: boolean): void {
    const { coat, coatSmear, coatColor } = this.uniforms;
    if (color !== this.name) this.goal.set((this.name = color));
    if (coat.value < 0.02) coatColor.value.copy(this.goal);
    else coatColor.value.lerp(this.goal, 1 - Math.exp(-turned / BLEND));
    // A thin layer already hides most of the rubber.
    coat.value = 1 - (1 - clamp01(amount)) ** 2;
    coatSmear.value = smeared ? 1 : 0;
    this.material.bumpScale = RELIEF * (1 - (1 - FILLED) * coat.value);
  }
}
