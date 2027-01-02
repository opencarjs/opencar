import type { Car, CarConfig, WheelIndex } from '../../../src/index.js';
import { absWorks, speedIn, type Units } from './Dial.js';
import type { Motion } from './Motion.js';

/** Whether something works as it should, is about to fail, or has. */
export type Status = 'good' | 'watch' | 'bad';
export interface Reading {
  readonly text: string;
  readonly unit?: string;
  /** How full its bar is, 0 to 1. */
  readonly fill?: number;
  /** Left out for plain numbers, which are neither good nor bad. */
  readonly status?: Status | undefined;
}
/** Everything a reading is taken from. */
export interface Source {
  readonly car: Car;
  readonly motion: Motion;
  readonly units: Units;
}
export interface Row {
  readonly label: string;
  readonly read: (source: Source) => Reading;
  /** Takes the whole width, for words instead of numbers. */
  readonly wide?: boolean;
}
type Wheel = Car['simulation']['wheels'][number];
export interface WheelRow {
  readonly label: string;
  /** The same for all four, so it stands next to the label. */
  readonly unit?: string | ((units: Units) => string);
  readonly read: (wheel: Wheel, source: Source, index: WheelIndex) => Reading;
}
export type SectionName =
  | 'Driving'
  | 'Grip'
  | 'Suspension'
  | 'Tires'
  | 'Brakes'
  | 'Engine'
  | 'Drivetrain'
  | 'Fluids'
  | 'Air'
  | 'Motion'
  | 'Body';
export interface Section {
  readonly name: SectionName;
  /** One value for each wheel. */
  readonly wheels?: readonly WheelRow[];
  readonly rows?: readonly Row[];
}

const DEGREES = 180 / Math.PI;
/** A number with a true minus, and without a minus in front of nothing. */
export function number(value: number, digits = 0): string {
  const text = Math.abs(value).toFixed(digits);
  return value < 0 && Number(text) !== 0 ? `−${text}` : text;
}
const signed = (value: number, digits = 0): string => {
  const text = number(value, digits);
  return value > 0 && Number(text) !== 0 ? `+${text}` : text;
};
const clamp = (value: number): number => Math.max(0, Math.min(1, value));
const percent = (share: number): string => number(share * 100);
/** Good up to `watch`, bad from `bad` on. Works in both directions. */
export function judge(value: number, watch: number, bad: number): Status {
  const sign = bad >= watch ? 1 : -1;
  return value * sign >= bad * sign ? 'bad' : value * sign >= watch * sign ? 'watch' : 'good';
}
const heat = (value: number, watch: number, bad: number): Reading => ({
  text: number(value),
  unit: '°C',
  fill: clamp(value / bad),
  status: judge(value, watch, bad),
});
const share = (value: number, watch = 0.6, bad = 0.25): Reading => ({
  text: percent(value),
  unit: '%',
  fill: clamp(value),
  status: judge(value, watch, bad),
});
const plainShare = (value: number): Reading => ({ text: percent(value), unit: '%', fill: clamp(Math.abs(value)) });
const kilo = (newton: number, digits = 1): string => number(newton / 1000, digits);
const list = (names: readonly string[], none: string): string => (names.length === 0 ? none : names.join(', '));

const CONDITIONS = { intact: 'Fine', flatSpotted: 'Flat spot', blown: 'Burst', gone: 'Bare rim' } as const;
const PARTS = {
  frontBumper: 'front bumper',
  rearBumper: 'rear bumper',
  leftMirror: 'left mirror',
  rightMirror: 'right mirror',
  windscreen: 'windscreen',
  rearWindow: 'rear window',
  leftWindow: 'left windows',
  rightWindow: 'right windows',
} as const;
const ADDED: Readonly<Record<string, string>> = {
  wing: 'Rear wing',
  popUpLeft: 'Left pop-up light',
  popUpRight: 'Right pop-up light',
};
const LAMPS = {
  drl: 'daytime',
  lowBeam: 'low beam',
  highBeam: 'high beam',
  frontFog: 'front fog',
  tail: 'tail',
  brake: 'brake',
  reverse: 'reverse',
  rearFog: 'rear fog',
  rainLight: 'rain',
  left: 'left indicator',
  right: 'right indicator',
} as const;
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** Torque at the crank with full throttle in N*m, with as much boost as the turbo has at these revs. */
export function fullTorque({ engine: e }: CarConfig, rpm: number): number {
  const { torqueCurve: curve, turbo } = e;
  const next = curve.findIndex(([at]) => at >= rpm);
  const [x1, y1] = curve[next < 0 ? curve.length - 1 : next]!,
    [x0, y0] = curve[Math.max(0, next - 1)]!;
  const torque = next < 0 || x1 === x0 ? y1 : y0 + ((y1 - y0) * (rpm - x0)) / (x1 - x0);
  const spooled = clamp((rpm - turbo.fullBoostRpm * 0.3) / (turbo.fullBoostRpm * 0.7));
  return torque * (1 + (turbo.enabled ? turbo.torqueGain * spooled * spooled * (3 - 2 * spooled) : 0));
}
/** The most an engine gives, and where: power in kW and torque in N*m. */
export function peaks(config: CarConfig): { readonly power: number; readonly torque: number } {
  let power = 0,
    torque = 0;
  for (let rpm = 500; rpm <= config.engine.limiterRpm; rpm += 50) {
    const now = fullTorque(config, rpm);
    torque = Math.max(torque, now);
    power = Math.max(power, (now * rpm * Math.PI) / 30_000);
  }
  return { power, torque };
}

const WHEEL_TIRE = (w: Wheel): number => (w.tire.bare > 0.5 ? 0 : 1);
/** What is left of one strip of the tread, 1 to 0. */
export const treadLeft = (w: Wheel, strip: 0 | 1 | 2): number =>
  WHEEL_TIRE(w) * clamp(1 - w.tire.tread[strip] / w.tireConfig.wear.baldAt);

/** Everything the car knows about itself. The panel shows one of these at a time, the board all of them. */
export const SECTIONS: readonly Section[] = [
  {
    name: 'Driving',
    rows: [
      {
        label: 'Speed',
        read: ({ car, units }) => ({ text: number(Math.abs(speedIn(car.speed, units))), unit: units }),
      },
      {
        label: 'Gear',
        read: ({ car }) => ({ text: car.gear < 0 ? 'R' : car.gear === 0 ? 'N' : String(car.gear) }),
      },
      { label: 'Throttle', read: ({ car }) => plainShare(car.input.throttle) },
      { label: 'Brake', read: ({ car }) => plainShare(car.input.brake) },
      { label: 'Handbrake', read: ({ car }) => plainShare(car.input.handbrake) },
      { label: 'Clutch pedal', read: ({ car }) => plainShare(car.input.clutch) },
      {
        label: 'Steering',
        // The simulation counts to the left.
        read: ({ car }) => ({ text: signed(-car.simulation.steerAngle * DEGREES, 1), unit: '°' }),
      },
      {
        label: 'Steering force',
        read: ({ car }) => ({ text: number(Math.abs(car.simulation.steeringTorque)), unit: 'Nm' }),
      },
      {
        label: 'Anti-lock brakes',
        read: ({ car }) =>
          !car.config.assists.abs
            ? { text: 'Off' }
            : absWorks(car)
              ? { text: 'Working', status: 'watch' }
              : { text: 'Ready', status: 'good' },
      },
      {
        label: 'Traction control',
        read: ({ car }) =>
          !car.config.assists.tractionControl
            ? { text: 'Off' }
            : car.simulation.tractionLimit < 0.97
              ? { text: 'Working', status: 'watch' }
              : { text: 'Ready', status: 'good' },
      },
      {
        label: 'Top speed',
        read: ({ motion, units }) => ({ text: number(speedIn(motion.topSpeed, units)), unit: units }),
      },
      { label: 'Driven', read: ({ motion }) => ({ text: number(motion.distance / 1000, 2), unit: 'km' }) },
    ],
  },
  {
    name: 'Grip',
    wheels: [
      {
        label: 'Grip used',
        unit: '%',
        // Above 1 the tire slides.
        read: ({ tire }) => ({
          text: number(Math.min(9.99, tire.slip) * 100),
          fill: clamp(tire.slip),
          status: judge(tire.slip, 0.85, 1.05),
        }),
      },
      { label: 'Slip', unit: '%', read: ({ tire }) => ({ text: number(tire.slipRatio * 100) }) },
      { label: 'Slip angle', unit: '°', read: ({ tire }) => ({ text: number(-tire.slipAngle * DEGREES, 1) }) },
      { label: 'Load', unit: 'kN', read: (w) => ({ text: kilo(w.load), status: w.grounded ? undefined : 'watch' }) },
      { label: 'Push ahead', unit: 'kN', read: ({ tire }) => ({ text: kilo(tire.forceX) }) },
      { label: 'Push to the right', unit: 'kN', read: ({ tire }) => ({ text: kilo(-tire.forceY) }) },
      { label: 'Heat from sliding', unit: 'kW', read: ({ tire }) => ({ text: number(tire.slidingPower / 1000, 1) }) },
      { label: 'Grip of the ground', read: (w) => ({ text: number(w.groundGrip, 2) }) },
      { label: 'Ground', read: (w) => ({ text: w.grounded ? capital(w.surfaceName) : 'Air' }) },
    ],
  },
  {
    name: 'Suspension',
    wheels: [
      {
        label: 'Travel',
        unit: 'cm',
        read: (w) => {
          const { bumpTravel, droopTravel, rideHeight } = w.suspension,
            travel = w.compression + rideHeight;
          return {
            text: number(travel * 100, 1),
            fill: clamp((travel + droopTravel) / (bumpTravel + droopTravel)),
            status: travel >= bumpTravel ? 'bad' : travel <= -droopTravel || !w.grounded ? 'watch' : 'good',
          };
        },
      },
      { label: 'Spring and damper', unit: 'kN', read: (w) => ({ text: kilo(w.suspensionForce) }) },
      { label: 'Camber', unit: '°', read: (w) => ({ text: number(w.camber * DEGREES, 1) }) },
      { label: 'Turned', unit: '°', read: (w) => ({ text: number(-w.steerAngle * DEGREES, 1) }) },
      { label: 'Tire squashed', unit: 'mm', read: (w) => ({ text: number(w.deflection * 1000) }) },
      {
        label: 'Bent by crashes',
        unit: 'mm',
        read: (w) => {
          const bent = w.damage.length() * 1000;
          return { text: number(bent), status: judge(bent, 5, 40) };
        },
      },
    ],
  },
  {
    name: 'Tires',
    wheels: [
      {
        label: 'Temperature',
        unit: '°C',
        read: ({ tire }) => ({
          text: number(tire.temperature),
          fill: clamp(tire.temperature / 170),
          status: judge(tire.temperature, 130, 170),
        }),
      },
      {
        label: 'Tread, outer',
        unit: '%',
        read: (w) => ({ text: percent(treadLeft(w, 2)), status: judge(treadLeft(w, 2), 0.35, 0) }),
      },
      {
        label: 'Tread, middle',
        unit: '%',
        read: (w) => ({ text: percent(treadLeft(w, 1)), status: judge(treadLeft(w, 1), 0.35, 0) }),
      },
      {
        label: 'Tread, inner',
        unit: '%',
        read: (w) => ({ text: percent(treadLeft(w, 0)), status: judge(treadLeft(w, 0), 0.35, 0) }),
      },
      {
        label: 'Air',
        unit: '%',
        read: ({ tire }) => ({ text: percent(tire.pressure), status: judge(tire.pressure, 0.9, 0.5) }),
      },
      {
        label: 'Harm',
        unit: '%',
        read: ({ tire }) => ({ text: percent(tire.damage), status: judge(tire.damage, 0.4, 0.9) }),
      },
      {
        label: 'Flat spot',
        unit: 'mm',
        read: ({ tire }) => ({
          text: number(tire.flatSpots.depth * 1000, 1),
          status: judge(tire.flatSpots.depth, 0.0005, 0.003),
        }),
      },
      {
        label: 'Dirt or snow on it',
        unit: '%',
        // What counts is what it costs.
        read: ({ tire: { coat } }) => ({ text: percent(coat.amount), status: judge(coat.grip, 0.97, 0.85) }),
      },
      { label: 'Water under it', unit: 'mm', read: (w) => ({ text: number(w.waterDepth, 1) }) },
      {
        label: 'Floating',
        unit: '%',
        read: (w) => ({ text: percent(w.wet.floating), status: judge(w.wet.floating, 0.1, 0.5) }),
      },
      { label: 'Road', unit: '°C', read: (_, { car }, i) => ({ text: number(car.temperatures.road[i]) }) },
      {
        label: 'Condition',
        read: (_, { car }, i) => {
          const { tires, baldTires } = car.state.getState(),
            tire = tires[i];
          if (tire === 'intact' && baldTires.includes(i)) return { text: 'Bald', status: 'bad' };
          return {
            text: CONDITIONS[tire],
            status: tire === 'intact' ? 'good' : tire === 'flatSpotted' ? 'watch' : 'bad',
          };
        },
      },
    ],
  },
  {
    name: 'Brakes',
    wheels: [
      {
        label: 'Disc',
        unit: '°C',
        read: (w) => ({
          text: number(w.brakeTemperature),
          fill: clamp(w.brakeTemperature / 800),
          status: judge(w.brakeTemperature, 450, 700),
        }),
      },
      {
        label: 'Bite',
        unit: '%',
        read: (w) => ({ text: percent(w.brakeFade), status: judge(w.brakeFade, 0.85, 0.6) }),
      },
      { label: 'Torque', unit: 'Nm', read: (w) => ({ text: number(w.brakeTorque) }) },
      {
        label: 'Anti-lock lets go',
        unit: '%',
        read: (w) => ({ text: percent(1 - w.absRelease), status: w.absRelease < 0.97 ? 'watch' : 'good' }),
      },
      {
        label: 'Brake fluid',
        unit: '°C',
        read: (_, { car }, i) => ({
          text: number(car.temperatures.brakeLines[i]),
          status: judge(car.temperatures.brakeLines[i], 190, 230),
        }),
      },
      {
        label: 'Pressure arrives',
        unit: '%',
        read: (w) => ({ text: percent(w.brakeLinePressure), status: judge(w.brakeLinePressure, 0.95, 0.5) }),
      },
      {
        label: 'Wheel speed',
        unit: (units) => units,
        read: (w, { units }) => ({ text: number(speedIn(w.spin * w.rollingRadius, units)) }),
      },
    ],
  },
  {
    name: 'Engine',
    rows: [
      {
        label: 'Revs',
        read: ({ car }) => ({
          text: number(Math.round(car.rpm / 10) * 10),
          unit: 'rpm',
          fill: clamp(car.rpm / car.config.engine.limiterRpm),
          status: car.rpm > car.config.engine.limiterRpm * 0.95 ? 'watch' : undefined,
        }),
      },
      {
        label: 'Power',
        read: ({ car: { simulation: s } }) => ({
          text: number((s.drivetrain.engineTorque * s.drivetrain.engineSpeed) / 1000),
          unit: 'kW',
        }),
      },
      { label: 'Torque', read: ({ car }) => ({ text: number(car.simulation.drivetrain.engineTorque), unit: 'Nm' }) },
      {
        label: 'Boost',
        read: ({ car }) =>
          car.config.engine.turbo.enabled ? plainShare(car.simulation.drivetrain.boost) : { text: 'No turbo' },
      },
      { label: 'Throttle body', read: ({ car }) => plainShare(car.simulation.drivetrain.throttle) },
      {
        label: 'Runs',
        read: ({ car }) => {
          const { engine, engineCondition } = car.state.getState();
          return engineCondition === 'seized'
            ? { text: 'Seized', status: 'bad' }
            : engine === 'stalled'
              ? { text: 'Stalled', status: 'watch' }
              : car.simulation.drivetrain.limiting
                ? { text: 'On the limiter', status: 'watch' }
                : { text: 'Yes', status: 'good' };
        },
      },
      {
        label: 'Engine heat',
        read: ({ car }) => heat(car.temperatures.engine, 130, car.config.engine.damage.temperature),
      },
      { label: 'Coolant', read: ({ car }) => heat(car.temperatures.coolant, 112, 125) },
      { label: 'Engine health', read: ({ car }) => share(car.simulation.drivetrain.health, 0.95, 0.4) },
      { label: 'Power left in the heat', read: ({ car }) => share(car.simulation.drivetrain.heat.torque, 0.97, 0.6) },
    ],
  },
  {
    name: 'Drivetrain',
    rows: [
      {
        label: 'Drive to the front',
        read: ({ car }) => {
          const { layout } = car.config.drivetrain;
          return plainShare(layout === 'rwd' ? 0 : layout === 'fwd' ? 1 : car.simulation.drivetrain.frontShare);
        },
      },
      { label: 'Clutch closed', read: ({ car }) => plainShare(car.simulation.drivetrain.clutchEngagement) },
      {
        label: 'Torque in the clutch',
        read: ({ car }) => ({ text: number(car.simulation.drivetrain.clutchTorque), unit: 'Nm' }),
      },
      {
        label: 'Clutch heat',
        read: ({ car }) => heat(car.temperatures.clutch, 250, car.config.transmission.clutch.damage.temperature),
      },
      { label: 'Clutch left', read: ({ car }) => share(1 - car.simulation.drivetrain.clutchWear) },
      {
        label: 'Gearbox heat',
        read: ({ car }) => heat(car.temperatures.transmission, 140, car.config.transmission.damage.temperature),
      },
      { label: 'Gearbox health', read: ({ car }) => share(car.simulation.drivetrain.gearboxHealth, 0.95, 0.4) },
      ...(['front', 'center', 'rear'] as const).map((name): Row => ({
        label: `${name === 'center' ? 'Middle' : capital(name)} differential`,
        read: ({ car }) => {
          const { layout } = car.config.drivetrain;
          if (
            (name === 'front' && layout === 'rwd') ||
            (name === 'rear' && layout === 'fwd') ||
            (name === 'center' && layout !== 'awd')
          )
            return { text: 'None' };
          if (car.state.getState().brokenDifferentials.includes(name)) return { text: 'Broken', status: 'bad' };
          const { damageTemperature } = car.config.drivetrain[`${name}Differential`];
          return heat(car.temperatures.differentials[name], damageTemperature, damageTemperature * 1.5);
        },
      })),
      {
        label: 'Broken gears',
        wide: true,
        read: ({ car }) => {
          const { brokenGears } = car.state.getState();
          return {
            text: list(
              brokenGears.map((gear) => (gear < 0 ? 'reverse' : String(gear))),
              'None',
            ),
            status: brokenGears.length > 0 ? 'bad' : 'good',
          };
        },
      },
    ],
  },
  {
    name: 'Fluids',
    rows: [
      ...(
        [
          ['Coolant', 'coolant'],
          ['Engine oil', 'engineOil'],
          ['Gearbox fluid', 'transmissionFluid'],
          ['Brake fluid', 'brakeFluid'],
        ] as const
      ).map(([label, fluid]): Row => ({
        label,
        read: ({ car }) => {
          const level = share(car.fluids[fluid], 0.8, 0.4);
          return car.state.getState().leaks[fluid] ? { ...level, unit: '% leaking', status: 'bad' } : level;
        },
      })),
      {
        label: 'Fuel',
        read: ({ car }) => {
          const { leaks, fuelLevel } = car.state.getState();
          return {
            text: number(car.fuel.litres, 1),
            unit: leaks.fuel ? 'l leaking' : 'l',
            fill: clamp(car.fluids.fuel),
            status: leaks.fuel || fuelLevel === 'empty' ? 'bad' : fuelLevel === 'low' ? 'watch' : 'good',
          };
        },
      },
      { label: 'Burns', read: ({ car }) => ({ text: number(car.fuel.perHour, 1), unit: 'l/h' }) },
      {
        label: 'Fuel use',
        read: ({ car }) => ({
          text: car.fuel.per100km === null ? '–' : number(Math.min(999, car.fuel.per100km)),
          unit: 'l/100 km',
        }),
      },
      {
        label: 'Range at this pace',
        read: ({ car }) => {
          const { per100km, litres } = car.fuel;
          // Foot off the pedal, it burns nothing and would get there forever.
          return {
            text: per100km === null || per100km < 0.5 ? '–' : number(Math.min(9999, (litres / per100km) * 100)),
            unit: 'km',
          };
        },
      },
    ],
  },
  {
    name: 'Air',
    rows: [
      { label: 'Drag', read: ({ car }) => ({ text: kilo(car.air.drag, 2), unit: 'kN' }) },
      {
        label: 'Downforce',
        read: ({ car: { air } }) => ({ text: kilo(air.downforceFront + air.downforceRear, 2), unit: 'kN' }),
      },
      { label: 'On the front', read: ({ car }) => ({ text: kilo(car.air.downforceFront, 2), unit: 'kN' }) },
      { label: 'On the rear', read: ({ car }) => ({ text: kilo(car.air.downforceRear, 2), unit: 'kN' }) },
      {
        label: 'Lift under the floor',
        read: ({ car }) => ({
          text: kilo(car.air.lift, 2),
          unit: 'kN',
          status: judge(car.air.lift / (car.config.chassis.mass * 9.81), 0.3, 0.8),
        }),
      },
      { label: 'Draft', read: ({ car }) => plainShare(car.air.draft) },
      {
        label: 'Air speed',
        read: ({ car, units }) => ({ text: number(speedIn(car.air.speed, units)), unit: units }),
      },
      {
        label: 'Wind',
        read: ({ car, units }) => {
          const wind = car.air.wind.clone().applyQuaternion(car.quaternion.clone().invert());
          const from =
            Math.abs(wind.x) > Math.abs(wind.z) ? (wind.x > 0 ? 'right' : 'left') : wind.z > 0 ? 'behind' : 'ahead';
          return wind.length() < 0.5
            ? { text: 'Calm' }
            : { text: number(speedIn(wind.length(), units)), unit: `${units} ${from}` };
        },
      },
      { label: 'Air temperature', read: ({ car }) => ({ text: number(car.temperatures.air), unit: '°C' }) },
      {
        label: 'Rain on the road',
        read: ({ car }) => ({ text: number(car.state.getState().rain.water, 1), unit: 'mm' }),
      },
    ],
  },
  {
    name: 'Motion',
    rows: [
      {
        label: 'Force',
        read: ({ motion: { force } }) => ({ text: number(Math.hypot(force.side, force.ahead), 2), unit: 'g' }),
      },
      { label: 'Up', read: ({ motion }) => ({ text: number(motion.force.up, 2), unit: 'g' }) },
      { label: 'To the right', read: ({ motion }) => ({ text: number(motion.force.side, 2), unit: 'g' }) },
      { label: 'Ahead', read: ({ motion }) => ({ text: number(motion.force.ahead, 2), unit: 'g' }) },
      { label: 'Most in corners', read: ({ motion }) => ({ text: number(motion.most.side, 2), unit: 'g' }) },
      { label: 'Most in braking', read: ({ motion }) => ({ text: number(motion.most.braking, 2), unit: 'g' }) },
      { label: 'Nose up', read: ({ motion }) => ({ text: number(motion.pitch, 1), unit: '°' }) },
      { label: 'Lean to the right', read: ({ motion }) => ({ text: number(motion.roll, 1), unit: '°' }) },
      { label: 'Turning', read: ({ motion }) => ({ text: number(motion.yawRate), unit: '°/s' }) },
      {
        label: 'Drift angle',
        read: ({ motion }) => ({
          text: number(Math.abs(motion.drift), 1),
          unit: '°',
          status: judge(Math.abs(motion.drift), 12, 45),
        }),
      },
      { label: 'Heading', read: ({ motion }) => ({ text: number(motion.heading), unit: '°' }) },
      { label: 'Height', read: ({ car }) => ({ text: number(car.position.y, 1), unit: 'm' }) },
    ],
  },
  {
    name: 'Body',
    rows: [
      {
        label: 'Deepest dent',
        read: ({ car }) => {
          const dent = (car.simulation.softBody?.maxDamage ?? 0) * 100;
          return { text: number(dent), unit: 'cm', status: judge(dent, 3, 25) };
        },
      },
      {
        label: 'Bent overall',
        read: ({ car }) => {
          const bent = car.simulation.softBody?.damage ?? 0;
          return { text: percent(bent), unit: '%', fill: clamp(bent), status: judge(bent, 0.05, 0.4) };
        },
      },
      {
        label: 'Stands',
        read: ({ car }) => {
          const { attitude } = car.state.getState();
          return attitude === 'upright'
            ? { text: 'On its wheels', status: 'good' }
            : { text: attitude === 'onRoof' ? 'On its roof' : 'On its side', status: 'bad' };
        },
      },
      {
        label: 'Weight',
        // The weight of a car is given with a full tank.
        read: ({ car: { config, fluids } }) => ({
          text: number(config.chassis.mass - (1 - fluids.fuel) * config.fuel.capacity * config.fuel.density),
          unit: 'kg',
        }),
      },
      {
        label: 'Lost',
        wide: true,
        read: ({ car }) => {
          const { body } = car.state.getState(),
            lost = (Object.keys(PARTS) as (keyof typeof PARTS)[]).filter((part) => body[part] === 'gone');
          return {
            text: capital(
              list(
                lost.map((part) => PARTS[part]),
                'nothing',
              ),
            ),
            status: lost.length > 0 ? 'bad' : 'good',
          };
        },
      },
      {
        label: 'Cracked',
        wide: true,
        read: ({ car }) => {
          const { body } = car.state.getState(),
            cracked = (Object.keys(PARTS) as (keyof typeof PARTS)[]).filter((part) => body[part] === 'cracked');
          return {
            text: capital(
              list(
                cracked.map((part) => PARTS[part]),
                'nothing',
              ),
            ),
            status: cracked.length > 0 ? 'watch' : 'good',
          };
        },
      },
      {
        label: 'Added parts',
        wide: true,
        read: ({ car }) => {
          const parts = Object.entries<string>(car.state.getState().parts);
          return {
            text: list(
              parts.map(([name, state]) => `${ADDED[name] ?? name} ${state}`),
              'None',
            ),
            status: parts.some(([, state]) => state === 'broken') ? 'bad' : undefined,
          };
        },
      },
      {
        label: 'Lamps lit',
        wide: true,
        read: ({ car }) => {
          const { lamps } = car.state.getState();
          const lit = (Object.keys(LAMPS) as (keyof typeof LAMPS)[]).filter((name) => lamps[name]);
          return {
            text: capital(
              list(
                lit.map((name) => LAMPS[name]),
                'none',
              ),
            ),
          };
        },
      },
    ],
  },
];
