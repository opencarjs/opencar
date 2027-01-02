import {
  BufferAttribute,
  BufferGeometry,
  type Color,
  DoubleSide,
  InterleavedBufferAttribute,
  Mesh,
  ShaderMaterial,
  type Texture,
  UniformsLib,
  UniformsUtils,
  Vector3,
} from 'three';

import type { Wheel } from '../physics/Wheel.js';
import { Ring } from './Ring.js';

/** Metres above the ground, so that the two do not flicker. */
const LIFT = 0.006;
/** A piece of a mark begins once the tire has moved this far, and is as long as this at most. */
const SHORTEST = 0.1,
  LONGEST = 1.2;
/** Cosine of the bend from which a mark needs another piece. */
const STRAIGHT = Math.cos(0.05);
/** Numbers per corner: position, colour and strength, and how far along the mark it is. */
const CORNER = 8;

/** The mark that one wheel is drawing. */
export class Trail {
  drawing = false;
  /** Piece that still grows with the wheel. -1 is none. */
  piece = -1;
  /** Where that piece begins: its middle, and from there to its right edge. */
  readonly middle = new Vector3();
  readonly across = new Vector3();
  readonly way = new Vector3();
  strength = 0;
  along = 0;
  /** From the middle of the footprint to its edge, along the way, when the last piece was drawn. */
  ahead = 0;
}

/** Marks on the ground, all in one mesh. Straight stretches take few pieces, and the oldest ones fade out. */
export class SkidMarks extends Mesh<BufferGeometry, ShaderMaterial> {
  readonly ring: Ring;
  private readonly here = new Vector3();
  private readonly way = new Vector3();
  private readonly across = new Vector3();

  constructor(most: number, noise: Texture) {
    const ring = new Ring(most, 4 * CORNER, 4),
      geometry = new BufferGeometry(),
      corners = most * 4,
      place = new Float32Array(corners * 2),
      index = corners > 65_536 ? new Uint32Array(most * 6) : new Uint16Array(most * 6);
    for (let i = 0; i < most; i++) {
      for (let k = 0; k < 4; k++) place.set([i, k % 2 === 0 ? -1 : 1], (i * 4 + k) * 2);
      index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
    }
    geometry.setAttribute('position', new InterleavedBufferAttribute(ring.buffer, 3, 0));
    geometry.setAttribute('tint', new InterleavedBufferAttribute(ring.buffer, 4, 3));
    geometry.setAttribute('along', new InterleavedBufferAttribute(ring.buffer, 1, 7));
    geometry.setAttribute('place', new BufferAttribute(place, 2));
    geometry.setIndex(new BufferAttribute(index, 1));
    geometry.setDrawRange(0, 0);
    super(
      geometry,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
        fog: true,
        uniforms: {
          ...UniformsUtils.clone(UniformsLib.fog),
          noise: { value: noise },
          brightness: { value: 1 },
          next: { value: 0 },
          most: { value: most },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
      }),
    );
    this.ring = ring;
    // They lie far from where the mesh is.
    this.frustumCulled = false;
  }

  /** Nobody wants to click on them. */
  override raycast(): void {}

  /**
   * Draws on with the wheel.
   * @param strength 0 to 1. 0 lifts the pen
   * @param axle which way the axle of the wheel points. The footprint is as wide along it as `width` says, and as long
   * across it as `length`, both in metres. A mark is as wide as the footprint looks along its way
   * @param reach a wheel that moved further than this was put somewhere else
   * @param beside how far from the middle of the wheel it is, along `axle`, in metres
   */
  draw(
    trail: Trail,
    w: Wheel,
    strength: number,
    color: Color,
    axle: Vector3,
    width: number,
    length: number,
    reach: number,
    beside = 0,
  ): void {
    const { ring, here, way, across } = this;
    if (strength <= 0) {
      if (trail.drawing) this.end(trail, color);
      return;
    }
    // Along the ground, although a wheel leans.
    here
      .copy(w.contactPoint)
      .addScaledVector(w.contactNormal, LIFT - beside * axle.dot(w.contactNormal))
      .addScaledVector(axle, beside);
    const moved = way.subVectors(here, trail.middle).length();
    if (!trail.drawing || moved > reach + LONGEST) {
      trail.drawing = true;
      trail.piece = -1;
      trail.middle.copy(here);
      trail.strength = trail.along = 0;
      trail.across.set(0, 0, 0);
      return;
    }
    if (moved < SHORTEST) return;
    way.divideScalar(moved);
    across.crossVectors(way, w.contactNormal).normalize();
    const straight = Math.min(1, Math.abs(across.dot(axle))),
      askew = Math.sqrt(1 - straight * straight);
    across.multiplyScalar((straight * width + askew * length) / 2);
    trail.ahead = (straight * length + askew * width) / 2;
    if (!ring.holds(trail.piece)) {
      trail.piece = ring.take();
      trail.way.copy(way);
      // The first one begins at the rear edge of the footprint.
      if (trail.across.lengthSq() === 0) trail.middle.addScaledVector(way, -trail.ahead);
      // After a turn on the spot, left would be right.
      if (trail.across.dot(across) <= 0) trail.across.copy(across);
    }
    const along = trail.along + moved;
    this.write(trail.piece, 0, trail.middle, trail.across, trail.strength, trail.along, color);
    this.write(trail.piece, 2, here, across, strength, along, color);
    if (moved < LONGEST && way.dot(trail.way) > STRAIGHT && Math.abs(strength - trail.strength) < 0.1) return;
    trail.piece = -1;
    trail.middle.copy(here);
    trail.across.copy(across);
    trail.strength = strength;
    trail.along = along;
  }

  /** Lets the mark run out at the front edge of the footprint. */
  private end(trail: Trail, color: Color): void {
    const { ring, here, across } = this,
      last = trail.piece;
    if (ring.holds(last)) {
      const from = ring.at(last) + 2 * CORNER,
        { data } = ring;
      // Both corners of its end.
      here.fromArray(data, from);
      across
        .fromArray(data, from + CORNER)
        .sub(here)
        .divideScalar(2);
      here.add(across);
      const strength = data[from + 6]!,
        along = data[from + 7]!,
        piece = ring.take();
      this.write(piece, 0, here, across, strength, along, color);
      here.addScaledVector(trail.way, trail.ahead);
      this.write(piece, 2, here, across, 0, along + trail.ahead, color);
    }
    trail.drawing = false;
    trail.piece = -1;
  }

  /** Writes both corners of one end of a piece. */
  private write(
    piece: number,
    corner: number,
    { x, y, z }: Vector3,
    across: Vector3,
    strength: number,
    along: number,
    { r, g, b }: Color,
  ): void {
    const { data } = this.ring;
    for (let k = 0; k < 2; k++) {
      const at = this.ring.at(piece) + (corner + k) * CORNER,
        side = k === 0 ? -1 : 1;
      data[at] = x + side * across.x;
      data[at + 1] = y + side * across.y;
      data[at + 2] = z + side * across.z;
      data[at + 3] = r;
      data[at + 4] = g;
      data[at + 5] = b;
      data[at + 6] = strength;
      data[at + 7] = along;
    }
    this.ring.touch(piece);
  }

  send(): void {
    const { ring } = this;
    ring.send();
    this.geometry.setDrawRange(0, Math.min(ring.count, ring.most) * 6);
    this.material.uniforms['next']!.value = ring.count % ring.most;
  }
}

const VERTEX = `
  #include <common>
  #include <fog_pars_vertex>
  #include <logdepthbuf_pars_vertex>
  uniform float next, most;
  attribute vec4 tint;
  attribute float along;
  attribute vec2 place;
  varying vec4 ink;
  varying vec2 spot;
  void main() {
    // How many pieces were written since this one, as a share of all that there is room for.
    float age = mod(next - place.x - 1.0 + most, most) / most;
    ink = vec4(tint.rgb, tint.a * (1.0 - smoothstep(0.7, 1.0, age)));
    spot = vec2(place.y, along);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
    #include <fog_vertex>
  }`;
const FRAGMENT = `
  #include <common>
  #include <fog_pars_fragment>
  #include <logdepthbuf_pars_fragment>
  uniform sampler2D noise;
  uniform float brightness;
  varying vec4 ink;
  varying vec2 spot;
  void main() {
    #include <logdepthbuf_fragment>
    // Streaks along the mark, patches where the tire hopped, and edges that are not cut with a knife.
    float streaks = texture2D(noise, vec2(spot.x * 0.9, spot.y * 0.02)).r,
      patches = texture2D(noise, vec2(spot.x * 0.12, spot.y * 0.19)).g,
      edge = 1.0 - smoothstep(0.86, 1.0, abs(spot.x) + (streaks - 0.5) * 0.16);
    gl_FragColor = vec4(ink.rgb * brightness, ink.a * edge * clamp(0.3 + 0.8 * streaks + 0.55 * patches, 0.0, 1.15));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;
