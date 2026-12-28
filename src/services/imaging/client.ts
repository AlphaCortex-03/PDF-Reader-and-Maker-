import type { ImageEdits } from './index';
import { jobs } from './jobs';

type Jobs = typeof jobs;
type Waiting = { resolve: (v: never) => void; reject: (e: Error) => void; retry: () => void };

let worker: Worker | null | undefined;
let nextId = 0;
const waiting = new Map<number, Waiting>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return (worker = null);
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    const w = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) w?.reject(new Error(data.error));
    else w?.resolve(data.result as never);
  };
  worker.onerror = () => {
    // The worker could not start or ran out of memory: finish everything on the page instead.
    worker?.terminate();
    worker = null;
    const left = [...waiting.values()];
    waiting.clear();
    left.forEach((w) => w.retry());
  };
  return worker;
}

function run<K extends keyof Jobs>(name: K, args: Parameters<Jobs[K]>): ReturnType<Jobs[K]> {
  const here = () => (jobs[name] as (...a: unknown[]) => Promise<unknown>)(...args);
  const w = getWorker();
  if (!w) return here() as ReturnType<Jobs[K]>;
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject, retry: () => here().then(resolve as (v: unknown) => void, reject) });
    w.postMessage({ id, name, args });
  }) as ReturnType<Jobs[K]>;
}

export const preparePhoto = (source: Blob, previewPx: number, detect: boolean) => run('prepare', [source, previewPx, detect]);

/** Only the edits are sent across, not the whole page object that may carry them. */
export const renderPhoto = (source: Blob, { filter, adjust, rotation, crop }: ImageEdits, maxDim: number, quality: number) =>
  run('render', [source, { filter, adjust, rotation, crop }, maxDim, quality]);

export const findPage = (picture: Blob | ImageBitmap) => run('detect', [picture]);
