/** Endless hills from a function that gives the height of each place. The car drives on it, and tiles around it show it. */
import {
  Car,
  ChaseCamera,
  CombinedWorld,
  DriverControls,
  HeightWorld,
  MeshWorld,
  presets,
  TireEffects,
} from 'opencarjs';
import * as THREE from 'three';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const { smoothstep } = THREE.MathUtils;
const noise = new ImprovedNoise();
/** Smooth bumps from about -1 to 1. */
const bumps = (x: number, z: number, size: number): number => 1.6 * noise.noise(x / size, size, z / size);
/** The same number from 0 to 1 for the same place, every time. */
const random = (x: number, z: number): number => {
  const n = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return n - Math.floor(n);
};

// The road winds along z. The car asks for heights all the time, so this has to be quick.
const roadX = (z: number): number => 45 * Math.sin(z / 130) + 16 * Math.sin(z / 47);
const roadTurn = (z: number): number => (45 / 130) * Math.cos(z / 130) + (16 / 47) * Math.cos(z / 47);
/** Metres from the middle of the road, negative on its right. */
const beside = (x: number, z: number): number => (x - roadX(z)) / Math.hypot(1, roadTurn(z));
function height(x: number, z: number): number {
  const away = Math.abs(beside(x, z)),
    rough = 1.1 * bumps(x, z, 38) + 0.12 * bumps(x, z, 7),
    mountains = 38 + 30 * bumps(x, z, 120);
  return 9 * bumps(x, z, 210) + rough * smoothstep(away, 3, 24) + mountains * smoothstep(away, 35, 330);
}
const surface = (x: number, z: number): string => {
  const away = Math.abs(beside(x, z));
  return away < 3.2 ? 'dirt' : away < 4.5 ? 'gravel' : 'grass';
};

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
document.body.append(renderer.domElement);

// Far hills fade into the colour that the sky has right above them.
const haze = '#dccdb4',
  toSun = new THREE.Vector3(-0.75, 0.42, 0.5).normalize();
const canvas = Object.assign(document.createElement('canvas'), { width: 1024, height: 512 }),
  paint = canvas.getContext('2d')!,
  fill = (gradient: CanvasGradient, ...stops: [number, string][]): void => {
    for (const [at, color] of stops) gradient.addColorStop(at, color);
    paint.fillStyle = gradient;
    paint.fillRect(0, 0, 1024, 512);
  };
fill(paint.createLinearGradient(0, 0, 0, 512), [0, '#4b7fb0'], [0.3, '#93b2c6'], [0.49, haze], [0.52, '#6b6547']);
const sunX = 1024 * (0.5 + Math.atan2(toSun.z, toSun.x) / (2 * Math.PI)),
  sunY = 512 * (0.5 - Math.asin(toSun.y) / Math.PI);
// Twice, as its glow goes on across the edge of the picture.
for (const x of [sunX, sunX - 1024])
  fill(paint.createRadialGradient(x, sunY, 3, x, sunY, 190), [0, '#fff6dc'], [0.06, '#fff1ccaa'], [1, '#ffe9c000']);
const sky = new THREE.CanvasTexture(canvas);
sky.mapping = THREE.EquirectangularReflectionMapping;
sky.colorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = scene.environment = sky;
scene.fog = new THREE.Fog(haze, 30, 400);
const sun = new THREE.DirectionalLight('#ffdcae', 3.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.normalBias = 0.06;
Object.assign(sun.shadow.camera, { left: -50, right: 50, top: 50, bottom: -50, far: 220 });
scene.add(sun, sun.target);

// Grass, bare earth where it is steep, and a road with the tracks of other cars.
const soil = new THREE.MeshStandardMaterial({ roughness: 1 });
soil.onBeforeCompile = (shader) => {
  shader.vertexShader = `attribute float road; varying float vRoad, vUp; varying vec2 vPlace;
    ${shader.vertexShader}`.replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
    vRoad = road; vUp = normal.y; vPlace = (modelMatrix * vec4(position, 1.0)).xz;`,
  );
  shader.fragmentShader = `varying float vRoad, vUp; varying vec2 vPlace;
    float dots(vec2 p) { return fract(sin(dot(mod(p, 289.0), vec2(127.1, 311.7))) * 43758.5); }
    float clouds(vec2 p) {
      vec2 i = floor(p), f = smoothstep(0.0, 1.0, fract(p));
      return mix(mix(dots(i), dots(i + vec2(1, 0)), f.x), mix(dots(i + vec2(0, 1)), dots(i + vec2(1, 1)), f.x), f.y);
    }
    ${shader.fragmentShader}`.replace(
    '#include <color_fragment>',
    `float coarse = clouds(vPlace / 19.0), fine = 0.5 * clouds(vPlace * 1.3) + 0.5 * clouds(vPlace * 6.0);
    // Blades and pebbles, as long as they are larger than a pixel.
    vec2 pixel = fwidth(vPlace * 30.0);
    fine += (clouds(vPlace * 30.0) + clouds(vPlace.yx * 61.0) - 1.0) * 0.55 * smoothstep(1.2, 0.3, max(pixel.x, pixel.y));
    vec3 grass = mix(vec3(0.10, 0.14, 0.03), vec3(0.27, 0.24, 0.07), 0.65 * coarse + 0.35 * fine);
    vec3 earth = mix(vec3(0.16, 0.11, 0.07), vec3(0.30, 0.23, 0.15), fine);
    vec3 dirt = mix(vec3(0.27, 0.18, 0.10), vec3(0.42, 0.31, 0.19), fine);
    dirt *= 1.0 - 0.35 * smoothstep(0.5, 0.1, abs(abs(vRoad) - 0.9));
    grass = mix(earth, grass, smoothstep(0.78, 0.9, vUp + 0.1 * fine));
    diffuseColor.rgb = mix(dirt, grass, smoothstep(2.8, 4.4, abs(vRoad) + 1.4 * (fine - 0.5)));`,
  );
};
// Firs: a trunk to run into, and branches.
const trunk = new THREE.CylinderGeometry(0.16, 0.26, 3, 6, 1, true).translate(0, 1, 0),
  branches = mergeGeometries(
    [2, 1.5, 1].map((wide, i) => new THREE.ConeGeometry(wide, 3.2, 7).translate(0, 3.5 + 1.7 * i, 0)),
  ),
  bark = new THREE.MeshStandardMaterial({ color: '#4b3a2a', roughness: 1 }),
  needles = new THREE.MeshStandardMaterial({ color: '#2f4424', roughness: 1, flatShading: true });

const SIZE = 96,
  /** Tiles on each side of the one under the car. */
  REACH = 4;
const flat = new THREE.PlaneGeometry(SIZE, SIZE, 48, 48).rotateX(-Math.PI / 2);
function createTile(left: number, ahead: number): THREE.Mesh {
  const geometry = flat.clone(),
    { position, normal } = geometry.attributes as Record<'position' | 'normal', THREE.BufferAttribute>,
    road = new Float32Array(position.count),
    up = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) + left,
      z = position.getZ(i) + ahead;
    position.setY(i, height(x, z));
    up.set(height(x - 1, z) - height(x + 1, z), 2, height(x, z - 1) - height(x, z + 1)).normalize();
    normal.setXYZ(i, up.x, up.y, up.z);
    road[i] = beside(x, z);
  }
  geometry.setAttribute('road', new THREE.BufferAttribute(road, 1));
  geometry.computeBoundingSphere();
  const tile = new THREE.Mesh(geometry, soil);
  tile.position.set(left, 0, ahead);
  tile.receiveShadow = true;

  // Woods, but not on the road.
  const places: THREE.Matrix4[] = [];
  for (let i = -SIZE / 2; i < SIZE / 2; i += 8)
    for (let j = -SIZE / 2; j < SIZE / 2; j += 8) {
      const x = i + 7 * random(i + left, j + ahead),
        z = j + 7 * random(j + ahead, i + left),
        size = 0.7 + 0.8 * random(x, z);
      if (bumps(x + left, z + ahead, 90) > 0.2 && Math.abs(beside(x + left, z + ahead)) > 10)
        places.push(new THREE.Matrix4().makeScale(size, size, size).setPosition(x, height(x + left, z + ahead), z));
    }
  for (const [part, material] of [
    [trunk, bark],
    [branches, needles],
  ] as const) {
    const trees = new THREE.InstancedMesh(part, material, places.length);
    places.forEach((place, i) => trees.setMatrixAt(i, place));
    trees.castShadow = true;
    tile.add(trees);
  }
  return tile;
}

const land = new THREE.Group(),
  tiles = new Map<string, THREE.Mesh>(),
  center = new THREE.Vector3();
scene.add(land);
/** Builds the nearest tile that is missing, and takes away those far behind. Returns whether there was one to build. */
function extendLand(): boolean {
  for (const [key, tile] of tiles)
    if (tile.position.distanceTo(center) > SIZE * (REACH + 1.1) * Math.SQRT2) {
      tile.geometry.dispose();
      land.remove(tile);
      tiles.delete(key);
    }
  for (let ring = 0; ring <= REACH; ring++)
    for (let i = -ring; i <= ring; i++)
      for (let j = -ring; j <= ring; j++) {
        const x = center.x + i * SIZE,
          z = center.z + j * SIZE,
          key = `${x} ${z}`;
        if (tiles.has(key)) continue;
        tiles.set(key, createTile(x, z));
        land.add(tiles.get(key)!);
        return true;
      }
  return false;
}
while (extendLand());

// The ground needs no meshes. Trees do, and those around the car are enough.
const trees = new MeshWorld(land, {
  filter: (mesh) => mesh.geometry === trunk && mesh.parent!.position.distanceTo(center) < 1.5 * SIZE,
});
const car = new Car([presets.rally, { visuals: { headlights: false } }], {
  world: new CombinedWorld(new HeightWorld(height, { surface }), trees),
});
scene.add(car);
/** Puts the car back on the road, as far along as it is. */
const toRoad = (): void => {
  const { z } = car.position;
  car.reset({
    position: new THREE.Vector3(roadX(z), height(roadX(z), z) + 0.1, z),
    quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan(roadTurn(z))),
  });
};
toRoad();

// Dust, stones and the tracks that the car leaves.
const effects = new TireEffects();
effects.watch(car);
scene.add(effects);
const controls = new DriverControls({
  bindings: { road: { keys: ['KeyR'], pad: ['view'] }, camera: { keys: ['KeyV'], pad: ['rightBumper'] } },
  onAction: (action) => (action === 'road' ? toRoad() : chase.view++),
});

const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1500);
const chase = new ChaseCamera(camera);
const listener = new THREE.AudioListener();
camera.add(listener);
// Browsers only allow sound after a click or a key press.
addEventListener('click', () => void car.enableAudio(listener), { once: true });

// On a phone: hold to drive, slide sideways to steer, and use a second finger to brake.
let fingers = 0,
  from = 0,
  to = 0;
for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const)
  addEventListener(type, ({ touches }) => {
    to = touches[0]?.clientX ?? 0;
    if (fingers === 0 || touches.length < fingers) from = to;
    fingers = touches.length;
  });

const resize = (): void => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
addEventListener('resize', resize);
resize();

let before = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = Math.max(0, now - before) / 1000;
  before = now;
  controls.update(car, dt);
  // Braking on drives backwards once the car stands still.
  if (fingers > 0)
    Object.assign(car.input, { throttle: +(fingers === 1), brake: +(fingers > 1), steer: (to - from) / 80 });
  car.update(dt);

  // One tile per frame, so that none of them takes long.
  const { x, z } = car.position;
  if (Math.max(Math.abs(x - center.x), Math.abs(z - center.z)) > 0.6 * SIZE) {
    center.set(Math.round(x / SIZE) * SIZE, 0, Math.round(z / SIZE) * SIZE);
    trees.rebuild();
  }
  extendLand();

  effects.update(dt);
  chase.update(car, dt, controls.look);
  sun.target.position.copy(car.position);
  sun.position.copy(car.position).addScaledVector(toSun, 110);
  renderer.render(scene, camera);
});
