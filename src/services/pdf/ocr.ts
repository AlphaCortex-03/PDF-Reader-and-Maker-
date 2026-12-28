import type { Worker } from 'tesseract.js';

export interface OcrWord { text: string; x0: number; y0: number; x1: number; y1: number }
export interface OcrResult { text: string; words: OcrWord[] }

let current: Promise<Worker> | null = null;
let report: ((p: number) => void) | undefined;

/** The recogniser and its English model are packed inside the app, so nothing is downloaded. */
function worker(): Promise<Worker> {
  current ??= (async () => {
    const { createWorker } = await import('tesseract.js');
    const base = new URL('ocr/', document.baseURI).href;
    return createWorker('eng', 1, {
      workerPath: `${base}worker.min.js`,
      corePath: `${base}tesseract-core-simd-lstm.wasm.js`,
      langPath: base.replace(/\/$/, ''),
      gzip: false,
      cacheMethod: 'none',
      workerBlobURL: false,
      logger: (m) => { if (m.status === 'recognizing text') report?.(m.progress); },
    });
  })().catch((e) => {
    current = null;
    console.error('OCR could not start', e);
    throw new Error('Text recognition could not start on this device');
  });
  return current;
}

export async function recognize(image: HTMLCanvasElement | Blob, onProgress?: (p: number) => void): Promise<OcrResult> {
  const w = await worker();
  report = onProgress;
  const { data } = await w.recognize(image, {}, { text: true, blocks: true });
  const words: OcrWord[] = [];
  for (const b of data.blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines)
        for (const word of l.words)
          if (word.confidence > 30 && word.text.trim())
            words.push({ text: word.text, x0: word.bbox.x0, y0: word.bbox.y0, x1: word.bbox.x1, y1: word.bbox.y1 });
  return { text: words.length ? data.text.trim() : '', words };
}

export async function stopOcr() {
  const w = current;
  current = null;
  await (await w?.catch(() => null))?.terminate();
}
