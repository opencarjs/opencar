import {
  type AudioListener,
  DataTexture,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  type PerspectiveCamera,
  PlaneGeometry,
  RedFormat,
  RepeatWrapping,
  ShaderMaterial,
  Vector3,
} from 'three';

import { type Car, type CarPart, PUDDLE_TILE, puddleAt } from '../../src/index.js';

export type WeatherName = 'dry' | 'damp' | 'rain' | 'storm';
/** Water in mm, clouds and falling rain from 0 to 1. */
const WEATHERS: Readonly<
  Record<
    WeatherName,
    { readonly water: number; readonly puddles: number; readonly clouds: number; readonly falling: number }
  >
> = {
  dry: { water: 0, puddles: 0, clouds: 0, falling: 0 },
  damp: { water: 0.25, puddles: 2.5, clouds: 0.45, falling: 0 },
  rain: { water: 0.6, puddles: 5, clouds: 0.9, falling: 0.5 },
  storm: { water: 1.3, puddles: 9, clouds: 1, falling: 1 },
};
/** How long it takes to change, in seconds. Roads dry slower than they get wet. */
const TURNS = 5,
  DRIES = 9;

/** What roads read to look wet, see `mirrors` in Picture.ts. */
export const soaked = {
  wet: { value: 0 },
  pooled: { value: 0 },
  raining: { value: 0 },
  clock: { value: 0 },
  pools: { value: null as DataTexture | null },
};

/** The puddles that the cars feel, as a picture. It repeats like they do. */
function drawPools(): DataTexture {
  const SIZE = 512,
    data = new Uint8Array(SIZE * SIZE);
  for (let j = 0; j < SIZE; j++)
    for (let i = 0; i < SIZE; i++)
      data[j * SIZE + i] = 255 * puddleAt(((i + 0.5) / SIZE) * PUDDLE_TILE, ((j + 0.5) / SIZE) * PUDDLE_TILE);
  const texture = new DataTexture(data, SIZE, SIZE, RedFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

const DROPS = 6000,
  BOX = new Vector3(24, 15, 24);

/** Drops that fall around the camera. They wrap around its edges, so they never run out. */
function createDrops(): Mesh<InstancedBufferGeometry, ShaderMaterial> {
  const quad = new PlaneGeometry(1, 1),
    geometry = new InstancedBufferGeometry();
  geometry.index = quad.index;
  geometry.setAttribute('position', quad.getAttribute('position'));
  const seeds = Float32Array.from({ length: DROPS * 3 }, () => Math.random());
  geometry.setAttribute('seed', new InstancedBufferAttribute(seeds, 3));
  const drops = new Mesh(
    geometry,
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      // They turn towards the camera by themselves, with whichever side.
      side: DoubleSide,
      uniforms: {
        box: { value: BOX },
        eye: { value: new Vector3() },
        fallen: { value: new Vector3() },
        streak: { value: new Vector3(0, -0.2, 0) },
        brightness: { value: 1 },
      },
      vertexShader: `
        uniform vec3 box, eye, fallen, streak;
        attribute vec3 seed;
        varying vec2 across;
        varying float strength;
        void main() {
          across = position.xy * 2.0;
          vec3 near = mod(seed * box + fallen - eye, box) - box * 0.5;
          float far = length(near);
          // Thin ones far away would flicker, so they get wider and fainter.
          float width = 0.003 + far * 0.0015;
          strength = smoothstep(0.7, 2.2, far) * (1.0 - smoothstep(7.0, 12.0, far)) * (0.45 + 0.55 * fract(seed.x * 57.0));
          vec3 side = normalize(cross(streak, near));
          vec3 at = eye + near + streak * position.y + side * width * position.x * 2.0;
          gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
        }`,
      fragmentShader: `
        uniform float brightness;
        varying vec2 across;
        varying float strength;
        void main() {
          float a = (1.0 - across.x * across.x) * (1.0 - across.y * across.y);
          gl_FragColor = vec4(vec3(0.86, 0.91, 0.96) * brightness, a * strength * 0.62);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  drops.frustumCulled = false;
  drops.renderOrder = 2;
  drops.visible = false;
  return drops;
}

/** The sound of rain: noise, duller for the ground and sharper for what hits the car. */
class RainSound {
  private readonly level: GainNode;
  constructor(listener: AudioListener) {
    const { context } = listener,
      seconds = 3,
      buffer = context.createBuffer(2, seconds * context.sampleRate, context.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      let slow = 0;
      for (let i = 0; i < data.length; i++) {
        const noise = Math.random() * 2 - 1;
        slow += (noise - slow) * 0.35;
        // Single drops stand out from the rush.
        data[i] = slow * 0.5 + (Math.random() < 0.0012 ? noise * 0.9 : 0);
      }
      // Fades the end into the beginning, so that the loop has no seam.
      const fade = Math.floor(context.sampleRate * 0.2);
      for (let i = 0; i < fade; i++) {
        const t = i / fade,
          end = data.length - fade + i;
        data[end] = data[end]! * (1 - t) + data[i]! * t;
      }
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = 0.2;
    source.loopEnd = seconds;
    const low = context.createBiquadFilter();
    low.type = 'highpass';
    low.frequency.value = 500;
    const high = context.createBiquadFilter();
    high.type = 'lowpass';
    high.frequency.value = 7500;
    this.level = context.createGain();
    this.level.gain.value = 0;
    source.connect(low).connect(high).connect(this.level).connect(listener.getInput());
    source.start();
  }
  set loudness(value: number) {
    this.level.gain.setTargetAtTime(value, this.level.context.currentTime, 0.2);
  }
}

/** Clouds, rain and wet roads. The cars feel exactly the water that is drawn. */
export class Weather extends Group {
  /** What it is now, on its way to what was asked for. */
  readonly now = { ...WEATHERS.dry };
  /** 0 to 1. */
  volume = 1;
  private target: WeatherName = 'dry';
  private readonly drops = createDrops();
  private readonly fallen = new Vector3();
  private readonly fall = new Vector3();
  private readonly eyeBefore = new Vector3();
  private readonly eyeMoved = new Vector3();
  private sound: RainSound | null = null;
  private first = true;
  /** The clouds that the scene was lit for last. */
  private litFor = 0;

  constructor(private readonly listener: AudioListener | null) {
    super();
    this.add(this.drops);
    this.userData['solid'] = false;
  }

  get kind(): WeatherName {
    return this.target;
  }

  /** Changes over a few seconds, or at once. */
  change(to: WeatherName, atOnce = false): void {
    this.target = to;
    soaked.pools.value ??= drawPools();
    if (atOnce) Object.assign(this.now, WEATHERS[to]);
  }

  /** How bright the drops are. Dark by night. */
  set brightness(value: number) {
    this.drops.material.uniforms['brightness']!.value = value;
  }

  /** Returns whether the light in the scene has to change. */
  update(camera: PerspectiveCamera, cars: readonly Car<readonly CarPart[]>[], dt: number): boolean {
    const { now, fall, fallen, drops } = this,
      want = WEATHERS[this.target];
    for (const key of ['water', 'puddles', 'clouds', 'falling'] as const) {
      const all = Math.max(WEATHERS.storm[key], 1e-6),
        slow = want[key] < now[key] && (key === 'water' || key === 'puddles') ? DRIES : TURNS,
        step = (all / slow) * dt;
      now[key] += Math.max(-step, Math.min(step, want[key] - now[key]));
    }
    // In steps, because each change is an event.
    const rain = { water: Math.round(now.water * 50) / 50, puddles: Math.round(now.puddles * 10) / 10 };
    for (const car of cars) car.emit('rain', rain);

    soaked.wet.value = Math.min(1, now.water / 0.35);
    soaked.pooled.value = Math.min(1, now.puddles / 3);
    soaked.raining.value = now.falling;
    soaked.clock.value = (soaked.clock.value + dt) % 1000;

    const eye = camera.position;
    drops.visible = now.falling > 0.01;
    drops.geometry.instanceCount = Math.ceil(DROPS * now.falling);
    if (drops.visible && dt > 0) {
      const { uniforms } = drops.material,
        wind = cars[0]?.simulation.air.wind;
      fall.set(0, -8.5, 0).addScaledVector(wind ?? fall, wind ? 0.6 : 0);
      fallen.addScaledVector(fall, dt);
      for (const axis of ['x', 'y', 'z'] as const) fallen[axis] %= BOX[axis];
      // Seen from a moving car, rain comes from the front. A jump of the camera is no movement.
      this.eyeMoved.copy(eye).sub(this.eyeBefore).divideScalar(dt);
      if (this.first || this.eyeMoved.length() > 120) this.eyeMoved.set(0, 0, 0);
      (uniforms['eye']!.value as Vector3).copy(eye);
      (uniforms['fallen']!.value as Vector3).copy(fallen);
      (uniforms['streak']!.value as Vector3)
        .copy(fall)
        .sub(this.eyeMoved)
        .multiplyScalar(0.018)
        .clampLength(0.05, 0.75);
    }
    this.eyeBefore.copy(eye);
    this.first = false;

    if (this.listener?.context.state === 'running') {
      if (now.falling > 0) this.sound ??= new RainSound(this.listener);
      if (this.sound) this.sound.loudness = dt > 0 ? 0.2 * this.volume * now.falling ** 0.7 : 0;
    }
    if (now.clouds === this.litFor) return false;
    this.litFor = now.clouds;
    return true;
  }
}
