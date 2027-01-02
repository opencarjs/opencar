import { NEEDS_BYTES, type SoundMessage } from '../protocol.js';
import { CarSynth } from './CarSynth.js';

// The worklet's global scope, which TypeScript's DOM library does not describe.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

registerProcessor(
  'opencar',
  class extends AudioWorkletProcessor {
    private readonly synth = new CarSynth(sampleRate);
    private running = true;

    constructor() {
      super();
      this.port.onmessage = ({ data }: MessageEvent<SoundMessage>) => {
        if (data.type === 'stop') this.running = false;
        this.synth.receive(data);
      };
      // Only the engine message carries anything that could fail to arrive.
      this.port.onmessageerror = () => this.port.postMessage(NEEDS_BYTES);
    }

    process(
      _inputs: readonly Float32Array[][],
      [engine, transmission, road]: readonly [Float32Array[], Float32Array[], Float32Array[]],
    ): boolean {
      this.synth.process(engine[0]!, engine[1]!, transmission[0]!, road[0]!);
      return this.running;
    }
  },
);
