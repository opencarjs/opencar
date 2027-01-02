/** Several browser windows drive together. They talk through a BroadcastChannel, so this needs no server. */
import { Car, type CarConfigInput, CarGroup, MeshWorld, packCar, RemoteCar } from 'opencarjs';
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
for (const side of ['left', 'bottom'] as const) sun.shadow.camera[side] = -25;
for (const side of ['right', 'top'] as const) sun.shadow.camera[side] = 25;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);

const level = new THREE.Group();
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(1000, 1000).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: '#5d6670' }),
);
ground.receiveShadow = true;
const ramp = new THREE.Mesh(new THREE.BoxGeometry(6, 1, 12), new THREE.MeshStandardMaterial({ color: '#f2f3ee' }));
ramp.position.set(0, 0.4, 40);
ramp.rotation.x = -0.15;
level.add(ground, ramp, new THREE.GridHelper(1000, 100, '#8b949d', '#8b949d').translateY(0.01));
scene.add(level);

/** Every player gets a number, and everybody works out the same colour from it. */
const me = crypto.getRandomValues(new Uint32Array(1))[0]!;
const look = (player: number): CarConfigInput => ({
  visuals: { paint: `#${new THREE.Color().setHSL((player % 360) / 360, 0.8, 0.3).getHexString()}` },
  lights: { beams: { enabled: false } },
});

const start = new THREE.Vector3((Math.random() - 0.5) * 24, 0, (Math.random() - 0.5) * 24);
const car = new Car(look(me), { world: new MeshWorld(level), position: start });
scene.add(car);
/** In a group, your car can run into the others. Each player decides where their own car goes. */
const group = new CarGroup([car]);
const others = new Map<number, RemoteCar>();

// To play over the internet, change these two lines, and let the server pass each message on to all other players:
//   const line = Object.assign(new WebSocket('wss://your.server'), { binaryType: 'arraybuffer' as const });
//   const send = (message: Uint8Array<ArrayBuffer>) => line.readyState === line.OPEN && line.send(message);
const line = new BroadcastChannel('opencar');
const send = (message: Uint8Array<ArrayBuffer>): void => line.postMessage(message);

/** A message is the number of a player in four bytes, and then their car. Without a car, they are leaving. */
function write(packet: Uint8Array = new Uint8Array()): Uint8Array<ArrayBuffer> {
  const message = new Uint8Array(4 + packet.length);
  new DataView(message.buffer).setUint32(0, me);
  message.set(packet, 4);
  return message;
}
line.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
  const message = new Uint8Array(data);
  if (message.length < 4) return;
  const player = new DataView(message.buffer).getUint32(0);
  if (message.length === 4) return leave(player);
  const other = others.get(player) ?? new RemoteCar(look(player));
  // It says no to anything that is not a car, so nobody can join with that.
  if (other.receive(message.subarray(4))) join(player, other);
};

const status = document.querySelector('[role=status]')!;
const count = (): void => {
  status.textContent =
    others.size === 0 ? 'Nobody else is here yet.' : `${others.size + 1} cars are here. Try to touch another one.`;
};
function join(player: number, other: RemoteCar): void {
  if (others.has(player)) return;
  others.set(player, other);
  scene.add(other);
  group.add(other);
  if (sound) listen(other);
  count();
}
function leave(player: number): void {
  const other = others.get(player);
  if (!other) return;
  others.delete(player);
  group.remove(other);
  other.dispose();
  count();
}
addEventListener('pagehide', () => send(write()));

const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1500);
camera.position.copy(start).add(new THREE.Vector3(0, 4, -10));
const listener = new THREE.AudioListener();
camera.add(listener);
let sound = false;
/** A car may leave while its sound is still loading. */
const listen = (each: Car): void => void each.enableAudio(listener).catch(() => undefined);
// Browsers only allow sound after a click or a key press.
addEventListener(
  'click',
  () => {
    sound = true;
    for (const each of [car, ...others.values()]) listen(each);
  },
  { once: true },
);

document.querySelector('button')!.addEventListener('click', (event) => {
  const { availWidth, availHeight } = screen;
  open(location.href, '_blank', `popup,width=${availWidth / 2},height=${availHeight},left=${availWidth / 2},top=0`);
  // Or Space would press it again.
  (event.currentTarget as HTMLButtonElement).blur();
});

const keys = new Set<string>();
addEventListener('keydown', (event) => {
  keys.add(event.code);
  if (event.code === 'KeyR') car.reset({ position: start });
});
addEventListener('keyup', (event) => keys.delete(event.code));
// Keys that are let go in the other window are never heard of here.
addEventListener('blur', () => keys.clear());
const held = (...codes: string[]): number => (codes.some((code) => keys.has(code)) ? 1 : 0);

const resize = (): void => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
addEventListener('resize', resize);
resize();

const behind = new THREE.Vector3();
let before = performance.now(),
  sent = 0;
renderer.setAnimationLoop((now) => {
  const dt = Math.max(0, now - before) / 1000;
  before = now;

  car.input.throttle = held('ArrowUp', 'KeyW');
  car.input.brake = held('ArrowDown', 'KeyS'); // drives backwards once the car stands still
  car.input.steer = held('ArrowRight', 'KeyD') - held('ArrowLeft', 'KeyA');
  car.input.handbrake = held('Space');
  // Moves this car, and shows the others where their players have them.
  group.update(dt);
  if (car.position.y < -10) car.reset({ position: start });

  // About 20 times a second. More often makes the others a little quicker to follow.
  if (now - sent > 45) {
    sent = now;
    send(write(packCar(car, now / 1000)));
  }
  // Their window was closed the hard way, or cannot be seen. If they come back, so does their car.
  for (const [player, other] of others) if (other.silentFor > 5) leave(player);

  behind.set(0, 2.4, -6.5).applyQuaternion(car.quaternion).add(car.position);
  behind.y = Math.max(behind.y, car.position.y + 1.5);
  camera.position.lerp(behind, 1 - Math.exp(-6 * dt));
  camera.lookAt(car.position.x, car.position.y + 1, car.position.z);
  sun.target.position.copy(car.position);
  sun.position.copy(car.position).add(behind.set(8, 20, -6));
  renderer.render(scene, camera);
});
