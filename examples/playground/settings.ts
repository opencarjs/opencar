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
import conceptPicture from './cars/concept.webp';
import gtPicture from './cars/gt.webp';
import hotHatchPicture from './cars/hotHatch.webp';
import musclePicture from './cars/muscle.webp';
import pickupPicture from './cars/pickup.webp';
import rallyPicture from './cars/rally.webp';
import type { GhostLaps } from './GhostLap.js';
import { controlsPage } from './hud/controlsPage.js';
import type { Units } from './hud/Dial.js';
import { make } from './hud/dom.js';
import type { IconName } from './hud/glyphs.js';
import type { Hud } from './hud/Hud.js';
import type { ActionRow, ChoiceRow, Group, RangeRow, Row, Tab, ToggleRow } from './hud/Menu.js';
import { peaks } from './hud/readings.js';
import { TELEMETRY_PAGES, type TelemetryMode } from './hud/Telemetry.js';
import type { Picture, Quality } from './Picture.js';
import type { RivalMode, Rivals } from './Rivals.js';
import type { TimeOfDay } from './Sky.js';
import { hasValues, stockValues } from './stock.js';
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

/** What each car looks like, photographed in the demo itself. */
const PICTURES: Readonly<Record<CarName, string>> = {
  gt: gtPicture,
  hotHatch: hotHatchPicture,
  muscle: musclePicture,
  rally: rallyPicture,
  pickup: pickupPicture,
  concept: conceptPicture,
};

/** The time of day and the weather. */
export interface Outside {
  time: TimeOfDay;
  weather: WeatherName;
}
/** What a page lets the menu work. Whatever it leaves out does not show up there. */
export interface Game {
  readonly car: Car<readonly CarPart[]>;
  /** The chosen car before anything about it was changed in the menu. */
  readonly stock: CarConfig;
  /** What there is to choose from. */
  readonly cars: readonly CarName[];
  readonly preset: CarName;
  choosePreset(name: CarName): void;
  paintCar(paint: HexColor): void;
  /** 1 turns the wheels as far as the stick, more holds back around the middle. */
  gentleness: number;
  /** 0 to 1. */
  volume: number;
  readonly rig: { view: number; shake: boolean };
  readonly hud: Hud;
  /** How much a controller shakes. */
  readonly rumble: { strength: number };
  /** Closes the menu. */
  resume(): void;
  /** Back to a good place to drive on from. */
  readonly restart: { readonly label: string; readonly hint: string; run(): void };
  recover(): void;
  repair(): void;
  /** Another page to drive on. */
  readonly elsewhere: {
    readonly label: string;
    readonly hint: string;
    readonly icon: IconName;
    readonly address: string;
  };

  readonly feels?: { readonly current: Feel; choose(name: Feel): void };
  readonly outside?: Outside;
  /** Occlusion, reflections, glow and blur, or none of them. */
  readonly picture?: Picture;
  /** What is fitted to the car. Call `refit` after changing it. */
  readonly extras?: { wing: boolean; popUps: boolean; refit(part: 'wing' | 'popUps'): void };
  readonly rivals?: Rivals;
  /** The best lap, which drives along. */
  readonly ghosts?: GhostLaps;
  /** Whether the car drives itself. */
  readonly autopilot?: { on: boolean };
  /** Puts the car among the ramps and the strips of ice and gravel. */
  readonly visitInfield?: () => void;
  /** Drives on a track from a file, or on ours again. */
  readonly useTrack?: (file: File | null) => void;
  /** Throws the car into an accident and closes the menu to watch it. */
  readonly stunt?: (kind: Stunt) => void;
  /** Copies a link that brings others to this car as it is. */
  readonly share?: () => void;
}

/** The concept car's licence asks for this. */
function credit(): HTMLElement {
  const link = (href: string, textContent: string): HTMLAnchorElement =>
    make('a', { href, textContent, target: '_blank', rel: 'noreferrer' });
  return make(
    'p',
    { className: 'credit' },
    'Concept car by ',
    link('https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept', 'Eric Chadwick, DGG'),
    ', changed, ',
    link('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0'),
  );
}

function pickTrack(use: (file: File) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.glb';
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) use(file);
  });
  input.click();
}

/** Everything the menu offers. Each change goes through `car.configure`, the same call a game would use. */
export function createTabs(game: Game): readonly Tab[] {
  type Config = Car['config'];
  const range = (
    label: string,
    hint: string,
    [min, max]: readonly [number, number],
    get: (c: Config) => number,
    change: (value: number) => CarConfigInput,
    format: (value: number) => string,
  ): RangeRow => ({
    kind: 'range',
    label,
    hint,
    min,
    max,
    get: () => get(game.car.config),
    stock: () => get(game.stock),
    revert: () => game.car.configure(stockValues(game.stock, change(get(game.stock)))),
    changed: () => !hasValues(game.car.config, stockValues(game.stock, change(get(game.stock)))),
    set: (v) => game.car.configure(change(v)),
    format,
  });
  const toggle = (
    label: string,
    hint: string,
    get: (c: Config) => boolean,
    change: (on: boolean) => CarConfigInput,
  ): ToggleRow => ({
    kind: 'toggle',
    label,
    hint,
    get: () => get(game.car.config),
    stock: () => get(game.stock),
    set: (on) => game.car.configure(change(on)),
  });
  const pick = (
    label: string,
    hint: string,
    names: readonly string[],
    get: () => number,
    set: (index: number) => void,
  ): ChoiceRow => ({
    kind: 'choice',
    label,
    hint,
    options: names.map((name, i) => ({ value: String(i), label: name })),
    get: () => String(get()),
    set: (value) => set(Number(value)),
  });
  const action = (label: string, hint: string, run: () => void, icon?: IconName): ActionRow => ({
    kind: 'action',
    label,
    hint,
    run,
    ...(icon && { icon }),
  });
  /** Does something on the track, where the menu would be in the way. */
  const andDrive = (run: () => void) => (): void => {
    run();
    game.resume();
  };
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

  /** As they were before anybody touched them. */
  const { strength: vibration } = game.rumble,
    { picture, extras, rivals, ghosts, outside, feels, useTrack, stunt, visitInfield, share, elsewhere } = game,
    blur = picture?.blur ?? 0;
  const autopilot: readonly ToggleRow[] = game.autopilot
    ? [
        {
          kind: 'toggle',
          label: 'The car drives itself',
          hint: 'Takes you around our track. Steer, brake or press the gas to take over.',
          get: () => game.autopilot!.on,
          set: (on) => (game.autopilot!.on = on),
        },
      ]
    : [];
  const telemetry: ChoiceRow = {
    kind: 'choice',
    label: 'Telemetry',
    hint: 'A panel shows one page at a time. Everything puts all of them around the road.',
    options: [
      { value: 'off', label: 'Off' },
      { value: 'panel', label: 'Panel' },
      { value: 'full', label: 'Everything' },
    ] satisfies readonly { value: TelemetryMode; label: string }[],
    get: () => game.hud.telemetry.mode,
    set: (mode) => (game.hud.telemetry.mode = mode as TelemetryMode),
  };

  /** Moves the engine, and the weight with it. Cars that came like this get their own weights back. */
  const place = (position: EnginePosition): void => {
    const { engine, drivetrain, chassis } = game.stock,
      asBuilt = position === engine.position && game.car.config.drivetrain.layout === drivetrain.layout;
    game.car.configure({
      engine: { position },
      ...(asBuilt && { chassis: { frontWeight: chassis.frontWeight, inertiaScale: chassis.inertiaScale } }),
    });
  };
  const restoreDrive = (): void => {
    game.car.configure({ drivetrain: game.stock.drivetrain });
    place(game.car.config.engine.position);
  };
  /** Another design brings its own geometry. The one the car came with may have been set up differently. */
  const suspend = (axle: 'front' | 'rear', type: SuspensionType): void => {
    const { springRate: _, rideHeight: __, ...own } = game.stock.suspension[axle];
    game.car.configure({ suspension: { [axle]: type === own.type ? own : { type } } });
  };

  const facts = (): readonly (readonly [string, string])[] => {
    const { config } = game.car,
      { chassis, transmission, drivetrain } = config,
      { power, torque } = peaks(config);
    return [
      ['Power', `${power.toFixed(0)} kW, ${(power * 1.341).toFixed(0)} hp`],
      ['Torque', `${torque.toFixed(0)} Nm`],
      ['Weight', `${chassis.mass.toFixed(0)} kg`],
      ['Per tonne', `${(power / (chassis.mass / 1000)).toFixed(0)} kW`],
      ['Weight in front', `${(chassis.frontWeight * 100).toFixed(0)} %`],
      ['Driven', { rwd: 'Rear wheels', fwd: 'Front wheels', awd: 'All wheels' }[drivetrain.layout]],
      ['Gears', `${transmission.gears.length}, ${transmission.mode}`],
      ['Length', `${chassis.length.toFixed(2)} m`],
    ];
  };

  return [
    {
      name: 'Drive',
      groups: [
        {
          rows: [
            {
              kind: 'action',
              label: 'Drive',
              hint: 'Back to the road.',
              icon: 'drive',
              main: true,
              run: () => game.resume(),
            },
            action(
              'Repair the car',
              'Mends everything, from dents to worn tires, and fills it up.',
              () => game.repair(),
              'repair',
            ),
            action(
              game.restart.label,
              game.restart.hint,
              andDrive(() => game.restart.run()),
              'restart',
            ),
            action(
              'Back onto the wheels',
              'Turns the car the right way up, where it is.',
              andDrive(() => game.recover()),
              'flip',
            ),
            ...(visitInfield
              ? [
                  action(
                    'Go to the infield',
                    'Ramps, bumps, and fields of ice, gravel and snow to try things on.',
                    andDrive(visitInfield),
                    'infield',
                  ),
                ]
              : []),
            ...(share
              ? [
                  action(
                    'Copy a link to this car',
                    'Whoever opens it gets this car with your tuning, weather and time of day.',
                    share,
                    'share',
                  ),
                ]
              : []),
            action(elsewhere.label, elsewhere.hint, () => location.assign(elsewhere.address), elsewhere.icon),
          ],
        },
        { rows: [telemetry, ...autopilot] },
      ],
    },
    {
      name: 'Car',
      groups: [
        {
          rows: [
            {
              kind: 'choice',
              label: 'Car',
              hint: 'Another car comes as it was built, without your tuning.',
              options: game.cars.map((value) => {
                const preset: CarConfigInput = value === 'concept' ? { name: 'Concept' } : presets[value];
                return { value, label: preset.name ?? defaultCarConfig.name, image: PICTURES[value] };
              }),
              get: () => game.preset,
              set: (name) => game.choosePreset(name as CarName),
            },
          ],
          facts,
          ...(game.cars.includes('concept') && { content: credit() }),
        },
        {
          rows: [
            {
              kind: 'choice',
              label: 'Paint',
              options: Object.entries(PAINTS).map(([value, label]) => ({ value, label, swatch: value })),
              get: () => game.car.config.visuals.paint,
              stock: () => game.stock.visuals.paint,
              set: (paint) => game.paintCar(paint as HexColor),
            },
            ...(feels
              ? [
                  {
                    kind: 'choice',
                    label: 'Feel',
                    hint: 'How real it drives, from forgiving to strict. Takes back your tuning and paint.',
                    options: [
                      { value: 'real', label: 'Real' },
                      { value: 'arcade', label: 'Arcade' },
                      { value: 'simcade', label: 'Simcade' },
                      { value: 'simulation', label: 'Simulation' },
                      { value: 'crash', label: 'Crash' },
                      { value: 'drift', label: 'Drift' },
                    ] satisfies readonly { value: Feel; label: string }[],
                    get: () => feels.current,
                    set: (name) => feels.choose(name as Feel),
                  } satisfies ChoiceRow,
                ]
              : []),
          ],
        },
        {
          name: 'Build',
          rows: [
            {
              kind: 'choice',
              label: 'Driven wheels',
              hint: 'Which wheels the engine turns, and for all-wheel drive, what shares the torque between them.',
              options: DRIVES,
              get: () => driveOf(game.car.config),
              stock: () => driveOf(game.stock),
              revert: () => restoreDrive(),
              set: (name) => {
                if (name === driveOf(game.stock)) {
                  restoreDrive();
                  return;
                }
                const layout = name === 'rwd' || name === 'fwd' || name === 'awd' ? name : null;
                game.car.configure(
                  layout
                    ? { drivetrain: { layout, ...(layout === 'awd' && PLAIN_AWD) } }
                    : awdSystems[name as AwdSystemName],
                );
                // Front-wheel drive carries more of its weight at the front.
                game.car.configure({ engine: { position: game.car.config.engine.position } });
              },
            },
            {
              kind: 'choice',
              label: 'Engine position',
              hint: 'Moves the weight. With the engine behind you, the nose turns in faster and the tail follows.',
              options: [
                { value: 'front', label: 'Front' },
                { value: 'middle', label: 'Middle' },
                { value: 'rear', label: 'Rear' },
              ] satisfies readonly { value: EnginePosition; label: string }[],
              get: () => game.car.config.engine.position,
              stock: () => game.stock.engine.position,
              revert: () => place(game.stock.engine.position),
              set: (position) => place(position as EnginePosition),
            },
            ...(['front', 'rear'] as const).map((axle): Row => ({
              kind: 'choice',
              label: axle === 'front' ? 'Front suspension' : 'Rear suspension',
              hint: 'Solid axles and leaf springs join both wheels, so that a bump on one side moves the other.',
              options: SUSPENSIONS,
              get: () => game.car.config.suspension[axle].type,
              stock: () => game.stock.suspension[axle].type,
              revert: () => suspend(axle, game.stock.suspension[axle].type),
              set: (type) => suspend(axle, type as SuspensionType),
            })),
            {
              kind: 'choice',
              label: 'Engine sound',
              hint: 'Changes only what you hear. The power stays the same.',
              options: Object.entries(engineModels).map(([value, label]) => ({ value, label })),
              get: () => game.car.config.audio.engine.model,
              stock: () => game.stock.audio.engine.model,
              set: (model) => game.car.configure({ audio: { engine: { model: model as EngineModelId } } }),
            },
            ...(extras
              ? (['wing', 'popUps'] as const).map((name): ToggleRow => ({
                  kind: 'toggle',
                  label: name === 'wing' ? 'Active rear wing' : 'Pop-up headlights',
                  hint:
                    name === 'wing'
                      ? 'Rises with speed and brakes with you. Fits the GT and the Muscle.'
                      : 'They fold out with the headlights. Fits the GT.',
                  get: () => extras[name],
                  set: (on) => {
                    extras[name] = on;
                    extras.refit(name);
                  },
                }))
              : []),
          ],
        },
        {
          name: 'Lights',
          rows: [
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
            ...(
              [
                ['frontFog', 'Front fog lamps', 'Low and wide, for when you cannot see far.'],
                ['rearFog', 'Rear fog lamp', 'A bright red light, so that others see you.'],
                ['rainLight', 'Rain light', 'Flashes red like on race cars. It also comes on by itself on wet roads.'],
              ] as const
            ).map(([name, label, hint]): ToggleRow => ({
              kind: 'toggle',
              label,
              hint,
              get: () => game.car.state.getState().lights[name] === 'on',
              set: (on) => void game.car.send(`${name}.${on ? 'on' : 'off'}`),
            })),
            toggle(
              'Daytime running lights',
              'Shine whenever the headlights are off.',
              (c) => c.lights.daytimeRunningLights,
              (daytimeRunningLights) => ({ lights: { daytimeRunningLights } }),
            ),
            toggle(
              'Light on the road',
              'Headlights light up what is in front of them. Without it, they only glow.',
              (c) => c.lights.beams.enabled,
              (enabled) => ({ lights: { beams: { enabled } } }),
            ),
          ],
        },
      ],
    },
    {
      name: 'Tuning',
      groups: [
        {
          name: 'Tires',
          rows: [
            range(
              'Front grip',
              'More makes the car turn in harder. Too much, and the tail comes around.',
              [0.2, 2],
              (c) => c.tires.front.lateralGrip,
              (v) => ({ tires: { front: { lateralGrip: v, longitudinalGrip: v * 1.07 } } }),
              fixed(2),
            ),
            range(
              'Rear grip',
              'More keeps the tail in line. Less lets it slide.',
              [0.2, 2],
              (c) => c.tires.rear.lateralGrip,
              (v) => ({ tires: { rear: { lateralGrip: v, longitudinalGrip: v * 1.07 } } }),
              fixed(2),
            ),
            range(
              'Grip when sliding',
              'How much of its grip a tire keeps once it slides. High values make slides easy to hold.',
              [0.4, 0.98],
              (c) => c.tires.rear.slidingGrip,
              (v) => ({ tires: { front: { slidingGrip: v }, rear: { slidingGrip: v } } }),
              fixed(0, ' %', 100),
            ),
            range(
              'Grip lost to dirt',
              'With grass, gravel or snow in the tread, back on the road. Driving cleans the tires.',
              [0, 0.6],
              (c) => c.tires.rear.coat.gripLoss,
              (v) => ({ tires: { front: { coat: { gripLoss: v } }, rear: { coat: { gripLoss: v } } } }),
              fixed(0, ' %', 100),
            ),
          ],
        },
        {
          name: 'Suspension',
          rows: [
            range(
              'Springs',
              'Stiffer springs keep the body flat. Softer ones stay on the ground over bumps.',
              [12_000, 120_000],
              (c) => c.suspension.front.springRate,
              (v) => ({ suspension: { front: { springRate: v }, rear: { springRate: v } } }),
              fixed(0, ' N/mm', 0.001),
            ),
            range(
              'Ride height',
              'Lower is steadier in corners, and hits kerbs sooner.',
              [-0.06, 0.2],
              (c) => c.suspension.front.rideHeight,
              (v) => ({ suspension: { front: { rideHeight: v }, rear: { rideHeight: v } } }),
              (v) => `${v > 0.0005 ? '+' : ''}${(v * 100).toFixed(1)} cm`,
            ),
          ],
        },
        {
          name: 'Brakes',
          rows: [
            range(
              'Balance to the front',
              'More in front is stable. More at the rear helps to turn in, and can spin the car.',
              [0.4, 0.85],
              ({ brakes: { balance, front, rear } }: CarConfig) =>
                balance ?? front.maxTorque / (front.maxTorque + rear.maxTorque),
              (balance) => ({ brakes: { balance } }),
              fixed(0, ' %', 100),
            ),
            range(
              'Disc weight',
              'Heavy discs take longer to get hot, and longer to cool down.',
              [0.5, 15],
              (c) => c.brakes.front.discMass,
              (v) => ({ brakes: { front: { discMass: v }, rear: { discMass: v } } }),
              fixed(1, ' kg'),
            ),
            range(
              'Discs glow from',
              'Only for the eye.',
              [50, 800],
              (c) => c.brakes.glow.startTemperature,
              (v) => ({ brakes: { glow: { startTemperature: v } } }),
              fixed(0, ' °C'),
            ),
            toggle(
              'Brake fade',
              'Hot discs brake worse, and hot fluid makes the pedal go soft.',
              (c) => c.brakes.fade.enabled,
              (enabled) => ({ brakes: { fade: { enabled } } }),
            ),
          ],
        },
        {
          name: 'Aerodynamics',
          rows: [
            range(
              'Drag',
              'Less drag means a higher top speed.',
              [0.2, 2],
              (c) => c.aero.dragArea,
              (dragArea) => ({ aero: { dragArea } }),
              fixed(2, ' m²'),
            ),
            range(
              'Front downforce',
              'Presses the nose down at speed. Below zero it lifts.',
              [-0.5, 3],
              (c) => c.aero.downforceAreaFront,
              (downforceAreaFront) => ({ aero: { downforceAreaFront } }),
              fixed(2, ' m²'),
            ),
            range(
              'Rear downforce',
              'Presses the tail down at speed. Below zero it lifts.',
              [-0.5, 3],
              (c) => c.aero.downforceAreaRear,
              (downforceAreaRear) => ({ aero: { downforceAreaRear } }),
              fixed(2, ' m²'),
            ),
            range(
              'Air under the floor',
              'With a lot of it, a car that gets its nose up at speed takes off.',
              [0, 24],
              (c) => c.aero.floorArea,
              (floorArea) => ({ aero: { floorArea } }),
              fixed(1, ' m²'),
            ),
          ],
        },
        {
          name: 'Engine and body',
          rows: [
            range(
              'Radiator cooling',
              'At zero the engine overheats within minutes. Watch it on the Engine page of the telemetry.',
              [0, 100],
              (c) => c.engine.thermal.radiator.coolingPerSpeed,
              (coolingPerSpeed) => ({ engine: { thermal: { radiator: { coolingPerSpeed } } } }),
              fixed(0),
            ),
            range(
              'Body strength',
              'How hard the metal is to bend.',
              [30_000, 800_000],
              (c) => c.softBody.crushStrength,
              (v) => ({ softBody: { crushStrength: v } }),
              fixed(0, ' kPa', 0.001),
            ),
            range(
              'Creases in dents',
              'Only for the eye.',
              [0, 0.15],
              (c) => c.softBody.creaseDepth,
              (v) => ({ softBody: { creaseDepth: v } }),
              fixed(1, ' cm', 100),
            ),
          ],
        },
      ],
    },
    {
      name: 'World',
      groups: [
        ...(outside
          ? [
              {
                name: 'Sky',
                rows: [
                  {
                    kind: 'choice',
                    label: 'Weather',
                    hint: 'The road gets wet within seconds, with puddles to avoid. It dries a little slower.',
                    options: [
                      { value: 'dry', label: 'Dry' },
                      { value: 'damp', label: 'Damp' },
                      { value: 'rain', label: 'Rain' },
                      { value: 'storm', label: 'Storm' },
                    ] satisfies readonly { value: WeatherName; label: string }[],
                    get: () => outside.weather,
                    set: (weather) => (outside.weather = weather as WeatherName),
                  },
                  {
                    kind: 'choice',
                    label: 'Time of day',
                    options: [
                      { value: 'day', label: 'Day' },
                      { value: 'evening', label: 'Evening' },
                      { value: 'night', label: 'Night' },
                    ] satisfies readonly { value: TimeOfDay; label: string }[],
                    get: () => outside.time,
                    set: (time) => (outside.time = time as TimeOfDay),
                  },
                ],
              } satisfies Group,
            ]
          : []),
        {
          name: 'Temperature',
          rows: [
            range(
              'Air',
              'Cold air cools the engine and the brakes better.',
              [-20, 50],
              (c) => c.simulation.ambientTemperature,
              (ambientTemperature) => ({ simulation: { ambientTemperature } }),
              fixed(0, ' °C'),
            ),
            range(
              'Tarmac',
              'Warms the tires or cools them. They need some warmth to grip.',
              [-20, 70],
              (c) => c.simulation.roadTemperature,
              (roadTemperature) => ({ simulation: { roadTemperature } }),
              fixed(0, ' °C'),
            ),
          ],
        },
        {
          name: 'Wind',
          rows: [
            {
              kind: 'range',
              label: 'Wind',
              hint: 'Pushes the car, most of all from the side and at speed.',
              min: 0,
              max: 40,
              get: () => wind.speed,
              stock: () => 0,
              set: (speed) => blow({ speed }),
              format: fixed(0, ' km/h', 3.6),
            },
            {
              kind: 'range',
              label: 'Comes from',
              hint: '0° is from ahead at the start, 90° from the right.',
              min: 0,
              max: 360,
              get: () => wind.from,
              stock: () => 90,
              set: (from) => blow({ from }),
              format: fixed(0, '°'),
            },
            {
              kind: 'range',
              label: 'Gusts',
              hint: 'How much the wind comes and goes.',
              min: 0,
              max: 1,
              get: () => wind.gusts,
              stock: () => 0.3,
              set: (gusts) => blow({ gusts }),
              format: fixed(0, ' %', 100),
            },
            {
              kind: 'range',
              label: 'Draft of a car in front',
              hint: 'As if somebody drove right ahead of you: less drag, and less downforce.',
              min: 0,
              max: 1,
              get: () => game.car.state.getState().draft,
              set: (strength) => game.car.emit('draft', { strength }),
              format: fixed(0, ' %', 100),
            },
          ],
        },
        ...(useTrack
          ? [
              {
                name: 'Track',
                rows: [
                  action(
                    'Your own track (.glb)',
                    'Any 3D model you can drive on. You can also drop the file on the page.',
                    () => pickTrack(useTrack),
                  ),
                  action('Back to our track', 'Brings the circuit, the lap times and the others back.', () =>
                    useTrack(null),
                  ),
                ],
              } satisfies Group,
            ]
          : []),
      ],
    },
    ...(rivals && ghosts
      ? [
          {
            name: 'Rivals',
            groups: [
              {
                name: 'Other cars',
                rows: [
                  {
                    kind: 'choice',
                    label: 'How many',
                    hint: 'Each one costs about as much computing time as yours.',
                    options: ['0', '1', '2', '3', '4'].map((value) => ({ value, label: value })),
                    get: () => String(rivals.amount),
                    set: (amount) => (rivals.amount = Number(amount)),
                  },
                  {
                    kind: 'choice',
                    label: 'What they do',
                    options: [
                      { value: 'parked', label: 'Wait' },
                      { value: 'race', label: 'Race' },
                      { value: 'chase', label: 'Chase you' },
                    ],
                    get: () => rivals.mode,
                    set: (mode) => (rivals.mode = mode as RivalMode),
                  },
                  action('Back to the grid', 'Only the others. You stay where you are.', () => rivals.reset()),
                ],
              },
              {
                name: 'Your best lap',
                rows: [
                  {
                    kind: 'toggle',
                    label: 'Ghost drives along',
                    hint: 'A see-through car shows your best lap on our track.',
                    get: () => ghosts.enabled,
                    set: (on) => (ghosts.enabled = on),
                  },
                  action('Forget the best lap', 'The next lap becomes the best. This cannot be undone.', () =>
                    ghosts.forget(),
                  ),
                ],
              },
            ],
          } satisfies Tab,
        ]
      : []),
    {
      name: 'Damage',
      groups: [
        {
          name: 'What can break',
          rows: [
            toggle(
              'Bumpers and mirrors come off',
              'In crashes that are hard enough.',
              (c) => c.bodyDamage.panels,
              (panels) => ({ bodyDamage: { panels } }),
            ),
            toggle(
              'Glass breaks',
              'It cracks first, then falls out.',
              (c) => c.bodyDamage.glass,
              (glass) => ({ bodyDamage: { glass } }),
            ),
            toggle(
              'Tires can burst',
              'From heat, hard kerbs and worn tread.',
              (c) => c.tireDamage.blowouts,
              (blowouts) => ({ tireDamage: { blowouts } }),
            ),
            toggle(
              'Tread wears off',
              'Worn tires grip less, above all in the rain.',
              (c) => c.tireDamage.wear,
              (wear) => ({ tireDamage: { wear } }),
            ),
            toggle(
              'Flat spots',
              'A locked wheel grinds its tire flat, and you feel it from then on.',
              (c) => c.tireDamage.flatSpots,
              (flatSpots) => ({ tireDamage: { flatSpots } }),
            ),
            toggle(
              'Crashes cause leaks',
              'Without coolant or oil, the engine does not last long.',
              (c) => c.mechanicalDamage.leaks,
              (leaks) => ({ mechanicalDamage: { leaks } }),
            ),
            toggle(
              'Engine can fail',
              'From heat, missing oil, too many revs and crashes.',
              (c) => c.mechanicalDamage.engine,
              (engine) => ({ mechanicalDamage: { engine } }),
            ),
            toggle(
              'Gears can break',
              'From heat or missing fluid in the gearbox.',
              (c) => c.mechanicalDamage.gears,
              (gears) => ({ mechanicalDamage: { gears } }),
            ),
            toggle(
              'Gearbox can wear out',
              'From heat, missing fluid and bad shifts.',
              (c) => c.mechanicalDamage.gearbox,
              (gearbox) => ({ mechanicalDamage: { gearbox } }),
            ),
            toggle(
              'Clutch can burn',
              'From slipping too long under power.',
              (c) => c.mechanicalDamage.clutch,
              (clutch) => ({ mechanicalDamage: { clutch } }),
            ),
            toggle(
              'Differentials can break',
              'From one wheel spinning for long.',
              (c) => c.mechanicalDamage.differentials,
              (differentials) => ({ mechanicalDamage: { differentials } }),
            ),
          ],
        },
        {
          name: 'How fast',
          rows: [
            range(
              'Tire damage',
              'How quickly tires wear and get flat spots.',
              [0, 10],
              (c) => c.tireDamage.rate,
              (rate) => ({ tireDamage: { rate } }),
              fixed(1, ' x'),
            ),
            range(
              'Leaks and wear',
              'For the engine, gearbox, clutch and everything that leaks.',
              [0, 10],
              (c) => c.mechanicalDamage.rate,
              (rate) => ({ mechanicalDamage: { rate } }),
              fixed(1, ' x'),
            ),
            range(
              'Fuel use',
              'At zero the tank never gets empty.',
              [0, 20],
              (c) => (c.fuel.consumption ? c.fuel.rate : 0),
              (rate) => ({ fuel: { consumption: rate > 0, rate } }),
              fixed(1, ' x'),
            ),
            {
              kind: 'range',
              label: 'Fuel in the tank',
              hint: 'It weighs something: a full tank makes the car slower.',
              min: 0,
              max: 1,
              get: () => game.car.fluids.fuel,
              set: (level) => game.car.setFuel(level * game.car.fuel.capacity),
              format: (level) => `${(level * game.car.fuel.capacity).toFixed(0)} l`,
            },
          ],
        },
        {
          name: 'Mend',
          rows: [
            action('Repair everything', 'Dents, glass, engine, tires and fluids.', () => game.repair(), 'repair'),
            action('New tires', 'Only the tires.', () => game.car.repairTires()),
            action('Seal leaks and fill up', 'Only the fluids and the fuel.', () => game.car.refill()),
          ],
        },
        ...(stunt
          ? [
              {
                name: 'Crash on purpose',
                rows: (
                  [
                    ['headOn', 'Head-on', 'Another car comes straight at you.'],
                    ['sideOn', 'From the side', 'You drive into the side of another car.'],
                    ['blowover', 'Blowover', 'The air gets under the nose at 300 km/h and lifts the car.'],
                    ['rollover', 'Rollover', 'The car slides sideways into gravel and digs in.'],
                    ['kerb', 'Trip over a kerb', 'The car slides sideways into a kerb.'],
                  ] as const
                ).map(([kind, label, hint]) => action(label, hint, () => stunt(kind))),
              } satisfies Group,
            ]
          : []),
        {
          name: 'Break something',
          rows: [
            ...(['Front left', 'Front right', 'Rear left', 'Rear right'] as const).map((name, i) =>
              action(`Burst ${name.toLowerCase()} tire`, 'Drive on, and it comes off the rim.', () =>
                game.car.blowTire(i as WheelIndex),
              ),
            ),
            action('Bald tires', 'No tread left. Try them in the rain.', () => game.car.wearTires(0.8)),
            ...(
              [
                ['Leak coolant', 'coolant', 'The engine gets hot within a minute or two.'],
                ['Leak engine oil', 'engineOil', 'Metal rubs on metal until the engine seizes.'],
                ['Leak gearbox fluid', 'transmissionFluid', 'The gearbox gets hot and wears out.'],
                ['Leak brake fluid', 'brakeFluid', 'The pedal does less and less.'],
                ['Leak fuel', 'fuel', 'Until the tank is empty.'],
              ] as const
            ).map(([label, fluid, hint]) => action(label, hint, () => game.car.leak(fluid))),
            action('Damage the engine', 'Takes away a third of its health. Three times, and it seizes.', () =>
              game.car.damageEngine(0.35),
            ),
            action('Damage the gearbox', 'Takes away a third of its health. Three times, and it gives no drive.', () =>
              game.car.damageGearbox(0.35),
            ),
            action('Break the current gear', 'The gearbox skips it from then on. Does nothing in neutral.', () => {
              if (game.car.gear !== 0) game.car.breakGear(game.car.gear);
            }),
            action('Wear out the clutch', 'Twice, and it is burnt through.', () => game.car.wearClutch(0.5)),
            action('Break a differential', 'The driven wheels of that axle get no torque any more.', () =>
              game.car.breakDifferential(game.car.config.drivetrain.layout === 'fwd' ? 'front' : 'rear'),
            ),
            action('Lose the front bumper', 'It stays on the road where it falls.', () =>
              game.car.breakBodyPart('frontBumper'),
            ),
            action('Crack the windscreen', 'See it best from inside the car.', () =>
              game.car.breakBodyPart('windscreen', 'crack'),
            ),
            action('Break all windows', 'All four at once.', () => {
              for (const part of ['windscreen', 'rearWindow', 'leftWindow', 'rightWindow'] as const)
                game.car.breakBodyPart(part);
            }),
            ...(
              [
                ['Break the rear wing', 'wing'],
                ['Break left pop-up light', 'popUpLeft'],
                ['Break right pop-up light', 'popUpRight'],
              ] as const
            ).map(([label, part]) =>
              // Only parts that are fitted can break.
              action(label, 'Only if the car has one.', () => {
                if (part in game.car.state.getState().parts) game.car.send(`${part}.break`);
              }),
            ),
          ],
        },
      ],
    },
    {
      name: 'Assists',
      groups: [
        {
          name: 'Steering',
          rows: [
            {
              kind: 'range',
              label: 'Sensitivity',
              hint: 'How much the wheels turn with small movements of the stick.',
              min: 0,
              max: 1,
              // From 3, very gentle, to 1, direct.
              get: () => (3 - game.gentleness) / 2,
              stock: () => 0.65,
              set: (value) => (game.gentleness = 3 - 2 * value),
              format: fixed(0, ' %', 100),
            },
            ...autopilot,
          ],
        },
        {
          name: 'Driver aids',
          rows: [
            toggle(
              'Anti-lock brakes',
              'Keeps the wheels turning under hard braking, so that you can still steer.',
              (c) => c.assists.abs,
              (abs) => ({ assists: { abs } }),
            ),
            toggle(
              'Traction control',
              'Takes back the gas when the driven wheels spin.',
              (c) => c.assists.tractionControl,
              (tractionControl) => ({ assists: { tractionControl } }),
            ),
            toggle(
              'Stability control',
              'Brakes single wheels to catch a spin before it happens.',
              (c) => c.assists.stabilityControl,
              (stabilityControl) => ({ assists: { stabilityControl } }),
            ),
          ],
        },
        {
          name: 'Gearbox',
          rows: [
            toggle(
              'Manual gearbox',
              'You shift up and down yourself.',
              (c) => c.transmission.mode === 'manual',
              (on) => ({ transmission: { mode: on ? 'manual' : 'automatic' } }),
            ),
            toggle(
              'Manual clutch',
              'You press the clutch to shift and to start. Let it go too fast, and the engine stalls.',
              (c) => !c.transmission.autoClutch,
              (on) => ({ transmission: { autoClutch: !on } }),
            ),
          ],
        },
      ],
    },
    {
      name: 'Settings',
      groups: [
        {
          name: 'On the screen',
          rows: [
            telemetry,
            pick(
              'Telemetry page',
              'What the panel shows. While driving, the sides of the d-pad or Page Up and Page Down turn the pages.',
              TELEMETRY_PAGES,
              () => game.hud.telemetry.page,
              (i) => {
                game.hud.telemetry.page = i;
                if (game.hud.telemetry.mode === 'off') game.hud.telemetry.mode = 'panel';
              },
            ),
            {
              kind: 'choice',
              label: 'Speed in',
              options: (['km/h', 'mph'] as const).map((value) => ({ value, label: value })),
              get: () => game.hud.units,
              set: (units) => (game.hud.units = units as Units),
            },
          ],
        },
        {
          name: 'Picture',
          rows: [
            pick(
              'Camera',
              'Where you see the car from. The picture beside the menu shows it.',
              CameraRig.views,
              () => game.rig.view,
              (i) => (game.rig.view = i),
            ),
            ...(picture
              ? ([
                  {
                    kind: 'choice',
                    label: 'Graphics',
                    hint: 'Fast leaves out reflections, glow, blur and grass.',
                    options: [
                      { value: 'fine', label: 'Fine' },
                      { value: 'plain', label: 'Fast' },
                    ] satisfies readonly { value: Quality; label: string }[],
                    get: () => picture.quality,
                    set: (quality) => (picture.quality = quality as Quality),
                  },
                  {
                    kind: 'range',
                    label: 'Blur at speed',
                    hint: 'Only with fine graphics.',
                    min: 0,
                    max: 1,
                    get: () => picture.blur,
                    stock: () => blur,
                    set: (amount) => (picture.blur = amount),
                    format: fixed(0, ' %', 100),
                  },
                ] satisfies Row[])
              : []),
            {
              kind: 'toggle',
              label: 'Camera shake',
              hint: 'In crashes, and with flat spots.',
              get: () => game.rig.shake,
              set: (on) => (game.rig.shake = on),
            },
          ],
        },
        {
          name: 'Sound and controller',
          rows: [
            {
              kind: 'range',
              label: 'Volume',
              min: 0,
              max: 1,
              get: () => game.volume,
              stock: () => 1,
              set: (volume) => (game.volume = volume),
              format: fixed(0, ' %', 100),
            },
            {
              kind: 'range',
              label: 'Vibration',
              hint: 'Kerbs, crashes, shifts and sliding tires. Firefox and some controllers cannot do it.',
              min: 0,
              max: 1,
              get: () => game.rumble.strength,
              stock: () => vibration,
              set: (amount) => (game.rumble.strength = amount),
              format: fixed(0, ' %', 100),
            },
          ],
        },
      ],
    },
    { name: 'Controls', groups: [{ content: controlsPage(game.outside ? [] : ['Day, evening, night']) }] },
  ];
}
