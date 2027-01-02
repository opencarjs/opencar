import type { BufferGeometry, Material, Texture } from 'three';
import { Box3, Color, Group, Matrix4, Mesh, type Object3D, Vector3 } from 'three';

import type { CarConfig } from '../config/index.js';
import { breakagePoint, type PartView } from '../parts/part.js';
import { isWindow } from '../physics/bodyParts.js';
import type { CarSimulation } from '../physics/CarSimulation.js';
import { clamp } from '../physics/math.js';
import type { Wheel } from '../physics/Wheel.js';
import type { BodyPart, CarState, LampName } from '../state/carState.js';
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
   * Brake calipers inside `wheels`, in the same order. They steer and bounce with the wheel, but do not spin.
   */
  readonly calipers?: readonly [Object3D, Object3D, Object3D, Object3D];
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
  /** Bumpers, mirrors and windows, which disappear when they come off. May be nested in `body`. */
  readonly bodyParts?: Readonly<Partial<Record<BodyPart, Object3D | readonly Object3D[]>>>;
  /** Return false for meshes that must not bend. Everything bends by default. */
  readonly deformable?: (mesh: Mesh) => boolean;
}

/** What meshes of your own models looked like before any car changed them. */
const originals = new WeakMap<Mesh, Mesh['material']>();

/** Makes the faces of a mirrored copy look outwards again. */
function turnInsideOut(geometry: BufferGeometry): void {
  const index = geometry.getIndex(),
    count = index?.count ?? geometry.getAttribute('position').count;
  const order = Array.from({ length: count }, (_, i) => index?.getX(i) ?? i);
  for (let i = 0; i + 2 < count; i += 3) [order[i + 1], order[i + 2]] = [order[i + 2]!, order[i + 1]!];
  geometry.setIndex(order);
}

/** Draws a {@link CarSimulation}. */
export class CarView extends Group {
  /** Bodywork. Bends with damage. */
  readonly bodywork: Object3D;
  private readonly wheelModels: readonly WheelModel[];
  private readonly glass: LampGlass[];
  private readonly parts: { readonly view: PartView; readonly holder: Group; readonly place: Vector3 | null }[] = [];
  private readonly pieces: ReadonlyMap<
    BodyPart,
    { readonly outside: readonly Object3D[]; readonly inside: readonly Object3D[] }
  >;
  private readonly glassLooks: { readonly intact: Material; readonly cracked: Material } | null = null;
  private shownBody: CarState['body'] | null = null;
  private beams: Beams | null = null;
  private readonly ownedMaterials: Material[] = [];
  /** Cracks and number plates. Textures of your own model are yours. */
  private readonly ownTextures: (Texture | null)[] = [];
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
      this.pieces = this.adoptPieces(model.bodyParts ?? {});
    } else {
      const materials = createBodyMaterials(config),
        lamps = createLampMaterials();
      this.ownedMaterials.push(...Object.values<Material>(materials), ...Object.values(lamps));
      this.glass = builtInGlass(lamps);
      const replaced = new Set(simulation.parts.flatMap(({ definition }) => definition.replaces ?? []));
      const { group, pieces } = createBodyModel(config, materials, lamps, replaced);
      this.bodywork = group;
      this.pieces = pieces;
      this.glassLooks = { intact: materials.glass, cracked: materials.cracked };
      this.ownTextures.push(materials.cracked.map, materials.plate.map);
    }
    // A carrier keeps whatever transform the model's own root has.
    const carrier = new Group(),
      { parent } = this.bodywork;
    carrier.add(this.bodywork);
    if (model)
      this.giveBack.push(() => {
        if (this.bodywork.parent !== carrier) return;
        if (parent) parent.add(this.bodywork);
        else carrier.remove(this.bodywork);
      });
    this.add(carrier);

    const wheelMaterials = createWheelMaterials(config);
    this.ownedMaterials.push(...Object.values<Material>(wheelMaterials));
    this.wheelModels = simulation.wheels.map((wheel, i) => {
      const custom = model?.wheels?.[i];
      let built: WheelModel;
      if (custom) {
        const hub = new Group(),
          spinner = new Group();
        const caliper = model.calipers?.[i];
        if (caliper) this.fix(caliper, custom, hub);
        this.mount(custom, spinner);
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

  /**
   * Puts a wheel of your own on the hub: where it is in the model does not matter, but how it is turned and scaled
   * there does. That includes the objects above it.
   */
  private mount(wheel: Object3D, spinner: Group): void {
    const { parent, position } = wheel,
      place = position.clone(),
      above = new Group();
    if (parent) {
      // Up to the root of the model, whose own transform the bodywork keeps as well.
      const chain = new Matrix4();
      for (let node: Object3D | null = parent; node; node = node.parent) {
        node.updateMatrix();
        chain.premultiply(node.matrix);
        if (node === this.bodywork) break;
      }
      chain.decompose(new Vector3(), above.quaternion, above.scale);
    }
    above.add(wheel);
    wheel.position.set(0, 0, 0);
    spinner.add(above);
    this.giveBack.push(() => {
      // Unless another car has taken it.
      if (wheel.parent !== above) return;
      wheel.position.copy(place);
      if (parent) parent.add(wheel);
      else above.remove(wheel);
    });
  }

  /** Takes a caliper out of its wheel and puts it on the hub, where it keeps its place next to the wheel. */
  private fix(caliper: Object3D, wheel: Object3D, hub: Group): void {
    const { parent } = caliper;
    this.bodywork.updateWorldMatrix(true, true);
    wheel.updateWorldMatrix(true, true);
    const holder = new Group(),
      middle = new Matrix4().setPosition(
        new Vector3().setFromMatrixPosition(wheel.matrixWorld).applyMatrix4(this.bodywork.matrixWorld.clone().invert()),
      );
    // From the caliper's parent to the middle of the wheel, turned like the body.
    const chain = this.bodywork.matrixWorld.clone().multiply(middle).invert();
    if (parent) chain.multiply(parent.matrixWorld);
    chain.premultiply(this.bodywork.matrix.clone().setPosition(0, 0, 0));
    chain.decompose(holder.position, holder.quaternion, holder.scale);
    holder.add(caliper);
    hub.add(holder);
    this.giveBack.push(() => {
      if (caliper.parent !== holder) return;
      if (parent) parent.add(caliper);
      else holder.remove(caliper);
    });
  }

  /** Gives a custom disc its own materials, because each one glows by itself and wheels often share them. */
  private adoptDisc(disc: Mesh | undefined): WheelModel['glowing'] {
    return disc ? this.ownCopies(disc).map((material) => ({ material, color: material.color.clone() })) : [];
  }

  private adoptPieces(parts: NonNullable<CarModel['bodyParts']>): CarView['pieces'] {
    return new Map(
      (Object.entries(parts) as [BodyPart, Object3D | readonly Object3D[]][]).map(([part, objects]) => {
        const outside = 'isObject3D' in objects ? [objects] : objects;
        for (const object of outside) {
          const { visible } = object;
          this.giveBack.push(() => void (object.visible = visible));
        }
        return [part, { outside, inside: [] }];
      }),
    );
  }

  /** Shows what is left of bumpers, mirrors and windows. */
  private showBody(body: CarState['body']): void {
    if (body === this.shownBody) return;
    this.shownBody = body;
    for (const [part, { outside, inside }] of this.pieces) {
      const condition = body[part];
      for (const object of inside) object.visible = condition === 'gone';
      for (const object of outside) {
        object.visible = condition !== 'gone';
        if (this.glassLooks && isWindow(part) && isMesh(object))
          object.material = condition === 'cracked' ? this.glassLooks.cracked : this.glassLooks.intact;
      }
    }
  }

  /**
   * A copy of a bumper, mirror or window as it is bent right now, placed in the world, for throwing it around.
   * Its geometries and materials are its own: dispose them when it is no longer needed.
   */
  copyPiece(part: BodyPart): Group | null {
    const piece = this.pieces.get(part);
    if (!piece) return null;
    this.updateWorldMatrix(true, true);
    const meshes: Mesh[] = [];
    for (const root of piece.outside)
      root.traverse((object) => {
        if (isMesh(object)) meshes.push(object);
      });
    if (meshes.length === 0) return null;
    const box = new Box3(),
      centre = new Vector3(),
      group = new Group();
    for (const mesh of meshes) box.expandByObject(mesh, true);
    box.getCenter(centre);
    group.position.copy(centre);
    for (const mesh of meshes) {
      const { material } = mesh,
        geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld).translate(-centre.x, -centre.y, -centre.z);
      if (mesh.matrixWorld.determinant() < 0) turnInsideOut(geometry);
      const copy = new Mesh(
        geometry,
        Array.isArray(material) ? material.map((each) => each.clone()) : material.clone(),
      );
      // Our pictures go when the car does, so a piece takes its own along.
      for (const own of Array.isArray(copy.material) ? copy.material : [copy.material]) {
        const { map } = own as Material & { map?: Texture | null };
        if (!map || !this.ownTextures.includes(map)) continue;
        const picture = map.clone();
        (own as Material & { map: Texture }).map = picture;
        own.addEventListener('dispose', () => picture.dispose());
      }
      copy.castShadow = copy.receiveShadow = true;
      group.add(copy);
    }
    return group;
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
    // Another car that is still there may have put copies of its own on.
    const original = originals.get(mesh) ?? mesh.material;
    originals.set(mesh, original);
    const copies = (Array.isArray(original) ? original : [original]).map((material) => material.clone());
    const worn = (mesh.material = Array.isArray(original) ? copies : copies[0]!);
    this.ownedMaterials.push(...copies);
    this.giveBack.push(() => {
      if (mesh.material !== worn) return;
      mesh.material = original;
      originals.delete(mesh);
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
    const { lamps, body } = simulation.state.getState();
    this.showBody(body);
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
      const { coat } = wheel.tire;
      tire.cover(coat.amount, config.surfaces[coat.of]?.color);
      const deform = config.visuals.tireDeformation && wheel.grounded;
      // The road pushes the contact patch sideways; the rim carries on. Only a little, or the whole body seems to
      // slide about on its wheels.
      const shear = deform ? clamp(wheel.tire.forceY / (wheel.tireConfig.verticalStiffness * 1.3), -0.02, 0.02) : 0;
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
    for (const texture of this.ownTextures) texture?.dispose();
    const free = (root: Object3D): void =>
      root.traverse((object) => {
        if (isMesh(object)) object.geometry.dispose();
      });
    if (!this.model) free(this.bodywork);
    if (!this.model?.wheels) for (const w of this.wheelModels) free(w.hub);
  }
}
