import type { Material, Mesh } from 'three';
import { Color, Group, type Object3D, Vector3 } from 'three';

import type { CarConfig } from '../config/index.js';
import { breakagePoint, type PartView } from '../parts/part.js';
import type { CarSimulation } from '../physics/CarSimulation.js';
import { clamp } from '../physics/math.js';
import type { Wheel } from '../physics/Wheel.js';
import type { LampName } from '../state/carState.js';
import { isMesh } from '../three.js';
import { createBodyMaterials, createBodyModel } from './bodyModel.js';
import { brakeGlow } from './glow.js';
import { Beams, builtInGlass, createLampMaterials, glow, type LampGlass, type LampMeshes } from './lamps.js';
import { SoftSkin } from './SoftSkin.js';
import { canGlow, createWheelMaterials, createWheelModel, type GlowMaterial, type WheelModel } from './wheelModel.js';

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
  /**
   * Meshes that light up, by lamp. One mesh may serve several, such as a tail light that is also
   * the brake light. Needs the same kinds of material as `brakeDiscs`.
   */
  readonly lamps?: LampMeshes;
  /** Return false for meshes that must not bend. Everything bends by default. */
  readonly deformable?: (mesh: Mesh) => boolean;
}

/** Draws a {@link CarSimulation}. */
export class CarView extends Group {
  /** Bodywork. Bends with damage. */
  readonly bodywork: Object3D;
  private readonly wheelModels: readonly WheelModel[];
  private readonly glass: LampGlass[];
  private readonly parts: { readonly view: PartView; readonly holder: Group; readonly place: Vector3 | null }[] = [];
  private beams: Beams | null = null;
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
      this.glass = this.adoptLamps(model.lamps ?? {});
    } else {
      const materials = createBodyMaterials(config),
        lamps = createLampMaterials();
      this.ownedMaterials.push(...Object.values<Material>(materials), ...Object.values(lamps));
      this.glass = builtInGlass(lamps);
      const replaced = new Set(simulation.parts.flatMap(({ definition }) => definition.replaces ?? []));
      this.bodywork = createBodyModel(config, materials, lamps, replaced);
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
    for (const { definition, instance } of simulation.parts) {
      const view = instance.view?.();
      if (!view) continue;
      const holder = new Group(),
        { breakage } = definition;
      holder.add(view.object);
      this.add(holder);
      this.parts.push({ view, holder, place: breakage ? new Vector3(...breakagePoint(breakage, config)) : null });
      if (view.lamps)
        this.glass.push(
          ...this.adoptLamps(view.lamps, view.headlamp === undefined ? undefined : simulation.headlamps[view.headlamp]),
        );
    }
    this.update();
  }

  /** Gives a custom disc its own materials, because each one glows by itself and wheels often share them. */
  private adoptDisc(disc: Mesh | undefined): WheelModel['glowing'] {
    return disc ? this.ownCopies(disc).map((material) => ({ material, color: material.color.clone() })) : [];
  }

  private adoptLamps(lamps: LampMeshes, headlamp?: LampGlass['headlamp']): LampGlass[] {
    const uses = new Map<Mesh, LampName[]>();
    for (const [name, meshes] of Object.entries(lamps) as [LampName, Mesh | readonly Mesh[]][])
      for (const mesh of 'isMesh' in meshes ? [meshes] : meshes) uses.set(mesh, [...(uses.get(mesh) ?? []), name]);
    const shared = headlamp && { headlamp };
    return [...uses].flatMap(([mesh, lit]) =>
      this.ownCopies(mesh).map((material): LampGlass => Object.assign({ material, lamps: lit }, shared)),
    );
  }

  /** Swaps a mesh's materials for copies until this view is disposed, and returns those that can glow. */
  private ownCopies(mesh: Mesh): GlowMaterial[] {
    const original = mesh.material;
    const copies = (Array.isArray(original) ? original : [original]).map((material) => material.clone());
    mesh.material = Array.isArray(original) ? copies : copies[0]!;
    this.ownedMaterials.push(...copies);
    this.giveBack.push(() => {
      mesh.material = original;
    });
    return copies.filter(canGlow);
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

    for (const { view, holder, place } of this.parts) {
      if (place && softBody) softBody.displacementAt(place, holder.position);
      else holder.position.set(0, 0, 0);
      view.update?.();
    }
    const { lamps } = simulation.state.getState();
    for (const glass of this.glass) glow(glass, lamps);
    if (!config.lights.beams.enabled) {
      this.beams?.dispose();
      this.beams = null;
      return;
    }
    if (!this.beams) this.add((this.beams = new Beams()));
    this.beams.update(config, lamps, simulation.headlamps);
  }

  /** Call when the car was put into another state, before the next update. */
  jump(): void {
    for (const { spokes } of this.wheelModels) spokes?.jump();
  }

  private poseWheel(wheel: Wheel, { hub, spinner, tire, spokes, glowing }: WheelModel, config: CarConfig): void {
    hub.position.copy(wheel.restPosition).add(wheel.damage);
    hub.position.y += wheel.compression;
    const lean = -wheel.side * wheel.camber;
    hub.rotation.set(0, wheel.steerAngle, lean);
    spinner.rotation.x = wheel.rotation;
    spokes?.pose(wheel.rotation);
    if (tire) {
      tire.visible = wheel.tire.bare < 0.5;
      // The mesh runs from the car's right to its left, a tire from its inner edge to its outer one.
      const [inner, middle, outer] = wheel.tire.tread;
      tire.wearTo(wheel.side > 0 ? [inner, middle, outer] : [outer, middle, inner], wheel.tire.pressure < 0.5);
      const deform = config.visuals.tireDeformation && wheel.grounded;
      // The road pushes the contact patch sideways; the rim carries on.
      const shear = deform ? clamp(wheel.tire.forceY / (wheel.tireConfig.verticalStiffness * 0.55), -0.045, 0.045) : 0;
      tire.pose(
        deform ? Math.min(wheel.deflection, (wheel.tireConfig.radius - wheel.tireConfig.rimRadius) * 0.85) : 0,
        shear,
        lean,
        wheel.rotation,
        wheel.tire.flatSpots,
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
    this.beams?.dispose();
    for (const { view } of this.parts) view.dispose?.();
    // Your own model may be reused by the next view, so hand it back as it came.
    this.skin?.dispose();
    for (const undo of this.giveBack) undo();
    for (const { tire } of this.wheelModels) tire?.dispose();
    for (const material of this.ownedMaterials) material.dispose();
    const free = (root: Object3D): void =>
      root.traverse((object) => {
        if (isMesh(object)) object.geometry.dispose();
      });
    if (!this.model) free(this.bodywork);
    if (!this.model?.wheels) for (const w of this.wheelModels) free(w.hub);
  }
}
