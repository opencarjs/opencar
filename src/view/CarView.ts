import type { Mesh } from 'three';
import { Color, Group, MeshStandardMaterial, type Object3D } from 'three';

import type { CarConfig } from '../config/index.js';
import type { CarSimulation } from '../physics/CarSimulation.js';
import { clamp } from '../physics/math.js';
import type { Wheel } from '../physics/Wheel.js';
import { isMesh } from '../three.js';
import { type BodyMaterials, createBodyMaterials, createBodyModel } from './bodyModel.js';
import { brakeGlow } from './glow.js';
import { SoftSkin } from './SoftSkin.js';
import { createWheelMaterials, createWheelModel, type WheelModel } from './wheelModel.js';

/** Your own artwork in place of the built-in model. */
export interface CarModel {
  /** Bodywork in the car's frame: +Z forward, +Y up, origin on the ground midway between the axles. */
  readonly body: Object3D;
  /**
   * Front left, front right, rear left, rear right. Each is centred on its own origin and
   * spins around X. Leave out to keep the built-in wheels.
   */
  readonly wheels?: readonly [Object3D, Object3D, Object3D, Object3D];
  /** Meshes inside `wheels` that glow when hot, in the same order. Needs emissive-capable materials. */
  readonly brakeDiscs?: readonly [Mesh, Mesh, Mesh, Mesh];
  /** Return false for meshes that must not bend. Everything bends by default. */
  readonly deformable?: (mesh: Mesh) => boolean;
}

/** Draws a {@link CarSimulation}. */
export class CarView extends Group {
  /** Bodywork. Bends with damage. */
  readonly bodywork: Object3D;
  private readonly wheelModels: readonly WheelModel[];
  private readonly materials: BodyMaterials | null;
  private readonly ownedMaterials: MeshStandardMaterial[] = [];
  private skin: SoftSkin | null = null;
  private skinned: unknown = null;
  private readonly glowColor = new Color();
  private readonly discColors: readonly (Color | null)[];

  constructor(
    private readonly simulation: CarSimulation,
    private readonly model?: CarModel,
  ) {
    super();
    const { config } = simulation;
    if (model) {
      this.bodywork = model.body;
      this.materials = null;
    } else {
      this.materials = createBodyMaterials(config);
      this.ownedMaterials.push(...Object.values<MeshStandardMaterial>(this.materials));
      this.bodywork = createBodyModel(config, this.materials);
    }
    // A carrier keeps whatever transform the model's own root has.
    const carrier = new Group();
    carrier.add(this.bodywork);
    this.add(carrier);

    const wheelMaterials = createWheelMaterials(config);
    this.ownedMaterials.push(...Object.values<MeshStandardMaterial>(wheelMaterials));
    this.wheelModels = simulation.wheels.map((wheel, i) => {
      const custom = model?.wheels?.[i];
      let built: WheelModel;
      if (custom) {
        const hub = new Group(),
          spinner = new Group();
        spinner.add(custom);
        hub.add(spinner);
        const disc = model.brakeDiscs?.[i];
        if (disc) disc.material = (Array.isArray(disc.material) ? disc.material[0]! : disc.material).clone();
        built = {
          hub,
          spinner,
          tire: null,
          disc: disc?.material instanceof MeshStandardMaterial ? (disc as WheelModel['disc']) : null,
        };
      } else built = createWheelModel(wheel, wheelMaterials);
      if (built.disc) this.ownedMaterials.push(built.disc.material);
      built.hub.rotation.order = 'YZX';
      this.add(built.hub);
      return built;
    });
    this.discColors = this.wheelModels.map(({ disc }) => disc && disc.material.color.clone());
    this.update();
  }

  /** Call once per rendered frame, after the simulation has advanced. */
  update(): void {
    const { simulation } = this,
      { config, softBody } = simulation;
    if (softBody !== this.skinned) {
      // Un-bend before measuring against a new lattice.
      this.skin?.restore();
      this.skinned = softBody;
      const carrier = this.bodywork.parent!;
      this.skin = softBody && new SoftSkin(carrier, softBody, this.model?.deformable);
    }
    this.skin?.update(config);
    simulation.wheels.forEach((wheel, i) => this.poseWheel(wheel, this.wheelModels[i]!, config));

    const m = this.materials;
    if (!m) return;
    const braking = simulation.reversing ? simulation.input.throttle : simulation.input.brake;
    m.headlight.emissiveIntensity = config.visuals.headlights ? 1.1 : 0;
    m.taillight.emissiveIntensity = (config.visuals.headlights ? 0.5 : 0) + (braking > 0.02 ? 1.8 : 0);
    m.reverseLight.emissiveIntensity = simulation.drivetrain.gear < 0 ? 2 : 0;
  }

  private poseWheel(wheel: Wheel, { hub, spinner, tire, disc }: WheelModel, config: CarConfig): void {
    hub.position.copy(wheel.restPosition).add(wheel.damage);
    hub.position.y += wheel.compression;
    const lean = -wheel.side * wheel.camber;
    hub.rotation.set(0, wheel.steerAngle, lean);
    spinner.rotation.x = wheel.rotation;
    if (tire) {
      const deform = config.visuals.tireDeformation && wheel.grounded;
      // The road pushes the contact patch sideways; the rim carries on.
      const shear = deform ? clamp(wheel.tire.forceY / (wheel.tireConfig.verticalStiffness * 0.55), -0.045, 0.045) : 0;
      tire.pose(
        deform ? Math.min(wheel.deflection, (wheel.tireConfig.radius - wheel.tireConfig.rimRadius) * 0.85) : 0,
        shear,
        lean,
        wheel.rotation,
      );
    }
    const { index } = wheel;
    if (disc) {
      const intensity = brakeGlow(wheel.brakeTemperature, config.brakes.glow, this.glowColor);
      // Reflected daylight would wash the glow out to a pale pink.
      const shade = intensity > 0 ? 1 - 0.85 * Math.min(1, intensity / config.brakes.glow.intensity) ** 0.5 : 1;
      disc.material.color.copy(this.discColors[index]!).multiplyScalar(shade);
      disc.material.emissive.copy(this.glowColor);
      disc.material.emissiveIntensity = intensity;
    }
  }

  override dispose(): void {
    // Your own model may be reused by the next view, so hand it back unbent.
    if (this.model) this.skin?.restore();
    this.skin?.dispose();
    for (const material of this.ownedMaterials) material.dispose();
    const free = (root: Object3D): void =>
      root.traverse((object) => {
        if (isMesh(object)) object.geometry.dispose();
      });
    if (!this.model) free(this.bodywork);
    if (!this.model?.wheels) for (const w of this.wheelModels) free(w.hub);
  }
}
