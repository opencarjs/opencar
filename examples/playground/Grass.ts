import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshLambertMaterial,
  Sphere,
  Vector3,
  Vector4,
} from 'three';

import { RayHit, type VehicleWorld } from '../../src/index.js';

const TILE = 10,
  REACH = 46,
  /** Tufts per tile. */
  TUFTS = 2600,
  /** Rays per frame while new grass is planted. */
  PLANTING = 1400,
  DOWN = new Vector3(0, -1, 0);

interface Tile {
  key: string;
  x: number;
  z: number;
  readonly mesh: Mesh<InstancedBufferGeometry, MeshLambertMaterial>;
  /** Tufts that were tried so far, and those that found grass to stand on. */
  tried: number;
  planted: number;
  random: number;
}

/** Real grass around the car. It grows wherever the world says that the ground is grass. */
export class Grass extends Group {
  private readonly tiles = new Map<string, Tile>();
  private readonly spare: Tile[] = [];
  private readonly hit = new RayHit();
  private readonly from = new Vector3();
  private readonly uniforms = {
    eye: { value: new Vector3() },
    /** Where cars stand: x, z, and their direction. */
    cars: { value: Array.from({ length: 4 }, () => new Vector4(1e6, 0, 0, 1)) },
    clock: { value: 0 },
  };
  private readonly blades = tuft();
  private readonly material = new MeshLambertMaterial({ side: DoubleSide });

  constructor(private readonly world: VehicleWorld) {
    super();
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec4 spot;
          attribute vec4 look;
          uniform vec3 eye;
          uniform vec4 cars[4];
          uniform float clock;
          varying vec3 green;`,
        )
        // Lit like the ground it stands on, or every blade would glitter.
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
        .replace(
          '#include <begin_vertex>',
          `float tall = look.x * (1.0 - smoothstep(${(REACH * 0.55).toFixed(1)}, ${REACH.toFixed(1)}, distance(spot.xz, eye.xz)));
          float pressed = 0.0;
          for (int i = 0; i < 4; i++) {
            vec2 d = spot.xz - cars[i].xy;
            vec2 own = vec2(d.x * cars[i].w - d.y * cars[i].z, d.x * cars[i].z + d.y * cars[i].w);
            pressed = max(pressed, (1.0 - smoothstep(0.85, 1.15, abs(own.x))) * (1.0 - smoothstep(2.1, 2.5, abs(own.y))));
          }
          tall *= 1.0 - 0.8 * pressed;
          float c = cos(spot.w), s = sin(spot.w), up = position.y;
          vec3 transformed = vec3(position.x * c + position.z * s, 0.0, position.z * c - position.x * s) * (0.5 + 0.5 * tall / max(look.x, 1e-3));
          transformed.y = up * tall;
          // Gusts that travel over the meadow.
          float gust = sin(clock * 1.7 + spot.x * 0.21 + spot.z * 0.13) * 0.5 + 0.5;
          transformed.xz += vec2(0.8, 0.45) * up * up * tall * (0.12 + 0.35 * gust + 0.07 * sin(clock * 7.0 + look.z * 40.0));
          transformed += spot.xyz;
          green = mix(vec3(0.115, 0.165, 0.035), mix(vec3(0.20, 0.27, 0.055), vec3(0.34, 0.33, 0.12), look.y), up);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 green;')
        .replace('#include <color_fragment>', 'diffuseColor.rgb = green;')
        // Both faces of a blade take the same light.
        .replace(
          '#include <normal_fragment_begin>',
          'vec3 normal = normalize(viewMatrix[1].xyz);\nvec3 nonPerturbedNormal = normal;',
        );
    };
  }

  /** Pulls it all out, for after the ground has changed. */
  mow(): void {
    for (const tile of this.tiles.values()) this.free(tile);
    this.tiles.clear();
  }

  private free(tile: Tile): void {
    tile.mesh.visible = false;
    this.spare.push(tile);
  }

  /** `cars` press it down. */
  update(
    eye: Vector3,
    cars: readonly { readonly position: Vector3; readonly matrixWorld: { readonly elements: readonly number[] } }[],
    dt: number,
  ): void {
    if (!this.visible) return;
    const { uniforms } = this;
    uniforms.eye.value.copy(eye);
    uniforms.clock.value += dt;
    uniforms.cars.value.forEach((v, i) => {
      const car = cars[i];
      if (car) v.set(car.position.x, car.position.z, car.matrixWorld.elements[8]!, car.matrixWorld.elements[10]!);
      else v.set(1e6, 0, 0, 1);
    });

    for (const [key, tile] of this.tiles) {
      const away = Math.hypot(tile.x + TILE / 2 - eye.x, tile.z + TILE / 2 - eye.z);
      if (away > REACH + TILE * 1.5) {
        this.free(tile);
        this.tiles.delete(key);
      } else
        tile.mesh.geometry.instanceCount = Math.round(
          Math.min(tile.planted, (tile.planted / Math.max(1, tile.tried)) * TUFTS * share(away)),
        );
    }
    const near: { x: number; z: number; away: number; key: string }[] = [],
      wide = Math.ceil(REACH / TILE);
    for (let i = -wide; i <= wide; i++)
      for (let j = -wide; j <= wide; j++) {
        const x = (Math.floor(eye.x / TILE) + i) * TILE,
          z = (Math.floor(eye.z / TILE) + j) * TILE,
          away = Math.hypot(x + TILE / 2 - eye.x, z + TILE / 2 - eye.z),
          key = `${x},${z}`;
        if (away < REACH + 4 && (this.tiles.get(key)?.tried ?? 0) < TUFTS * share(away)) near.push({ x, z, away, key });
      }
    // Everywhere a little before anywhere a lot.
    const bare = (key: string): number => +this.tiles.has(key);
    near.sort((a, b) => bare(a.key) - bare(b.key) || a.away - b.away);
    let rays = PLANTING;
    for (const { x, z, away, key } of near) {
      if (rays <= 0) break;
      let tile = this.tiles.get(key);
      if (!tile) this.tiles.set(key, (tile = this.lay(x, z, key)));
      rays = this.plant(tile, eye.y, rays, TUFTS * share(away));
    }
  }

  private lay(x: number, z: number, key: string): Tile {
    const tile = this.spare.pop() ?? this.make();
    Object.assign(tile, {
      x,
      z,
      key,
      tried: 0,
      planted: 0,
      random: (Math.abs(x * 7919 + z * 104_729) % 2147483646) + 1,
    });
    tile.mesh.geometry.instanceCount = 0;
    tile.mesh.visible = true;
    return tile;
  }

  private make(): Tile {
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(this.blades.index);
    geometry.setAttribute('position', this.blades.getAttribute('position'));
    for (const name of ['spot', 'look'])
      geometry.setAttribute(
        name,
        new InstancedBufferAttribute(new Float32Array(TUFTS * 4), 4).setUsage(DynamicDrawUsage),
      );
    geometry.boundingSphere = new Sphere();
    const mesh = new Mesh(geometry, this.material);
    mesh.receiveShadow = true;
    this.add(mesh);
    return { key: '', x: 0, z: 0, mesh, tried: 0, planted: 0, random: 1 };
  }

  /** Returns how many rays are left. */
  private plant(tile: Tile, height: number, rays: number, until: number): number {
    const { mesh } = tile,
      spot = mesh.geometry.getAttribute('spot') as InstancedBufferAttribute,
      look = mesh.geometry.getAttribute('look') as InstancedBufferAttribute,
      random = (): number => (tile.random = (tile.random * 16807) % 2147483647) / 2147483647,
      first = tile.planted;
    let low = Infinity,
      high = -Infinity;
    while (tile.tried < until && rays-- > 0) {
      tile.tried++;
      const x = tile.x + random() * TILE,
        z = tile.z + random() * TILE,
        turn = random() * 6.283,
        size = random(),
        dry = random(),
        phase = random();
      if (!this.world.raycast(this.from.set(x, height + 40, z), DOWN, 90, this.hit.reset())) continue;
      if (this.hit.surface !== 'grass') continue;
      const y = height + 40 - this.hit.distance;
      low = Math.min(low, y);
      high = Math.max(high, y);
      // Long and short in patches, as if mown a while ago.
      const patch = 0.5 + 0.5 * Math.sin(x * 0.33 + Math.sin(z * 0.27) * 2);
      spot.setXYZW(tile.planted, x, y - 0.01, z, turn);
      look.setXYZW(tile.planted, 0.07 + 0.1 * size * size + 0.07 * patch, dry * dry * (0.35 + 0.5 * patch), phase, 0);
      tile.planted++;
    }
    if (tile.planted > first) {
      const { boundingSphere } = mesh.geometry;
      boundingSphere!.center.set(tile.x + TILE / 2, (low + high) / 2, tile.z + TILE / 2);
      boundingSphere!.radius = TILE + (high - low) / 2 + 4;
      for (const attribute of [spot, look]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(first * 4, (tile.planted - first) * 4);
        attribute.needsUpdate = true;
      }
    }
    return rays;
  }
}

/** How much of the grass is worth drawing at a distance. */
const share = (away: number): number => (away < 16 ? 1 : away < 28 ? 0.55 : 0.3);

/** A few blades that lean apart. Their height is 1. */
function tuft(): BufferGeometry {
  const position: number[] = [],
    index: number[] = [];
  for (let i = 0; i < 5; i++) {
    const a = i * 2.4,
      c = Math.cos(a),
      s = Math.sin(a),
      out = 0.02 + 0.018 * i,
      wide = 0.011,
      lean = 0.05 + 0.012 * i,
      tall = 1 - 0.11 * i,
      at = position.length / 3;
    const put = (side: number, up: number, along: number): void =>
      void position.push(c * (out + along) - s * side, up, s * (out + along) + c * side);
    put(-wide, 0, 0);
    put(wide, 0, 0);
    put(-wide * 0.75, tall * 0.5, lean * 0.3);
    put(wide * 0.75, tall * 0.5, lean * 0.3);
    put(0, tall, lean);
    index.push(at, at + 1, at + 2, at + 2, at + 1, at + 3, at + 2, at + 3, at + 4);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setIndex(index);
  return geometry;
}
