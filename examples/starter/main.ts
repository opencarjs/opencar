/** Everything a first scene needs: ground, light, a car, keys, a camera that follows, and sound. */
import { Car, MeshWorld } from 'opencarjs';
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

const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1500);
const listener = new THREE.AudioListener();
camera.add(listener);
// Browsers only allow sound after a click or a key press.
addEventListener('click', () => void car.enableAudio(listener), { once: true });

const keys = new Set<string>();
addEventListener('keydown', (event) => {
  keys.add(event.code);
  if (event.code === 'KeyR') car.reset();
});
addEventListener('keyup', (event) => keys.delete(event.code));
const held = (...codes: string[]): number => (codes.some((code) => keys.has(code)) ? 1 : 0);

// On a phone: hold to drive, slide sideways to steer, and use a second finger to brake.
const fingers = new Map<number, { from: number; to: number }>();
addEventListener('pointerdown', ({ pointerType, pointerId, clientX }) => {
  if (pointerType === 'touch') fingers.set(pointerId, { from: clientX, to: clientX });
});
addEventListener('pointermove', ({ pointerId, clientX }) => {
  const finger = fingers.get(pointerId);
  if (finger) finger.to = clientX;
});
for (const type of ['pointerup', 'pointercancel'] as const)
  addEventListener(type, ({ pointerId }) => fingers.delete(pointerId));

const resize = (): void => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
addEventListener('resize', resize);
resize();

const behind = new THREE.Vector3();
let before = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = Math.max(0, now - before) / 1000;
  before = now;

  const [finger] = fingers.values();
  car.input.throttle = finger && fingers.size === 1 ? 1 : held('ArrowUp', 'KeyW');
  car.input.brake = fingers.size > 1 ? 1 : held('ArrowDown', 'KeyS'); // drives backwards once the car stands still
  car.input.steer = finger ? (finger.to - finger.from) / 80 : held('ArrowRight', 'KeyD') - held('ArrowLeft', 'KeyA');
  car.input.handbrake = held('Space');
  car.update(dt);

  // Over the edge of the world.
  if (car.position.y < -10) car.reset({ position: new THREE.Vector3() });

  behind.set(0, 2.4, -6.5).applyQuaternion(car.quaternion).add(car.position);
  behind.y = Math.max(behind.y, car.position.y + 1.5);
  camera.position.lerp(behind, 1 - Math.exp(-6 * dt));
  camera.lookAt(car.position.x, car.position.y + 1, car.position.z);
  sun.target.position.copy(car.position);
  sun.position.copy(car.position).add(behind.set(8, 20, -6));
  renderer.render(scene, camera);
});
