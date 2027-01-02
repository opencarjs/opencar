import { DoubleSide, type Material, Mesh, MeshBasicMaterial, type Object3D } from 'three';

import { isMesh } from '../three.js';
import { Spokes } from '../view/wheelModel.js';

const listOf = (material: Mesh['material']): readonly Material[] => (Array.isArray(material) ? material : [material]);

/** All materials in some objects. */
export function materialsIn(roots: readonly Object3D[]): Set<Material> {
  const found = new Set<Material>();
  for (const root of roots)
    root.traverse((object) => {
      if (isMesh(object)) for (const material of listOf(object.material)) found.add(material);
    });
  return found;
}

/**
 * Makes everything in an object see-through and takes its shadow away. What is behind shows, but not the far side and
 * the inside of the object itself: that would look like a pile of glass.
 */
export class Veil {
  /** Drawn first, without colour, so that only the nearest surface is left to be drawn. */
  private readonly nearest = new MeshBasicMaterial({
    colorWrite: false,
    transparent: true,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  private readonly meshes = new Set<Mesh>();
  private readonly materials = new Map<Material, Material>();
  /** Glass that was clear before. */
  private readonly clear = new Set<Material>();
  private readonly spokes: Spokes[] = [];
  private readonly undo: (() => void)[] = [];

  /** @param shared materials that others use as well, and that need a copy */
  constructor(
    private readonly root: Object3D,
    private readonly opacity: number,
    private readonly shared: ReadonlySet<Material>,
  ) {
    this.cover();
  }

  /** Call after each update of the view: it may bring out other materials, and sets how clear the spokes are. */
  update(): void {
    this.cover();
    for (const { materials } of this.spokes) for (const material of materials) material.opacity *= this.opacity;
  }

  private cover(): void {
    const found: Mesh[] = [];
    this.root.traverse((object) => {
      if (object instanceof Spokes && !this.spokes.includes(object)) this.spokes.push(object);
      if (isMesh(object) && object.material !== this.nearest) found.push(object);
    });
    const blurring = new Set(this.spokes.flatMap(({ materials }) => materials));
    for (const mesh of found) {
      const { material } = mesh,
        own = listOf(material).map((each) => (blurring.has(each) ? each : this.thin(each)));
      if (own.some((each, i) => each !== listOf(material)[i])) {
        mesh.material = Array.isArray(material) ? own : own[0]!;
        this.undo.push(() => void (mesh.material = material));
      }
      if (this.meshes.has(mesh)) continue;
      this.meshes.add(mesh);
      const { castShadow, receiveShadow } = mesh;
      mesh.castShadow = mesh.receiveShadow = false;
      this.undo.push(() => void Object.assign(mesh, { castShadow, receiveShadow }));
      // Bones move a mesh in a way that this one would not follow. And nothing is behind glass that is clear anyway.
      if ('isSkinnedMesh' in mesh || own.some((each) => blurring.has(each) || this.clear.has(each))) continue;
      const nearest = new Mesh(mesh.geometry, this.nearest);
      nearest.renderOrder = -1;
      mesh.add(nearest);
      this.undo.push(() => void nearest.removeFromParent());
    }
  }

  /** The see-through version of a material: the same one, or a copy if it is not ours. */
  private thin(material: Material): Material {
    const known = this.materials.get(material);
    if (known) return known;
    const { transparent, opacity } = material,
      own = this.shared.has(material) ? material.clone() : material;
    if (transparent) this.clear.add(own);
    own.transparent = true;
    own.opacity = opacity * this.opacity;
    this.materials.set(material, own).set(own, own);
    this.undo.push(() => {
      if (own === material) Object.assign(material, { transparent, opacity });
      else own.dispose();
    });
    return own;
  }

  /** Puts everything back as it was. */
  dispose(): void {
    for (const undo of [...this.undo].reverse()) undo();
    this.undo.length = 0;
    this.nearest.dispose();
  }
}
