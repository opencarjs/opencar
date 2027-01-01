import type { InstancedMesh, Mesh, Object3D } from 'three';

// Ask three's own markers, not `instanceof`: an app can end up with two copies of three, for example
// through a loader that bundles its own, and their classes do not recognise each other's objects.

export const isMesh = (object: Object3D): object is Mesh => 'isMesh' in object && object.isMesh === true;
export const isInstancedMesh = (object: Object3D): object is InstancedMesh =>
  'isInstancedMesh' in object && object.isInstancedMesh === true;
