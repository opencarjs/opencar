import { Mesh, type Object3D } from 'three';

/** `instanceof Mesh` alone narrows to `Mesh<any, any, any>`. */
export const isMesh = (object: Object3D): object is Mesh => object instanceof Mesh;
