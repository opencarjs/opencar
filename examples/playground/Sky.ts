import {
  BackSide,
  Color,
  LinearFilter,
  Mesh,
  NoColorSpace,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  type Texture,
  TextureLoader,
  Vector3,
  type WebGLRenderer,
} from 'three';

import evening from './models/sky-evening.webp';
import day from './models/sky.webp';

export type TimeOfDay = 'day' | 'evening' | 'night';
/** The pictures, and where in them the sun stands from left to right. See scripts/pack-sky.ts. */
const PHOTOS = {
  day: { file: day, sun: 0.5951, tint: [1.68, 1.94, 2.3] },
  evening: { file: evening, sun: 0.6383, tint: [2.7, 2.25, 2.05] },
} as const;
/** Colours of the horizon in what paint and glass mirror. */
const HAZE = { day: '#b3cadd', evening: '#e6c39c', clouds: '#8d979f' } as const;
/** How much of the sky they show. */
const HEIGHT = 91.5 / 180;

/** A photographed sky: clouds by day, stars by night. */
export class Sky extends Mesh<SphereGeometry, ShaderMaterial> {
  /** What paint and glass mirror. */
  environment: Texture | null = null;

  private photo: keyof typeof PHOTOS = 'day';
  private readonly loaded = new Map<
    keyof typeof PHOTOS,
    { readonly photo: Texture | null; environment: Texture | null; overcast: Texture | null }
  >();
  private clouds = 0;

  constructor() {
    super(
      new SphereGeometry(1, 48, 24),
      new ShaderMaterial({
        side: BackSide,
        depthWrite: false,
        depthTest: false,
        fog: false,
        uniforms: {
          photo: { value: null },
          loaded: { value: 0 },
          sun: { value: new Vector3(0, 1, 0) },
          tint: { value: new Vector3() },
          night: { value: 0 },
          haze: { value: new Color() },
          disc: { value: 1 },
          turn: { value: 0 },
          clouds: { value: 0 },
          drift: { value: 0 },
        },
        vertexShader: `
          varying vec3 way;
          void main() {
            way = position;
            // Stays around the camera, behind everything.
            vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
            gl_Position = p.xyww;
          }`,
        fragmentShader: `
          uniform sampler2D photo;
          uniform vec3 sun, haze, tint;
          uniform float loaded, night, disc, turn, clouds, drift;
          varying vec3 way;
          float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
          float roll(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float hills(vec2 p) {
            vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(roll(i), roll(i + vec2(1, 0)), f.x), mix(roll(i + vec2(0, 1)), roll(i + vec2(1, 1)), f.x), f.y);
          }
          void main() {
            vec3 d = normalize(way);
            float up = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265;
            vec2 at = vec2(atan(d.z, d.x) / 6.2831853 - turn, 1.0 - (0.5 - up) / ${HEIGHT.toFixed(5)});
            // One texture level throughout, or a seam shows where the picture closes.
            vec3 seen = pow(textureLod(photo, vec2(fract(at.x), clamp(at.y, 0.002, 0.998)), 0.0).rgb, vec3(2.4)) * 2.5;
            vec3 plain = mix(vec3(0.30, 0.42, 0.56), vec3(0.07, 0.16, 0.36), smoothstep(0.0, 0.5, d.y)) * 0.5;
            vec3 day = mix(plain, seen, loaded) * tint;
            float near = max(0.0, dot(d, sun));
            if (clouds > 0.0) {
              // A low ceiling of rain clouds that hides the sun.
              vec2 q = d.xz / (max(d.y, 0.0) + 0.16) * 0.9 + drift * vec2(0.9, 0.35);
              float n = 0.5 * hills(q) + 0.27 * hills(q * 2.3 + 5.0) + 0.15 * hills(q * 5.1 + 11.0) + 0.08 * hills(q * 11.0);
              vec3 grey = mix(vec3(0.17, 0.19, 0.22), vec3(0.50, 0.53, 0.57), smoothstep(0.25, 0.8, n)) * (1.0 + 0.5 * pow(near, 4.0));
              day = mix(day, grey, smoothstep(0.0, 1.0, clouds + (n - 0.5) * 0.8 * (1.0 - clouds)) * min(1.0, clouds * 1.6));
            }
            day += disc * (1.0 - clouds) * vec3(1.0, 0.86, 0.66) * (pow(near, 900.0) * 14.0 + pow(near, 60.0) * 0.16);
            // By night the same clouds, lit by the moon, with stars between them.
            float cloud = smoothstep(0.1, 0.5, dot(seen, vec3(0.3333)));
            vec3 cell = floor(d * 190.0);
            float star = step(0.9965, hash(cell)) * (1.0 - smoothstep(0.1, 0.45, length(fract(d * 190.0) - 0.5)));
            vec3 dark = vec3(0.004, 0.008, 0.02) + day * vec3(0.017, 0.026, 0.048) * (1.0 - pow(near, 60.0));
            dark += star * hash(cell + 7.0) * (1.0 - cloud) * (1.0 - clouds) * smoothstep(0.02, 0.25, d.y) * 0.9;
            dark += disc * (1.0 - clouds) * vec3(0.75, 0.85, 1.0) * (smoothstep(0.99985, 0.9999, near) * 3.0 + pow(near, 700.0) * 0.12);
            vec3 sky = mix(day, dark, night);
            gl_FragColor = vec4(mix(haze, sky, smoothstep(-0.005, 0.07, d.y)), 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.frustumCulled = false;
    this.renderOrder = -10;
    this.userData['solid'] = false;
  }

  /** `haze` is the colour at the horizon, which the fog has too. By night, the day's clouds are lit by the moon. */
  set(time: TimeOfDay, haze: Color, sun: Vector3): void {
    const { uniforms } = this.material;
    this.photo = time === 'evening' ? 'evening' : 'day';
    const { sun: across, tint } = PHOTOS[this.photo];
    uniforms['night']!.value = +(time === 'night');
    (uniforms['haze']!.value as Color).copy(haze);
    (uniforms['sun']!.value as Vector3).copy(sun).normalize();
    (uniforms['tint']!.value as Vector3).fromArray(tint);
    uniforms['turn']!.value = Math.atan2(sun.z, sun.x) / (2 * Math.PI) - across;
  }

  /** Loads the picture for the time that is set. Until then, and if it cannot, the sky is plain blue. */
  async load(renderer: WebGLRenderer): Promise<void> {
    const name = this.photo;
    let got = this.loaded.get(name);
    if (!got) {
      let photo: Texture | null = null;
      try {
        photo = await new TextureLoader().loadAsync(PHOTOS[name].file);
        photo.colorSpace = NoColorSpace;
        photo.minFilter = photo.magFilter = LinearFilter;
        photo.generateMipmaps = false;
      } catch {
        // Plain blue it is.
      }
      got = this.loaded.get(name) ?? { photo, environment: null, overcast: null };
      this.loaded.set(name, got);
    }
    // Somebody may have switched on while it was loading.
    if (this.photo !== name) return;
    const { uniforms } = this.material;
    uniforms['photo']!.value = got.photo;
    uniforms['loaded']!.value = +(got.photo !== null);
    if (this.clouds > 0.5) this.environment = got.overcast ??= this.reflect(renderer, 1);
    else this.environment = got.environment ??= this.reflect(renderer, 0);
  }

  /** Covers the sky with rain clouds, 0 to 1. Returns whether paint and glass have to be lit anew with `load`. */
  cover(clouds: number, haze: Color, time: number): boolean {
    const { uniforms } = this.material,
      changed = clouds > 0.5 !== this.clouds > 0.5;
    this.clouds = clouds;
    uniforms['clouds']!.value = clouds;
    uniforms['drift']!.value = time * 0.012;
    (uniforms['haze']!.value as Color).copy(haze);
    return changed;
  }

  /** Takes the picture that paint and glass mirror. Without the sun, which the light in the scene adds itself. */
  private reflect(renderer: WebGLRenderer, clouds: number): Texture {
    const { uniforms } = this.material,
      room = new Scene(),
      { parent } = this,
      night = uniforms['night']!.value as number,
      haze = uniforms['haze']!.value as Color,
      shown = haze.clone();
    // Kept for every time of day that shares this picture, so it must not depend on the one that came first.
    haze.set(HAZE[clouds > 0 ? 'clouds' : this.photo]);
    Object.assign(uniforms['disc']!, { value: 0 });
    Object.assign(uniforms['night']!, { value: 0 });
    Object.assign(uniforms['clouds']!, { value: clouds });
    room.add(this);
    const generator = new PMREMGenerator(renderer),
      { texture } = generator.fromScene(room, 0, 0.1, 10);
    generator.dispose();
    Object.assign(uniforms['disc']!, { value: 1 });
    Object.assign(uniforms['night']!, { value: night });
    Object.assign(uniforms['clouds']!, { value: this.clouds });
    haze.copy(shown);
    if (parent) parent.add(this);
    else room.remove(this);
    return texture;
  }
}
