import type { Material, Mesh } from 'three';
import { Color, Group, type Object3D } from 'three';

import type { CarConfig } from '../config/index.js';
import type { CarSimulation } from '../physics/CarSimulation.js';
import { clamp } from '../physics/math.js';
import type { Wheel } from '../physics/Wheel.js';
import { isMesh } from '../three.js';
import { type BodyMaterials, createBodyMaterials, createBodyModel } from './bodyModel.js';
import { brakeGlow } from './glow.js';
import { SoftSkin } from './SoftSkin.js';
import { canGlow, createWheelMaterials, createWheelModel, type WheelModel } from './wheelModel.js';

/** Your own artwork in place of the built-in model. */
export interface CarModel {
  /** Bodywork in the car's frame: +Z forward, +Y up, origin on the ground midway between the axles. */
  readonly body: Object3D;
  /**
   * Front left, front right, rear left, rear right. Each is centred on its own origin and
   * spins around X. Leave out to keep the built-in wheels.
   */
  readonly wheels?: readonly [Object3D, Object3D, Object3D, Object3D];
  /**
   * Meshes inside `wheels` that glow when hot, in the same order. Any material with an
   * `emissive` colour works: Standard, Physical, Lambert, Phong or Toon.
   */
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
  private readonly ownedMaterials: Material[] = [];
  /** Undoes what was done to your own model. */
  private readonly giveBack: (() => void)[] = [];
  private skin: SoftSkin | null = null;
  private skinned: unknown = null;
  private readonly glowColor = new Color();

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
      this.ownedMaterials.push(...Object.values<Material>(this.materials));
      this.bodywork = createBodyModel(config, this.materials);
    }
    // A carrier keeps whatever transform the model's own root has.
    const carrier = new Group();
    carrier.add(this.bodywork);
    this.add(carrier);

    const wheelMaterials = createWheelMaterials(config);
    this.ownedMaterials.push(...Object.values<Material>(wheelMaterials));
    this.wheelModels = simulation.wheels.map((wheel, i) => {
      const custom = model?.wheels?.[i];
      let built: WheelModel;
      if (custom) {
        const hub = new Group(),
          spinner = new Group();
        spinner.add(custom);
        hub.add(spinner);
        built = { hub, spinner, tire: null, spokes: null, glowing: this.adoptDisc(model.brakeDiscs?.[i]) };
      } else {
        built = createWheelModel(wheel, wheelMaterials);
        this.ownedMaterials.push(...built.glowing.map((g) => g.material), ...(built.spokes?.materials ?? []));
      }
      built.hub.rotation.order = 'YZX';
      this.add(built.hub);
      return built;
    });
    this.update();
  }

  /** Gives a custom disc its own materials, because each one glows by itself and wheels often share them. */
  private adoptDisc(disc: Mesh | undefined): WheelModel['glowing'] {
    if (!disc) return [];
    const original = disc.material;
    const copies = (Array.isArray(original) ? original : [original]).map((material) => material.clone());
    disc.material = Array.isArray(original) ? copies : copies[0]!;
    this.ownedMaterials.push(...copies);
    this.giveBack.push(() => {
      disc.material = original;
    });
    return copies.filter(canGlow).map((material) => ({ material, color: material.color.clone() }));
  }

  /** Call once per rendered frame, after the simulation has advanced. */
  update(): void {
    const { simulation } = this,
      { config, softBody } = simulation;
    if (softBody !== this.skinned) {
      // The old skin puts the undamaged shape back, which the new one then measures.
      this.skin?.dispose();
      this.skinned = softBody;
      const carrier = this.bodywork.parent!;
      this.skin = softBody && new SoftSkin(carrier, softBody, config, this.model?.deformable);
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

  private poseWheel(wheel: Wheel, { hub, spinner, tire, spokes, glowing }: WheelModel, config: CarConfig): void {
    hub.position.copy(wheel.restPosition).add(wheel.damage);
    hub.position.y += wheel.compression;
    const lean = -wheel.side * wheel.camber;
    hub.rotation.set(0, wheel.steerAngle, lean);
    spinner.rotation.x = wheel.rotation;
    spokes?.pose(wheel.rotation);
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
    if (glowing.length === 0) return;
    const intensity = brakeGlow(wheel.brakeTemperature, config.brakes.glow, this.glowColor);
    // Reflected daylight would wash the glow out to a pale pink.
    const shade = intensity > 0 ? 1 - 0.85 * Math.min(1, intensity / config.brakes.glow.intensity) ** 0.5 : 1;
    for (const { material, color } of glowing) {
      material.color.copy(color).multiplyScalar(shade);
      material.emissive.copy(this.glowColor);
      material.emissiveIntensity = intensity;
    }
  }

  override dispose(): void {
    // Your own model may be reused by the next view, so hand it back as it came.
    this.skin?.dispose();
    for (const undo of this.giveBack) undo();
    for (const material of this.ownedMaterials) material.dispose();
    const free = (root: Object3D): void =>
      root.traverse((object) => {
        if (isMesh(object)) object.geometry.dispose();
      });
    if (!this.model) free(this.bodywork);
    if (!this.model?.wheels) for (const w of this.wheelModels) free(w.hub);
  }
}
