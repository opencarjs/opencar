export { Car, type CarOptions } from './Car.js';
export {
  CarConfigError,
  carConfigJsonSchema,
  defaultCarConfig,
  defineCarConfig,
  extendCarConfig,
  parseCarConfig,
  resolveCarConfig,
} from './config/index.js';
export type * from './config/index.js';
export { presets, type PresetName } from './config/presets.js';
export { engineModels, type EngineModelId } from './audio/engineModels.js';
export { CarAudio, type CarAudioOptions } from './audio/CarAudio.js';
export { CarSimulation, type CarInput, type Pose } from './physics/CarSimulation.js';
export type { CarEventListener, CarEventMap, CarEventName, CollisionEvent } from './physics/events.js';
export type { Drivetrain } from './physics/Drivetrain.js';
export type { SoftBody } from './physics/SoftBody.js';
export type { Tire } from './physics/Tire.js';
export type { AxleName, Wheel } from './physics/Wheel.js';
export { CarView, type CarModel } from './view/CarView.js';
export { FlatWorld, RayHit, type VehicleWorld } from './world/VehicleWorld.js';
export { MeshWorld, type MeshWorldOptions } from './world/MeshWorld.js';
