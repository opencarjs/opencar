import { expect, it } from 'bun:test';

import { engineModelIds } from '../src/audio/engineModels.js';
import type { ModelReport } from './models.worker.js';

it('builds and runs every engine model', async () => {
  // Building all engines in a row takes several seconds, so share them out.
  const count = Math.max(1, Math.min(4, navigator.hardwareConcurrency));
  const reports = await Promise.all(
    Array.from({ length: count }, (_, k) => {
      const worker = new Worker(new URL('./models.worker.ts', import.meta.url));
      return new Promise<readonly ModelReport[]>((resolve, reject) => {
        worker.onmessage = ({ data }: MessageEvent<readonly ModelReport[]>) => resolve(data);
        worker.onerror = (event) => reject(new Error(event.message));
        worker.postMessage(engineModelIds.filter((_id, i) => i % count === k));
      }).finally(() => worker.terminate());
    }),
  );
  expect(
    reports
      .flat()
      .map((r) => r.model)
      .sort(),
  ).toEqual([...engineModelIds].sort());
  expect(reports.flat().filter((r) => !r.finite || r.loudness < 0.01)).toEqual([]);
}, 60_000);
