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
/** How much of the sky they show. */
const HEIGHT = 91.5 / 180;

/** A photographed sky: clouds by day, stars by night. */
export class Sky extends Mesh<SphereGeometry, ShaderMaterial> {
  /** What paint and glass mirror. */
  environment: Texture | null = null;

  private photo: keyof typeof PHOTOS = 'day';
  private readonly loaded = new Map<
    keyof typeof PHOTOS,
    { readonly photo: Texture | null; environment: Texture | null }
  >();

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
          uniform float loaded, night, disc, turn;
          varying vec3 way;
          float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
          void main() {
            vec3 d = normalize(way);
            float up = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265;
            vec2 at = vec2(atan(d.z, d.x) / 6.2831853 - turn, 1.0 - (0.5 - up) / ${HEIGHT.toFixed(5)});
            // One texture level throughout, or a seam shows where the picture closes.
            vec3 seen = pow(textureLod(photo, vec2(fract(at.x), clamp(at.y, 0.002, 0.998)), 0.0).rgb, vec3(2.4)) * 2.5;
            vec3 plain = mix(vec3(0.30, 0.42, 0.56), vec3(0.07, 0.16, 0.36), smoothstep(0.0, 0.5, d.y)) * 0.5;
            vec3 day = mix(plain, seen, loaded) * tint;
            float near = max(0.0, dot(d, sun));
            day += disc * vec3(1.0, 0.86, 0.66) * (pow(near, 900.0) * 14.0 + pow(near, 60.0) * 0.16);
            // By night the same clouds, lit by the moon, with stars between them.
            float cloud = smoothstep(0.1, 0.5, dot(seen, vec3(0.3333)));
            vec3 cell = floor(d * 190.0);
            float star = step(0.9965, hash(cell)) * (1.0 - smoothstep(0.1, 0.45, length(fract(d * 190.0) - 0.5)));
            vec3 dark = vec3(0.004, 0.008, 0.02) + day * vec3(0.017, 0.026, 0.048) * (1.0 - pow(near, 60.0));
            dark += star * hash(cell + 7.0) * (1.0 - cloud) * smoothstep(0.02, 0.25, d.y) * 0.9;
            dark += disc * vec3(0.75, 0.85, 1.0) * (smoothstep(0.99985, 0.9999, near) * 3.0 + pow(near, 700.0) * 0.12);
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
      got = this.loaded.get(name) ?? { photo, environment: null };
      this.loaded.set(name, got);
    }
    // Somebody may have switched on while it was loading.
    if (this.photo !== name) return;
    const { uniforms } = this.material;
    uniforms['photo']!.value = got.photo;
    uniforms['loaded']!.value = +(got.photo !== null);
    this.environment = got.environment ??= this.reflect(renderer);
  }

  /** Takes the picture that paint and glass mirror. Without the sun, which the light in the scene adds itself. */
  private reflect(renderer: WebGLRenderer): Texture {
    const { uniforms } = this.material,
      room = new Scene(),
      { parent } = this,
      night = uniforms['night']!.value as number;
    Object.assign(uniforms['disc']!, { value: 0 });
    Object.assign(uniforms['night']!, { value: 0 });
    room.add(this);
    const generator = new PMREMGenerator(renderer),
      { texture } = generator.fromScene(room, 0, 0.1, 10);
    generator.dispose();
    Object.assign(uniforms['disc']!, { value: 1 });
    Object.assign(uniforms['night']!, { value: night });
    if (parent) parent.add(this);
    else room.remove(this);
    return texture;
  }
}
