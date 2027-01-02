import type { Action, Controls } from './controls.js';
import { icon, type IconName } from './hud/glyphs.js';

/** How far a thumb moves from where it came down to full lock, and to look all the way round, in pixels. */
const STEER_REACH = 64,
  LOOK_REACH = 90;

const BUTTONS: readonly { readonly action: Action; readonly icon: IconName; readonly name: string }[] = [
  { action: 'menu', icon: 'menu', name: 'Menu' },
  { action: 'quick', icon: 'repair', name: 'Repair and other shortcuts' },
  { action: 'camera', icon: 'camera', name: 'Switch camera' },
  { action: 'telemetry', icon: 'telemetry', name: 'Telemetry' },
];

/**
 * Pedals, a steering pad and buttons for touch screens. The left thumb steers by sliding sideways from wherever
 * it comes down, the right one works the pedals, and dragging the upper part of the picture looks around.
 */
export class TouchPad {
  readonly element = document.createElement('div');
  private readonly knob: HTMLElement;

  constructor(controls: Controls, onAction: (action: Action) => void) {
    this.element.id = 'touch';
    const { touch } = controls;
    const part = (id: string, name: string, text = ''): HTMLElement => {
      const element = document.createElement('div');
      element.id = id;
      element.setAttribute('role', 'button');
      element.setAttribute('aria-label', name);
      element.textContent = text;
      return element;
    };
    const look = part('touch-look', 'Look around'),
      steer = part('touch-steer', 'Steer'),
      bar = document.createElement('div');
    this.knob = document.createElement('i');
    steer.append(this.knob);
    bar.id = 'touch-buttons';
    this.element.append(look, steer, bar);

    this.drag(
      steer,
      (dx) => {
        touch.steer = Math.max(-1, Math.min(1, dx / STEER_REACH));
        this.knob.style.translate = `${touch.steer * STEER_REACH}px 0`;
      },
      () => {
        touch.steer = 0;
        this.knob.style.translate = '0 0';
      },
    );
    this.drag(
      look,
      (dx, dy) => {
        touch.look.x = Math.max(-1, Math.min(1, dx / LOOK_REACH));
        touch.look.y = Math.max(-1, Math.min(1, -dy / LOOK_REACH));
      },
      () => Object.assign(touch.look, { x: 0, y: 0 }),
    );
    for (const [id, name, text, key] of [
      ['touch-gas', 'Accelerate', 'Gas', 'throttle'],
      ['touch-brake', 'Brake and reverse', 'Brake', 'brake'],
      ['touch-handbrake', 'Handbrake', 'Hand', 'handbrake'],
      ['touch-rewind', 'Rewind', 'Rewind', 'rewind'],
    ] as const) {
      const pedal = part(id, name, key === 'rewind' ? '' : text);
      if (key === 'rewind') pedal.append(icon('rewind'));
      this.drag(
        pedal,
        () => (touch[key] = 1),
        () => (touch[key] = 0),
      );
      (key === 'rewind' ? bar : this.element).append(pedal);
    }
    for (const { action, icon: picture, name } of BUTTONS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.append(icon(picture));
      button.setAttribute('aria-label', name);
      button.addEventListener('click', () => {
        onAction(action);
        // Or Enter and Space would press it again.
        button.blur();
      });
      bar.append(button);
    }
  }

  /** Follows one finger from where it comes down. */
  private drag(element: HTMLElement, move: (dx: number, dy: number) => void, end: () => void): void {
    let finger: number | null = null,
      x = 0,
      y = 0;
    element.addEventListener('pointerdown', (event) => {
      if (finger !== null) return;
      event.preventDefault();
      finger = event.pointerId;
      [x, y] = [event.clientX, event.clientY];
      element.setPointerCapture(finger);
      element.classList.add('held');
      move(0, 0);
    });
    element.addEventListener('pointermove', (event) => {
      if (event.pointerId === finger) move(event.clientX - x, event.clientY - y);
    });
    const release = (event: PointerEvent): void => {
      if (event.pointerId !== finger) return;
      finger = null;
      element.classList.remove('held');
      end();
    };
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      element.addEventListener(type, release);
  }
}
