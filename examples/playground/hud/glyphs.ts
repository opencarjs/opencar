import { make } from './dom.js';
import { svg } from './svg.js';

/** Everything on a controller that the game uses. The names are those of an Xbox controller. */
export type PadButton =
  | 'a'
  | 'b'
  | 'x'
  | 'y'
  | 'lb'
  | 'rb'
  | 'lt'
  | 'rt'
  | 'view'
  | 'menu'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'sides'
  | 'dpad'
  | 'ls'
  | 'rs';
export type PadMake = 'xbox' | 'playstation';

const NAMES: Readonly<Record<PadMake, Readonly<Record<PadButton, string>>>> = {
  xbox: {
    a: 'A',
    b: 'B',
    x: 'X',
    y: 'Y',
    lb: 'LB',
    rb: 'RB',
    lt: 'LT',
    rt: 'RT',
    view: 'View',
    menu: 'Menu',
    up: 'D-pad up',
    down: 'D-pad down',
    left: 'D-pad left',
    right: 'D-pad right',
    sides: 'D-pad left and right',
    dpad: 'D-pad',
    ls: 'Left stick',
    rs: 'Right stick',
  },
  playstation: {
    a: 'Cross',
    b: 'Circle',
    x: 'Square',
    y: 'Triangle',
    lb: 'L1',
    rb: 'R1',
    lt: 'L2',
    rt: 'R2',
    view: 'Create',
    menu: 'Options',
    up: 'D-pad up',
    down: 'D-pad down',
    left: 'D-pad left',
    right: 'D-pad right',
    sides: 'D-pad left and right',
    dpad: 'D-pad',
    ls: 'Left stick',
    rs: 'Right stick',
  },
};
/** Shapes on the face buttons of a PlayStation controller. */
const SHAPES: Readonly<Partial<Record<PadButton, string>>> = {
  a: 'm7.5 7.5 9 9m0-9-9 9',
  b: 'M12 6.8a5.2 5.2 0 1 0 0 10.4 5.2 5.2 0 0 0 0-10.4',
  x: 'M7.4 7.4h9.2v9.2H7.4Z',
  y: 'm12 6.6 5.4 9.4H6.6Z',
};
/** The four arms of the d-pad. */
const ARMS: Readonly<Record<'up' | 'down' | 'left' | 'right', string>> = {
  up: 'M9 3h6v6H9Z',
  down: 'M9 15h6v6H9Z',
  left: 'M3 9h6v6H3Z',
  right: 'M15 9h6v6h-6Z',
};

/** Tells by its name which symbols a controller has. */
export const makeOf = (id: string): PadMake =>
  /playstation|dualsense|dualshock|054c/i.test(id) ? 'playstation' : 'xbox';

let shown: PadMake = 'xbox';

function draw(button: PadButton): SVGElement {
  const name = NAMES[shown][button],
    wide = ['lb', 'rb', 'lt', 'rt'].includes(button),
    picture = svg('svg', { viewBox: wide ? '0 0 32 24' : '0 0 24 24', 'aria-hidden': 'true' });
  if (wide) {
    // Bumpers are flat, triggers stand up and are round at the top.
    const path = button.endsWith('b')
      ? 'M7 4h18a5 5 0 0 1 5 5v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V9a5 5 0 0 1 5-5Z'
      : 'M11 1h10a9 9 0 0 1 9 9v10a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V10a9 9 0 0 1 9-9Z';
    picture.append(svg('path', { class: 'body', d: path }), svg('text', { x: 16, y: 17 }, name));
  } else if (button in ARMS || button === 'sides' || button === 'dpad') {
    picture.append(svg('path', { class: 'body', d: 'M8 2h8v6h6v8h-6v6H8v-6H2V8h6Z' }));
    for (const arm of Object.keys(ARMS) as (keyof typeof ARMS)[])
      if (arm === button || button === 'dpad' || (button === 'sides' && (arm === 'left' || arm === 'right')))
        picture.append(svg('path', { class: 'arm', d: ARMS[arm] }));
  } else if (button === 'ls' || button === 'rs') {
    picture.append(
      svg('circle', { class: 'body', cx: 12, cy: 12, r: 10.5 }),
      svg('circle', { class: 'line', cx: 12, cy: 12, r: 7.6 }),
      svg('text', { x: 12, y: 16 }, button === 'ls' ? 'L' : 'R'),
    );
  } else if (button === 'view' || button === 'menu') {
    picture.append(
      svg('circle', { class: 'body', cx: 12, cy: 12, r: 10.5 }),
      svg('path', {
        class: 'line',
        d: button === 'menu' ? 'M7 8.5h10M7 12h10M7 15.5h10' : 'M10.5 10.5h6.5v6h-6.5ZM13 7.5H7v6h1.5',
      }),
    );
  } else {
    const shape = shown === 'playstation' ? SHAPES[button] : undefined;
    picture.append(
      svg('circle', { class: 'body', cx: 12, cy: 12, r: 10.5 }),
      shape ? svg('path', { class: 'shape', d: shape }) : svg('text', { class: 'letter', x: 12, y: 17 }, name),
    );
  }
  return picture;
}

function fill(element: HTMLElement): void {
  const button = element.dataset['button'] as PadButton;
  element.setAttribute('role', 'img');
  element.setAttribute('aria-label', NAMES[shown][button]);
  element.replaceChildren(draw(button));
}

/** The picture of a button. It changes with the controller, see {@link showPad}. */
export function padGlyph(button: PadButton): HTMLElement {
  const element = make('span', { className: 'pad' });
  element.dataset['button'] = button;
  fill(element);
  return element;
}

/** Draws every button of the interface for this make of controller. */
export function showPad(by: PadMake, ui: HTMLElement): void {
  shown = by;
  ui.dataset['pad'] = by;
  for (const element of ui.querySelectorAll<HTMLElement>('.pad[data-button]')) fill(element);
}

/** What to press for something, on whatever the player holds: keys or buttons, and what it does. */
export function prompt(text: string, keys: readonly string[], pad: readonly PadButton[]): HTMLElement {
  const press = make('span', { className: 'prompt' });
  if (keys.length > 0)
    press.append(make('span', { className: 'keyboard' }, ...keys.map((key) => make('kbd', { textContent: key }))));
  if (pad.length > 0) press.append(make('span', { className: 'gamepad' }, ...pad.map(padGlyph)));
  // Without anything to press on this device, the words would only confuse.
  press.dataset['for'] = [keys.length > 0 && 'keyboard', pad.length > 0 && 'gamepad'].filter(Boolean).join(' ');
  press.append(text);
  return press;
}

/** Line drawings in one weight, 24 units wide. */
const ICONS = {
  repair:
    'M14.5 6.5a4.5 4.5 0 0 0-6 5.6L3.6 17a2 2 0 0 0 0 2.8l.6.6a2 2 0 0 0 2.8 0l4.9-4.9a4.5 4.5 0 0 0 5.6-6l-2.9 2.9-2.9-.1-.1-2.9Z',
  telemetry: 'M3 20h18M5 16l4-6 4 3 6-9',
  weather: 'M7 14a4 4 0 1 1 .8-7.9A5.5 5.5 0 0 1 18 8a3 3 0 0 1 0 6ZM8 17.5 7 20M12.5 17.5l-1 2.5M17 17.5 16 20',
  time: 'M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9Z',
  hazard: 'M12 4 2.8 20h18.4ZM12 9.5 7.6 17.2h8.8Z',
  autopilot:
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 9.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6ZM3.5 10.5l6.3.8M20.5 10.5l-6.3.8M12 14.3V21',
  flip: 'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5',
  restart: 'M5 21V4h13l-3 4 3 4H5',
  camera: 'M3 8h4l2-3h6l2 3h4v11H3ZM12 10a3.3 3.3 0 1 0 0 6.6 3.3 3.3 0 0 0 0-6.6Z',
  undo: 'M4 9h10a5.5 5.5 0 0 1 0 11H8M8 4.5 3.5 9 8 13.5',
  rewind: 'M11 6 4 12l7 6ZM20 6l-7 6 7 6Z',
  menu: 'M4 7h16M4 12h16M4 17h16',
  previous: 'm15 5-7 7 7 7',
  next: 'm9 5 7 7-7 7',
  grow: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  close: 'm6 6 12 12M18 6 6 18',
  drive: 'M12 20V5M5.5 11.5 12 5l6.5 6.5',
  share: 'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1',
  infield: 'M3 18h4l10-9h4M3 21h18',
  hills: 'M2 19 8.5 8l4 6.5 2.5-3.5 7 8Z',
  track: 'M7 5h7a4 4 0 0 1 0 8h-4a3 3 0 0 0 0 6h8M5 3v6',
  warning: 'M12 3.2 1.9 20.5h20.2ZM12 9.5v5M12 17.3v.2',
} as const;
export type IconName = keyof typeof ICONS;
export const icon = (name: IconName): SVGElement =>
  svg('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }));
