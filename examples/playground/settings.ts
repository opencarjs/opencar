import {
  type AwdSystemName,
  awdSystems,
  type Car,
  type CarConfig,
  type CarConfigInput,
  type CarPart,
  defaultCarConfig,
  type DriveLayout,
  type EngineModelId,
  engineModels,
  type EnginePosition,
  type FeelName,
  type HexColor,
  type PresetName,
  presets,
  type SuspensionType,
  type WheelIndex,
} from '../../src/index.js';
import { CameraRig } from './CameraRig.js';
import { BINDINGS } from './controls.js';
import type { GhostLaps } from './GhostLap.js';
import type { Units } from './hud/Dial.js';
import type { Hud } from './hud/Hud.js';
import type { ChoiceRow, RangeRow, Row, Tab, ToggleRow } from './hud/Menu.js';
import { TELEMETRY_PAGES } from './hud/Telemetry.js';
import type { Picture, Quality } from './Picture.js';
import type { RivalMode, Rivals } from './Rivals.js';
import type { TimeOfDay } from './Sky.js';
import type { WeatherName } from './Weather.js';

const PAINTS = {
  '#c8281e': 'Signal red',
  '#e0701a': 'Burnt orange',
  '#e6b91e': 'Solar yellow',
  '#1f7a4a': 'Racing green',
  '#1f6fd6': 'Coastal blue',
  '#6a3fb5': 'Ultraviolet',
  '#f2f3ee': 'Chalk white',
  '#8e959c': 'Silver',
  '#22262c': 'Graphite',
} as const;

/** What `awd` means without one of the systems. */
const PLAIN_AWD = {
  frontTorqueSplit: 0.4,
  centerDifferential: { type: 'limitedSlip', preload: 50, powerLock: 0.3, coastLock: 0.2 },
} as const;
type Drive = AwdSystemName | DriveLayout;
const DRIVES: readonly { value: Drive; label: string }[] = [
  { value: 'rwd', label: 'Rear wheels' },
  { value: 'fwd', label: 'Front wheels' },
  { value: 'awd', label: 'All wheels' },
  { value: 'torqueSensing', label: 'AWD, like quattro' },
  { value: 'balanced', label: 'AWD, like 4MATIC' },
  { value: 'fullyVariable', label: 'AWD, like 4MATIC+' },
  { value: 'rearBiased', label: 'AWD, like xDrive' },
  { value: 'slipDriven', label: 'AWD, like a 1996 GT-R' },
  { value: 'launchReady', label: 'AWD, like a 2010 GT-R' },
];
/** Which of them the car has. */
function driveOf({ drivetrain: d }: CarConfig): Drive {
  if (d.layout !== 'awd') return d.layout;
  const known = (Object.keys(awdSystems) as AwdSystemName[]).find((name) => {
    const { drivetrain: own }: CarConfigInput = awdSystems[name],
      { type, powerLock = d.centerDifferential.powerLock } = own.centerDifferential!,
      most = own.centerClutch?.maxTorque ?? d.centerClutch.maxTorque;
    return (
      own.frontTorqueSplit === d.frontTorqueSplit &&
      type === d.centerDifferential.type &&
      powerLock === d.centerDifferential.powerLock &&
      most === d.centerClutch.maxTorque
    );
  });
  return known ?? 'awd';
}

const SUSPENSIONS: readonly { value: SuspensionType; label: string }[] = [
  { value: 'independent', label: 'Independent' },
  { value: 'macPherson', label: 'MacPherson strut' },
  { value: 'doubleWishbone', label: 'Double wishbone' },
  { value: 'multiLink', label: 'Multi-link' },
  { value: 'solidAxle', label: 'Solid axle' },
  { value: 'leafSpring', label: 'Leaf springs' },
];

export type CarName = PresetName | 'concept';
export type Feel = FeelName | 'real';
export type Stunt = 'blowover' | 'rollover' | 'kerb' | 'headOn' | 'sideOn';

export interface Game {
  readonly car: Car<readonly CarPart[]>;
  readonly preset: CarName;
  choosePreset(name: CarName): void;
  paintCar(paint: HexColor): void;
  readonly feel: Feel;
  chooseFeel(name: Feel): void;
  /** 1 turns the wheels as far as the stick, more holds back around the middle. */
  gentleness: number;
  /** 0 to 1. */
  volume: number;
  readonly rig: CameraRig;
  readonly hud: Hud;
  time: TimeOfDay;
  weather: WeatherName;
  /** Occlusion, reflections, glow and blur, or none of them. */
  readonly picture: Picture;
  /** What is fitted to the car. Call `refit` after changing it. */
  readonly extras: { wing: boolean; popUps: boolean };
  refit(part: 'wing' | 'popUps'): void;
  readonly rivals: Rivals;
  reset(): void;
  /** Puts the car among the ramps and the strips of ice and gravel. */
  visitInfield(): void;
  /** Drives on a track from a file, or on ours again. */
  useTrack(file: File | null): void;
  recover(): void;
  /** Throws the car into an accident and closes the menu to watch it. */
  stunt(kind: Stunt): void;
  repair(): void;
  /** How much a controller shakes. */
  readonly rumble: { strength: number };
  /** Whether the car drives itself. */
  autopilot: boolean;
  /** The best lap, which drives along. */
  readonly ghosts: GhostLaps;
  /** Copies a link that brings others to this car as it is. */
  share(): void;
}

function controlsTable(): HTMLElement {
  const table = document.createElement('table');
  table.className = 'bindings';
  const line = (cell: 'th' | 'td', ...texts: readonly string[]): HTMLTableRowElement => {
    const row = document.createElement('tr');
    for (const text of texts) row.append(Object.assign(document.createElement(cell), { textContent: text }));
    return row;
  };
  table.append(
    line('th', 'Control', 'Keyboard', 'Xbox controller'),
    ...BINDINGS.map((b) => line('td', b.name, b.keys, b.pad)),
  );
  return table;
}

function pickTrack(game: Game): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.glb';
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) game.useTrack(file);
  });
  input.click();
}

/** Everything the menu offers. Each change goes through `car.configure`, the same call a game would use. */
export function createTabs(game: Game): readonly Tab[] {
  type Config = Car['config'];
  const range = (
    label: string,
    [min, max]: readonly [number, number],
    get: (c: Config) => number,
    change: (value: number) => CarConfigInput,
    format: (value: number) => string,
  ): RangeRow => ({
    kind: 'range',
    label,
    min,
    max,
    get: () => get(game.car.config),
    set: (v) => game.car.configure(change(v)),
    format,
  });
  const toggle = (label: string, get: (c: Config) => boolean, change: (on: boolean) => CarConfigInput): ToggleRow => ({
    kind: 'toggle',
    label,
    get: () => get(game.car.config),
    set: (on) => game.car.configure(change(on)),
  });
  const pick = (
    label: string,
    names: readonly string[],
    get: () => number,
    set: (index: number) => void,
  ): ChoiceRow => ({
    kind: 'choice',
    label,
    options: names.map((name, i) => ({ value: String(i), label: name })),
    get: () => String(get()),
    set: (value) => set(Number(value)),
  });
  const fixed =
    (digits: number, unit = '', scale = 1) =>
    (v: number): string =>
      `${(v * scale).toFixed(digits)}${unit}`;

  /** 0 degrees is the way the car faces at the start, 90 its right. */
  const wind = { speed: 0, from: 90, gusts: 0.3 };
  const blow = (change: Partial<typeof wind>): void => {
    Object.assign(wind, change);
    const angle = (wind.from * Math.PI) / 180;
    game.car.emit('wind', {
      velocity: [Math.sin(angle) * wind.speed, 0, -Math.cos(angle) * wind.speed],
      gusts: wind.gusts,
    });
  };

  const carRows: readonly Row[] = [
    {
      kind: 'choice',
      label: 'Car',
      options: [
        ...(Object.keys(presets) as PresetName[]).map((value) => {
          const preset: CarConfigInput = presets[value];
          return { value, label: preset.name ?? defaultCarConfig.name };
        }),
        { value: 'concept', label: 'Concept' },
      ],
      get: () => game.preset,
      set: (name) => game.choosePreset(name as CarName),
    },
    {
      kind: 'choice',
      label: 'Feel',
      options: [
        { value: 'real', label: 'Real' },
        { value: 'arcade', label: 'Arcade' },
        { value: 'simcade', label: 'Simcade' },
        { value: 'simulation', label: 'Simulation' },
        { value: 'crash', label: 'Crash' },
        { value: 'drift', label: 'Drift' },
      ] satisfies readonly { value: Feel; label: string }[],
      get: () => game.feel,
      set: (name) => game.chooseFeel(name as Feel),
    },
    {
      kind: 'choice',
      label: 'Drive',
      options: DRIVES,
      get: () => driveOf(game.car.config),
      set: (name) => {
        const layout = name === 'rwd' || name === 'fwd' || name === 'awd' ? name : null;
        game.car.configure(
          layout ? { drivetrain: { layout, ...(layout === 'awd' && PLAIN_AWD) } } : awdSystems[name as AwdSystemName],
        );
        // Front-wheel drive carries more of its weight at the front.
        game.car.configure({ engine: { position: game.car.config.engine.position } });
      },
    },
    {
      kind: 'choice',
      label: 'Engine position',
      options: [
        { value: 'front', label: 'Front' },
        { value: 'middle', label: 'Middle' },
        { value: 'rear', label: 'Rear' },
      ] satisfies readonly { value: EnginePosition; label: string }[],
      get: () => game.car.config.engine.position,
      set: (position) => game.car.configure({ engine: { position: position as EnginePosition } }),
    },
    ...(['front', 'rear'] as const).map((axle): Row => ({
      kind: 'choice',
      label: axle === 'front' ? 'Front suspension' : 'Rear suspension',
      options: SUSPENSIONS,
      get: () => game.car.config.suspension[axle].type,
      set: (type) => game.car.configure({ suspension: { [axle]: { type: type as SuspensionType } } }),
    })),
    {
      kind: 'choice',
      label: 'Engine sound',
      options: Object.entries(engineModels).map(([value, label]) => ({ value, label })),
      get: () => game.car.config.audio.engine.model,
      set: (model) => game.car.configure({ audio: { engine: { model: model as EngineModelId } } }),
    },
    {
      kind: 'choice',
      label: 'Paint',
      options: Object.entries(PAINTS).map(([value, label]) => ({ value, label, swatch: value })),
      get: () => game.car.config.visuals.paint,
      set: (paint) => game.paintCar(paint as HexColor),
    },
    { kind: 'action', label: 'Copy a link to this car', run: () => game.share() },
    { kind: 'action', label: 'Repair the car', run: () => game.repair() },
    ...(['wing', 'popUps'] as const).map((name): ToggleRow => ({
      kind: 'toggle',
      label: name === 'wing' ? 'Active rear wing' : 'Pop-up headlights',
      get: () => game.extras[name],
      set: (on) => {
        game.extras[name] = on;
        game.refit(name);
      },
    })),
    { kind: 'action', label: 'Back to the start line', run: () => game.reset() },
    { kind: 'action', label: 'Go to the infield', run: () => game.visitInfield() },
    { kind: 'action', label: 'Drive on your own track (.glb)', run: () => pickTrack(game) },
    { kind: 'action', label: 'Back to our track', run: () => game.useTrack(null) },
  ];

  return [
    { name: 'Car', rows: carRows },
    {
      name: 'Tuning',
      rows: [
        range(
          'Air temperature',
          [-20, 50],
          (c) => c.simulation.ambientTemperature,
          (ambientTemperature) => ({ simulation: { ambientTemperature } }),
          fixed(0, ' °C'),
        ),
        range(
          'Tarmac temperature',
          [-20, 70],
          (c) => c.simulation.roadTemperature,
          (roadTemperature) => ({ simulation: { roadTemperature } }),
          fixed(0, ' °C'),
        ),
        range(
          'Radiator cooling',
          [0, 100],
          (c) => c.engine.thermal.radiator.coolingPerSpeed,
          (coolingPerSpeed) => ({ engine: { thermal: { radiator: { coolingPerSpeed } } } }),
          fixed(0),
        ),
        range(
          'Front grip',
          [0.2, 2],
          (c) => c.tires.front.lateralGrip,
          (v) => ({ tires: { front: { lateralGrip: v, longitudinalGrip: v * 1.07 } } }),
          fixed(2),
        ),
        range(
          'Rear grip',
          [0.2, 2],
          (c) => c.tires.rear.lateralGrip,
          (v) => ({ tires: { rear: { lateralGrip: v, longitudinalGrip: v * 1.07 } } }),
          fixed(2),
        ),
        range(
          'Grip when sliding',
          [0.4, 0.98],
          (c) => c.tires.rear.slidingGrip,
          (v) => ({ tires: { front: { slidingGrip: v }, rear: { slidingGrip: v } } }),
          fixed(0, ' %', 100),
        ),
        range(
          'Springs',
          [12_000, 120_000],
          (c) => c.suspension.front.springRate,
          (v) => ({ suspension: { front: { springRate: v }, rear: { springRate: v } } }),
          fixed(0, ' N/mm', 0.001),
        ),
        range(
          'Ride height',
          [-0.06, 0.2],
          (c) => c.suspension.front.rideHeight,
          (v) => ({ suspension: { front: { rideHeight: v }, rear: { rideHeight: v } } }),
          (v) => `${v > 0.0005 ? '+' : ''}${(v * 100).toFixed(1)} cm`,
        ),
        range(
          'Brake balance, front',
          [0.4, 0.85],
          ({ brakes: { balance, front, rear } }: CarConfig) =>
            balance ?? front.maxTorque / (front.maxTorque + rear.maxTorque),
          (balance) => ({ brakes: { balance } }),
          fixed(0, ' %', 100),
        ),
        range(
          'Brake disc weight',
          [0.5, 15],
          (c) => c.brakes.front.discMass,
          (v) => ({ brakes: { front: { discMass: v }, rear: { discMass: v } } }),
          fixed(1, ' kg'),
        ),
        range(
          'Discs glow from',
          [50, 800],
          (c) => c.brakes.glow.startTemperature,
          (v) => ({ brakes: { glow: { startTemperature: v } } }),
          fixed(0, ' °C'),
        ),
        toggle(
          'Brake fade',
          (c) => c.brakes.fade.enabled,
          (enabled) => ({ brakes: { fade: { enabled } } }),
        ),
        range(
          'Body strength',
          [30_000, 800_000],
          (c) => c.softBody.crushStrength,
          (v) => ({ softBody: { crushStrength: v } }),
          fixed(0, ' kPa', 0.001),
        ),
        range(
          'Creases in dents',
          [0, 0.15],
          (c) => c.softBody.creaseDepth,
          (v) => ({ softBody: { creaseDepth: v } }),
          fixed(1, ' cm', 100),
        ),
      ],
    },
    {
      name: 'Lights',
      rows: [
        {
          kind: 'choice',
          label: 'Time of day',
          options: [
            { value: 'day', label: 'Day' },
            { value: 'evening', label: 'Evening' },
            { value: 'night', label: 'Night' },
          ] satisfies readonly { value: TimeOfDay; label: string }[],
          get: () => game.time,
          set: (time) => (game.time = time as TimeOfDay),
        },
        {
          kind: 'choice',
          label: 'Headlights',
          options: [
            { value: 'off', label: 'Off' },
            { value: 'low', label: 'Low beam' },
            { value: 'high', label: 'High beam' },
          ],
          get: () => game.car.state.getState().lights.headlights,
          set: (to) => void game.car.send(`headlights.${to as 'off' | 'low' | 'high'}`),
        },
        {
          kind: 'choice',
          label: 'Indicators',
          options: [
            { value: 'off', label: 'Off' },
            { value: 'left', label: 'Left' },
            { value: 'right', label: 'Right' },
            { value: 'hazard', label: 'Hazard' },
          ],
          get: () => game.car.state.getState().lights.indicators,
          set: (to) => void game.car.send(`indicators.${to as 'off' | 'left' | 'right' | 'hazard'}`),
        },
        ...(['frontFog', 'rearFog', 'rainLight'] as const).map((name): ToggleRow => ({
          kind: 'toggle',
          label: { frontFog: 'Front fog lamps', rearFog: 'Rear fog lamp', rainLight: 'Rain light' }[name],
          get: () => game.car.state.getState().lights[name] === 'on',
          set: (on) => void game.car.send(`${name}.${on ? 'on' : 'off'}`),
        })),
        toggle(
          'Daytime running lights',
          (c) => c.lights.daytimeRunningLights,
          (daytimeRunningLights) => ({ lights: { daytimeRunningLights } }),
        ),
        toggle(
          'Light on the road',
          (c) => c.lights.beams.enabled,
          (enabled) => ({ lights: { beams: { enabled } } }),
        ),
      ],
    },
    {
      name: 'Damage',
      rows: [
        toggle(
          'Flat spots',
          (c) => c.tireDamage.flatSpots,
          (flatSpots) => ({ tireDamage: { flatSpots } }),
        ),
        toggle(
          'Tread wears off',
          (c) => c.tireDamage.wear,
          (wear) => ({ tireDamage: { wear } }),
        ),
        toggle(
          'Tires can burst',
          (c) => c.tireDamage.blowouts,
          (blowouts) => ({ tireDamage: { blowouts } }),
        ),
        range(
          'Tire damage rate',
          [0, 10],
          (c) => c.tireDamage.rate,
          (rate) => ({ tireDamage: { rate } }),
          (v) => `${v.toFixed(1)} x`,
        ),
        toggle(
          'Bumpers and mirrors come off',
          (c) => c.bodyDamage.panels,
          (panels) => ({ bodyDamage: { panels } }),
        ),
        toggle(
          'Glass breaks',
          (c) => c.bodyDamage.glass,
          (glass) => ({ bodyDamage: { glass } }),
        ),
        toggle(
          'Crashes cause leaks',
          (c) => c.mechanicalDamage.leaks,
          (leaks) => ({ mechanicalDamage: { leaks } }),
        ),
        toggle(
          'Engine can fail',
          (c) => c.mechanicalDamage.engine,
          (engine) => ({ mechanicalDamage: { engine } }),
        ),
        toggle(
          'Gears can break',
          (c) => c.mechanicalDamage.gears,
          (gears) => ({ mechanicalDamage: { gears } }),
        ),
        toggle(
          'Gearbox can wear out',
          (c) => c.mechanicalDamage.gearbox,
          (gearbox) => ({ mechanicalDamage: { gearbox } }),
        ),
        toggle(
          'Clutch can burn',
          (c) => c.mechanicalDamage.clutch,
          (clutch) => ({ mechanicalDamage: { clutch } }),
        ),
        toggle(
          'Differentials can break',
          (c) => c.mechanicalDamage.differentials,
          (differentials) => ({ mechanicalDamage: { differentials } }),
        ),
        range(
          'Leak and wear rate',
          [0, 10],
          (c) => c.mechanicalDamage.rate,
          (rate) => ({ mechanicalDamage: { rate } }),
          (v) => `${v.toFixed(1)} x`,
        ),
        { kind: 'action', label: 'Bald tires', run: () => game.car.wearTires(0.8) },
        { kind: 'action', label: 'New tires', run: () => game.car.repairTires() },
        {
          kind: 'range',
          label: 'Fuel',
          min: 0,
          max: 1,
          get: () => game.car.fluids.fuel,
          set: (level) => game.car.setFuel(level * game.car.fuel.capacity),
          format: (level) => `${(level * game.car.fuel.capacity).toFixed(0)} l`,
        },
        range(
          'Fuel use',
          [0, 20],
          (c) => (c.fuel.consumption ? c.fuel.rate : 0),
          (rate) => ({ fuel: { consumption: rate > 0, rate } }),
          (v) => `${v.toFixed(1)} x`,
        ),
        { kind: 'action', label: 'Seal leaks and fill up', run: () => game.car.refill() },
        { kind: 'action', label: 'Repair everything', run: () => game.repair() },
        ...(
          [
            ['Leak coolant', 'coolant'],
            ['Leak engine oil', 'engineOil'],
            ['Leak gearbox fluid', 'transmissionFluid'],
            ['Leak brake fluid', 'brakeFluid'],
            ['Leak fuel', 'fuel'],
          ] as const
        ).map(([label, fluid]): Row => ({ kind: 'action', label, run: () => game.car.leak(fluid) })),
        { kind: 'action', label: 'Damage the engine', run: () => game.car.damageEngine(0.35) },
        { kind: 'action', label: 'Damage the gearbox', run: () => game.car.damageGearbox(0.35) },
        {
          kind: 'action',
          label: 'Break the current gear',
          run: () => game.car.gear !== 0 && game.car.breakGear(game.car.gear),
        },
        { kind: 'action', label: 'Lose the front bumper', run: () => game.car.breakBodyPart('frontBumper') },
        { kind: 'action', label: 'Crack the windscreen', run: () => game.car.breakBodyPart('windscreen', 'crack') },
        {
          kind: 'action',
          label: 'Break all windows',
          run: () => {
            for (const part of ['windscreen', 'rearWindow', 'leftWindow', 'rightWindow'] as const)
              game.car.breakBodyPart(part);
          },
        },
        { kind: 'action', label: 'Wear out the clutch', run: () => game.car.wearClutch(0.5) },
        {
          kind: 'action',
          label: 'Break a differential',
          run: () => game.car.breakDifferential(game.car.config.drivetrain.layout === 'fwd' ? 'front' : 'rear'),
        },
        ...(['Front left', 'Front right', 'Rear left', 'Rear right'] as const).map((name, i): Row => ({
          kind: 'action',
          label: `Burst the ${name.toLowerCase()} tire`,
          run: () => game.car.blowTire(i as WheelIndex),
        })),
        ...(
          [
            ['Break the rear wing', 'wing'],
            ['Break the left headlight', 'popUpLeft'],
            ['Break the right headlight', 'popUpRight'],
          ] as const
        ).map(([label, part]): Row => ({
          kind: 'action',
          label,
          // Only parts that are fitted can break.
          run: () => {
            if (part in game.car.state.getState().parts) game.car.send(`${part}.break`);
          },
        })),
      ],
    },
    {
      name: 'Rivals',
      rows: [
        {
          kind: 'choice',
          label: 'Other cars',
          options: ['0', '1', '2', '3', '4'].map((value) => ({ value, label: value })),
          get: () => String(game.rivals.amount),
          set: (amount) => (game.rivals.amount = Number(amount)),
        },
        {
          kind: 'choice',
          label: 'What they do',
          options: [
            { value: 'parked', label: 'Wait on the grid' },
            { value: 'race', label: 'Race' },
            { value: 'chase', label: 'Chase you' },
          ],
          get: () => game.rivals.mode,
          set: (mode) => (game.rivals.mode = mode as RivalMode),
        },
        { kind: 'action', label: 'Back to the grid', run: () => game.rivals.reset() },
        {
          kind: 'toggle',
          label: 'Ghost of your best lap',
          get: () => game.ghosts.enabled,
          set: (on) => (game.ghosts.enabled = on),
        },
        { kind: 'action', label: 'Forget the best lap', run: () => game.ghosts.forget() },
        { kind: 'action', label: 'Show a head-on crash', run: () => game.stunt('headOn') },
        { kind: 'action', label: 'Show a crash from the side', run: () => game.stunt('sideOn') },
      ],
    },
    {
      name: 'Weather',
      rows: [
        {
          kind: 'choice',
          label: 'Weather',
          options: [
            { value: 'dry', label: 'Dry' },
            { value: 'damp', label: 'After the rain' },
            { value: 'rain', label: 'Rain' },
            { value: 'storm', label: 'Storm' },
          ] satisfies readonly { value: WeatherName; label: string }[],
          get: () => game.weather,
          set: (weather) => (game.weather = weather as WeatherName),
        },
        {
          kind: 'range',
          label: 'Draft of a car in front',
          min: 0,
          max: 1,
          get: () => game.car.state.getState().draft,
          set: (strength) => game.car.emit('draft', { strength }),
          format: fixed(0, ' %', 100),
        },
        {
          kind: 'range',
          label: 'Wind',
          min: 0,
          max: 40,
          get: () => wind.speed,
          set: (speed) => blow({ speed }),
          format: fixed(0, ' km/h', 3.6),
        },
        {
          kind: 'range',
          label: 'Wind from',
          min: 0,
          max: 360,
          get: () => wind.from,
          set: (from) => blow({ from }),
          format: fixed(0, '°'),
        },
        {
          kind: 'range',
          label: 'Gusts',
          min: 0,
          max: 1,
          get: () => wind.gusts,
          set: (gusts) => blow({ gusts }),
          format: fixed(0, ' %', 100),
        },
        range(
          'Drag',
          [0.2, 2],
          (c) => c.aero.dragArea,
          (dragArea) => ({ aero: { dragArea } }),
          fixed(2, ' m²'),
        ),
        range(
          'Front downforce',
          [-0.5, 3],
          (c) => c.aero.downforceAreaFront,
          (downforceAreaFront) => ({ aero: { downforceAreaFront } }),
          fixed(2, ' m²'),
        ),
        range(
          'Rear downforce',
          [-0.5, 3],
          (c) => c.aero.downforceAreaRear,
          (downforceAreaRear) => ({ aero: { downforceAreaRear } }),
          fixed(2, ' m²'),
        ),
        range(
          'Air under the floor',
          [0, 24],
          (c) => c.aero.floorArea,
          (floorArea) => ({ aero: { floorArea } }),
          fixed(1, ' m²'),
        ),
        { kind: 'action', label: 'Show a blowover', run: () => game.stunt('blowover') },
        { kind: 'action', label: 'Show a rollover', run: () => game.stunt('rollover') },
        { kind: 'action', label: 'Trip over a kerb', run: () => game.stunt('kerb') },
        { kind: 'action', label: 'Back onto the wheels', run: () => game.recover() },
      ],
    },
    {
      name: 'Assists',
      rows: [
        {
          kind: 'range',
          label: 'Steering sensitivity',
          min: 0,
          max: 1,
          // From 3, very gentle, to 1, direct.
          get: () => (3 - game.gentleness) / 2,
          set: (value) => (game.gentleness = 3 - 2 * value),
          format: (value) => `${(value * 100).toFixed(0)} %`,
        },
        {
          kind: 'toggle',
          label: 'The car drives itself',
          get: () => game.autopilot,
          set: (on) => (game.autopilot = on),
        },
        toggle(
          'Anti-lock brakes',
          (c) => c.assists.abs,
          (abs) => ({ assists: { abs } }),
        ),
        toggle(
          'Traction control',
          (c) => c.assists.tractionControl,
          (tractionControl) => ({ assists: { tractionControl } }),
        ),
        toggle(
          'Stability control',
          (c) => c.assists.stabilityControl,
          (stabilityControl) => ({ assists: { stabilityControl } }),
        ),
        toggle(
          'Manual gearbox',
          (c) => c.transmission.mode === 'manual',
          (on) => ({ transmission: { mode: on ? 'manual' : 'automatic' } }),
        ),
        toggle(
          'Manual clutch',
          (c) => !c.transmission.autoClutch,
          (on) => ({ transmission: { autoClutch: !on } }),
        ),
      ],
    },
    {
      name: 'View',
      rows: [
        pick(
          'Camera',
          CameraRig.views,
          () => game.rig.view,
          (i) => (game.rig.view = i),
        ),
        {
          kind: 'choice',
          label: 'Graphics',
          options: [
            { value: 'fine', label: 'Fine' },
            { value: 'plain', label: 'Fast' },
          ] satisfies readonly { value: Quality; label: string }[],
          get: () => game.picture.quality,
          set: (quality) => (game.picture.quality = quality as Quality),
        },
        {
          kind: 'range',
          label: 'Blur at speed',
          min: 0,
          max: 1,
          get: () => game.picture.blur,
          set: (blur) => (game.picture.blur = blur),
          format: fixed(0, ' %', 100),
        },
        {
          kind: 'range',
          label: 'Controller vibration',
          min: 0,
          max: 1,
          get: () => game.rumble.strength,
          set: (strength) => (game.rumble.strength = strength),
          format: fixed(0, ' %', 100),
        },
        { kind: 'toggle', label: 'Camera shake', get: () => game.rig.shake, set: (on) => (game.rig.shake = on) },
        pick(
          'Telemetry',
          TELEMETRY_PAGES,
          () => game.hud.telemetry.page,
          (i) => (game.hud.telemetry.page = i),
        ),
        {
          kind: 'choice',
          label: 'Speed in',
          options: (['km/h', 'mph'] as const).map((value) => ({ value, label: value })),
          get: () => game.hud.units,
          set: (units) => (game.hud.units = units as Units),
        },
        {
          kind: 'range',
          label: 'Volume',
          min: 0,
          max: 1,
          get: () => game.volume,
          set: (volume) => (game.volume = volume),
          format: fixed(0, ' %', 100),
        },
      ],
    },
    { name: 'Keys', rows: [], content: controlsTable() },
  ];
}
