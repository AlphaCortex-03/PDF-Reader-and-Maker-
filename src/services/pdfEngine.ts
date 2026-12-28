import {
  BlendMode, degrees, EncryptedPDFError, PDFDocument, PDFName, PageSizes, rgb, StandardFonts, type PDFImage, type PDFPage,
} from '@cantoo/pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import JSZip from 'jszip';
import type {
  Annotation, CompressionProfile, Folder, ImageAdjustments, PdfDocument, ScanFilter, ScannedPage,
} from '../types';
import { COMPRESSION_PROFILES } from '../constants/tools';
import { ensurePdfExtension } from '../utils/format';
import {
  blobBytes, canvasToBlob, decodeImage, isUnedited, newCanvas, parseJpeg, processPixels, releaseCanvas, renderEdited,
} from './imaging';
import { renderPhoto } from './imaging/client';
import { recompressImages } from './pdf/compress';
import { recognize, type OcrWord } from './pdf/ocr';
import { addHiddenText, TextPainter, visualPage, type HiddenWord } from './pdf/text';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type Progress = (current: number, total: number) => void;

export interface PdfInspectionResult {
  pages: number;
  extractedText: string;
  thumbnailDataUrl: string | null;
  isPasswordProtected: boolean;
}

export async function loadPdfJsDoc(bytes: Uint8Array, password?: string): Promise<PDFDocumentProxy> {
  const asset = (dir: string) => new URL(`pdfjs/${dir}/`, document.baseURI).href;
  return pdfjsLib.getDocument({
    data: bytes.slice(), // PDF.js takes ownership of the buffer it is given
    password,
    cMapUrl: asset('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm'),
    iccUrl: asset('iccs'),
  }).promise as unknown as Promise<PDFDocumentProxy>;
}

export function closePdfJsDoc(doc: PDFDocumentProxy | null | undefined) {
  doc?.loadingTask.destroy().catch(() => {});
}

export function isPasswordError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'PasswordException');
}

export function pdfBlob(bytes: Uint8Array): Blob {
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

export function errorText(err: unknown, fallback: string): string {
  if ((err as { name?: string } | null)?.name === 'QuotaExceededError') return 'Not enough free storage on this device';
  if (err instanceof EncryptedPDFError) return 'This PDF is password-protected. Use Unlock PDF first.';
  if (isPasswordError(err)) return 'This PDF is password-protected. Use Unlock PDF first.';
  return err instanceof Error && err.message && err.message.length < 120 ? err.message : fallback;
}

export async function renderPage(doc: PDFDocumentProxy, n: number, scaleFor: (w: number, h: number) => number) {
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  let scale = scaleFor(base.width, base.height);
  // Stay below the canvas area phones can allocate.
  scale = Math.min(scale, Math.sqrt(36_000_000 / (base.width * base.height)));
  const viewport = page.getViewport({ scale });
  const [canvas, ctx] = newCanvas(viewport.width, viewport.height);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  return { canvas, ctx, page, width: base.width, height: base.height };
}

const fitLongest = (px: number) => (w: number, h: number) => px / Math.max(w, h);

export async function inspectPdf(bytes: Uint8Array, password?: string): Promise<PdfInspectionResult> {
  let doc: PDFDocumentProxy;
  try {
    doc = await loadPdfJsDoc(bytes, password);
  } catch (err) {
    if (isPasswordError(err)) return { pages: 1, extractedText: '', thumbnailDataUrl: null, isPasswordProtected: true };
    throw new Error('This file is damaged or is not a PDF');
  }
  try {
    let thumbnailDataUrl: string | null = null;
    try {
      const { canvas } = await renderPage(doc, 1, fitLongest(420));
      thumbnailDataUrl = canvas.toDataURL('image/jpeg', 0.8);
      releaseCanvas(canvas);
    } catch {
      // A page that cannot be drawn should not block the import.
    }
    const text: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, 25); i++) {
      try {
        const line = await pageText(doc, i);
        if (line) text.push(line);
      } catch {
        // Ignore one unreadable page.
      }
    }
    return { pages: doc.numPages, extractedText: text.join('\n'), thumbnailDataUrl, isPasswordProtected: Boolean(password) };
  } finally {
    closePdfJsDoc(doc);
  }
}

export async function pageText(doc: PDFDocumentProxy, n: number): Promise<string> {
  const content = await (await doc.getPage(n)).getTextContent();
  return content.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : ' ') : '')).join('')
    .replace(/[ \t]+/g, ' ').trim();
}

/** Page previews, delivered one at a time so long documents appear progressively. */
export async function renderThumbnails(
  bytes: Uint8Array, onPage: (index: number, url: string) => void, cancelled: () => boolean, width = 180,
) {
  const doc = await loadPdfJsDoc(bytes);
  try {
    for (let i = 1; i <= doc.numPages && !cancelled(); i++) {
      const { canvas } = await renderPage(doc, i, (w) => width / w);
      onPage(i - 1, canvas.toDataURL('image/jpeg', 0.78));
      releaseCanvas(canvas);
    }
  } finally {
    closePdfJsDoc(doc);
  }
}

/* ---------------- Text and OCR ---------------- */

export interface PageText {
  page: number;
  text: string;
  source: 'embedded' | 'ocr';
  /** Recognised words in points, ready for the hidden text layer. */
  words: HiddenWord[];
}

const toPoints = (words: OcrWord[], k: number, height: number): HiddenWord[] =>
  words.map((w) => ({
    text: w.text, x: w.x0 * k, y: height - w.y1 * k + (w.y1 - w.y0) * k * 0.18,
    width: (w.x1 - w.x0) * k, height: (w.y1 - w.y0) * k,
  }));

export async function extractFullTextPerPage(bytes: Uint8Array, onProgress?: Progress): Promise<PageText[]> {
  const doc = await loadPdfJsDoc(bytes);
  const out: PageText[] = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      onProgress?.(i, doc.numPages);
      const embedded = await pageText(doc, i);
      if (embedded) { out.push({ page: i, text: embedded, source: 'embedded', words: [] }); continue; }
      const { canvas, width, height } = await renderPage(doc, i, fitLongest(2800));
      const res = await recognize(canvas);
      out.push({ page: i, text: res.text, source: 'ocr', words: toPoints(res.words, width / canvas.width, height) });
      releaseCanvas(canvas);
    }
  } finally {
    closePdfJsDoc(doc);
  }
  return out;
}

export async function extractImageOcrText(file: Blob): Promise<string> {
  const bmp = await decodeImage(file);
  const k = Math.min(1, 3200 / Math.max(bmp.width, bmp.height));
  const [c, ctx] = newCanvas(bmp.width * k, bmp.height * k);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const { text } = await recognize(c);
  releaseCanvas(c);
  return text;
}

/** Adds the recognised words under the scanned pages so the PDF can be searched in any reader. */
export async function makeSearchablePdf(bytes: Uint8Array, pages: PageText[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  for (const p of pages) {
    const page = doc.getPage(p.page - 1);
    const v = visualPage(page);
    if (v.angle === 0) {
      const o = v.at(0, 0);
      await addHiddenText(doc, page, p.words.map((w) => ({ ...w, x: w.x + o.x, y: w.y + o.y })));
    }
  }
  return doc.save();
}

/* ---------------- Photos to PDF ---------------- */

export interface BuildPdfFromImagesOptions {
  compression: CompressionProfile;
  pageSize: 'a4' | 'letter' | 'fit';
  orientation: 'auto' | 'portrait' | 'landscape';
  marginPt?: number;
  onProgress?: Progress;
  signal?: AbortSignal;
}

/** Clockwise turn that EXIF asks for. Mirrored variants are not listed and get re-encoded instead. */
const EXIF_TURN: Record<number, 0 | 90 | 180 | 270> = { 1: 0, 3: 180, 6: 90, 8: 270 };

interface Placed { image: PDFImage; width: number; height: number; turn: number }

async function embedPhoto(pdf: PDFDocument, item: ScannedPage, compression: CompressionProfile): Promise<Placed> {
  const profile = COMPRESSION_PROFILES[compression];
  if (isUnedited(item) && (compression === 'high' || compression === 'max')) {
    const raw = await blobBytes(item.source);
    const jpg = parseJpeg(raw);
    const fits = compression === 'max' || (jpg && Math.max(jpg.width, jpg.height) <= profile.maxDim);
    if (jpg && fits && jpg.srgb && jpg.precision === 8 && jpg.components === 3 && jpg.orientation in EXIF_TURN) {
      // Nothing was changed, so the camera's own JPEG goes in untouched: no generation loss at all.
      const image = await pdf.embedJpg(jpg.clean);
      const turn = (EXIF_TURN[jpg.orientation] + item.rotation) % 360;
      const swap = turn % 180 !== 0;
      return { image, turn, width: swap ? jpg.height : jpg.width, height: swap ? jpg.width : jpg.height };
    }
  }
  const { blob, width, height } = await renderPhoto(item.source, item, profile.maxDim, profile.quality);
  const image = await pdf.embedJpg(await blobBytes(blob));
  return { image, turn: 0, width, height };
}

function drawPlaced(page: PDFPage, p: Placed, x: number, y: number, w: number, h: number) {
  const o = { 0: [x, y, 0], 90: [x, y + h, -90], 180: [x + w, y + h, 180], 270: [x + w, y, 90] }[p.turn]!;
  const swap = p.turn % 180 !== 0;
  page.drawImage(p.image, { x: o[0], y: o[1], rotate: degrees(o[2]), width: swap ? h : w, height: swap ? w : h });
}

export async function buildPdfFromImages(images: ScannedPage[], options: BuildPdfFromImagesOptions): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (const [i, item] of images.entries()) {
    if (options.signal?.aborted) throw new Error('Cancelled by user');
    options.onProgress?.(i + 1, images.length);
    const img = await embedPhoto(pdf, item, options.compression);
    if (options.pageSize === 'fit') {
      const k = 841.89 / Math.max(img.width, img.height);
      const size: [number, number] = [img.width * k, img.height * k];
      drawPlaced(pdf.addPage(size), img, 0, 0, size[0], size[1]);
      continue;
    }
    const base = options.pageSize === 'letter' ? PageSizes.Letter : PageSizes.A4;
    const wide = options.orientation === 'landscape' || (options.orientation === 'auto' && img.width > img.height);
    const [pw, ph] = wide ? [base[1], base[0]] : base;
    const m = options.marginPt ?? 18;
    const k = Math.min((pw - m * 2) / img.width, (ph - m * 2) / img.height);
    const w = img.width * k, h = img.height * k;
    drawPlaced(pdf.addPage([pw, ph]), img, (pw - w) / 2, (ph - h) / 2, w, h);
  }
  return pdf.save();
}

/* ---------------- Whole-page image rewriting ---------------- */

export async function rewriteAsImages(
  bytes: Uint8Array, maxDim: number, quality: number,
  edit?: (ctx: CanvasRenderingContext2D, page: number) => void, onProgress?: Progress,
): Promise<Uint8Array> {
  const src = await loadPdfJsDoc(bytes);
  const out = await PDFDocument.create();
  try {
    for (let i = 1; i <= src.numPages; i++) {
      onProgress?.(i, src.numPages);
      const { canvas, ctx, page, width, height } = await renderPage(src, i, fitLongest(maxDim));
      edit?.(ctx, i);
      const img = await out.embedJpg(await blobBytes(await canvasToBlob(canvas, 'image/jpeg', quality)));
      releaseCanvas(canvas);
      const target = out.addPage([width, height]);
      target.drawImage(img, { x: 0, y: 0, width, height });
      // Carry the page's own text over invisibly so search and copy keep working.
      if (page.rotate === 0) {
        const [x0, y0] = page.view;
        const content = await page.getTextContent();
        await addHiddenText(out, target, content.items.flatMap((it) =>
          'str' in it && it.str.trim() && it.width > 0 && Math.abs(it.transform[1]) < 0.01
            ? [{ text: it.str, x: it.transform[4] - x0, y: it.transform[5] - y0, width: it.width, height: it.height || 10 }] : []));
      }
    }
    return await out.save();
  } finally {
    closePdfJsDoc(src);
  }
}

export interface EnhanceOptions { filter: ScanFilter; adjust: ImageAdjustments; pageIndices?: number[] }

export async function enhancePdf(bytes: Uint8Array, o: EnhanceOptions, onProgress?: Progress) {
  return rewriteAsImages(bytes, 3300, 0.92, (ctx) => {
    const img = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    processPixels(img, o.filter, o.adjust);
    ctx.putImageData(img, 0, 0);
  }, onProgress);
}

export async function renderPagePreview(bytes: Uint8Array, page: number, maxDim = 900): Promise<ImageData> {
  const doc = await loadPdfJsDoc(bytes);
  try {
    const { canvas, ctx } = await renderPage(doc, Math.min(page, doc.numPages), fitLongest(maxDim));
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    releaseCanvas(canvas);
    return data;
  } finally {
    closePdfJsDoc(doc);
  }
}

export async function compressPdfBytes(
  bytes: Uint8Array,
  options: { profile: CompressionProfile; targetSizeKb?: number; onProgress?: Progress },
): Promise<{ bytes: Uint8Array; reachedTarget: boolean; warning: string | null }> {
  if (!options.targetSizeKb) {
    const p = COMPRESSION_PROFILES[options.profile];
    const out = await recompressImages(bytes, p.maxDim, p.quality, options.onProgress);
    if (out.length > bytes.length * 0.97)
      return { bytes, reachedTarget: true, warning: 'This PDF is already compact at this quality. The original is unchanged.' };
    return { bytes: out, reachedTarget: true, warning: null };
  }
  const target = options.targetSizeKb * 1024;
  if (bytes.length <= target) return { bytes, reachedTarget: true, warning: 'This PDF is already below the target size.' };
  let best = bytes, asImages = false;
  const attempt = async (candidate: Promise<Uint8Array>, images: boolean) => {
    const c = await candidate;
    if (c.length < best.length) { best = c; asImages = images; }
    return best.length <= target;
  };
  let done = false;
  for (const [dim, q] of [[2480, 0.8], [1754, 0.72], [1400, 0.62], [1100, 0.52]])
    if ((done = await attempt(recompressImages(bytes, dim, q, options.onProgress), false))) break;
  if (!done)
    for (const [dim, q] of [[1754, 0.65], [1400, 0.55], [1150, 0.45], [900, 0.38]])
      if ((done = await attempt(rewriteAsImages(bytes, dim, q, undefined, options.onProgress), true))) break;
  const notes = [
    done ? '' : `The target could not be reached. The closest result is ${Math.round(best.length / 1024)} KB.`,
    asImages ? 'Pages were turned into images to get this small, so check that text is still readable.' : '',
  ].filter(Boolean);
  return { bytes: best, reachedTarget: done, warning: notes.join(' ') || null };
}

/* ---------------- Page tools ---------------- */

export async function mergePdfDocuments(docs: Uint8Array[]): Promise<Uint8Array> {
  const merged = await PDFDocument.create();
  for (const bytes of docs) {
    const src = await PDFDocument.load(bytes);
    for (const page of await merged.copyPages(src, src.getPageIndices())) merged.addPage(page);
  }
  return merged.save();
}

export async function splitPdfByGroups(bytes: Uint8Array, groups: number[][]): Promise<Uint8Array[]> {
  const src = await PDFDocument.load(bytes);
  const outputs: Uint8Array[] = [];
  for (const g of groups) {
    const valid = g.filter((i) => i >= 0 && i < src.getPageCount());
    if (!valid.length) continue;
    const out = await PDFDocument.create();
    for (const page of await out.copyPages(src, valid)) out.addPage(page);
    outputs.push(await out.save());
  }
  return outputs;
}

/** Rebuild with pages in the given order. A page may be left out or repeated. */
export async function organizePdf(bytes: Uint8Array, order: Array<{ index: number; turn: number }>): Promise<Uint8Array> {
  if (!order.length) throw new Error('Keep at least 1 page in the PDF');
  const src = await PDFDocument.load(bytes);
  const out = await PDFDocument.create();
  for (const { index, turn } of order) {
    const [page] = await out.copyPages(src, [index]);
    if (turn) page.setRotation(degrees((page.getRotation().angle + turn) % 360));
    out.addPage(page);
  }
  return out.save();
}

export async function exportPdfToImages(
  bytes: Uint8Array, options: { dpi: number; quality: number; format: 'jpg' | 'png'; onProgress?: Progress },
): Promise<Array<{ pageNumber: number; blob: Blob }>> {
  const doc = await loadPdfJsDoc(bytes);
  const results: Array<{ pageNumber: number; blob: Blob }> = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      options.onProgress?.(n, doc.numPages);
      const { canvas } = await renderPage(doc, n, () => options.dpi / 72);
      results.push({
        pageNumber: n,
        blob: await canvasToBlob(canvas, options.format === 'png' ? 'image/png' : 'image/jpeg', options.quality),
      });
      releaseCanvas(canvas);
    }
  } finally {
    closePdfJsDoc(doc);
  }
  return results;
}

export async function deletePdfPages(bytes: Uint8Array, remove: number[]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  if (new Set(remove).size >= doc.getPageCount()) throw new Error('Cannot delete every page in the PDF.');
  for (const idx of [...new Set(remove)].sort((a, b) => b - a))
    if (idx >= 0 && idx < doc.getPageCount()) doc.removePage(idx);
  return doc.save();
}

export async function insertBlankPdfPage(
  bytes: Uint8Array, insertIndex: number, size: 'match' | 'a4' | 'letter',
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  let dims: [number, number] = size === 'letter' ? PageSizes.Letter : PageSizes.A4;
  if (size === 'match') {
    const v = visualPage(doc.getPage(Math.min(Math.max(0, insertIndex - 1), doc.getPageCount() - 1)));
    dims = [v.width, v.height];
  }
  doc.insertPage(Math.max(0, Math.min(doc.getPageCount(), insertIndex)), dims);
  return doc.save();
}

export async function rotatePdfPages(bytes: Uint8Array, rotations: Record<number, number>): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  doc.getPages().forEach((page, i) => {
    if (rotations[i]) page.setRotation(degrees((page.getRotation().angle + rotations[i] + 360) % 360));
  });
  return doc.save();
}

/** Trim the visible edges, given as fractions of the page as it is seen. */
export async function cropPdf(
  bytes: Uint8Array, m: { left: number; right: number; top: number; bottom: number },
): Promise<Uint8Array> {
  if (m.left + m.right > 0.9 || m.top + m.bottom > 0.9) throw new Error('These margins leave no page behind');
  const doc = await PDFDocument.load(bytes);
  for (const page of doc.getPages()) {
    const v = visualPage(page);
    const a = v.at(m.left * v.width, m.bottom * v.height);
    const b = v.at((1 - m.right) * v.width, (1 - m.top) * v.height);
    page.setCropBox(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  }
  return doc.save();
}

export async function pagesPerSheet(bytes: Uint8Array, count: 2 | 4): Promise<Uint8Array> {
  const src = await PDFDocument.load(bytes);
  // Embedding ignores the page's rotation flag, so remember it and turn the drawing instead.
  const views = src.getPages().map((p) => ({ v: visualPage(p), box: p.getCropBox() }));
  const out = await PDFDocument.create();
  const [pw, ph] = count === 2 ? [PageSizes.A4[1], PageSizes.A4[0]] : PageSizes.A4;
  const cols = 2, rows = count / 2, gap = 14;
  const cw = (pw - gap * (cols + 1)) / cols, ch = (ph - gap * (rows + 1)) / rows;
  let sheet: PDFPage | null = null;
  for (const [i, { v, box }] of views.entries()) {
    if (i % count === 0) sheet = out.addPage([pw, ph]);
    const [e] = await out.embedPages([src.getPage(i)], [{ left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height }])
      .catch(() => []);
    if (!e) continue; // A page without any content stays blank.
    const col = (i % count) % cols, row = Math.floor((i % count) / cols);
    const k = Math.min(cw / v.width, ch / v.height);
    const w = v.width * k, h = v.height * k;
    const x = gap + col * (cw + gap) + (cw - w) / 2;
    const y = ph - gap - row * (ch + gap) - ch + (ch - h) / 2;
    const o = { 0: [x, y, 0], 90: [x, y + h, -90], 180: [x + w, y + h, 180], 270: [x + w, y, 90] }[v.angle]!;
    const swap = v.angle % 180 !== 0;
    sheet!.drawPage(e, { x: o[0], y: o[1], rotate: degrees(o[2]), width: swap ? h : w, height: swap ? w : h });
  }
  return out.save();
}

export async function flattenPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  if (!doc.catalog.has(PDFName.of('AcroForm')) || !doc.getForm().getFields().length)
    throw new Error('This PDF has no form fields to flatten');
  doc.getForm().flatten();
  return doc.save();
}

export async function addHeaderFooter(
  bytes: Uint8Array, o: { header: string; footer: string; align: 'left' | 'center' | 'right'; size: number },
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const paint = new TextPainter(doc);
  const pages = doc.getPages();
  for (const [i, page] of pages.entries()) {
    const v = visualPage(page);
    for (const [template, y] of [[o.header, v.height - 20 - o.size], [o.footer, 20]] as const) {
      const text = template.replace(/\{page\}/g, String(i + 1)).replace(/\{total\}/g, String(pages.length))
        .replace(/\{date\}/g, new Date().toLocaleDateString()).trim();
      if (!text) continue;
      const w = await paint.measure(text, o.size);
      const x = o.align === 'left' ? 32 : o.align === 'right' ? v.width - 32 - w : (v.width - w) / 2;
      await paint.draw(page, text, { ...v.at(x, y), size: o.size, angle: v.angle, color: [0.3, 0.34, 0.42] });
    }
  }
  return doc.save();
}

async function dataUrlBytes(url: string): Promise<Uint8Array> {
  return blobBytes(await (await fetch(url)).blob());
}

/** `rect` is a fraction of the visible page, measured from its top-left. The image keeps its proportions. */
export async function addSignatureToPdfPage(
  bytes: Uint8Array, signatureDataUrl: string, pageIndex: number, rect: { x: number; y: number; width: number },
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(Math.max(0, Math.min(doc.getPageCount() - 1, pageIndex)));
  const v = visualPage(page);
  const img = await doc.embedPng(await dataUrlBytes(signatureDataUrl));
  const w = rect.width * v.width, h = (w * img.height) / img.width;
  page.drawImage(img, {
    ...v.at(rect.x * v.width, Math.max(0, v.height - rect.y * v.height - h)), width: w, height: h, rotate: degrees(v.angle),
  });
  return doc.save();
}

export async function applyAnnotationsToPdfBytes(bytes: Uint8Array, annotations: Annotation[]): Promise<Uint8Array> {
  if (!annotations.length) return bytes;
  const doc = await PDFDocument.load(bytes);
  const paint = new TextPainter(doc);
  const pages = doc.getPages();
  for (const ann of annotations) {
    const page = pages[ann.page - 1];
    if (!page) continue;
    const v = visualPage(page);
    const x = ann.x * v.width, w = ann.width * v.width, h = ann.height * v.height;
    const y = v.height - ann.y * v.height - h;
    const rotate = degrees(v.angle);
    if (ann.type === 'highlight' || ann.type === 'underline') {
      const n = parseInt(ann.color.slice(1), 16);
      const color = rgb((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
      for (const r of ann.rects ?? [ann]) {
        const rx = r.x * v.width, rw = r.width * v.width, rh = r.height * v.height;
        const ry = v.height - r.y * v.height - rh;
        // Multiply keeps the letters fully black under the colour, like a real marker.
        if (ann.type === 'highlight') page.drawRectangle({ ...v.at(rx, ry), width: rw, height: rh, rotate, color, opacity: 0.45, blendMode: BlendMode.Multiply });
        else page.drawLine({ start: v.at(rx, ry), end: v.at(rx + rw, ry), thickness: Math.min(2, Math.max(1, rh * 0.09)), color });
      }
    } else if (ann.type === 'note') {
      const size = 9;
      const lines: string[] = [];
      for (const word of ann.text.split(/\s+/)) {
        const next = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
        if (lines.length && (await paint.measure(next, size)) <= 188) lines[lines.length - 1] = next;
        else lines.push(word);
      }
      const boxH = lines.length * 12 + 12;
      const top = Math.max(boxH, v.height - ann.y * v.height);
      const left = Math.max(0, Math.min(x, v.width - 200));
      page.drawRectangle({
        ...v.at(left, top - boxH), width: 200, height: boxH, rotate,
        color: rgb(1, 0.96, 0.72), borderColor: rgb(0.85, 0.72, 0.2), borderWidth: 1,
      });
      for (const [i, line] of lines.entries())
        await paint.draw(page, line, { ...v.at(left + 6, top - 15 - i * 12), size, angle: v.angle, color: [0.25, 0.2, 0.05] });
    } else if (ann.type === 'signature' && ann.imageDataUrl) {
      const img = await doc.embedPng(await dataUrlBytes(ann.imageDataUrl));
      const k = Math.min(w / img.width, h / img.height);
      const iw = img.width * k, ih = img.height * k;
      page.drawImage(img, { ...v.at(x + (w - iw) / 2, y + (h - ih) / 2), width: iw, height: ih, rotate });
    }
  }
  return doc.save();
}

/* ---------------- Passwords ---------------- */

export async function encryptPdfWithPassword(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  doc.encrypt({
    userPassword: password,
    ownerPassword: password,
    permissions: { printing: 'highResolution', modifying: true, copying: true, annotating: true, fillingForms: true, contentAccessibility: true, documentAssembly: true },
  });
  return doc.save();
}

export async function unlockPdf(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  let src: PDFDocument;
  try {
    src = await PDFDocument.load(bytes, { password });
  } catch {
    throw new Error('Incorrect password');
  }
  // Copying into a fresh document leaves the encryption settings behind.
  const out = await PDFDocument.create();
  for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page);
  return out.save();
}

/* ---------------- Backup ---------------- */

export async function exportLocalZipBackup(
  folders: Folder[],
  documents: PdfDocument[],
  includePersonal: boolean,
): Promise<Blob> {
  const zip = new JSZip();
  const allowedFolders = folders.filter((f) => includePersonal || f.type !== 'personal');
  const folderIdSet = new Set(allowedFolders.map((f) => f.id));
  const allowedDocs = documents.filter(
    (d) => d.deletedAt === null && folderIdSet.has(d.folderId),
  );

  const manifest = {
    version: 3,
    exportedAt: new Date().toISOString(),
    folders: allowedFolders,
    documents: allowedDocs.map((d) => ({
      id: d.id,
      folderId: d.folderId,
      name: d.name,
      pages: d.pages,
      sizeBytes: d.sizeBytes,
      createdAt: d.createdAt,
      modifiedAt: d.modifiedAt,
      favorite: d.favorite,
      isScan: d.isScan,
      extractedText: d.extractedText,
      isPasswordProtected: d.isPasswordProtected,
      filePath: `${d.folderId}/${d.id}_${ensurePdfExtension(d.name)}`,
    })),
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  for (const doc of allowedDocs) {
    zip.file(`${doc.folderId}/${doc.id}_${ensurePdfExtension(doc.name)}`, doc.pdfBytes);
  }

  return await zip.generateAsync({ type: 'blob', streamFiles: true });
}

export async function parseZipBackup(file: File): Promise<{
  folders: Folder[];
  docs: Array<{
    meta: Omit<PdfDocument, 'pdfBytes' | 'thumbnailDataUrl' | 'deletedAt'>;
    bytes: Uint8Array;
  }>;
}> {
  const zip = await JSZip.loadAsync(file);
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) {
    throw new Error('Invalid backup archive: manifest.json missing.');
  }
  const manifest = JSON.parse(await manifestFile.async('string')) as {
    folders: Folder[];
    documents: Array<
      Omit<PdfDocument, 'pdfBytes' | 'thumbnailDataUrl' | 'deletedAt'> & { filePath: string }
    >;
  };

  const docs: Array<{
    meta: Omit<PdfDocument, 'pdfBytes' | 'thumbnailDataUrl' | 'deletedAt'>;
    bytes: Uint8Array;
  }> = [];

  for (const item of manifest.documents || []) {
    const entry = zip.file(item.filePath);
    if (!entry) continue;
    const bytes = await entry.async('uint8array');
    docs.push({ meta: item, bytes });
  }

  // A backup file can be edited by anyone, so accept only the shapes this app writes.
  const okId = (v: unknown) => typeof v === 'string' && /^[\w-]{1,80}$/.test(v);
  const folders = (manifest.folders || []).filter((f) => okId(f.id) && typeof f.name === 'string');
  return { folders, docs: docs.filter((d) => okId(d.meta.id) && okId(d.meta.folderId) && typeof d.meta.name === 'string') };
}

export async function createStarterPdf(
  title: string,
  sections: Array<{ heading: string; body: string[] }>,
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const titleFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const bodyFont = await pdfDoc.embedFont(StandardFonts.Helvetica);

  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const section = sections[sIdx];
    const page = pdfDoc.addPage(PageSizes.A4);
    const { width, height } = page.getSize();

    // Accent header bar
    page.drawRectangle({
      x: 42,
      y: height - 74,
      width: width - 84,
      height: 36,
      color: rgb(0.92, 0.95, 1),
    });
    page.drawText(title, {
      x: 54,
      y: height - 60,
      size: 13,
      font: titleFont,
      color: rgb(0.06, 0.31, 0.72),
    });
    page.drawText(`Page ${sIdx + 1} of ${sections.length}`, {
      x: width - 125,
      y: height - 59,
      size: 10,
      font: bodyFont,
      color: rgb(0.39, 0.45, 0.55),
    });

    page.drawText(section.heading, {
      x: 42,
      y: height - 118,
      size: 18,
      font: titleFont,
      color: rgb(0.06, 0.09, 0.16),
    });

    let y = height - 152;
    for (const para of section.body) {
      const words = para.split(' ');
      let line = '';
      for (const word of words) {
        const next = line ? `${line} ${word}` : word;
        if (bodyFont.widthOfTextAtSize(next, 11.5) <= width - 84) {
          line = next;
        } else {
          page.drawText(line, { x: 42, y, size: 11.5, font: bodyFont, color: rgb(0.15, 0.2, 0.28) });
          y -= 18;
          line = word;
        }
      }
      if (line) {
        page.drawText(line, { x: 42, y, size: 11.5, font: bodyFont, color: rgb(0.15, 0.2, 0.28) });
        y -= 28;
      }
    }
  }

  return await pdfDoc.save();
}
