import {
  type Camera,
  DepthTexture,
  HalfFloatType,
  LinearFilter,
  type Material,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  OrthographicCamera,
  type PerspectiveCamera,
  PlaneGeometry,
  type Scene,
  ShaderMaterial,
  type Texture,
  UnsignedIntType,
  Vector2,
  Vector4,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';

import { PUDDLE_TILE } from '../../src/index.js';
import { soaked } from './Weather.js';

/** `fine` adds ambient occlusion, reflections on the road, glow, blur at speed and grading. */
export type Quality = 'fine' | 'plain';

/** Cars that the blur must leave alone, because they move along with the camera. */
export interface Sharp {
  readonly matrixWorld: Matrix4;
  readonly config: { readonly chassis: { readonly length: number; readonly width: number; readonly height: number } };
}
const MAX_SHARP = 6;

/** How much roads mirror, 0 to 1. Dry tarmac does not, but lamps shine on it at night. */
export const shine = { value: 0 };

/** Makes a surface get wet in the rain: darker, glossy, and a mirror where the puddles are. */
const SOAK = {
  common: `
    uniform float wet, pooled, raining, clock;
    uniform sampler2D pools;
    float pool = 0.0;
    // Rings that drops make, as a slope.
    vec2 rings(vec2 p) {
      vec2 sum = vec2(0.0);
      for (int layer = 0; layer < 2; layer++) {
        vec2 q = p * (2.3 + 1.1 * float(layer)) + float(layer) * 17.3, cell = floor(q);
        float t = fract(clock * 1.1 + roll(cell)), turn = floor(clock * 1.1 + roll(cell));
        vec2 off = fract(q) - 0.25 - 0.5 * vec2(roll(cell + turn), roll(cell - turn));
        float far = length(off), ring = (far - t * 0.45) * 42.0;
        sum += off / max(far, 1e-3) * sin(ring) * exp(-ring * ring * 0.09) * (1.0 - t);
      }
      return sum;
    }`,
  color: `
    pool = pooled * smoothstep(0.08, 0.4, texture2D(pools, at.xz / ${PUDDLE_TILE.toFixed(1)}).r);
    diffuseColor.rgb *= mix(1.0, mix(0.56, 0.38, pool), wet);`,
  roughness: 'roughnessFactor = mix(roughnessFactor, mix(0.4, 0.06, pool), wet);',
  normal: `
    float close = raining * pool * (1.0 - smoothstep(8.0, 45.0, length(vViewPosition)));
    if (close > 0.01) {
      vec2 slope = rings(at.xz) * close * 0.16;
      normal = normalize(normal + (viewMatrix * vec4(slope.x, 0.0, slope.y, 0.0)).xyz);
    }`,
  amount: 'wet * mix(0.42, 0.97, pool)',
} as const;

/**
 * Says how much a surface mirrors, 0 to 1, and how its colour varies, as GLSL. Both may read `at`, the place in the
 * world, and `shine`. What `soaks` changes with the weather.
 */
export function mirrors(material: Material, amount: string, tint = '1.0', soaks = false): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms['shine'] = shine;
    if (soaks) {
      Object.assign(shader.uniforms, soaked);
      amount = `max(${amount}, ${SOAK.amount})`;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${SOAK.roughness}`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${SOAK.normal}`);
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 at;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nat = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform float shine;\nvarying vec3 at;\n${NOISE}${soaks ? SOAK.common : ''}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>\ndiffuseColor.rgb *= ${tint};${soaks ? SOAK.color : ''}`,
      )
      // Opaque things leave 1 there, which stands for no mirror at all.
      .replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>\ngl_FragColor.a = 1.0 - clamp(${amount}, 0.0, 1.0);`,
      );
  };
  const key = `mirrors ${amount} ${tint} ${soaks}`;
  material.customProgramCacheKey = () => key;
}

const NOISE = `
  float roll(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float hills(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(roll(i), roll(i + vec2(1, 0)), f.x), mix(roll(i + vec2(0, 1)), roll(i + vec2(1, 1)), f.x), f.y);
  }`;
const SPACE = `
  varying vec2 uv_;
  uniform sampler2D depth;
  uniform mat4 unproject, project;
  uniform vec2 pixel;
  vec3 place(vec2 uv) {
    // From the middle of a pixel. Between two of them, rounding would choose one, and draw bands on flat ground.
    vec2 size = vec2(textureSize(depth, 0)), at = (floor(uv * size + 0.01) + 0.5) / size;
    vec4 p = unproject * vec4(vec3(at, textureLod(depth, at, 0.0).r) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
  // From the nearer neighbour on both axes, so that edges stay edges.
  vec3 facing(vec2 uv, vec3 p) {
    vec3 r = place(uv + vec2(pixel.x, 0)) - p, l = p - place(uv - vec2(pixel.x, 0));
    vec3 u = place(uv + vec2(0, pixel.y)) - p, d = p - place(uv - vec2(0, pixel.y));
    return normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
  }
  float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;

/** Dark where surfaces meet: under the car, in wheel arches, behind kerbs. */
const SHADE = `${SPACE}
  void main() {
    float z = texture2D(depth, uv_).r;
    vec3 p = place(uv_);
    float away = -p.z;
    if (z >= 1.0 || away > 90.0) { gl_FragColor = vec4(1.0); return; }
    vec3 n = facing(uv_, p), v = normalize(-p);
    float turn = grain(gl_FragCoord.xy) * 3.14159265, start = fract(grain(gl_FragCoord.yx + 17.0));
    float reach = 0.9, size = min(reach * project[1][1] * 0.5 / away, 0.16), open = 0.0;
    for (int i = 0; i < 3; i++) {
      float a = turn + float(i) * 1.0471976;
      vec2 way = vec2(cos(a) * pixel.y / pixel.x, sin(a));
      for (int side = -1; side <= 1; side += 2) {
        float worst = 0.0;
        for (int k = 0; k < 5; k++) {
          float s = (float(k) + start) / 5.0;
          vec3 q = place(uv_ + way * float(side) * size * s * s) - p;
          float far = length(q);
          worst = max(worst, (dot(q, n) / max(far, 1e-3) - 0.08) * (1.0 - smoothstep(reach * 0.4, reach, far)));
        }
        open += 1.0 - worst;
      }
    }
    float light = pow(clamp(open / 6.0, 0.0, 1.0), 1.9);
    gl_FragColor = vec4(mix(light, 1.0, smoothstep(50.0, 90.0, away)));
  }`;

/** What the road mirrors: the picture itself, found by following the ray through it. */
const MIRROR = `${SPACE}
  uniform sampler2D seen;
  void main() {
    gl_FragColor = vec4(0.0);
    float much = 1.0 - texture2D(seen, uv_).a;
    if (much < 0.02) return;
    vec3 p = place(uv_);
    float away = -p.z;
    if (away > 220.0) return;
    vec3 n = facing(uv_, p), v = normalize(p), r = reflect(v, n);
    // Tarmac is rough, so what it mirrors is smeared upwards.
    float g = grain(gl_FragCoord.xy);
    // Standing water does not.
    float calm = 1.0 - 0.85 * smoothstep(0.55, 0.95, much);
    r = normalize(r + vec3((fract(g * 7.31) - 0.5) * 0.02, (g - 0.5) * 0.09, 0.0) * calm);
    float fresnel = pow(1.0 - clamp(dot(-v, n), 0.0, 1.0), 3.0);
    if (fresnel < 0.02) return;
    float far = min(60.0, 4.0 + away * 2.0), before = 0.0;
    vec3 from = p + n * (0.02 + away * 0.002);
    vec2 hit = vec2(-1.0);
    for (int i = 1; i <= 26; i++) {
      float t = (float(i) - 1.0 + g) / 25.0;
      t = far * t * t + 0.05;
      vec3 q = from + r * t;
      if (q.z > -0.1) break;
      vec4 c = project * vec4(q, 1.0);
      vec2 uv = c.xy / c.w * 0.5 + 0.5;
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
      float behind = place(uv).z - q.z;
      if (behind > 0.0 && behind < 0.5 + (t - before) * 1.5) {
        float low = before, high = t;
        for (int k = 0; k < 5; k++) {
          float m = 0.5 * (low + high);
          q = from + r * m;
          c = project * vec4(q, 1.0);
          uv = c.xy / c.w * 0.5 + 0.5;
          if (place(uv).z > q.z) high = m; else low = m;
        }
        hit = uv;
        break;
      }
      before = t;
    }
    if (hit.x < 0.0) return;
    vec2 rim = smoothstep(vec2(0.0), vec2(0.12), hit) * smoothstep(vec2(0.0), vec2(0.12), 1.0 - hit);
    gl_FragColor = vec4(min(textureLod(seen, hit, 0.0).rgb, vec3(4.0)), 1.0) * much * fresnel * rim.x * rim.y * (1.0 - smoothstep(120.0, 220.0, away));
  }`;

/** Evens out the grain of the two above without smearing it over edges. */
const SMOOTH = `${SPACE}
  uniform sampler2D rough;
  void main() {
    float z = place(uv_).z, sum = 0.0;
    vec4 all = vec4(0.0);
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
      vec2 uv = uv_ + vec2(x, y) * pixel;
      float w = exp(-abs(place(uv).z - z) * 24.0 / max(1.0, -z));
      all += texture2D(rough, uv) * w;
      sum += w;
    }
    gl_FragColor = all / max(sum, 1e-4);
  }`;

const JOIN = `${SPACE}
  uniform sampler2D seen, shade, mirror;
  void main() {
    vec4 c = texture2D(seen, uv_);
    float light = texture2D(shade, uv_).r, bright = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
    // Sunlight reaches corners that the sky does not.
    c.rgb *= mix(light, 1.0, smoothstep(0.35, 1.6, bright) * 0.7);
    vec4 m = texture2D(mirror, uv_);
    gl_FragColor = vec4(c.rgb * (1.0 - m.a) + m.rgb, 1.0);
  }`;

const DOWN = `
  varying vec2 uv_;
  uniform sampler2D seen;
  uniform vec2 pixel;
  uniform float first;
  void main() {
    vec3 sum = texture2D(seen, uv_).rgb * 4.0;
    for (int y = -1; y <= 1; y += 2) for (int x = -1; x <= 1; x += 2) sum += texture2D(seen, uv_ + vec2(x, y) * pixel).rgb;
    sum /= 8.0;
    float bright = max(sum.r, max(sum.g, sum.b));
    // Only what is brighter than white glows, and no single spark may flood the picture.
    if (first > 0.5) sum *= smoothstep(1.3, 3.0, bright) * min(1.0, 8.0 / max(bright, 1e-3));
    gl_FragColor = vec4(sum, 1.0);
  }`;
const UP = `
  varying vec2 uv_;
  uniform sampler2D seen, finer;
  uniform vec2 pixel;
  void main() {
    vec3 sum = vec3(0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
      sum += texture2D(seen, uv_ + vec2(x, y) * pixel).rgb * (2.0 - abs(float(x))) * (2.0 - abs(float(y)));
    gl_FragColor = vec4(texture2D(finer, uv_).rgb + sum / 16.0, 1.0);
  }`;

/** Blur from the movement of the camera, glow, lens and colours. */
const FINISH = `${SPACE}
  uniform sampler2D seen, glow;
  uniform mat4 before, toCar[${MAX_SHARP}];
  uniform vec4 half_[${MAX_SHARP}];
  uniform int cars;
  uniform float blur, time;
  void main() {
    vec3 p = place(uv_);
    vec2 move = vec2(0.0);
    if (blur > 0.0) {
      vec4 was = before * vec4(p, 1.0);
      move = (uv_ - (was.xy / was.w * 0.5 + 0.5)) * blur;
      float much = length(move);
      move *= min(1.0, 0.035 / max(much, 1e-5));
      for (int i = 0; i < ${MAX_SHARP}; i++) {
        if (i >= cars) break;
        vec3 q = abs((toCar[i] * vec4(p, 1.0)).xyz - vec3(0.0, half_[i].y + 0.05, 0.0)) - half_[i].xyz;
        if (max(q.x, max(q.y, q.z)) < 0.0) move = vec2(0.0);
      }
    }
    vec3 c = vec3(0.0);
    float g = grain(gl_FragCoord.xy + fract(time) * 61.0);
    if (dot(move, move) < 1e-8) c = texture2D(seen, uv_).rgb;
    else {
      for (int i = 0; i < 9; i++) c += min(texture2D(seen, uv_ - move * ((float(i) + g) / 9.0 - 0.5)).rgb, vec3(12.0));
      c /= 9.0;
    }
    c += texture2D(glow, uv_).rgb * 0.16;
    vec2 off = (uv_ - 0.5) * vec2(1.0, 0.85);
    c *= 1.0 - 0.42 * smoothstep(0.1, 0.62, dot(off, off) * 2.0);
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    // A touch more contrast and colour than the eye would ask for.
    vec3 o = gl_FragColor.rgb;
    float grey = dot(o, vec3(0.2126, 0.7152, 0.0722));
    o = mix(vec3(grey), o, 1.09);
    gl_FragColor.rgb = clamp(mix(o, o * o * (3.0 - 2.0 * o), 0.22), 0.0, 1.0);
    #include <colorspace_fragment>
    gl_FragColor.rgb += (g - 0.5) / 255.0;
  }`;

/** Draws the scene, and everything that happens between there and the screen. */
export class Picture {
  quality: Quality = 'fine';
  /** Blur at speed, 0 to 1. */
  blur = 0.6;
  private readonly scene = target(4, true);
  private readonly joined = target();
  private readonly shade = [target(), target()] as const;
  private readonly mirror = [target(), target()] as const;
  private readonly glow = Array.from({ length: 6 }, () => target());
  private readonly rise = Array.from({ length: 5 }, () => target());
  private readonly quad = new Mesh(new PlaneGeometry(2, 2));
  private readonly flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly space = {
    depth: { value: this.scene.depthTexture as Texture },
    project: { value: new Matrix4() },
    unproject: { value: new Matrix4() },
  };
  private readonly passes = {
    shade: this.pass(SHADE),
    mirror: this.pass(MIRROR, 'seen'),
    smooth: this.pass(SMOOTH, 'rough'),
    join: this.pass(JOIN, 'seen', 'shade', 'mirror'),
    down: this.pass(DOWN, 'seen', 'first'),
    up: this.pass(UP, 'seen', 'finer'),
    finish: this.pass(FINISH, 'seen', 'glow', 'blur', 'time'),
  };
  private readonly last = new Matrix4();
  private readonly size = new Vector2();
  private first = true;
  private time = 0;

  constructor(private readonly renderer: WebGLRenderer) {
    Object.assign(this.passes.finish.uniforms, {
      before: { value: new Matrix4() },
      cars: { value: 0 },
      toCar: { value: Array.from({ length: MAX_SHARP }, () => new Matrix4()) },
      half_: { value: Array.from({ length: MAX_SHARP }, () => new Vector4()) },
    });
    this.quad.frustumCulled = false;
  }

  private pass(fragmentShader: string, ...names: string[]): ShaderMaterial {
    return new ShaderMaterial({
      uniforms: {
        ...this.space,
        pixel: { value: new Vector2() },
        ...Object.fromEntries(names.map((n) => [n, { value: null }])),
      },
      vertexShader: 'varying vec2 uv_; void main() { uv_ = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    });
  }

  private fit(): void {
    const { size } = this;
    this.renderer.getDrawingBufferSize(size);
    if (this.scene.width === size.x && this.scene.height === size.y) return;
    const set = (t: WebGLRenderTarget, by: number): void =>
      t.setSize(Math.max(2, Math.ceil(size.x / by)), Math.max(2, Math.ceil(size.y / by)));
    set(this.scene, 1);
    set(this.joined, 1);
    for (const t of [...this.shade, ...this.mirror]) set(t, 2);
    this.glow.forEach((t, i) => set(t, 2 ** (i + 1)));
    this.rise.forEach((t, i) => set(t, 2 ** (i + 1)));
  }

  private run(
    material: ShaderMaterial,
    to: WebGLRenderTarget | null,
    from: Vector2 | WebGLRenderTarget,
    values: object,
  ): void {
    for (const [name, value] of Object.entries(values) as [string, unknown][]) material.uniforms[name]!.value = value;
    const { x, y } = from instanceof Vector2 ? from : { x: from.width, y: from.height };
    (material.uniforms['pixel']!.value as Vector2).set(1 / x, 1 / y);
    this.quad.material = material;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.quad, this.flat);
  }

  /** Forgets where the camera was, for after a jump. */
  cut(): void {
    this.first = true;
  }

  draw(scene: Scene, camera: PerspectiveCamera, sharp: readonly Sharp[], dt: number): void {
    const { renderer, passes, size } = this;
    if (this.quality === 'plain') {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      // Surfaces keep how much they mirror where others have their opacity. Left there, the page would shine through.
      const gl = renderer.getContext() as WebGL2RenderingContext;
      gl.colorMask(false, false, false, true);
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
      gl.colorMask(true, true, true, true);
      this.first = true;
      return;
    }
    this.fit();
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.setRenderTarget(this.scene);
    renderer.render(scene, camera);
    renderer.shadowMap.autoUpdate = false;
    this.space.project.value.copy(camera.projectionMatrix);
    this.space.unproject.value.copy(camera.projectionMatrixInverse);

    const seen = this.scene.texture;
    this.run(passes.shade, this.shade[0], size, {});
    this.run(passes.smooth, this.shade[1], this.shade[0], { rough: this.shade[0].texture });
    this.run(passes.mirror, this.mirror[0], size, { seen });
    this.run(passes.smooth, this.mirror[1], this.mirror[0], { rough: this.mirror[0].texture });
    this.run(passes.join, this.joined, size, { seen, shade: this.shade[1].texture, mirror: this.mirror[1].texture });

    this.glow.forEach((to, i) => {
      const from = i === 0 ? this.joined : this.glow[i - 1]!;
      this.run(passes.down, to, from, { seen: from.texture, first: +(i === 0) });
    });
    for (let i = this.rise.length - 1; i >= 0; i--) {
      const from = i === this.rise.length - 1 ? this.glow[i + 1]! : this.rise[i + 1]!;
      this.run(passes.up, this.rise[i]!, from, { seen: from.texture, finer: this.glow[i]!.texture });
    }

    const { uniforms } = passes.finish,
      now = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse),
      count = Math.min(MAX_SHARP, sharp.length);
    // From what this camera sees to where the last one saw it.
    (uniforms['before']!.value as Matrix4).copy(this.last).multiply(camera.matrixWorld);
    uniforms['cars']!.value = count;
    for (let i = 0; i < count; i++) {
      const { matrixWorld, config } = sharp[i]!,
        { length, width, height } = config.chassis;
      (uniforms['toCar']!.value as Matrix4[])[i]!.copy(matrixWorld).invert().multiply(camera.matrixWorld);
      (uniforms['half_']!.value as Vector4[])[i]!.set(width / 2 + 0.2, height / 2 + 0.05, length / 2 + 0.25, 0);
    }
    this.time += dt;
    // The same blur at any frame rate: as long as half of a sixtieth.
    const blur = this.first || dt <= 0 ? 0 : (this.blur * (1 / 60)) / dt;
    this.run(passes.finish, null, size, {
      seen: this.joined.texture,
      glow: this.rise[0]!.texture,
      blur: Math.min(1.5, blur),
      time: this.time,
    });
    this.last.copy(now);
    this.first = false;
    renderer.shadowMap.autoUpdate = shadows;
  }

  /** Gets the shaders ready. */
  async prepare(scene: Scene, camera: Camera): Promise<void> {
    await this.renderer.compileAsync(scene, camera);
  }
}

function target(samples = 0, depth = false): WebGLRenderTarget {
  const t = new WebGLRenderTarget(2, 2, {
    type: HalfFloatType,
    samples,
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: depth,
  });
  if (depth) {
    t.depthTexture = new DepthTexture(2, 2, UnsignedIntType);
    t.depthTexture.minFilter = t.depthTexture.magFilter = NearestFilter;
  }
  return t;
}
