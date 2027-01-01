// Runs a few engine models at full throttle and reports how each one sounds.
import { type EngineModelId } from '../src/audio/engineModels.js';
import { FiringOrder } from '../src/audio/FiringOrder.js';
import { wasmBase64 } from '../src/audio/worklet.generated.js';
import { resolveCarConfig } from '../src/config/index.js';

declare const self: Worker;
export interface ModelReport {
  readonly model: EngineModelId;
  readonly finite: boolean;
  readonly loudness: number;
}

self.onmessage = ({ data: models }: MessageEvent<readonly EngineModelId[]>) => {
  const module = new WebAssembly.Module(Uint8Array.from(atob(wasmBase64), (c) => c.charCodeAt(0)));
  const reports = models.map((model): ModelReport => {
    const engine = new FiringOrder(module);
    engine.build(resolveCarConfig({ audio: { engine: { model } } }));
    engine.hold(5000, 1, false, true, 0);
    let finite = true,
      energy = 0,
      count = 0;
    for (let i = 0; i < 24; i++) {
      for (const v of engine.render(512)) {
        finite &&= Number.isFinite(v);
        energy += v * v;
        count++;
      }
    }
    return { model, finite, loudness: Math.sqrt(energy / count) };
  });
  self.postMessage(reports);
};
