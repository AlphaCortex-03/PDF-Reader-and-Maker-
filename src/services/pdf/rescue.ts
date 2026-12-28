/** Takes pictures out of a PDF, and rebuilds PDFs that are damaged. */
import {
  concatTransformationMatrix, drawObject, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef,
  popGraphicsState, pushGraphicsState,
} from '@cantoo/pdf-lib';
import { canvasToBlob, parseJpeg, releaseCanvas } from '../imaging';
import { closePdfJsDoc, isPasswordError, loadPdfJsDoc, renderPage, rewriteAsImages } from '../pdfEngine';
import { channels } from './compress';

type Progress = (current: number, total: number) => void;
const N = (s: string) => PDFName.of(s);
/** Lines, bullets and icons smaller than this are not worth saving. */
const MIN_SIDE = 24;

/**
 * Every picture stored in the PDF. Ordinary JPEG photos come out exactly as they were stored, without
 * re-encoding. Every other kind is drawn at its own full size and saved as PNG.
 */
export async function extractPictures(bytes: Uint8Array, onProgress?: Progress): Promise<Blob[]> {
  const doc = await PDFDocument.load(bytes);
  const found: Array<{ ref: PDFRef; s: PDFRawStream; w: number; h: number }> = [];
  const masks = new Set<unknown>();
  for (const [ref, s] of doc.context.enumerateIndirectObjects()) {
    if (!(s instanceof PDFRawStream) || s.dict.lookup(N('Subtype')) !== N('Image')) continue;
    masks.add(s.dict.get(N('SMask')));
    masks.add(s.dict.get(N('Mask')));
    const w = s.dict.lookup(N('Width')), h = s.dict.lookup(N('Height'));
    if (w instanceof PDFNumber && h instanceof PDFNumber && Math.min(w.asNumber(), h.asNumber()) >= MIN_SIDE)
      found.push({ ref, s, w: w.asNumber(), h: h.asNumber() });
  }
  const pictures = found.filter((f) => !masks.has(f.ref));
  if (!pictures.length) throw new Error('This PDF has no pictures inside');

  const out: Array<Blob | null> = [];
  const toDraw: Array<{ slot: number; page: number; k: number }> = [];
  for (const [slot, { ref, s, w, h }] of pictures.entries()) {
    const d = s.dict;
    const plain = d.lookup(N('Filter')) === N('DCTDecode') && !d.has(N('SMask')) && !d.has(N('Mask')) && !d.has(N('Decode'));
    const jpg = plain ? parseJpeg(s.getContents()) : null;
    if (jpg && channels(doc, d) === jpg.components) {
      out.push(new Blob([jpg.clean as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }));
      continue;
    }
    out.push(null);
    // Give the picture a page of its own, so the PDF reader decodes whatever format it is in.
    const k = Math.min(1, 14_000 / Math.max(w, h));
    const page = doc.addPage([w * k, h * k]);
    const name = page.node.newXObject('Pic', ref);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(w * k, 0, 0, h * k, 0, 0), drawObject(name), popGraphicsState());
    toDraw.push({ slot, page: doc.getPageCount(), k });
  }
  if (toDraw.length) {
    const view = await loadPdfJsDoc(await doc.save());
    try {
      for (const [i, { slot, page, k }] of toDraw.entries()) {
        onProgress?.(i + 1, toDraw.length);
        const { canvas } = await renderPage(view, page, () => 1 / k);
        out[slot] = await canvasToBlob(canvas, 'image/png');
        releaseCanvas(canvas);
      }
    } finally {
      closePdfJsDoc(view);
    }
  }
  return out.filter((b): b is Blob => b !== null);
}

export interface Repaired { bytes: Uint8Array; pages: number; asImages: boolean }

/** How many pages can be read, or 0. */
async function readablePages(bytes: Uint8Array): Promise<number> {
  try {
    const doc = await loadPdfJsDoc(bytes);
    try {
      let n = 0;
      for (let i = 1; i <= doc.numPages; i++)
        try { await (await doc.getPage(i)).getOperatorList(); n++; } catch { /* This page is lost. */ }
      return n;
    } finally {
      closePdfJsDoc(doc);
    }
  } catch (e) {
    if (isPasswordError(e)) throw new Error('This PDF has a password. Only PDFs without one can be repaired.');
    return 0;
  }
}

/** Rebuilds the file from the parts that can still be read. */
export async function repairPdf(input: Uint8Array, onProgress?: Progress): Promise<Repaired> {
  // Mail and download errors can leave other data in front of the PDF.
  const head = new TextDecoder('latin1').decode(input.subarray(0, 4096)).indexOf('%PDF-');
  const bytes = head > 0 ? input.slice(head) : input;
  const seen = await readablePages(bytes);

  let best: Repaired | null = null;
  try {
    // Reads every object it can find instead of trusting the file's own index, then writes a new index.
    const src = await PDFDocument.load(bytes, { throwOnInvalidObject: false, updateMetadata: false });
    const out = await PDFDocument.create();
    for (const i of src.getPageIndices())
      try { out.addPage((await out.copyPages(src, [i]))[0]); } catch { /* This page is lost. */ }
    if (out.getPageCount()) {
      const rebuilt = await out.save();
      const pages = await readablePages(rebuilt);
      if (pages) best = { bytes: rebuilt, pages, asImages: false };
    }
  } catch {
    // Too damaged to rebuild with its text. Try the pages as pictures instead.
  }
  if (seen > (best?.pages ?? 0)) {
    try {
      best = { bytes: await rewriteAsImages(bytes, 2480, 0.9, undefined, onProgress), pages: seen, asImages: true };
    } catch {
      // Keep whatever was rebuilt above.
    }
  }
  if (!best) throw new Error('Nothing in this file could be recovered');
  return best;
}
