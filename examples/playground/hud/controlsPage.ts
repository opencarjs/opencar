import { BINDINGS } from '../controls.js';
import { make } from './dom.js';
import { padGlyph } from './glyphs.js';
import { svg } from './svg.js';

/** What each part of the controller does while driving: where it is on the drawing, and where its name stands. */
const CALLOUTS: readonly {
  readonly at: readonly [x: number, y: number];
  readonly side: 'left' | 'right';
  readonly y: number;
  readonly text: string;
}[] = [
  { at: [206, 34], side: 'left', y: 22, text: 'Brake, reverse' },
  { at: [200, 54], side: 'left', y: 54, text: 'Clutch' },
  { at: [201, 103], side: 'left', y: 86, text: 'Steer' },
  { at: [234, 136], side: 'left', y: 118, text: 'Headlights' },
  { at: [220, 150], side: 'left', y: 150, text: 'Indicators, pages' },
  { at: [234, 164], side: 'left', y: 182, text: 'Telemetry' },
  { at: [274, 102], side: 'left', y: 214, text: 'Shortcuts' },
  { at: [394, 34], side: 'right', y: 22, text: 'Accelerate' },
  { at: [400, 54], side: 'right', y: 54, text: 'Camera' },
  { at: [402, 84], side: 'right', y: 86, text: 'Rewind' },
  { at: [420, 102], side: 'right', y: 118, text: 'Shift up' },
  { at: [402, 120], side: 'right', y: 150, text: 'Handbrake' },
  { at: [384, 102], side: 'right', y: 182, text: 'Shift down' },
  { at: [366, 150], side: 'right', y: 214, text: 'Look around' },
];

/** The controller from the front, with a line from each part to what it does. */
function drawing(): SVGElement {
  const line = (d: string, name = ''): SVGElement => svg('path', { d, class: name }),
    round = (cx: number, cy: number, r: number, name = ''): SVGElement => svg('circle', { cx, cy, r, class: name });
  return svg(
    'svg',
    {
      class: 'controller',
      viewBox: '0 0 600 240',
      role: 'img',
      'aria-label': 'What each part of the controller does. The list below says the same.',
    },
    line('M186 44c2-16 14-24 34-24 8 0 12 6 13 16M414 44c-2-16-14-24-34-24-8 0-12 6-13 16'),
    line('M176 62c8-12 26-20 50-21h148c24 1 42 9 50 21'),
    line(
      'M226 46h148c34 0 52 16 60 46l16 76c6 30-8 50-26 50-16 0-26-12-38-30-8-12-18-16-34-16h-104c-16 0-26 4-34 16-12 18-22 30-38 30-18 0-32-20-26-50l16-76c8-30 26-46 60-46Z',
      'shell',
    ),
    round(201, 103, 19),
    round(201, 103, 11),
    round(366, 150, 19),
    round(366, 150, 11),
    line('M227 129h14v14h14v14h-14v14h-14v-14h-14v-14h14Z'),
    ...(
      [
        [402, 84],
        [420, 102],
        [402, 120],
        [384, 102],
      ] as const
    ).map(([x, y]) => round(x, y, 8.5)),
    round(274, 102, 6.5),
    round(326, 102, 6.5),
    ...CALLOUTS.flatMap(({ at: [x, y], side, y: to, text }) => {
      const left = side === 'left',
        edge = left ? 146 : 454;
      return [
        line(`M${x} ${y}L${left ? edge + 22 : edge - 22} ${to}H${edge}`, 'lead'),
        round(x, y, 2.6, 'end'),
        svg('text', { x: left ? edge - 6 : edge + 6, y: to + 5, 'text-anchor': left ? 'end' : 'start' }, text),
      ];
    }),
  );
}

/** Everything that can be pressed, as a drawing of the controller and as lists, without what this page does not have. */
export function controlsPage(without: readonly string[] = []): HTMLElement {
  const page = make('div', { className: 'controls' });
  page.append(drawing());
  for (const { name, rows } of BINDINGS) {
    const body = make('tbody');
    for (const { name: does, keys, pad } of rows.filter((row) => !without.includes(row.name))) {
      const buttons = make('td', {}, ...pad.map(padGlyph));
      if (pad.length === 0) buttons.append(make('span', { className: 'elsewhere', textContent: 'Menu' }));
      body.append(
        make(
          'tr',
          {},
          make('th', { scope: 'row', textContent: does }),
          make('td', {}, ...keys.map((key) => make('kbd', { textContent: key }))),
          buttons,
        ),
      );
    }
    const head = make('tr', {}, make('th', { scope: 'col', textContent: name }));
    for (const device of ['Keyboard', 'Controller']) head.append(make('th', { scope: 'col', textContent: device }));
    page.append(make('table', {}, make('thead', {}, head), body));
  }
  return page;
}
