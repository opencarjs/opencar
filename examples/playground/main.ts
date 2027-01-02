import {
  ACESFilmicToneMapping,
  AudioListener,
  Box3,
  type BufferGeometry,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  type Mesh,
  type MeshBasicMaterial,
  type MeshStandardMaterial,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Timer,
  Vector3,
  WebGLRenderer,
} from 'three';

import {
  activeAero,
  AutoDriver,
  type BodyPart,
  Car,
  type CarCommand,
  type CarConfig,
  type CarConfigInput,
  type CarModel,
  type CarPart,
  feels,
  type Fluid,
  type HexColor,
  LooseParts,
  MeshWorld,
  popUpLights,
  presets,
  resolveCarConfig,
  Rewind,
  Route,
  Rumble,
  TireEffects,
} from '../../src/index.js';
import { CameraRig } from './CameraRig.js';
import { Circuit, ROAD } from './circuit.js';
import { conceptConfig, loadConceptCar } from './conceptCar.js';
import { type Action, Controls, lookWithMouse } from './controls.js';
import { GhostLaps } from './GhostLap.js';
import { Grass } from './Grass.js';
import { icon, makeOf, showPad } from './hud/glyphs.js';
import { Hud } from './hud/Hud.js';
import { Menu } from './hud/Menu.js';
import { QuickMenu } from './hud/QuickMenu.js';
import { LeakEffects } from './LeakEffects.js';
import { findStart, readTrack, UnusableTrack } from './ownTrack.js';
import { mirrors, Picture, shine } from './Picture.js';
import { Rivals } from './Rivals.js';
import { createScenery, START } from './scenery.js';
import { type CarName, createTabs, type Feel, type Stunt } from './settings.js';
import { pack, unpack } from './share.js';
import { Sky, type TimeOfDay } from './Sky.js';
import { TouchPad } from './TouchPad.js';
import { createTrack } from './track.js';
import { breeze } from './trees.js';
import { Weather, type WeatherName } from './Weather.js';

// The boards along the track are painted with it, and a canvas does not wait for fonts.
await Promise.race([
  document.fonts.load('italic 700 170px "Barlow Condensed"').catch(() => []),
  new Promise((resolve) => setTimeout(resolve, 3000)),
]);

const renderer = new WebGLRenderer({ antialias: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
renderer.toneMapping = ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.94;
document.body.prepend(renderer.domElement);

/** How each time of day looks. `sun` is where it stands, from the car. At night that is the moon. */
const TIMES = {
  day: {
    horizon: '#b3cadd',
    sky: 0.5,
    light: 3.1,
    color: '#fff1dc',
    shine: 0.85,
    road: 0,
    hills: '#ffffff',
    sun: new Vector3(-22, 38, 19),
  },
  evening: {
    horizon: '#e6c39c',
    sky: 0.8,
    light: 4.6,
    color: '#ffc08a',
    shine: 1.15,
    road: 0.12,
    hills: '#d6ab90',
    sun: new Vector3(-31, 10.5, 33),
  },
  night: {
    horizon: '#263a5c',
    sky: 0.5,
    light: 1.1,
    color: '#a9c4ff',
    shine: 0.26,
    road: 0.6,
    hills: '#1a1f2b',
    sun: new Vector3(-22, 38, 19),
  },
} as const satisfies Record<TimeOfDay, object>;
const scene = new Scene();
const mist = new Fog(TIMES.day.horizon, 160, 1150);
scene.fog = mist;
const sky = new HemisphereLight('#dfeaf2', '#6b6458');
scene.add(sky);
const sun = new DirectionalLight('#fff1dc', 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 110 });
scene.add(sun, sun.target);
const heaven = new Sky();
scene.add(heaven);
/** Mountains take no light, so they are dimmed by hand. */
const hazy: Mesh<BufferGeometry, MeshBasicMaterial>[] = [];
let time: TimeOfDay = 'day';
/** What the air looks like in the rain. */
const RAIN_HAZE = new Color('#8d979f'),
  tint = new Color(),
  OVERCAST = { day: 1, evening: 0.62, night: 0.045 } as const;
/** Lights the scene for the time of day, and for the clouds in front of it. */
function light(clouds: number): void {
  const { horizon, sky: glow, light: strength, color, shine: mirror, road, hills } = TIMES[time];
  mist.color.set(horizon).lerp(tint.copy(RAIN_HAZE).multiplyScalar(OVERCAST[time]), clouds * 0.9);
  mist.near = 160 - 130 * clouds;
  mist.far = 1150 - 560 * clouds;
  shine.value = road;
  // At night hardly anything is left that puddles could mirror.
  scene.environmentIntensity = mirror * (1 - (time === 'night' ? 0.6 : 0.1) * clouds);
  // Clouds scatter the light: shadows fade, and the sky does more of the work.
  sky.intensity = glow * (1 + 0.9 * clouds);
  sun.intensity = strength * (1 - 0.86 * clouds);
  sun.color.set(color);
  for (const mesh of hazy)
    mesh.material.color
      .copy(mesh.userData['day'] as Color)
      .multiply(tint.set(hills))
      .lerp(tint.copy(mist.color).multiplyScalar(0.62), clouds * 0.85);
}
/** The picture of another time may still be on its way. */
const relight = (): void => void heaven.load(renderer).then(() => (scene.environment = heaven.environment));
function setTime(name: TimeOfDay, clouds = 0): void {
  time = name;
  light(clouds);
  heaven.set(name, mist.color, TIMES[name].sun);
  relight();
}
setTime('day');
const picture = new Picture(renderer);
// Phones have many pixels and little power.
if (matchMedia('(pointer: coarse)').matches) picture.quality = 'plain';

const camera = new PerspectiveCamera(50, 1, 0.08, 2600),
  listener = hear();
if (listener) camera.add(listener);
/** Some browsers inside other apps have no sound at all. The car drives anyway. */
function hear(): AudioListener | null {
  try {
    return new AudioListener();
  } catch {
    return null;
  }
}

const weather = new Weather(listener);
scene.add(weather);

const circuit = new Circuit(),
  ourTrack = new Group().add(createTrack(), createScenery(circuit)),
  track = new Group().add(ourTrack);
scene.add(track);
track.traverse((object) => {
  if (!object.userData['haze']) return;
  const mesh = object as (typeof hazy)[number];
  mesh.userData['day'] = mesh.material.color.clone();
  hazy.push(mesh);
});
const world = new MeshWorld(track, { filter: (mesh) => mesh.userData['solid'] !== false });
const grass = new Grass(world);
scene.add(grass);
const skids = new TireEffects({ sparkLight: true });
scene.add(skids);
const loose = new LooseParts(world),
  leaks = new LeakEffects(world);
scene.add(loose, leaks);

let preset: CarName = 'gt';
let feel: Feel = 'real';
/** How much the steering holds back around the middle: 1 is not at all. */
let gentleness = 1.7;
const bend = (): CarConfigInput => ({
  steering: { curve: Array.from({ length: 11 }, (_, i) => [i / 10, (i / 10) ** gentleness] as const) },
});
/** What the car wears instead of the built-in body. */
let model: CarModel | null = null;
let volume = 1;
/** What the demo changes about every car. */
const DEMO: CarConfigInput = {
  // By day, the daytime running lights do.
  visuals: { headlights: false },
  // On wet roads, a red light flashes at the back.
  lights: { rainLight: { automatic: true } },
  // Off in the library, but worth seeing here.
  tireDamage: { flatSpots: true, wear: true, blowouts: true },
  // Six times as fast as usual, or a set of tires would outlast most visits.
  tires: { front: { wear: { rate: 0.25 } }, rear: { wear: { rate: 0.25 } } },
  // A full tank lasts about ten minutes of hard driving.
  fuel: { consumption: true, rate: 4 },
  bodyDamage: { panels: true, glass: true },
  // Slower than in the library, so that one crash does not end a visit.
  mechanicalDamage: {
    leaks: true,
    engine: true,
    gears: true,
    gearbox: true,
    clutch: true,
    differentials: true,
    rate: 0.35,
  },
};
/** What is fitted to the car, chosen in the menu. */
const extras = { wing: true, popUps: true };
/** Pop-up lights need a flat nose without lamps, and a wing needs a boot. */
const FITS = { wing: ['coupe', 'muscle'], popUps: ['coupe'] } as const;
const fits = (part: keyof typeof FITS, { visuals }: CarConfigInput): boolean =>
  (FITS[part] as readonly string[]).includes(visuals?.body ?? 'coupe');
const buildParts = (config: CarConfigInput): CarPart[] => [
  ...(extras.wing && fits('wing', config) ? [activeAero()] : []),
  ...(extras.popUps && fits('popUps', config) ? popUpLights() : []),
];
type AnyCar = Car<readonly CarPart[]>;
const layersOf = (config: CarConfigInput | readonly CarConfigInput[]): readonly CarConfigInput[] =>
  Array.isArray(config) ? (config as readonly CarConfigInput[]) : [config as CarConfigInput];
const buildCar = (config: CarConfigInput | readonly CarConfigInput[]): AnyCar =>
  // The wing and the pop-up lights are made for the built-in body.
  new Car(config, model ? { world, model } : { world, parts: buildParts(resolveCarConfig(...layersOf(config))) });
let car = buildCar([presets[preset], DEMO, bend()]);
scene.add(car);
const rivals = new Rivals(car, world, circuit);
// Phones have less power to spare.
rivals.amount = matchMedia('(pointer: coarse)').matches ? 1 : 3;
scene.add(rivals);

const hud = new Hud(document.querySelector<HTMLElement>('#hud')!, track, circuit);
const configOf = (name: CarName): CarConfigInput => (name === 'concept' ? conceptConfig : presets[name]);
const ghosts = new GhostLaps(
  hud.laps,
  () => describeCar(),
  (text) => {
    const saved = unpack(text, configOf);
    // The concept car is a file of its own, so its ghost borrows the looks of ours.
    return saved && [configOf(saved.car), saved.tuning];
  },
);
scene.add(ghosts);
const BODY_NAMES: Readonly<Record<BodyPart, string>> = {
  frontBumper: 'Front bumper',
  rearBumper: 'Rear bumper',
  leftMirror: 'Left mirror',
  rightMirror: 'Right mirror',
  windscreen: 'Windscreen',
  rearWindow: 'Rear window',
  leftWindow: 'Left windows',
  rightWindow: 'Right windows',
};
const WHEEL_NAMES = ['Front left', 'Front right', 'Rear left', 'Rear right'] as const;
const PART_NAMES: Readonly<Record<string, string>> = {
  wing: 'Rear wing',
  popUpLeft: 'Left headlight',
  popUpRight: 'Right headlight',
};
const FLUID_NAMES: Readonly<Record<Fluid, string>> = {
  coolant: 'Coolant',
  engineOil: 'Engine oil',
  transmissionFluid: 'Gearbox fluid',
  brakeFluid: 'Brake fluid',
  fuel: 'Fuel',
};
function listen(): void {
  const current = car;
  current.on('blowout', ({ wheel }) => {
    hud.warn(`${WHEEL_NAMES[wheel]} tire burst`);
  });
  current.on('tireLost', ({ wheel }) => {
    hud.warn(`${WHEEL_NAMES[wheel]} tire came off`);
  });
  current.on('bald', ({ wheel }) => hud.warn(`${WHEEL_NAMES[wheel]} tire is bald`));
  current.on('part', ({ part, to }) => {
    if (to === 'broken') hud.warn(`${PART_NAMES[part] ?? part} broken`);
  });
  current.on('bodyPart', ({ part, to }) => {
    const glass = part.startsWith('wind') || part.endsWith('Window');
    hud.warn(`${BODY_NAMES[part]} ${to === 'cracked' ? 'cracked' : glass ? 'broken' : 'came off'}`);
  });
  current.on('leak', ({ fluid }) => hud.warn(`${FLUID_NAMES[fluid]} is leaking`));
  current.on('refill', () => hud.say('Leaks sealed and filled up'));
  current.on('fuelLevel', ({ to }) => {
    if (to === 'low') hud.warn('Fuel is low');
  });
  // For what stops the car, the HUD has a note that stays.
  current.on('engineDamage', ({ condition }) => {
    if (condition === 'damaged') hud.warn('Engine damaged');
  });
  current.on('gearBreak', ({ gear }) => hud.warn(gear < 0 ? 'Reverse gear broken' : `Gear ${gear} broken`));
  current.on('gearboxDamage', ({ condition }) => {
    if (condition === 'damaged') hud.warn('Gearbox damaged');
  });
  current.on('clutchDamage', ({ condition }) => {
    if (condition === 'worn') hud.warn('Clutch is slipping');
  });
  current.on('differentialBreak', ({ differential }) =>
    hud.warn(`${differential[0]!.toUpperCase()}${differential.slice(1)} differential broken`),
  );
  current.on('aquaplaning', ({ axle }) => {
    if (axle === 'front') hud.warn('Aquaplaning');
  });
  current.on('blowover', ({ speed }) => hud.warn(`Blown over at ${(speed * 3.6).toFixed(0)} km/h`));
  current.on('rollover', ({ speed }) => hud.warn(`Rolled over at ${(speed * 3.6).toFixed(0)} km/h`));
  current.on('tireRepair', () => hud.say('New tires fitted'));
  current.on('flatSpot', ({ wheel }) => hud.warn(`${WHEEL_NAMES[wheel]} tire has a flat spot`));
}
listen();

/** Puts another car in the place of this one, with its lights switched the same way. */
function replaceCar(config: CarConfigInput | readonly CarConfigInput[], speed: number): void {
  const { position, quaternion } = car,
    { lights, wind, draft } = car.state.getState();
  // Throws before the old car is gone if this one cannot be built.
  resolveCarConfig(...layersOf(config));
  car.dispose();
  car = buildCar(config);
  // A lap with two cars is no lap.
  hud.laps.reset();
  ghosts.reset();
  rivals.replacePlayer(car);
  car.reset({ position, quaternion, speed });
  scene.add(car);
  listen();
  car.send(`headlights.${lights.headlights}`);
  car.send(`frontFog.${lights.frontFog}`);
  car.send(`rearFog.${lights.rearFog}`);
  car.send(`rainLight.${lights.rainLight}`);
  car.emit('wind', wind);
  car.emit('draft', { strength: draft });
  if (soundWanted) void turnSoundOn();
}
async function choosePreset(name: CarName): Promise<void> {
  const before = preset;
  if (name !== preset) tuning = {};
  preset = name;
  let next: CarModel | null = null;
  if (name === 'concept') {
    hud.say('Loading the concept car');
    try {
      next = await loadConceptCar();
    } catch (error) {
      console.error(error);
      if (preset === name) preset = before;
      hud.say('The concept car could not be loaded');
      menu.refresh();
      return;
    }
    // Another one was chosen in the meantime.
    if (preset !== name) return;
  }
  model = next;
  replaceCar(chosen(), 0);
  // Its model may have taken a while to load.
  menu.refresh();
}
/** What came with a link, until another car is chosen. */
let tuning: CarConfigInput = {};
/** The car as it is now, as short text. */
function describeCar(): string {
  return pack({ car: preset, feel, time, weather: weather.kind }, resolveCarConfig(...chosen({})), car.config);
}
/** Copies a link to exactly this car. */
async function share(): Promise<void> {
  const link = new URL(location.href);
  link.hash = describeCar();
  history.replaceState(null, '', link);
  try {
    await navigator.clipboard.writeText(link.href);
    hud.say('Link to this car copied');
  } catch {
    // Not every page may use the clipboard. The address bar has it as well.
    hud.say('The link is in the address bar');
  }
}
/** Everything that was chosen, on top of each other. */
function chosen(own = tuning): readonly CarConfigInput[] {
  return [configOf(preset), DEMO, feel === 'real' ? {} : feels[feel], bend(), own, { audio: { masterVolume: volume } }];
}
/** The chosen car without any changes, until another one is chosen. */
let stock: { readonly of: string; readonly config: CarConfig } | null = null;
function stockConfig(): CarConfig {
  const of = `${preset} ${feel}`;
  if (stock?.of !== of) stock = { of, config: resolveCarConfig(...chosen({})) };
  return stock.config;
}
function chooseFeel(name: Feel): void {
  feel = name;
  replaceCar(chosen(), car.speed);
}
/** Paints the car, whatever it wears. */
function paintCar(paint: HexColor): void {
  car.configure({ visuals: { paint } });
  model?.body.traverse((object) => {
    const { material } = object as Mesh<BufferGeometry, MeshStandardMaterial>;
    if (material?.name.startsWith('Paint 1')) material.color.set(paint);
  });
}
/** Fits or removes parts. Keeps the tuning and the speed, but the car comes back repaired. */
function refit(part: keyof typeof extras): void {
  replaceCar(car.config, car.speed);
  hud.say(extras[part] && (model || !fits(part, car.config)) ? 'That does not fit this car' : 'Refitted and repaired');
}

/** Browsers allow sound after the first click or key press, so that is when the engine starts. */
let soundWanted = false;
async function turnSoundOn(): Promise<void> {
  const current = car;
  try {
    if (listener) await current.enableAudio(listener);
  } catch (error) {
    // Another car replaced this one while it was loading. That one starts its own sound.
    if (current !== car) return;
    console.error(error);
    hud.say('Sound could not start. Reload to try again');
  }
}
// On phones, only lifting the finger counts as a click.
for (const type of ['pointerdown', 'pointerup', 'keydown'])
  addEventListener(type, () => {
    if (!soundWanted) {
      soundWanted = true;
      void turnSoundOn();
    } else if (listener?.context.state === 'suspended') void listener.context.resume();
  });

/** What the car does, in the hands of whoever has a controller. */
const rumble = new Rumble();
/** Drives the player's car around the circuit while it is switched on. */
let autopilot: AutoDriver | null = null,
  route: Route | null = null,
  driven: AnyCar | null = null;
const rig = new CameraRig(camera);
rig.shake = !matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Where a reset puts the car. */
let start = { position: circuit.place(START - 2, 0), quaternion: circuit.facing(START - 2) };
const reset = (): void => {
  car.reset(start);
  autopilot?.reset();
  rivals.reset();
  hud.laps.reset();
  ghosts.reset();
  rig.snap();
  picture.cut();
};
let rivalsBefore = rivals.amount,
  /** Where the ground ends. Below it there is only falling. */
  lowest = new Box3().setFromObject(ourTrack).min.y,
  asked = 0;
/** Exchanges the race track for one from a file, or brings ours back. */
async function useTrack(file: File | null): Promise<void> {
  const request = ++asked;
  try {
    if (file) {
      hud.say(`Reading ${file.name}`);
      // Lets the message show before the work begins.
      await new Promise((resolve) => setTimeout(resolve, 60));
      const own = await readTrack(file);
      // Something else was chosen while this was loading.
      if (request !== asked) return;
      if (ourTrack.parent) rivalsBefore = rivals.amount;
      rivals.amount = 0;
      track.clear();
      track.add(own.root);
      // Its roads get wet as ours do, with puddles where the car feels them.
      for (const { material } of own.roads)
        for (const each of Array.isArray(material) ? material : [material])
          if ('isMeshStandardMaterial' in each) mirrors(each, '0.0', '1.0', true);
      world.rebuild();
      grass.mow();
      start = findStart(own, world);
    } else {
      track.clear();
      track.add(ourTrack);
      world.rebuild();
      grass.mow();
      start = { position: circuit.place(START - 2, 0), quaternion: circuit.facing(START - 2) };
      rivals.amount = rivalsBefore;
    }
  } catch (error) {
    console.error(error);
    hud.say(error instanceof UnusableTrack ? error.message : 'This file could not be read. It has to be a .glb');
    return;
  }
  lowest = new Box3().setFromObject(track).min.y;
  rivals.onCircuit = hud.onCircuit = file === null;
  if (file) setAutopilot(false);
  reset();
  hud.say(file ? 'Drive!' : 'Back on our track');
}
const visitInfield = (): void => {
  car.reset({ position: new Vector3(0, 0, -30), quaternion: new Quaternion() });
  hud.laps.reset();
  ghosts.reset();
  rig.snap();
  picture.cut();
};
const repair = (): void => {
  car.repair();
  hud.say('Repaired');
};
const recover = (): void => {
  car.recover();
  rig.snap();
  picture.cut();
};
function stunt(kind: Stunt): void {
  const turned = (x: number, y: number, angle: number): Quaternion =>
    new Quaternion().setFromAxisAngle(new Vector3(x, y, 0), angle);
  const [position, quaternion, velocity] = {
    // The long straight has room to fly.
    blowover: [circuit.place(START + 26, 0).add(new Vector3(0, 0.5, 0)), turned(1, 0, -0.2), new Vector3(0, 0, 85)],
    // The gravel runs along z, so the car slides along it sideways.
    rollover: [new Vector3(26, 0.05, 6), turned(0, 1, Math.PI / 2), new Vector3(0, 0, 30)],
    kerb: [new Vector3(-3, 0, 20), turned(0, 1, 0), new Vector3(-20, 0, 0)],
    headOn: [new Vector3(0, 0, -30), turned(0, 1, 0), new Vector3(0, 0, 16)],
    sideOn: [new Vector3(0, 0, -30), turned(0, 1, 0), new Vector3(0, 0, 20)],
  }[kind] as [Vector3, Quaternion, Vector3];
  if (kind === 'headOn') rivals.stage(0.5, 0, Math.PI, 16);
  if (kind === 'sideOn') rivals.stage(-7, -12, Math.PI / 2, 7);
  car.reset({ position, quaternion });
  car.simulation.body.velocity.copy(velocity);
  hud.laps.reset();
  ghosts.reset();
  rig.snap();
  picture.cut();
  menu.close();
}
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
  recover,
  telemetry: () => telemetry.cycle(),
  telemetryNext: () => telemetry.turn(1),
  telemetryPrevious: () => telemetry.turn(-1),
  night: () => switchTime(after(['day', 'evening', 'night'], time)),
  quick: () => openQuickMenu(),
  menu: () => openMenu(),
};
/** The one that follows, and after the last one the first. */
const after = <T>(all: readonly T[], now: T): T => all[(all.indexOf(now) + 1) % all.length]!;
function switchTime(name: TimeOfDay): void {
  const on = name === 'night';
  setTime(name, weather.now.clouds);
  weather.brightness = name === 'night' ? 0.16 : name === 'evening' ? 0.75 : 1;
  skids.brightness = on ? 0.06 : 1;
  leaks.brightness = on ? 0.12 : 1;
  // Nobody wants to start the night in the dark.
  if (on && car.state.getState().lights.headlights === 'off') car.send('headlights.low');
}
function switchWeather(name: WeatherName): void {
  weather.change(name);
  if (name === 'rain' || name === 'storm') {
    hud.say(name === 'rain' ? 'It starts to rain' : 'A storm is coming');
    if (time !== 'day' && car.state.getState().lights.headlights === 'off') car.send('headlights.low');
  } else if (name === 'dry') hud.say('The road dries');
}
/** Browsers inside other apps may not have controllers, or not allow them. */
function readGamepads(): readonly (Gamepad | null)[] {
  try {
    return navigator.getGamepads();
  } catch {
    return [];
  }
}
const isCommand = (action: Action | CarCommand): action is CarCommand => action.includes('.');
const controls = new Controls({
  keys: window,
  gamepads: readGamepads,
  onAction: (action) => (isCommand(action) ? car.send(action) : actions[action]()),
  onStep: (step) => (quick.open ? quick : menu).step(step),
  onDevice: (device) => {
    document.body.dataset['device'] = device;
    if (device === 'gamepad') showPad(makeOf(controls.padName));
    // A controller button does not count as permission for sound.
    if (device === 'gamepad' && listener?.context.state === 'suspended') hud.say('Click once to turn the sound on');
  },
});
lookWithMouse(renderer.domElement, controls);
const touchPad = new TouchPad(controls, (action) => actions[action]());
document.querySelector('#hud')!.after(touchPad.element);
addEventListener('pointerdown', ({ pointerType }) => {
  if (pointerType === 'touch') controls.use('touch');
});
// Phones and tablets show their pedals right away.
if (matchMedia('(pointer: coarse)').matches) controls.use('touch');

/** A car at speed freezes behind the menu. A parked one keeps running, so you see and hear what you change. */
let frozen = false;
/** Hands the controls to a menu, or back to the car. */
function rest(on: boolean): void {
  // Any direction counts: a car sliding sideways has no forward speed.
  if (on) frozen = car.simulation.body.velocity.length() > 1.5;
  controls.inMenu = on;
  document.body.classList.toggle('in-menu', menu.open);
}
const WEATHERS = { dry: 'Dry', damp: 'Damp', rain: 'Rain', storm: 'Storm' } as const,
  TIMES_OF_DAY = { day: 'Day', evening: 'Evening', night: 'Night' } as const;
/** Clockwise from the top. What helps most often is chosen when the ring opens. */
const quick = new QuickMenu(
  [
    { label: 'Repair', icon: 'repair', run: repair },
    { label: 'Onto the wheels', icon: 'flip', run: recover },
    { label: 'Start line', icon: 'restart', run: reset },
    {
      label: 'Drives itself',
      icon: 'autopilot',
      state: () => (autopilot ? 'On' : 'Off'),
      run: () => setAutopilot(!autopilot),
    },
    {
      label: 'Telemetry',
      icon: 'telemetry',
      state: () => ({ off: 'Off', panel: 'Panel', full: 'Everything' })[telemetry.mode],
      run: () => telemetry.cycle(),
      stays: true,
    },
    {
      label: 'Hazard lights',
      icon: 'hazard',
      state: () => (car.state.getState().lights.indicators === 'hazard' ? 'On' : 'Off'),
      run: () => void car.send('indicators.hazard'),
      stays: true,
    },
    { label: 'Time of day', icon: 'time', state: () => TIMES_OF_DAY[time], run: actions.night, stays: true },
    {
      label: 'Weather',
      icon: 'weather',
      state: () => WEATHERS[weather.kind],
      run: () => switchWeather(after(Object.keys(WEATHERS) as WeatherName[], weather.kind)),
      stays: true,
    },
  ],
  () => {
    // In this order, or the stick that chose something would steer the car.
    rest(false);
    controls.pointing = false;
  },
);
document.body.append(quick.element);
function openQuickMenu(): void {
  quick.show(hud.needs === 'recover' ? 1 : 0);
  controls.pointing = true;
  rest(true);
}
hud.onHelp = (help) => actions[help]();
telemetry.onMode = (mode) => {
  controls.paging = mode !== 'off';
  document.body.dataset['telemetry'] = mode;
};

const menu = new Menu(
  document.querySelector<HTMLDialogElement>('#menu')!,
  createTabs({
    get car() {
      return car;
    },
    get stock() {
      return stockConfig();
    },
    resume: () => menu.close(),
    get preset() {
      return preset;
    },
    choosePreset: (name) => void choosePreset(name),
    get feel() {
      return feel;
    },
    get gentleness() {
      return gentleness;
    },
    set gentleness(value: number) {
      gentleness = value;
      car.configure(bend());
    },
    chooseFeel,
    paintCar,
    get volume() {
      return volume;
    },
    set volume(value: number) {
      volume = weather.volume = value;
      car.configure({ audio: { masterVolume: value } });
    },
    picture,
    get time() {
      return time;
    },
    set time(name: TimeOfDay) {
      switchTime(name);
    },
    get weather() {
      return weather.kind;
    },
    set weather(name: WeatherName) {
      switchWeather(name);
    },
    extras,
    rivals,
    refit,
    rig,
    hud,
    reset,
    visitInfield,
    useTrack: (file) => void useTrack(file),
    repair,
    recover,
    stunt,
    rumble,
    get autopilot() {
      return autopilot !== null;
    },
    set autopilot(on: boolean) {
      setAutopilot(on);
    },
    share: () => void share(),
    ghosts,
  }),
  () => rest(false),
);
lookWithMouse(document.querySelector<HTMLElement>('#menu .stage')!, controls);
document.querySelector('#menu-close')!.append(icon('close'));
showPad('xbox');
// A track may also be dropped anywhere on the page.
addEventListener('dragover', (event) => {
  event.preventDefault();
  document.body.classList.add('dropping');
});
addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) document.body.classList.remove('dropping');
});
addEventListener('drop', (event) => {
  event.preventDefault();
  document.body.classList.remove('dropping');
  const file = event.dataTransfer?.files[0];
  if (!file) return;
  menu.close();
  void useTrack(file);
});
function openMenu(): void {
  menu.show();
  rest(true);
  placePicture();
}

function setAutopilot(on: boolean): void {
  driven = null;
  if (!on) autopilot = null;
  else if (!hud.onCircuit) hud.say('It only knows our own track');
  else {
    route ??= new Route(
      circuit.points.map((p) => p.position),
      { closed: true, width: ROAD * 2, bank: circuit.leans },
    );
    driven = car;
    autopilot = new AutoDriver(car, route, { skill: 0.95 });
  }
}
function drive(dt: number): void {
  controls.update(car.input, dt);
  if (autopilot && !resting()) {
    const { throttle, brake, steer, handbrake } = car.input;
    if (Math.max(throttle, brake, Math.abs(steer), handbrake) > 0.3) {
      setAutopilot(false);
      hud.say('You drive');
    } else {
      // A new car needs a driver who knows it.
      if (driven !== car) setAutopilot(true);
      autopilot?.update(dt, rivals.cars);
    }
  }
  if (quick.open) quick.point(controls.stick);
  if (resting()) car.input.handbrake = 1;
  // With a manual clutch the engine can stall. Pressing the clutch starts it again.
  const { drivetrain } = car.simulation;
  if (!drivetrain.ignition && car.input.clutch > 0.5) drivetrain.startEngine();
}

/** Whether a menu is open. */
const resting = (): boolean => menu.open || quick.open;
/** Looking back over the left shoulder puts the camera in front of the car. */
const SHOWROOM = { x: -0.5, y: -0.72 };
/** How far the picture moves aside for the menu, 0 to 1. */
let aside = 0,
  /** How much of it the menu takes, in pixels. */
  covered = 0;
function placePicture(): void {
  if (menu.open) covered = menu.width;
  // On narrow screens the menu takes all of it, so there is no room to move to.
  const shift = innerWidth > 900 ? (-covered / 2) * aside : 0;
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

reset();

function resize(): void {
  // Phones have many pixels and little power.
  renderer.setPixelRatio(Math.min(devicePixelRatio, matchMedia('(pointer: coarse)').matches ? 1.5 : 2));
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
/** The last half minute of all cars. Starts over when a car is exchanged. */
let film = new Rewind([]),
  cast: readonly AnyCar[] = [],
  rewound = false,
  watched: (() => void)[] = [];
/** Seconds that the last frame took back. */
let back = 0;
function move(dt: number): void {
  back = 0;
  const now = [car, ...rivals.cars];
  if (now.length !== cast.length || now.some((c, i) => c !== cast[i])) {
    cast = now;
    film = new Rewind(cast, { seconds: 30 });
    loose.sweep();
    for (const stop of watched) stop();
    watched = cast.flatMap((each) => [loose.watch(each), skids.watch(each)]);
  }
  if (controls.rewinding) {
    if (!rewound) hud.say(film.available > 0.5 ? 'Rewinding' : 'Nothing to rewind');
    rewound = true;
    back = film.back(dt * 2) ? dt * 2 : 0;
    for (const each of cast) each.render(dt);
    return;
  }
  rewound = false;
  if (car.position.y < lowest - 25) {
    reset();
    hud.say('Back to the start');
  }
  // Moves the player's car too, because they can hit each other.
  rivals.update(dt);
  film.record(dt);
}
let clouded = false;
function frame(dt: number): void {
  const passed = resting() && frozen ? 0 : dt;
  if (passed > 0) move(passed);
  // The menu shows the car from the front, except where you choose the camera.
  const showroom = menu.open && menu.current !== 'Settings' && rig.view < 2;
  document.body.classList.toggle('showroom', showroom);
  // The right stick and the mouse walk around the car.
  const { look } = controls;
  rig.update(car, showroom && look.x === 0 && look.y === 0 ? SHOWROOM : look, dt, world);
  makeRoom(dt);
  sun.target.position.copy(car.position);
  sun.position.copy(car.position).add(TIMES[time].sun);
  skids.update(passed);
  rumble.update(car, passed, controls.gamepad);
  if (passed > 0) {
    loose.update(passed);
    leaks.update([car, ...rivals.cars], passed);
  }
  grass.visible = picture.quality === 'fine';
  breeze.value += passed * (1 + weather.now.clouds);
  if (weather.update(camera, [car, ...rivals.cars], passed)) light(weather.now.clouds);
  if (weather.now.clouds > 0 || clouded) {
    clouded = weather.now.clouds > 0;
    if (heaven.cover(weather.now.clouds, mist.color, breeze.value)) relight();
  }
  grass.update(camera.position, [car, ...rivals.cars], passed);
  hud.update(car, passed, rivals.cars, passed > 0 ? back : 0);
  if (passed > 0) ghosts.update(car, passed, back);
  draw(passed);
}
function draw(dt = 0): void {
  picture.draw(scene, camera, [car, ...rivals.cars], dt);
}
function loop(now: number): void {
  timer.update(now);
  if (hooks.paused) return;
  // The first frame's timestamp can lie before the timer was made.
  const dt = Math.max(0, Math.min(0.1, timer.getDelta()));
  drive(dt);
  frame(dt);
  keepUp(timer.getDelta());
}
/** Seconds that the last frames took, on average. */
let pace = 1 / 60,
  slow = -3;
/** Leaves the effects out where they make driving stutter. Whoever wants them back finds them in the menu. */
function keepUp(took: number): void {
  // A page that was in the background says nothing about the graphics card.
  if (picture.quality === 'plain' || slow === Infinity || took > 4) return;
  // One hiccup is forgotten soon, but a machine that takes this long for every picture is not.
  pace += (Math.min(took, 0.5) - pace) * 0.05;
  slow = slow < 0 ? slow + took : pace > 1 / 38 ? slow + took : 0;
  if (slow < 2) return;
  slow = Infinity;
  picture.quality = 'plain';
  hud.say('Effects are off, so that it runs smoothly');
}
// For the browser console and the screenshot script.
Object.assign(window, {
  opencar: {
    get car() {
      return car;
    },
    rivals,
    choosePreset,
    setTime: switchTime,
    setWeather: switchWeather,
    setAutopilot,
    drive,
    ghosts,
    weather,
    menu,
    quick,
    openMenu,
    openQuickMenu,
    hud,
    controls,
    hooks,
    circuit,
    useTrack,
    frame,
    draw,
    picture,
    grass,
    camera,
    renderer,
    scene,
    listener,
    Vector3,
  },
});

// Shaders compile in the background, so the page does not freeze. If that fails, they compile as they are needed.
try {
  await heaven.load(renderer);
  scene.environment = heaven.environment;
  await renderer.compileAsync(scene, camera);
} catch {
  // They will take their time on the first picture instead.
}
const shared = unpack(location.hash.slice(1), configOf);
if (shared) {
  feel = shared.feel;
  switchTime(shared.time);
  weather.change(shared.weather, true);
  preset = shared.car;
  ({ tuning } = shared);
  await choosePreset(shared.car);
}
// Draws everything once, also what stands behind the player. Otherwise the first menu, which looks at the car from the
// front, would stutter and swallow buttons while all of that goes to the graphics card.
const culled: Object3D[] = [];
scene.traverse((object) => {
  if (!object.frustumCulled) return;
  object.frustumCulled = false;
  culled.push(object);
});
frame(0);
for (const object of culled) object.frustumCulled = true;
picture.cut();
document.body.classList.remove('loading');
renderer.setAnimationLoop(loop);
