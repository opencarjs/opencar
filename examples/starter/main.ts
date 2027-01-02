/** Everything a first scene needs: ground, light, a car, controls, a camera that follows, skid marks and sound. */
import { Car, ChaseCamera, DriverControls, MeshWorld, TireEffects } from 'opencarjs';
import * as THREE from 'three';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
document.body.append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#b9cfe0');
scene.add(new THREE.HemisphereLight('#ffffff', '#77808a', 2));
const sun = new THREE.DirectionalLight('#ffffff', 3);
sun.castShadow = true;
scene.add(sun, sun.target);

// Whatever is in the level can be driven on, or into.
const level = new THREE.Group();
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(1000, 1000).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: '#5d6670' }),
);
ground.receiveShadow = true;
const ramp = new THREE.Mesh(new THREE.BoxGeometry(6, 1, 12), new THREE.MeshStandardMaterial({ color: '#d9126a' }));
ramp.position.set(0, 0.4, 40);
ramp.rotation.x = -0.15;
level.add(ground, ramp, new THREE.GridHelper(1000, 100, '#8b949d', '#8b949d').translateY(0.01));
scene.add(level);

const car = new Car({}, { world: new MeshWorld(level) });
scene.add(car);

// Skid marks, smoke and dust.
const effects = new TireEffects();
effects.watch(car);
scene.add(effects);

// WASD or arrows, Space for the handbrake, or a controller, which also shakes. Anything else you name yourself.
const controls = new DriverControls({
  bindings: { reset: { keys: ['KeyR'], pad: ['view'] }, camera: { keys: ['KeyV'], pad: ['rightBumper'] } },
  onAction: (action) => (action === 'reset' ? car.reset() : chase.view++),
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
  // Over the edge of the world.
  if (car.position.y < -10) car.reset({ position: new THREE.Vector3() });

  effects.update(dt);
  chase.update(car, dt, controls.look);
  sun.target.position.copy(car.position);
  sun.position.copy(car.position).add({ x: 8, y: 20, z: -6 });
  renderer.render(scene, camera);
});
