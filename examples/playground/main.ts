import {
  ACESFilmicToneMapping,
  AudioListener,
  DirectionalLight,
  Fog,
  HemisphereLight,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Quaternion,
  Scene,
  Timer,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { Car, MeshWorld, type PresetName, presets } from '../../src/index.js';
import { CameraRig } from './CameraRig.js';
import { type Action, Controls } from './controls.js';
import { Hud } from './hud/Hud.js';
import { Menu } from './hud/Menu.js';
import { createTabs } from './settings.js';
import { SkidEffects } from './SkidEffects.js';
import { createSky, createTrack } from './track.js';

const renderer = new WebGLRenderer({ antialias: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
renderer.toneMapping = ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);

const HORIZON = '#c5d8e6';
const scene = new Scene();
scene.background = createSky(HORIZON);
scene.fog = new Fog(HORIZON, 140, 420);
scene.environment = new PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.03).texture;
scene.environmentIntensity = 0.55;
scene.add(new HemisphereLight('#dfeaf2', '#6b6458', 0.9));
const SUN_OFFSET = new Vector3(-14, 24, 12);
const sun = new DirectionalLight('#fff1dc', 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 80 });
scene.add(sun, sun.target);

const camera = new PerspectiveCamera(50, 1, 0.05, 800),
  listener = new AudioListener();
camera.add(listener);

const track = createTrack();
scene.add(track);
const world = new MeshWorld(track);
const skids = new SkidEffects();
scene.add(skids);

let preset: PresetName = 'gt';
let volume = 1;
let car = new Car(presets.gt, { world });
scene.add(car);

const hud = new Hud(document.querySelector<HTMLElement>('#hud')!, track);

function choosePreset(name: PresetName): void {
  const { position, quaternion } = car;
  car.dispose();
  preset = name;
  // The new car takes the old one's place.
  car = new Car([presets[name], { audio: { masterVolume: volume } }], { world, position, quaternion });
  scene.add(car);
  if (soundWanted) void turnSoundOn();
}

/** Browsers allow sound after the first click or key press, so that is when the engine starts. */
let soundWanted = false;
async function turnSoundOn(): Promise<void> {
  const current = car;
  try {
    await current.enableAudio(listener);
  } catch (error) {
    // Another car replaced this one while it was loading. That one starts its own sound.
    if (current !== car) return;
    console.error(error);
    hud.say('Sound could not start. Reload to try again');
  }
}
for (const type of ['pointerdown', 'keydown'])
  addEventListener(type, () => {
    if (!soundWanted) {
      soundWanted = true;
      void turnSoundOn();
    } else if (listener.context.state === 'suspended') void listener.context.resume();
  });

const rig = new CameraRig(camera);
const reset = (): void => {
  car.reset({ position: new Vector3(), quaternion: new Quaternion() });
  rig.snap();
};
const repair = (): void => {
  car.repair();
  hud.say('Repaired');
};
const { telemetry } = hud;
const actions: Readonly<Record<Action, () => void>> = {
  shiftUp: () => car.shiftUp(),
  shiftDown: () => car.shiftDown(),
  camera: () => {
    rig.view++;
    hud.say(CameraRig.views[rig.view]!);
  },
  reset,
  repair,
  telemetry: () => (telemetry.page = telemetry.page === 0 ? 1 : 0),
  telemetryNext: () => (telemetry.page += 1),
  telemetryPrevious: () => (telemetry.page -= 1),
  menu: () => openMenu(),
};
const controls = new Controls({
  keys: window,
  gamepads: () => navigator.getGamepads(),
  onAction: (action) => actions[action](),
  onStep: (step) => menu.step(step),
  onDevice: (device) => {
    document.body.dataset['device'] = device;
    // A controller button does not count as permission for sound.
    if (device === 'gamepad' && listener.context.state === 'suspended') hud.say('Click once to turn the sound on');
  },
});

const menu = new Menu(
  document.querySelector<HTMLDialogElement>('#menu')!,
  createTabs({
    get car() {
      return car;
    },
    get preset() {
      return preset;
    },
    choosePreset,
    get volume() {
      return volume;
    },
    set volume(value: number) {
      volume = value;
      car.configure({ audio: { masterVolume: value } });
    },
    rig,
    hud,
    reset,
    repair,
  }),
  () => {
    controls.inMenu = false;
    document.body.classList.remove('in-menu');
  },
);
/** A car at speed freezes behind the menu. A parked one keeps running, so you see and hear what you change. */
let frozen = false;
function openMenu(): void {
  // Any direction counts: a car sliding sideways has no forward speed.
  frozen = car.simulation.body.velocity.length() > 1.5;
  controls.inMenu = true;
  document.body.classList.add('in-menu');
  menu.show();
}

function drive(dt: number): void {
  controls.update(car.input, dt);
  if (menu.open) car.input.handbrake = 1;
  // With a manual clutch the engine can stall. Pressing the clutch starts it again.
  const { drivetrain } = car.simulation;
  if (!drivetrain.ignition && car.input.clutch > 0.5) drivetrain.startEngine();
}

/** Looking back over the left shoulder puts the camera in front of the car. */
const SHOWROOM = { x: -0.5, y: -0.72 };
/** How far the picture moves aside for the menu, 0 to 1. */
let aside = 0;
function placePicture(): void {
  const shift = innerWidth > 900 ? -300 * aside : 0;
  if (shift === 0) camera.clearViewOffset();
  else camera.setViewOffset(innerWidth, innerHeight, shift, 0, innerWidth, innerHeight);
}
function makeRoom(dt: number): void {
  const wanted = +menu.open;
  if (aside === wanted) return;
  aside += (wanted - aside) * (1 - Math.exp(-dt / 0.09));
  if (Math.abs(aside - wanted) < 0.001) aside = wanted;
  placePicture();
}

function resize(): void {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  // Keep about 60 degrees from side to side on narrow windows, or the car fills them.
  const upright = (2 * Math.atan(Math.tan(Math.PI / 6) / camera.aspect) * 180) / Math.PI;
  camera.fov = Math.min(84, Math.max(50, upright));
  camera.updateProjectionMatrix();
  placePicture();
}
addEventListener('resize', resize);
resize();

const timer = new Timer();
timer.connect(document);
const hooks = { paused: false };
function frame(dt: number): void {
  const passed = menu.open && frozen ? 0 : dt;
  if (passed > 0) car.update(passed);
  // The menu shows the car from the front, except where you choose the camera.
  const showroom = menu.open && menu.current !== 'View' && rig.view < 2;
  document.body.classList.toggle('showroom', showroom);
  rig.update(car, showroom ? SHOWROOM : controls.look, dt);
  makeRoom(dt);
  sun.target.position.copy(car.position);
  sun.position.copy(car.position).add(SUN_OFFSET);
  skids.update(car, passed);
  hud.update(car, passed);
  renderer.render(scene, camera);
}
renderer.setAnimationLoop((time) => {
  timer.update(time);
  if (hooks.paused) return;
  // The first frame's timestamp can lie before the timer was made.
  const dt = Math.max(0, Math.min(0.1, timer.getDelta()));
  drive(dt);
  frame(dt);
});

// For the browser console and the screenshot script.
Object.assign(window, {
  opencar: {
    get car() {
      return car;
    },
    choosePreset,
    menu,
    openMenu,
    hud,
    controls,
    hooks,
    frame,
    camera,
    renderer,
    scene,
    listener,
    Vector3,
  },
});
