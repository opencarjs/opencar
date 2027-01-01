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
  type Vector3,
  type WebGLRenderer,
} from 'three';

import picture from './models/sky.webp';

/** Where the sun stands in the picture, and how much of the sky it shows. See scripts/pack-sky.ts. */
const SUN_AT = 0.5951,
  HEIGHT = 91.5 / 180;

/** A photographed sky: clouds by day, stars by night. */
export class Sky extends Mesh<SphereGeometry, ShaderMaterial> {
  /** What paint and glass mirror. */
  environment: Texture | null = null;

  constructor(sun: Vector3) {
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
          sun: { value: sun.clone().normalize() },
          night: { value: 0 },
          haze: { value: new Color() },
          disc: { value: 1 },
          turn: { value: Math.atan2(sun.z, sun.x) / (2 * Math.PI) - SUN_AT },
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
          uniform vec3 sun, haze;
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
            vec3 day = mix(plain, seen, loaded) * vec3(1.68, 1.94, 2.3);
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

  /** Loads the picture. Until then, and if it cannot, the sky is plain blue. */
  async load(renderer: WebGLRenderer): Promise<void> {
    const { uniforms } = this.material;
    try {
      const photo = await new TextureLoader().loadAsync(picture);
      photo.colorSpace = NoColorSpace;
      photo.minFilter = photo.magFilter = LinearFilter;
      photo.generateMipmaps = false;
      uniforms['photo']!.value = photo;
      uniforms['loaded']!.value = 1;
    } catch {
      // Plain blue it is.
    }
    this.reflect(renderer);
  }

  /** `haze` is the colour at the horizon, which the fog has too. */
  set(night: boolean, haze: Color): void {
    const { uniforms } = this.material;
    uniforms['night']!.value = +night;
    (uniforms['haze']!.value as Color).copy(haze);
  }

  /** Takes the picture that paint and glass mirror. Without the sun, which the light in the scene adds itself. */
  reflect(renderer: WebGLRenderer): void {
    const { uniforms } = this.material,
      room = new Scene(),
      { parent } = this,
      night = uniforms['night']!.value as number;
    Object.assign(uniforms['disc']!, { value: 0 });
    Object.assign(uniforms['night']!, { value: 0 });
    room.add(this);
    const generator = new PMREMGenerator(renderer),
      old = this.environment;
    this.environment = generator.fromScene(room, 0, 0.1, 10).texture;
    generator.dispose();
    old?.dispose();
    Object.assign(uniforms['disc']!, { value: 1 });
    Object.assign(uniforms['night']!, { value: night });
    if (parent) parent.add(this);
    else room.remove(this);
  }
}
