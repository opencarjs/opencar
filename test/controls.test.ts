import { describe, expect, it } from 'bun:test';

import { PerspectiveCamera, Quaternion, Vector3 } from 'three';

import { CameraRig } from '../examples/playground/CameraRig.js';
import { type Action, Controls, type Device, type Step } from '../examples/playground/controls.js';
import { Car } from '../src/Car.js';
import type { CarCommand } from '../src/index.js';

const FRAME = 1 / 60;

function setup() {
  const keys = new EventTarget(),
    actions: (Action | CarCommand)[] = [],
    devices: Device[] = [],
    steps: Step[] = [];
  let pads: readonly (Gamepad | null)[] = [];
  const controls = new Controls({
    keys,
    gamepads: () => pads,
    onAction: (action) => actions.push(action),
    onDevice: (device) => devices.push(device),
    onStep: (step) => steps.push(step),
  });
  const input = { throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0 };
  const key = (type: 'keydown' | 'keyup', code: string, more: object = {}): boolean => {
    const event = Object.assign(new Event(type, { cancelable: true }), { code, ...more });
    if ('on' in more) Object.defineProperty(event, 'target', { value: more.on });
    return !keys.dispatchEvent(event);
  };
  return {
    controls,
    input,
    actions,
    devices,
    steps,
    /** Both return whether the browser's own reaction was prevented. */
    press: (code: string, more?: object) => key('keydown', code, more),
    release: (code: string) => key('keyup', code),
    blur: () => keys.dispatchEvent(new Event('blur')),
    plug: (...next: (Gamepad | null)[]) => void (pads = next),
    run: (frames = 1) => {
      for (let i = 0; i < frames; i++) controls.update(input, FRAME);
      return input;
    },
  };
}

/** An Xbox controller as browsers report it. `held` lists buttons by number, as pressed or as 0..1. */
function xbox(
  held: Readonly<Record<number, number>> = {},
  axes: readonly number[] = [0, 0, 0, 0],
  more: Partial<Gamepad> = {},
): Gamepad {
  const buttons = Array.from({ length: 17 }, (_, i) => ({
    value: held[i] ?? 0,
    pressed: (held[i] ?? 0) > 0.1,
    touched: false,
  }));
  return {
    index: 0,
    id: 'Xbox One Controller',
    connected: true,
    mapping: 'standard',
    timestamp: 1,
    buttons,
    axes,
    ...more,
  } as unknown as Gamepad;
}

describe('keyboard', () => {
  it.each([
    ['KeyW', 'throttle', 1],
    ['KeyS', 'brake', 1],
    ['KeyA', 'steer', -1],
    ['KeyD', 'steer', 1],
    ['ArrowUp', 'throttle', 1],
    ['ArrowDown', 'brake', 1],
    ['ArrowLeft', 'steer', -1],
    ['ArrowRight', 'steer', 1],
    ['Space', 'handbrake', 1],
    ['ShiftLeft', 'clutch', 1],
  ] as const)('%s works the %s', (code, control, value) => {
    const t = setup();
    t.press(code);
    expect(t.run(40)[control]).toBe(value);
    t.release(code);
    expect(t.run(40)).toEqual({ throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0 });
  });

  it('looks around with the number pad', () => {
    const t = setup();
    for (const [code, x, y] of [
      ['Numpad4', -1, 0],
      ['Numpad6', 1, 0],
      ['Numpad8', 0, 1],
      ['Numpad2', 0, -1],
    ] as const) {
      t.press(code);
      expect(t.run(20)).toEqual({ throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0 });
      expect({ ...t.controls.look }).toEqual({ x, y });
      t.release(code);
    }
  });

  it('fires each action once per press', () => {
    const t = setup();
    for (const code of ['KeyE', 'KeyQ', 'Tab', 'Backspace', 'KeyF']) {
      t.press(code);
      t.press(code, { repeat: true });
    }
    expect(t.actions).toEqual(['shiftUp', 'shiftDown', 'camera', 'reset', 'repair']);
  });

  it('leaves shortcuts and menus to the browser', () => {
    const t = setup();
    expect(t.press('KeyR', { ctrlKey: true })).toBe(false);
    expect(t.press('Tab', { altKey: true })).toBe(false);
    expect(t.press('Tab', { shiftKey: true })).toBe(false);
    expect(t.press('KeyE', { on: { tagName: 'INPUT', type: 'text' } })).toBe(false);
    expect(t.press('ArrowDown', { on: { tagName: 'SELECT' } })).toBe(false);
    expect(t.press('Space', { on: { tagName: 'BUTTON' } })).toBe(false);
    expect(t.actions).toEqual([]);
    // But a clicked checkbox or folder must not take the steering away.
    t.press('KeyW', { on: { tagName: 'INPUT', type: 'checkbox' } });
    expect(t.run(40)).toMatchObject({ throttle: 1, handbrake: 0 });
  });

  it('lets go of everything when the window loses focus', () => {
    const t = setup();
    t.press('KeyW');
    t.run(40);
    t.blur();
    expect(t.run(40).throttle).toBe(0);
  });
});

describe('touch screen', () => {
  it('drives alongside the keyboard, and lets go again', () => {
    const t = setup(),
      { touch } = t.controls;
    Object.assign(touch, { throttle: 1, steer: -0.5, handbrake: 1, rewind: 1, look: { x: 0.4, y: -1 } });
    expect(t.run(60)).toEqual({ throttle: 1, brake: 0, steer: -0.5, handbrake: 1, clutch: 0 });
    expect({ ...t.controls.look }).toEqual({ x: 0.4, y: -1 });
    expect(t.controls.rewinding).toBe(true);
    Object.assign(touch, { throttle: 0, steer: 0, handbrake: 0, rewind: 0, look: { x: 0, y: 0 } });
    expect(t.run(60)).toEqual({ throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0 });
    expect(t.controls.rewinding).toBe(false);
  });
});

describe('Xbox controller', () => {
  it('passes triggers and sticks straight through', () => {
    const t = setup();
    t.plug(xbox({ 7: 0.5, 6: 1 }, [0.6, 0, 0, 0]));
    const { throttle, brake, steer } = t.run();
    expect(throttle).toBeCloseTo(0.5, 1);
    expect(brake).toBe(1);
    expect(steer).toBeCloseTo(0.56, 1);
    t.plug(xbox({ 0: 1, 4: 1 }, [-1, 0, 0, 0]));
    expect(t.run()).toEqual({ throttle: 0, brake: 0, steer: -1, handbrake: 1, clutch: 1 });
  });

  it('ignores sticks and triggers that rest a little off zero', () => {
    const t = setup();
    t.plug(xbox({ 6: 0.03, 7: 0.03 }, [0.1, -0.08, -0.15, 0.15]));
    expect(t.run(5)).toEqual({ throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0 });
    expect({ ...t.controls.look }).toEqual({ x: 0, y: 0 });
    expect(t.devices).toEqual([]);
  });

  it('shifts and switches the camera once per press', () => {
    const t = setup();
    t.plug(xbox());
    t.run();
    for (const button of [1, 2, 5, 3]) {
      t.plug(xbox({ [button]: 1 }));
      t.run(10);
      t.plug(xbox());
      t.run(3);
    }
    expect(t.actions).toEqual(['shiftUp', 'shiftDown', 'camera']);
  });

  it('looks where the right stick points', () => {
    const t = setup();
    for (const [axes, x, y] of [
      [[0, 0, -1, 0], -1, 0],
      [[0, 0, 0, 1], 0, -1],
      [[0, 0, 0, -1], 0, 1],
    ] as const) {
      t.plug(xbox({}, axes));
      t.run();
      expect(t.controls.look.x).toBeCloseTo(x, 5);
      expect(t.controls.look.y).toBeCloseTo(y, 5);
    }
  });

  it('can be plugged in, swapped and pulled out while driving', () => {
    const t = setup();
    // A button held while the controller appears is not a press.
    t.plug(null, xbox({ 1: 1, 7: 1 }, undefined, { index: 1 }));
    expect(t.run(3).throttle).toBe(1);
    expect(t.actions).toEqual([]);
    // The one touched last wins. Devices without the standard layout are left out.
    t.plug(
      xbox({ 6: 1 }, undefined, { timestamp: 9 }),
      xbox({ 7: 1 }, undefined, { index: 1 }),
      xbox({ 0: 1 }, undefined, { index: 2, timestamp: 99, mapping: '' }),
    );
    expect(t.run()).toMatchObject({ throttle: 0, brake: 1, handbrake: 0 });
    t.plug(null, null);
    expect(t.run()).toEqual({ throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0 });
  });

  it('says which device is in use, for the on-screen help', () => {
    const t = setup();
    t.plug(xbox({ 7: 1 }));
    t.run(3);
    t.plug(xbox());
    t.run(3);
    t.press('KeyW');
    expect(t.devices).toEqual(['gamepad', 'keyboard']);
  });
});

describe('on the d-pad', () => {
  const pressed = (paging: boolean): (Action | CarCommand)[] => {
    const t = setup();
    t.controls.paging = paging;
    t.plug(xbox());
    t.run();
    for (const button of [13, 14, 15, 8]) {
      t.plug(xbox({ [button]: 1 }));
      t.run(3);
      t.plug(xbox());
      t.run(3);
    }
    return t.actions;
  };
  it('opens the telemetry, and turns its pages instead of indicating', () => {
    expect(pressed(false)).toEqual(['telemetry', 'indicators.left', 'indicators.right', 'quick']);
    expect(pressed(true)).toEqual(['telemetry', 'telemetryPrevious', 'telemetryNext', 'quick']);
  });
});

describe('in the menu', () => {
  const inMenu = () => {
    const t = setup();
    t.controls.inMenu = true;
    return t;
  };

  it('turns keys into steps and keeps them from the car', () => {
    const t = inMenu();
    for (const code of ['ArrowDown', 'KeyW', 'ArrowRight', 'KeyA', 'Enter', 'Space', 'KeyE', 'KeyQ', 'Escape'])
      expect(t.press(code)).toBe(true);
    expect(t.steps).toEqual(['down', 'up', 'right', 'left', 'accept', 'accept', 'nextTab', 'previousTab', 'back']);
    expect(t.actions).toEqual([]);
    expect(t.run(30)).toEqual({ throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0 });
  });

  it('repeats held directions, but never a switch', () => {
    const t = inMenu();
    for (let i = 0; i < 3; i++) for (const code of ['ArrowRight', 'Enter']) t.press(code, { repeat: i > 0 });
    expect(t.steps.filter((s) => s === 'right')).toHaveLength(3);
    expect(t.steps.filter((s) => s === 'accept')).toHaveLength(1);
  });

  it('is worked with the d-pad, the left stick and the buttons', () => {
    const t = inMenu();
    for (const pad of [xbox({ 13: 1 }), xbox({}, [0, -1, 0, 0]), xbox({ 15: 1 }), xbox({}, [-0.9, 0.3, 0, 0])]) {
      t.plug(pad);
      t.run(2);
      t.plug(xbox());
      t.run(2);
    }
    expect(t.steps.splice(0)).toEqual(['down', 'up', 'right', 'left']);
    for (const button of [0, 5, 4, 1]) {
      t.plug(xbox({ [button]: 1 }));
      t.run(60);
      t.plug(xbox());
      t.run();
    }
    expect(t.steps.splice(0)).toEqual(['accept', 'nextTab', 'previousTab', 'back']);
    // One second of holding: one step, a pause, then a quick run.
    t.plug(xbox({ 15: 1 }));
    t.run(60);
    expect(t.steps.length).toBeGreaterThan(6);
    expect(t.steps.length).toBeLessThan(13);
    expect(t.actions).toEqual([]);
  });

  it('jumps between groups with the triggers, and takes changes back with X', () => {
    const t = inMenu();
    t.plug(xbox());
    t.run();
    for (const button of [7, 6, 2, 8]) {
      t.plug(xbox({ [button]: 1 }));
      t.run(3);
      t.plug(xbox());
      t.run(3);
    }
    expect(t.steps).toEqual(['nextGroup', 'previousGroup', 'revert', 'quick']);
    expect(t.run()).toEqual({ throttle: 0, brake: 0, steer: 0, handbrake: 0, clutch: 0 });
  });

  it('starts afresh in both directions: what is held does nothing on the other side', () => {
    const t = setup();
    // Steering into a corner while the menu opens.
    t.plug(xbox({}, [0.9, 0, 0, 0]));
    t.run();
    t.controls.inMenu = true;
    t.run(90);
    expect(t.steps).toEqual([]);
    t.plug(xbox());
    t.run();
    t.plug(xbox({}, [0.9, 0, 0, 0]));
    t.run();
    expect(t.steps).toEqual(['right']);
    // Choosing something with A while the gas is down already.
    t.plug(xbox());
    t.run();
    t.plug(xbox({ 0: 1, 7: 1 }));
    t.run();
    t.controls.inMenu = false;
    expect(t.run(5)).toMatchObject({ handbrake: 0, throttle: 1 });
    t.plug(xbox());
    t.run();
    t.plug(xbox({ 0: 1 }));
    expect(t.run()).toMatchObject({ handbrake: 1 });
  });

  it('looks around the car with the right stick, and can point with the left one', () => {
    const t = inMenu();
    t.controls.pointing = true;
    t.plug(xbox({}, [0.6, -0.8, 1, 0]));
    t.run(3);
    expect(t.controls.look.x).toBeCloseTo(1, 5);
    expect({ ...t.controls.stick }).toEqual({ x: 0.6, y: 0.8 });
    expect(t.steps).toEqual([]);
  });

  it('opens with Escape or the Menu button, and the button that closes it does nothing else', () => {
    const t = setup();
    expect(t.press('Escape')).toBe(true);
    t.plug(xbox());
    t.run();
    t.plug(xbox({ 9: 1 }));
    t.run();
    expect(t.actions.splice(0)).toEqual(['menu', 'menu']);
    t.controls.inMenu = true;
    t.plug(xbox());
    t.run();
    t.plug(xbox({ 1: 1 }));
    t.run();
    expect(t.steps).toEqual(['back']);
    // B also shifts up, but not until it is pressed again.
    t.controls.inMenu = false;
    t.run(5);
    expect(t.actions).toEqual([]);
  });
});

describe('camera', () => {
  const settle = (rig: CameraRig, car: Car, x = 0, y = 0): void => {
    for (let i = 0; i < 120; i++) rig.update(car, { x, y }, FRAME);
  };
  /** Direction the camera looks in, in the car's frame: +x left, +z ahead. */
  const gaze = (camera: PerspectiveCamera, car: Car): Vector3 =>
    camera.getWorldDirection(new Vector3()).applyQuaternion(car.quaternion.clone().invert());

  it('pans in every view and comes back when let go', () => {
    const camera = new PerspectiveCamera(),
      rig = new CameraRig(camera);
    const car = new Car({}, { quaternion: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 2) });
    for (let view = 0; view < CameraRig.views.length; view++) {
      rig.view = view;
      settle(rig, car);
      expect(gaze(camera, car).z).toBeGreaterThan(0.9);
      settle(rig, car, -1, 0);
      expect(gaze(camera, car).x).toBeGreaterThan(0.9);
      settle(rig, car, 1, 0);
      expect(gaze(camera, car).x).toBeLessThan(-0.9);
      settle(rig, car, 0, -1);
      expect(gaze(camera, car).z).toBeLessThan(-0.9);
      settle(rig, car);
      expect(gaze(camera, car).z).toBeGreaterThan(0.9);
    }
    rig.view = 4;
    expect(rig.view).toBe(0);
  });

  it('shakes with flat spots, unless that is turned off', () => {
    const shake = (on: boolean, depth: number): number => {
      const camera = new PerspectiveCamera(),
        rig = new CameraRig(camera),
        car = new Car();
      rig.shake = on;
      car.reset({ speed: 20 });
      car.simulation.drivetrain.selectGear(0);
      if (depth > 0) car.simulation.wheels[0].tire.flatSpots.grind(0, depth);
      const tilt: number[] = [];
      for (let i = 0; i < 90; i++) {
        car.update(FRAME);
        rig.update(car, { x: 0, y: 0 }, FRAME);
        if (i > 30) tilt.push(camera.getWorldDirection(new Vector3()).y);
      }
      return Math.max(...tilt) - Math.min(...tilt);
    };
    expect(shake(true, 0.004)).toBeGreaterThan(shake(true, 0) + 0.002);
    expect(shake(false, 0.004)).toBeLessThan(shake(false, 0) + 0.001);
  });

  it('keeps its distance while swinging around the car', () => {
    const camera = new PerspectiveCamera(),
      rig = new CameraRig(camera),
      car = new Car();
    settle(rig, car);
    const away = (): number => Math.hypot(camera.position.x - car.position.x, camera.position.z - car.position.z);
    const before = away();
    for (let i = 0; i < 60; i++) {
      rig.update(car, { x: i % 2 ? 0.001 : -0.001, y: -1 }, FRAME);
      expect(away()).toBeCloseTo(before, 5);
    }
    // Trembling around "straight back" must not make it swing from side to side.
    expect(gaze(camera, car).z).toBeLessThan(-0.9);
  });
});
