import { jobs } from './jobs';

self.onmessage = async ({ data: { id, name, args } }: MessageEvent) => {
  try {
    const result = await (jobs[name as keyof typeof jobs] as (...a: unknown[]) => Promise<unknown>)(...args);
    self.postMessage({ id, result });
  } catch (e) {
    self.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
};
