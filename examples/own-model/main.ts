/** Puts opencar under a model of your own. See ../playground/conceptCar.ts for all that is possible. */
import { Car, MeshWorld } from 'opencarjs';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import file from '../playground/models/concept.glb';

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
const wall = new THREE.Mesh(new THREE.BoxGeometry(14, 3, 1), new THREE.MeshStandardMaterial({ color: '#a7adb3' }));
wall.position.set(0, 1.5, 70);
level.add(ground, wall, new THREE.GridHelper(1000, 100, '#8b949d', '#8b949d').translateY(0.01));
scene.add(level);

// The model has to face +Z, with its wheels' lowest points at y = 0.
const { scene: body } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(file);
const find = (name: string): THREE.Object3D => {
  const found = body.getObjectByName(name);
  if (!found) throw new Error(`The model has no "${name}"`);
  return found;
};
const four = (name: (corner: string) => string) =>
  // Always in this order: front left, front right, rear left, rear right.
  [find(name('FrontL')), find(name('FrontR')), find(name('RearL')), find(name('RearR'))] as const;
const wheels = four((corner) => `Wheel${corner}`);
// This model was saved with its front wheels turned.
for (const wheel of wheels) wheel.quaternion.identity();

body.traverse((object) => {
  object.castShadow = object.receiveShadow = true;
});

// Tell the physics how big the car is. Everything else has defaults.
const car = new Car(
  {
    chassis: {
      mass: 1390,
      wheelbase: 2.8,
      trackFront: 1.955,
      trackRear: 1.965,
      length: 4.36,
      width: 2.2,
      height: 1.15,
    },
    tires: { front: { radius: 0.384 }, rear: { radius: 0.384 } },
    audio: { engine: { model: 'exotic-v10' } },
    // These let parts come off and glass break. They are off unless you ask for them.
    bodyDamage: { panels: true, glass: true },
  },
  {
    world: new MeshWorld(level),
    model: {
      body: new THREE.Group().add(body),
      wheels,
      calipers: four((corner) => `Wheel${corner}BrakePad`),
      lamps: {
        lowBeam: find('BodyHeadlights') as THREE.Mesh,
        tail: find('BodyTaillights') as THREE.Mesh,
        brake: find('BodyTaillights') as THREE.Mesh,
      },
      bodyParts: {
        frontBumper: find('BodyHood'),
        windscreen: find('BodyWindshield'),
        leftMirror: find('BodyDoorLMirror'),
        rightMirror: find('BodyDoorRMirror'),
      },
    },
  },
);
scene.add(car);
car.send('headlights.low');

const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1500);
const listener = new THREE.AudioListener();
camera.add(listener);
// Browsers only allow sound after a click or a key press.
addEventListener('click', () => void car.enableAudio(listener), { once: true });

const keys = new Set<string>();
addEventListener('keydown', (event) => {
  keys.add(event.code);
  if (event.code === 'KeyR') car.repair();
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
