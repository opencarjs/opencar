import {
  ACESFilmicToneMapping,
  AudioListener,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Timer,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GUI } from 'three/addons/libs/lil-gui.module.min.js';

import {
  Car,
  type CarConfigInput,
  type EngineModelId,
  engineModels,
  MeshWorld,
  type PresetName,
  presets,
} from '../../src/index.js';
import { createTrack } from './track.js';

const renderer = new WebGLRenderer({ antialias: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
renderer.toneMapping = ACESFilmicToneMapping;
document.body.prepend(renderer.domElement);

const scene = new Scene();
scene.background = new Color('#b9c6cf');
scene.fog = new Fog('#b9c6cf', 120, 380);
scene.environment = new PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.03).texture;
scene.environmentIntensity = 0.55;
scene.add(new HemisphereLight('#dfeaf2', '#6b6458', 0.9));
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

const choice: { preset: PresetName; engine: EngineModelId } = { preset: 'gt', engine: 'turbo-straight-six' };
/** 0 chase, 1 bonnet, 2 front corner. */
let view = 0;
let car = new Car(presets.gt, { world });
scene.add(car);

/** Set by the click, not by the sound being ready, so a preset chosen while it loads gets sound too. */
let soundWanted = false;

async function choosePreset(name: PresetName): Promise<void> {
  car.dispose();
  car = new Car(presets[name], { world });
  scene.add(car);
  choice.engine = car.config.audio.engine.model;
  buildGui();
  if (soundWanted) await turnSoundOn();
}

const button = document.querySelector<HTMLButtonElement>('#sound')!;
async function turnSoundOn(): Promise<void> {
  const current = car;
  button.disabled = true;
  button.textContent = 'Starting the engine…';
  try {
    await current.enableAudio(listener);
    if (current === car) button.textContent = 'Sound is on';
  } catch (error) {
    // Another preset replaced this car while it was loading. That one starts its own sound.
    if (current !== car) return;
    console.error(error);
    button.disabled = false;
    soundWanted = false;
    button.textContent = 'Sound failed. Try again';
  }
}
button.addEventListener('click', () => {
  soundWanted = true;
  void turnSoundOn();
  button.blur();
});

let gui: GUI | null = null;
/** Every slider goes through `car.configure`, the same call a game would use. */
function buildGui(): void {
  gui?.destroy();
  gui = new GUI({ title: 'Car config' });
  gui
    .add(choice, 'preset', Object.keys(presets) as PresetName[])
    .onChange((name: PresetName) => void choosePreset(name));
  gui
    .add(
      choice,
      'engine',
      Object.fromEntries(Object.entries(engineModels).map(([id, name]) => [name, id])) as Record<string, EngineModelId>,
    )
    .name('engine sound')
    .onChange((model: EngineModelId) => car.configure({ audio: { engine: { model } } }));
  const slider = (
    folder: GUI,
    name: string,
    value: number,
    min: number,
    max: number,
    change: (v: number) => CarConfigInput,
  ): void =>
    void folder
      .add({ value }, 'value', min, max)
      .name(name)
      .onChange((v: number) => car.configure(change(v)));
  const c = car.config;
  const tires = gui.addFolder('Tires');
  slider(tires, 'front grip', c.tires.front.lateralGrip, 0.2, 2, (v) => ({
    tires: { front: { lateralGrip: v, longitudinalGrip: v * 1.04 } },
  }));
  slider(tires, 'rear grip', c.tires.rear.lateralGrip, 0.2, 2, (v) => ({
    tires: { rear: { lateralGrip: v, longitudinalGrip: v * 1.04 } },
  }));
  slider(tires, 'sliding grip', c.tires.rear.slidingGrip, 0.4, 0.98, (v) => ({
    tires: { front: { slidingGrip: v }, rear: { slidingGrip: v } },
  }));
  const suspension = gui.addFolder('Suspension');
  slider(suspension, 'springs', c.suspension.front.springRate, 12_000, 120_000, (v) => ({
    suspension: { front: { springRate: v }, rear: { springRate: v } },
  }));
  slider(suspension, 'ride height', c.suspension.front.rideHeight, -0.06, 0.2, (v) => ({
    suspension: { front: { rideHeight: v }, rear: { rideHeight: v } },
  }));
  const brakes = gui.addFolder('Brakes');
  slider(brakes, 'disc mass', c.brakes.front.discMass, 0.5, 15, (v) => ({
    brakes: { front: { discMass: v }, rear: { discMass: v } },
  }));
  slider(brakes, 'glow starts at', c.brakes.glow.startTemperature, 50, 800, (v) => ({
    brakes: { glow: { startTemperature: v } },
  }));
  brakes
    .add({ fade: c.brakes.fade.enabled }, 'fade')
    .onChange((enabled: boolean) => car.configure({ brakes: { fade: { enabled } } }));
  const body = gui.addFolder('Soft body');
  slider(body, 'crush strength', c.softBody.crushStrength, 30_000, 800_000, (v) => ({
    softBody: { crushStrength: v },
  }));
  slider(body, 'creases', c.softBody.creaseDepth, 0, 0.15, (v) => ({ softBody: { creaseDepth: v } }));
  const assists = gui.addFolder('Assists');
  for (const key of ['abs', 'tractionControl', 'stabilityControl'] as const)
    assists.add({ [key]: c.assists[key] }, key).onChange((v: boolean) => car.configure({ assists: { [key]: v } }));
  assists
    .add({ manual: c.transmission.mode === 'manual' }, 'manual')
    .name('manual gearbox')
    .onChange((v: boolean) => car.configure({ transmission: { mode: v ? 'manual' : 'automatic' } }));
  gui
    .addColor({ paint: c.visuals.paint }, 'paint')
    .onFinishChange((paint: `#${string}`) => car.configure({ visuals: { paint } }));
  gui.folders.forEach((f) => f.close());
}
buildGui();

const held = new Set<string>();
addEventListener('keydown', (e) => {
  if (e.repeat || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  held.add(e.code);
  if (e.code === 'KeyE') car.shiftUp();
  if (e.code === 'KeyQ') car.shiftDown();
  if (e.code === 'KeyF') car.repair();
  if (e.code === 'KeyC') view = (view + 1) % 3;
  if (e.code === 'KeyR') car.reset({ position: new Vector3(), quaternion: car.quaternion.clone().identity() });
  if (e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', (e) => held.delete(e.code));
addEventListener('blur', () => held.clear());

function readControls(dt: number): void {
  const key = (...codes: string[]): number => +codes.some((c) => held.has(c));
  const pad = navigator.getGamepads().find((p) => p?.mapping === 'standard');
  const towards = (now: number, target: number, rate: number): number =>
    now + Math.max(-rate * dt, Math.min(rate * dt, target - now));
  const { input } = car,
    stick = pad && Math.abs(pad.axes[0]!) > 0.08 ? pad.axes[0]! : 0;
  // Keys are on or off, so ease them like a foot would.
  input.throttle = towards(input.throttle, Math.max(key('KeyW', 'ArrowUp'), pad?.buttons[7]?.value ?? 0), 6);
  input.brake = towards(input.brake, Math.max(key('KeyS', 'ArrowDown'), pad?.buttons[6]?.value ?? 0), 7);
  input.steer = towards(input.steer, stick || key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft'), 4.5);
  input.handbrake = Math.max(key('Space'), +(pad?.buttons[0]?.pressed ?? false));
}

const eye = new Vector3(0, 2.2, -7),
  goal = new Vector3(),
  look = new Vector3();
function moveCamera(dt: number): void {
  if (view === 1) {
    camera.position.copy(car.localToWorld(goal.set(0, 1.05, 0.9)));
    camera.quaternion.copy(car.quaternion);
    camera.rotateY(Math.PI);
    return;
  }
  const heading = look.set(0, 0, 1).applyQuaternion(car.quaternion).setY(0).normalize();
  if (view === 0)
    goal
      .copy(car.position)
      .addScaledVector(heading, -6.4)
      .setY(car.position.y + 2.1);
  else goal.copy(car.position).add(look.set(-4.2, 1.1, 3.4).applyQuaternion(car.quaternion));
  eye.lerp(goal, 1 - Math.exp(-dt * 7));
  camera.position.copy(eye);
  camera.lookAt(look.copy(car.position).setY(car.position.y + 0.75));
}

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const cells = (id: string): NodeListOf<HTMLElement> => $(id).querySelectorAll('td');
const table = { load: cells('load'), slip: cells('slip'), tire: cells('tire'), disc: cells('disc') };
function drawDash(): void {
  const { wheels, softBody } = car.simulation;
  $('speed').textContent = Math.abs(car.speed * 3.6).toFixed(0);
  $('gear').textContent = car.gear < 0 ? 'R' : car.gear === 0 ? 'N' : String(car.gear);
  $('rpm').textContent = `${(Math.round(car.rpm / 10) * 10).toFixed(0)} rpm`;
  const share = car.rpm / car.config.engine.limiterRpm;
  $('revs').className = share > 0.93 ? 'red' : '';
  ($('revs').firstElementChild as HTMLElement).style.transform = `scaleX(${Math.min(1, share)})`;
  $('damage').textContent =
    softBody && softBody.maxDamage > 0.005 ? `crushed ${(softBody.maxDamage * 100).toFixed(0)} cm` : 'no damage';
  wheels.forEach((w, i) => {
    table.load[i]!.textContent = (w.load / 1000).toFixed(1);
    table.slip[i]!.textContent = w.tire.slip.toFixed(1);
    table.tire[i]!.textContent = w.tire.temperature.toFixed(0);
    table.disc[i]!.textContent = w.brakeTemperature.toFixed(0);
  });
}

function resize(): void {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const timer = new Timer();
timer.connect(document);
const hooks = { paused: false };
function frame(dt: number): void {
  car.update(dt);
  moveCamera(dt);
  sun.target.position.copy(car.position);
  sun.position.copy(car.position).add(look.set(-14, 24, 12));
  drawDash();
  renderer.render(scene, camera);
}
renderer.setAnimationLoop((time) => {
  timer.update(time);
  if (hooks.paused) return;
  // The first frame's timestamp can lie before the timer was made.
  const dt = Math.max(0, Math.min(0.1, timer.getDelta()));
  readControls(dt);
  frame(dt);
});

// For the browser console and the screenshot script.
Object.assign(window, {
  opencar: {
    get car() {
      return car;
    },
    choosePreset,
    hooks,
    frame,
    camera,
    renderer,
    scene,
    listener,
    Vector3,
  },
});
