import { Color, type ColorRepresentation } from 'three';

import type { SurfaceConfig } from '../config/index.js';
import { LOOSE } from './slides.js';

/** What tires leave behind on a surface. Leave out what should look as usual. */
export interface SurfaceLook {
  /** Colour of skid marks. */
  readonly mark?: ColorRepresentation;
  /** Colour of smoke on hard ground, and of dust on loose ground. */
  readonly cloud?: ColorRepresentation;
  /** How much of that there is. 1 is usual, 0 none. */
  readonly clouds?: number;
  /** Colours of the stones or earth that fly off loose ground. */
  readonly pieces?: readonly ColorRepresentation[];
  /** Whether those are long and thin, such as grass. */
  readonly blades?: boolean;
}
export interface FullLook {
  readonly mark: Color;
  readonly cloud: Color;
  readonly clouds: number;
  readonly pieces: readonly Color[];
  readonly blades: boolean;
  /** Colour of what sticks to tires and comes off on the road, from `config.surfaces`. */
  readonly tracks: Color;
}

/** What is known by name. Anything else looks like the one that it drives like. */
const LOOKS: Readonly<Record<string, SurfaceLook>> = {
  asphalt: { mark: '#0c0d0f', cloud: '#e4e7ea' },
  wet: { mark: '#15181b' },
  ice: { mark: '#eef8fd', cloud: '#ffffff', clouds: 0.5 },
  dirt: { mark: '#3d3022', cloud: '#a39378', pieces: ['#5e4a33', '#3f3122'] },
  gravel: { mark: '#5d4f38', cloud: '#c3b6a0', pieces: ['#9c8a6b', '#75664c', '#b5a88e'] },
  grass: { mark: '#3b3323', cloud: '#8a8060', clouds: 0.6, pieces: ['#4f6b2f', '#6b8440', '#4a3a26'], blades: true },
  snow: { mark: '#c9d6de', cloud: '#ffffff', pieces: ['#f4f8fb'] },
};

/** Finds out what each surface looks like, and remembers it. */
export class SurfaceLooks {
  private readonly found = new Map<
    string,
    { readonly like: string; readonly color: string; readonly look: FullLook }
  >();

  constructor(private readonly own: Readonly<Record<string, SurfaceLook>> = {}) {}

  of(name: string, { looseness, grip, color }: SurfaceConfig): FullLook {
    const like = looseness >= LOOSE ? 'dirt' : grip < 0.25 ? 'ice' : 'asphalt',
      known = this.found.get(name);
    // A car may have been told otherwise about this surface since.
    if (known?.like === like && known.color === color) return known.look;
    const { mark, cloud, clouds, pieces, blades } = {
      ...LOOKS['dirt'],
      ...LOOKS[like],
      ...LOOKS[name],
      ...this.own[name],
    };
    const look: FullLook = {
      mark: new Color(mark),
      cloud: new Color(cloud),
      clouds: clouds ?? 1,
      pieces: (pieces ?? []).map((piece) => new Color(piece)),
      blades: blades ?? false,
      tracks: new Color(color),
    };
    this.found.set(name, { like, color, look });
    return look;
  }
}
