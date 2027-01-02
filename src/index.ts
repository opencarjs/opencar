export { Car, type CarOptions } from './Car.js';
export { LooseParts, type LoosePartsOptions } from './view/LooseParts.js';
export { Rewind, type RewindOptions } from './Rewind.js';
export { CarGroup, type CarGroupOptions, SimulationGroup } from './CarGroup.js';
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
export { type AwdSystemName, awdSystems } from './config/awdSystems.js';
export { type FeelName, feels } from './config/feels.js';
export { presets, type PresetName } from './config/presets.js';
export { engineModels, type EngineModelId } from './audio/engineModels.js';
export { CarAudio, type CarAudioOptions } from './audio/CarAudio.js';
export {
  CarSimulation,
  type CarFluids,
  type CarFuel,
  type CarSave,
  type CarInput,
  type CarTemperatures,
  type PerWheel,
  type Headlamp,
  type Pose,
} from './physics/CarSimulation.js';
export type {
  Attitude,
  CarCommand,
  CarState,
  EngineCondition,
  BodyPart,
  BodyPartCondition,
  ClutchCondition,
  GearboxCondition,
  Differential,
  Fluid,
  FuelLevel,
  LampName,
  Lamps,
  LightSwitch,
  LightSwitches,
  Rain,
  TireCondition,
  Wind,
} from './state/carState.js';
export type {
  AnyCarEventListener,
  BlowoutCause,
  CarEvent,
  CarEventListener,
  CarEventMap,
  CarEventName,
  CollisionEvent,
  ClutchDamageCause,
  DifferentialBreakCause,
  EngineDamageCause,
  GearboxDamageCause,
  GearBreakCause,
  LeakCause,
  GameEventMap,
  GameEventName,
  LightsEvent,
  WheelIndex,
} from './state/events.js';
export { createMachine, type EventOf, type Machine, type StateOf } from './state/machine.js';
export { createStore, type Listener, type ReadonlyStore, type Store, type SubscribeOptions } from './state/store.js';
export type { Drivetrain } from './physics/Drivetrain.js';
export type { PowertrainHeat } from './physics/PowertrainHeat.js';
export type { SoftBody } from './physics/SoftBody.js';
export type { Air } from './physics/Air.js';
export type { FlatFace, FlatSpots } from './physics/FlatSpots.js';
export type { Tire } from './physics/Tire.js';
export { PUDDLE_TILE, puddleAt, waterAt, type Wetness } from './physics/Rain.js';
export type { AxleName, Wheel } from './physics/Wheel.js';
export { activeAero, type ActiveAeroOptions } from './parts/activeAero.js';
export {
  type Breakage,
  type CarPart,
  definePart,
  type PartCommand,
  type PartContext,
  type PartInstance,
  type PartStates,
  type PartView,
} from './parts/part.js';
export { type PopUpLightOptions, popUpLights, type PopUpModel } from './parts/popUpLights.js';
export type { LampMeshes } from './view/lamps.js';
export { CarView, type CarModel } from './view/CarView.js';
export { FlatWorld, type PushableBody, RayHit, type VehicleWorld } from './world/VehicleWorld.js';
export { MeshWorld, type MeshWorldOptions } from './world/MeshWorld.js';
export { AutoDriver, type AutoDriverOptions, type DrivenCar, type DriverTarget } from './drive/AutoDriver.js';
export type { RouteLine } from './drive/line.js';
export { Route, type RouteOptions, type RoutePoint, type RouteSpot } from './drive/Route.js';
export * from './extras/index.js';
export * from './net/index.js';
export { CombinedWorld } from './world/CombinedWorld.js';
export { createRoad, type RoadOptions } from './world/road.js';
export { type HeightGridOptions, HeightWorld, type HeightWorldOptions } from './world/HeightWorld.js';
