import type { CarConfig } from './index.js';

/** Keys run from the tail (-1) to the nose (+1). Heights are fractions of body height, widths of half the width. */
export type Keys = readonly (readonly [at: number, value: number])[];
/** A stretch along the car, from the back to the front. */
export type Stretch = readonly [from: number, to: number];

/** The shape of a body, and where things are on it. */
export interface BodyStyle {
  readonly roofline: Keys;
  /** Where the flanks end and the windows begin. */
  readonly belt: Keys;
  readonly width: Keys;
  readonly topWidth: Keys;
  readonly underside: Keys;
  readonly windscreen: Stretch;
  readonly rearWindow: Stretch;
  readonly sideWindows: readonly Stretch[];
  readonly door: Stretch;
  /** How far the doors are hollowed out, as a share of half the width. */
  readonly hollow: number;
  /** How far the wheel arches stand out, in metres. */
  readonly flare: number;
  readonly mirror: { readonly at: number; readonly height: number; readonly size: number };
  /** Where `activeAero` puts its wing. */
  readonly wing: number;
  /** An open bed behind the cab, and how high its floor is. */
  readonly bed?: { readonly from: number; readonly to: number; readonly floor: number };
}

const UNDERSIDE: Keys = [
  [-1, 0.2],
  [-0.9, 0.09],
  [-0.7, 0.02],
  [0, 0],
  [0.75, 0.01],
  [0.92, 0.04],
  [1, 0.1],
];

const coupe: BodyStyle = {
  roofline: [
    [-1, 0.7],
    [-0.93, 0.745],
    [-0.8, 0.742],
    [-0.64, 0.78],
    [-0.42, 0.905],
    [-0.22, 0.982],
    [-0.08, 1],
    [0.06, 0.975],
    [0.22, 0.85],
    [0.38, 0.69],
    [0.5, 0.655],
    [0.68, 0.615],
    [0.85, 0.54],
    [0.95, 0.45],
    [1, 0.38],
  ],
  belt: [
    [-1, 0.64],
    [-0.8, 0.69],
    [-0.58, 0.7],
    [-0.25, 0.655],
    [0.1, 0.635],
    [0.38, 0.625],
    [0.62, 0.59],
    [0.85, 0.49],
    [0.95, 0.41],
    [1, 0.35],
  ],
  width: [
    [-1, 0.83],
    [-0.94, 0.9],
    [-0.8, 0.96],
    [-0.6, 1],
    [-0.35, 0.965],
    [0, 0.945],
    [0.3, 0.955],
    [0.6, 0.99],
    [0.78, 0.96],
    [0.92, 0.87],
    [1, 0.74],
  ],
  topWidth: [
    [-1, 0.76],
    [-0.8, 0.79],
    [-0.6, 0.7],
    [-0.3, 0.6],
    [-0.05, 0.575],
    [0.1, 0.59],
    [0.38, 0.72],
    [0.6, 0.78],
    [0.85, 0.72],
    [1, 0.58],
  ],
  underside: UNDERSIDE,
  windscreen: [0.085, 0.365],
  rearWindow: [-0.62, -0.25],
  sideWindows: [
    [-0.5, -0.135],
    [-0.105, 0.27],
  ],
  door: [-0.215, 0.3],
  hollow: 0.03,
  flare: 0,
  mirror: { at: 0.25, height: 0.662, size: 1 },
  wing: -0.86,
};

const hatchback: BodyStyle = {
  roofline: [
    [-1, 0.6],
    [-0.97, 0.665],
    [-0.915, 0.735],
    [-0.83, 0.845],
    [-0.755, 0.918],
    [-0.68, 0.948],
    [-0.5, 0.973],
    [-0.25, 0.996],
    [-0.05, 1],
    [0.12, 0.972],
    [0.3, 0.84],
    [0.47, 0.7],
    [0.6, 0.672],
    [0.78, 0.625],
    [0.9, 0.555],
    [0.96, 0.49],
    [1, 0.43],
  ],
  belt: [
    [-1, 0.56],
    [-0.9, 0.672],
    [-0.7, 0.692],
    [-0.45, 0.668],
    [-0.2, 0.646],
    [0.1, 0.632],
    [0.45, 0.612],
    [0.62, 0.588],
    [0.85, 0.505],
    [0.95, 0.44],
    [1, 0.39],
  ],
  width: [
    [-1, 0.87],
    [-0.94, 0.935],
    [-0.8, 0.975],
    [-0.63, 1],
    [-0.35, 0.968],
    [0, 0.952],
    [0.3, 0.96],
    [0.63, 0.995],
    [0.8, 0.968],
    [0.93, 0.89],
    [1, 0.78],
  ],
  topWidth: [
    [-1, 0.8],
    [-0.92, 0.755],
    [-0.8, 0.685],
    [-0.65, 0.65],
    [-0.2, 0.64],
    [0.1, 0.645],
    [0.3, 0.7],
    [0.47, 0.765],
    [0.62, 0.8],
    [0.85, 0.76],
    [1, 0.63],
  ],
  underside: UNDERSIDE,
  windscreen: [0.14, 0.455],
  rearWindow: [-0.91, -0.745],
  sideWindows: [
    [-0.6, -0.285],
    [-0.255, 0.335],
  ],
  door: [-0.315, 0.37],
  hollow: 0.035,
  flare: 0.004,
  mirror: { at: 0.325, height: 0.665, size: 1 },
  wing: -0.7,
};

/** What makes a car different from another with nearly the same body. */
const rally: BodyStyle = {
  ...hatchback,
  width: hatchback.width.map(([at, value]) => [at, value * 0.965] as const),
  hollow: 0.02,
  flare: 0.034,
  wing: -0.7,
};

const muscle: BodyStyle = {
  roofline: [
    [-1, 0.7],
    [-0.975, 0.762],
    [-0.9, 0.772],
    [-0.74, 0.762],
    [-0.62, 0.795],
    [-0.42, 0.912],
    [-0.25, 0.985],
    [-0.12, 1],
    [0, 0.98],
    [0.12, 0.885],
    [0.27, 0.735],
    [0.38, 0.716],
    [0.6, 0.706],
    [0.8, 0.685],
    [0.93, 0.65],
    [0.98, 0.615],
    [1, 0.57],
  ],
  belt: [
    [-1, 0.64],
    [-0.8, 0.712],
    [-0.6, 0.718],
    [-0.33, 0.675],
    [0.05, 0.655],
    [0.3, 0.652],
    [0.6, 0.648],
    [0.85, 0.625],
    [0.96, 0.575],
    [1, 0.53],
  ],
  width: [
    [-1, 0.89],
    [-0.95, 0.94],
    [-0.8, 0.975],
    [-0.6, 1],
    [-0.38, 0.972],
    [-0.1, 0.94],
    [0.2, 0.945],
    [0.58, 0.985],
    [0.8, 0.972],
    [0.94, 0.925],
    [1, 0.865],
  ],
  topWidth: [
    [-1, 0.8],
    [-0.8, 0.8],
    [-0.62, 0.71],
    [-0.35, 0.6],
    [-0.12, 0.565],
    [0.05, 0.59],
    [0.27, 0.74],
    [0.4, 0.8],
    [0.7, 0.825],
    [0.9, 0.81],
    [1, 0.76],
  ],
  underside: UNDERSIDE,
  windscreen: [0.015, 0.258],
  rearWindow: [-0.6, -0.29],
  sideWindows: [
    [-0.44, -0.215],
    [-0.185, 0.175],
  ],
  door: [-0.245, 0.235],
  hollow: 0.045,
  flare: 0.006,
  mirror: { at: 0.175, height: 0.685, size: 1 },
  wing: -0.9,
};

const pickup: BodyStyle = {
  roofline: [
    [-1, 0.628],
    [-0.262, 0.64],
    [-0.25, 0.655],
    [-0.222, 0.93],
    [-0.18, 0.975],
    [-0.05, 1],
    [0.1, 0.988],
    [0.17, 0.945],
    [0.28, 0.79],
    [0.385, 0.658],
    [0.5, 0.642],
    [0.75, 0.625],
    [0.92, 0.6],
    [0.98, 0.57],
    [1, 0.53],
  ],
  belt: [
    [-1, 0.605],
    [-0.5, 0.61],
    [-0.2, 0.612],
    [0.1, 0.6],
    [0.4, 0.592],
    [0.7, 0.578],
    [0.92, 0.545],
    [1, 0.49],
  ],
  width: [
    [-1, 0.94],
    [-0.975, 0.965],
    [-0.62, 0.985],
    [-0.3, 0.965],
    [0, 0.955],
    [0.3, 0.96],
    [0.62, 0.99],
    [0.85, 0.97],
    [0.95, 0.93],
    [1, 0.87],
  ],
  topWidth: [
    [-1, 0.885],
    [-0.3, 0.885],
    [-0.255, 0.86],
    [-0.222, 0.735],
    [-0.18, 0.715],
    [0, 0.705],
    [0.15, 0.72],
    [0.3, 0.76],
    [0.4, 0.81],
    [0.7, 0.84],
    [0.9, 0.82],
    [1, 0.76],
  ],
  underside: [
    [-1, 0.17],
    [-0.92, 0.1],
    [-0.8, 0.03],
    [0, 0],
    [0.75, 0.02],
    [0.92, 0.07],
    [1, 0.13],
  ],
  windscreen: [0.155, 0.37],
  rearWindow: [-0.247, -0.225],
  sideWindows: [
    [-0.165, 0.03],
    [0.052, 0.285],
  ],
  door: [0.035, 0.345],
  hollow: 0.02,
  flare: 0.022,
  mirror: { at: 0.28, height: 0.655, size: 1.35 },
  wing: -0.18,
  bed: { from: -0.965, to: -0.275, floor: 0.34 },
};

export const bodyStyles = { coupe, hatchback, rally, muscle, pickup } as const satisfies Record<
  CarConfig['visuals']['body'],
  BodyStyle
>;
export const styleOf = ({ visuals }: CarConfig): BodyStyle => bodyStyles[visuals.body];
