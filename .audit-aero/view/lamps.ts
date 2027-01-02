import { Color, type ColorRepresentation, DoubleSide, Group, type Mesh, MeshStandardMaterial, SpotLight } from 'three';

import type { CarConfig } from '../config/index.js';
import type { CarSimulation } from '../physics/CarSimulation.js';
import { DEG } from '../physics/math.js';
import { type LampName, lampNames, type Lamps } from '../state/carState.js';
import type { GlowMaterial } from './wheelModel.js';

/** Colour of the glass, and colour and strength of the light behind it. */
const LOOKS: Readonly<
  Record<
    LampName,
    { readonly glass: ColorRepresentation; readonly light: ColorRepresentation; readonly strength: number }
  >
> = {
  drl: { glass: '#c3ccd4', light: '#e6efff', strength: 2.2 },
  lowBeam: { glass: '#aab4be', light: '#fff3dc', strength: 2.4 },
  highBeam: { glass: '#98a2ad', light: '#eaf1ff', strength: 3.2 },
  frontFog: { glass: '#aab4be', light: '#ffeec2', strength: 2.2 },
  tail: { glass: '#5a0808', light: '#ff0000', strength: 0.3 },
  brake: { glass: '#5a0808', light: '#ff0000', strength: 1.1 },
  reverse: { glass: '#c9c9c9', light: '#ffffff', strength: 2 },
  rearFog: { glass: '#4a0606', light: '#ff0000', strength: 1.3 },
  rainLight: { glass: '#4a0606', light: '#ff0000', strength: 1.5 },
  left: { glass: '#7a4212', light: '#ff4a00', strength: 1.5 },
  right: { glass: '#7a4212', light: '#ff4a00', strength: 1.5 },
};

/** Meshes that light up, by lamp. One mesh may serve several. */
export type LampMeshes = Readonly<Partial<Record<LampName, Mesh | readonly Mesh[]>>>;

/** Something that lights up with one lamp or several, like a tail light that brightens for the brakes. */
export interface LampGlass {
  readonly material: GlowMaterial;
  readonly lamps: readonly LampName[];
  /** A headlamp that can be covered or broken. */
  readonly headlamp?: { readonly level: number };
}

/** The third brake light does not glow with the tail light, so it has its own. */
export type LampMaterials = Readonly<Record<LampName | 'thirdBrake', MeshStandardMaterial>>;
export function createLampMaterials(): LampMaterials {
  const create = (name: LampName): MeshStandardMaterial =>
    new MeshStandardMaterial({ color: LOOKS[name].glass, roughness: 0.2, metalness: 0.1, side: DoubleSide });
  const all = Object.fromEntries(lampNames.map((name) => [name, create(name)])) as Record<
    LampName,
    MeshStandardMaterial
  >;
  return { ...all, thirdBrake: create('brake') };
}

/** Lamps of the built-in car that share their glass with another. */
const SHARED: Readonly<Partial<Record<LampName, readonly LampName[]>>> = {
  brake: ['tail', 'brake'],
  rearFog: ['rearFog', 'rainLight'],
};
/** The built-in car's glass. */
export const builtInGlass = (materials: LampMaterials): LampGlass[] => [
  ...lampNames.map((name) => ({ material: materials[name], lamps: SHARED[name] ?? [name] })),
  { material: materials.thirdBrake, lamps: ['brake'] },
];

const light = new Color();
export function glow({ material, lamps, headlamp }: LampGlass, lit: Lamps): void {
  material.emissive.setRGB(0, 0, 0);
  material.emissiveIntensity = headlamp?.level ?? 1;
  for (const name of lamps)
    if (lit[name]) material.emissive.add(light.set(LOOKS[name].light).multiplyScalar(LOOKS[name].strength));
}

/** How fast light fades with distance. */
const DECAY = 0.8,
  /** Keeps beams as bright as their settings say 25 m ahead, where a decay of 1.5 was used to choose those. */
  EVEN = 25 ** (DECAY - 1.5);

/** Light on the road. */
export class Beams extends Group {
  private readonly low: readonly [SpotLight, SpotLight] = [new SpotLight(), new SpotLight()];
  private readonly fog = new SpotLight();

  constructor() {
    super();
    for (const spot of [...this.low, this.fog]) {
      // Light falls with the square of distance, but a real lens sends most of it far away. This evens out the same way.
      spot.decay = DECAY;
      this.add(spot, spot.target);
    }
    this.fog.color.set(LOOKS.frontFog.light);
  }

  update({ chassis: c, lights: { beams } }: CarConfig, lit: Lamps, headlamps: CarSimulation['headlamps']): void {
    const nose = c.length / 2 - 0.1,
      tall = c.height - c.groundClearance;
    const aim = (spot: SpotLight, x: number, y: number, b: typeof beams.low, level: number): void => {
      spot.position.set(x, y, nose);
      spot.target.position.set(x, y - Math.tan(b.tilt * DEG) * 10, nose + 10);
      // Dark lights stay in the scene. Taking them out would make three.js recompile every material.
      spot.intensity = b.intensity * level * EVEN;
      spot.distance = b.range;
      spot.angle = b.angle * DEG;
      spot.penumbra = 0.75;
    };
    const height = (share: number): number => c.groundClearance + tall * share,
      high = lit.highBeam;
    this.low.forEach((spot, i) => {
      const lamp = headlamps[i as 0 | 1];
      spot.color.set(high ? LOOKS.highBeam.light : LOOKS.lowBeam.light);
      const x = (i === 0 ? 1 : -1) * c.width * 0.29;
      aim(spot, x, lamp.height ?? height(0.32), high ? beams.high : beams.low, high || lit.lowBeam ? lamp.level : 0);
    });
    aim(this.fog, 0, height(0.19), beams.fog, lit.frontFog ? 1 : 0);
  }

  override dispose(): void {
    for (const spot of [...this.low, this.fog]) spot.dispose();
    this.removeFromParent();
  }
}
