import { type Object3D, Vector3 } from 'three';

import type { Car } from '../../../src/index.js';
import { isMesh } from '../../../src/three.js';

interface Shape {
  /** Outline on the ground, as x and z pairs. */
  readonly outline: readonly (readonly [x: number, z: number])[];
  readonly kind: 'ground' | 'obstacle';
  readonly color: string;
}

/** Outlines of everything that stands or lies on the ground, seen from above. */
export function mapShapes(track: Object3D): Shape[] {
  const shapes: Shape[] = [];
  track.updateWorldMatrix(true, true);
  track.traverse((object) => {
    if (!isMesh(object)) return;
    const { geometry, matrixWorld, userData } = object;
    if (userData['map'] === 'none' || userData['map'] === 'road') return;
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox!;
    // The floor of the infield is the background.
    if (max.x - min.x > 140) return;
    const corners = [
      [min.x, min.z],
      [max.x, min.z],
      [max.x, max.z],
      [min.x, max.z],
    ] as const;
    const outline = corners.map(([x, z]) => {
      const p = new Vector3(x, max.y, z).applyMatrix4(matrixWorld);
      return [p.x, p.z] as const;
    });
    const surface: unknown = userData['surface'];
    const color = { gravel: '#a8906a', grass: '#6f8f46', ice: '#cfe6ee', wet: '#5f7480', asphalt: '#2b3036' }[
      String(surface)
    ];
    shapes.push({ outline, kind: color ? 'ground' : 'obstacle', color: color ?? '#ffffff' });
  });
  return shapes;
}

/** Metres from the middle of the map to its edge. */
const RANGE = 95;

/** A round map that turns with the car, which sits a little below the middle to show more of what is ahead. */
export class RoundMap {
  readonly element = document.createElement('canvas');
  private readonly context = this.element.getContext('2d')!;

  constructor(
    private readonly shapes: readonly Shape[],
    /** The middle of the race track, and its width in metres. */
    private readonly road: { readonly line: readonly Vector3[]; readonly width: number },
  ) {
    this.element.id = 'map';
    this.element.setAttribute('role', 'img');
    this.element.setAttribute('aria-label', 'Map of the surroundings');
  }

  update(car: Car, others: readonly Car[] = [], ours = true): void {
    const { element, context: c } = this;
    const size = Math.round(element.clientWidth * Math.min(devicePixelRatio, 2));
    if (size === 0) return;
    if (element.width !== size || element.height !== size) element.width = element.height = size;
    const radius = size / 2,
      scale = radius / RANGE,
      forward = new Vector3(0, 0, 1).applyQuaternion(car.quaternion),
      heading = Math.atan2(forward.x, forward.z);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, size, size);
    c.save();
    c.beginPath();
    c.arc(radius, radius, radius - 1, 0, 2 * Math.PI);
    c.clip();
    c.fillStyle = 'rgb(13 17 23 / 0.62)';
    c.fillRect(0, 0, size, size);
    c.translate(radius, radius * 1.3);
    c.rotate(heading);
    // The car looks along +z with +x on its left, so both axes point the other way on screen.
    c.scale(-scale, -scale);
    c.translate(-car.position.x, -car.position.z);

    // Slab joints every 20 metres, so that movement shows on empty ground.
    c.lineWidth = 1 / scale;
    c.strokeStyle = 'rgb(255 255 255 / 0.13)';
    c.beginPath();
    const near = (v: number): number => Math.floor(v / 20) * 20;
    for (let d = -100; d <= 100; d += 20) {
      const x = near(car.position.x) + d,
        z = near(car.position.z) + d;
      c.moveTo(x, car.position.z - 120);
      c.lineTo(x, car.position.z + 120);
      c.moveTo(car.position.x - 120, z);
      c.lineTo(car.position.x + 120, z);
    }
    c.stroke();
    if (ours) this.drawTrack(scale);
    for (const other of others) {
      c.beginPath();
      c.arc(other.position.x, other.position.z, (size * 0.026) / scale, 0, 2 * Math.PI);
      c.fillStyle = other.config.visuals.paint;
      c.strokeStyle = 'rgb(13 17 23 / 0.9)';
      c.lineWidth = (size * 0.008) / scale;
      c.globalAlpha = 1;
      c.fill();
      c.stroke();
    }
    c.restore();

    const arrow = size * 0.042;
    c.translate(radius, radius * 1.3);
    c.beginPath();
    c.moveTo(0, -arrow * 1.35);
    c.lineTo(arrow, arrow);
    c.lineTo(0, arrow * 0.45);
    c.lineTo(-arrow, arrow);
    c.closePath();
    c.fillStyle = '#ffffff';
    c.strokeStyle = 'rgb(13 17 23 / 0.9)';
    c.lineWidth = size * 0.008;
    c.stroke();
    c.fill();
  }

  private drawTrack(scale: number): void {
    const { context: c } = this;
    c.beginPath();
    for (const { x, z } of this.road.line) c.lineTo(x, z);
    c.closePath();
    c.lineJoin = 'round';
    c.strokeStyle = 'rgb(236 240 242 / 0.5)';
    c.lineWidth = this.road.width + 2.5 / scale;
    c.stroke();
    c.strokeStyle = '#2b3036';
    c.lineWidth = this.road.width;
    c.stroke();
    for (const { outline, kind, color } of this.shapes) {
      c.beginPath();
      for (const [x, z] of outline) c.lineTo(x, z);
      c.closePath();
      c.fillStyle = c.strokeStyle = color;
      c.globalAlpha = kind === 'ground' ? 0.55 : 0.95;
      c.fill();
      // Keeps thin poles and bumps visible.
      c.lineWidth = (kind === 'ground' ? 0 : 1.6) / scale;
      if (kind === 'obstacle') c.stroke();
    }
  }
}
