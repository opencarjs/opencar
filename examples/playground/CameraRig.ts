import type { PerspectiveCamera } from 'three';

import { cameraViews, ChaseCamera, type Look } from '../../src/extras/index.js';
import type { Car, VehicleWorld } from '../../src/index.js';

/** `ChaseCamera` from the library, with the order of arguments that the demo uses. */
export class CameraRig {
  static readonly views: readonly string[] = Object.values(cameraViews).map(({ name }) => name);
  private readonly chase: ChaseCamera;

  constructor(camera: PerspectiveCamera) {
    this.chase = new ChaseCamera(camera);
  }

  get view(): number {
    return this.chase.view;
  }
  set view(index: number) {
    this.chase.view = index;
  }

  get shake(): boolean {
    return this.chase.shake;
  }
  set shake(on: boolean) {
    this.chase.shake = on;
  }

  snap(): void {
    this.chase.snap();
  }

  update(car: Car, look: Look, dt: number, world?: VehicleWorld): void {
    this.chase.world = world;
    this.chase.update(car, dt, look);
  }
}
