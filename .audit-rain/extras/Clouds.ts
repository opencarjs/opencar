import {
  BufferAttribute,
  type Color,
  InstancedBufferGeometry,
  InterleavedBufferAttribute,
  Mesh,
  ShaderMaterial,
  type Texture,
  UniformsLib,
  UniformsUtils,
  type Vector3,
} from 'three';

import { Ring } from './Ring.js';

/** Per puff: place and time it began, velocity and life, colour and strength, sizes, seed and ground, wind and weight. */
const PUFF = 20;
/** How quickly the air stops a puff, per second. */
const DRAG = 1.8;
/** Seconds after which time starts over, before the graphics card runs out of digits. */
const LONG = 2000;

/** What a kind of cloud looks like. */
export interface Cloud {
  /** Seconds a puff lasts. */
  readonly life: number;
  /** Metres across, when it begins and when it ends. */
  readonly from: number;
  readonly to: number;
  readonly strength: number;
  /** Pull towards the ground, in m/s^2. Smoke rises. */
  readonly weight: number;
}

/**
 * Smoke, dust, spray and mist, all in one mesh. A puff is written once. From then on the graphics card moves it, so
 * those in the air cost no time here.
 */
export class Clouds extends Mesh<InstancedBufferGeometry, ShaderMaterial> {
  readonly ring: Ring;
  private time = 0;
  /** When the last puff will be gone. */
  private until = 0;

  constructor(most: number, noise: Texture) {
    const ring = new Ring(most, PUFF, 0),
      geometry = new InstancedBufferGeometry();
    geometry.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3),
    );
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
    ['start', 'flight', 'tint', 'form', 'drift'].forEach((name, i) =>
      geometry.setAttribute(name, new InterleavedBufferAttribute(ring.buffer, 4, i * 4)),
    );
    geometry.instanceCount = 0;
    super(
      geometry,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        fog: true,
        uniforms: {
          ...UniformsUtils.clone(UniformsLib.fog),
          noise: { value: noise },
          brightness: { value: 1 },
          time: { value: 0 },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
      }),
    );
    this.ring = ring;
    this.frustumCulled = false;
    this.renderOrder = 1;
  }

  /** Nobody wants to click on smoke. */
  override raycast(): void {}

  /** @param thickness multiplies the strength of the cloud */
  puff(
    at: Vector3,
    velocity: Vector3,
    wind: Vector3,
    ground: number,
    color: Color,
    cloud: Cloud,
    thickness: number,
  ): void {
    const { data } = this.ring,
      i = this.ring.at(this.ring.take()),
      life = cloud.life * (0.75 + 0.5 * Math.random()),
      size = 0.8 + 0.4 * Math.random();
    data[i] = at.x;
    data[i + 1] = at.y;
    data[i + 2] = at.z;
    data[i + 3] = this.time;
    data[i + 4] = velocity.x;
    data[i + 5] = velocity.y;
    data[i + 6] = velocity.z;
    data[i + 7] = life;
    data[i + 8] = color.r;
    data[i + 9] = color.g;
    data[i + 10] = color.b;
    data[i + 11] = cloud.strength * thickness;
    data[i + 12] = cloud.from * size;
    data[i + 13] = cloud.to * size;
    data[i + 14] = Math.random();
    data[i + 15] = ground;
    data[i + 16] = wind.x;
    data[i + 17] = wind.y;
    data[i + 18] = wind.z;
    data[i + 19] = cloud.weight;
    this.until = Math.max(this.until, this.time + life);
  }

  update(dt: number): void {
    const { ring, geometry } = this;
    this.time += dt;
    if (this.time > LONG) {
      for (let i = 3; i < ring.data.length; i += PUFF) ring.data[i]! -= this.time;
      this.until -= this.time;
      this.time = 0;
      ring.touch(Math.max(0, ring.count - ring.most));
    }
    ring.send();
    this.material.uniforms['time']!.value = this.time;
    geometry.instanceCount = this.time < this.until ? Math.min(ring.count, ring.most) : 0;
  }
}

const VERTEX = `
  #include <common>
  #include <fog_pars_vertex>
  #include <logdepthbuf_pars_vertex>
  uniform float time;
  attribute vec4 start, flight, tint, form, drift;
  varying vec4 color_;
  varying vec2 corner, lump;
  varying vec3 state;
  void main() {
    float t = time - start.w, age = t / flight.w;
    if (age < 0.0 || age >= 1.0) {
      gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
      return;
    }
    // It slows down until it drifts with the wind.
    float slowed = (1.0 - exp(-${DRAG.toFixed(2)} * t)) / ${DRAG.toFixed(2)};
    vec3 at = start.xyz + flight.xyz * slowed + drift.xyz * (t - slowed);
    at.y -= 0.5 * drift.w * t * t;
    float size = 0.5 * mix(form.x, form.y, sqrt(age)), turn = form.z * 40.0 + (form.z - 0.5) * 1.6 * t;
    at.y = max(at.y, form.w + size * 0.2);
    vec4 mvPosition = viewMatrix * vec4(at, 1.0);
    mvPosition.xy += position.xy * size;
    gl_Position = projectionMatrix * mvPosition;
    // Counts as a little nearer than it is, or a door next to it would cut it in two with a hard line.
    vec4 nearer = projectionMatrix * vec4(mvPosition.xy, mvPosition.z + min(min(0.8 * size, 0.35), -0.5 * mvPosition.z), 1.0);
    if (mvPosition.z < 0.0) gl_Position.z = nearer.z / nearer.w * gl_Position.w;
    corner = position.xy;
    lump = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy * 0.27 + form.z * vec2(7.3, 3.1);
    // How far this corner is above the ground, in sizes. Without it a hard line shows where the two meet.
    float above = (at.y + size * (position.x * viewMatrix[1][0] + position.y * viewMatrix[1][1]) - form.w) / size;
    state = vec3(age, above, smoothstep(0.4, 2.0, -mvPosition.z));
    color_ = tint;
    #include <logdepthbuf_vertex>
    #include <fog_vertex>
  }`;
const FRAGMENT = `
  #include <common>
  #include <fog_pars_fragment>
  #include <logdepthbuf_pars_fragment>
  uniform sampler2D noise;
  uniform float brightness;
  varying vec4 color_;
  varying vec2 corner, lump;
  varying vec3 state;
  void main() {
    #include <logdepthbuf_fragment>
    float age = state.x,
      big = texture2D(noise, lump + age * 0.03).r, small = texture2D(noise, lump * 2.7 - age * 0.05).g;
    // A ball that the noise eats holes into, more and more as it gets older.
    float ball = 1.0 - length(corner),
      thick = smoothstep(0.0, 0.5, ball - (1.0 - 0.6 * big - 0.4 * small) * mix(0.55, 0.95, age));
    float fade = smoothstep(0.0, 0.07, age) * (1.0 - age) * (1.0 - 0.4 * age);
    float seen = color_.a * thick * fade * smoothstep(0.0, 0.5, state.y) * state.z;
    if (seen < 0.002) discard;
    // Lit from above.
    float light = 0.8 + 0.2 * corner.y + 0.5 * (big - 0.5) + 0.25 * (small - 0.5);
    gl_FragColor = vec4(color_.rgb * light * brightness, seen);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;
