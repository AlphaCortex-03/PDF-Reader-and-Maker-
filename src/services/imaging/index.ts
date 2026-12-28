import type { CropQuad, ImageAdjustments, ScanFilter } from '../../types';
import { isNeutral, processPixels } from './filters';
import { DETECT_PX, detectPaperQuad } from './detect';
import { FULL_QUAD, isFullQuad, isRectQuad, quadSize, warpQuad } from './geometry';

export * from './filters';
export { DETECT_PX } from './detect';
export * from './geometry';
export { parseJpeg } from './jpeg';

export interface ImageEdits {
  filter: ScanFilter;
  adjust?: ImageAdjustments;
  rotation: 0 | 90 | 180 | 270;
  crop: CropQuad;
}

export function isUnedited(e: ImageEdits): boolean {
  return e.filter === 'original' && isNeutral(e.adjust) && isFullQuad(e.crop);
}

export function newCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const cw = Math.max(1, Math.round(w)), ch = Math.max(1, Math.round(h));
  // In the background worker there is no document. An OffscreenCanvas does the same job there.
  const canvas = typeof document === 'undefined'
    ? (new OffscreenCanvas(cw, ch) as unknown as HTMLCanvasElement)
    : Object.assign(document.createElement('canvas'), { width: cw, height: ch });
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  if (!ctx) throw new Error('Not enough memory to process this image');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return [canvas, ctx];
}

/** Hand canvas memory back right away instead of waiting for garbage collection. */
export function releaseCanvas(c: HTMLCanvasElement) {
  c.width = 0;
  c.height = 0;
}

export async function decodeImage(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This image format is not supported');
  }
}

export function canvasToBlob(c: HTMLCanvasElement, type = 'image/jpeg', quality = 0.92): Promise<Blob> {
  if ('convertToBlob' in c) return (c as unknown as OffscreenCanvas).convertToBlob({ type, quality });
  return new Promise((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode the image'))), type, quality));
}

export async function blobBytes(b: Blob): Promise<Uint8Array> {
  return new Uint8Array(await b.arrayBuffer());
}

/** Crop, straighten, scale, rotate, filter and adjust. The result never exceeds the source resolution. */
export function renderEdited(
  src: CanvasImageSource, srcW: number, srcH: number, edits: ImageEdits, maxDim: number,
): HTMLCanvasElement {
  const { crop, rotation } = edits;
  const size = quadSize(crop, srcW, srcH);
  const scale = Math.min(1, maxDim / Math.max(size.width, size.height));
  const w = Math.max(1, Math.round(size.width * scale));
  const h = Math.max(1, Math.round(size.height * scale));
  const turned = rotation % 180 !== 0;
  const [out, ctx] = newCanvas(turned ? h : w, turned ? w : h);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);

  if (isRectQuad(crop)) {
    ctx.drawImage(src, crop.tl.x * srcW, crop.tl.y * srcH,
      Math.max(1, (crop.tr.x - crop.tl.x) * srcW), Math.max(1, (crop.bl.y - crop.tl.y) * srcH),
      -w / 2, -h / 2, w, h);
  } else {
    // Shrink smoothly first, then unwarp at 1:1, so fine text is averaged instead of skipped.
    const [flat, fctx] = newCanvas(srcW * scale, srcH * scale);
    fctx.fillStyle = '#ffffff';
    fctx.fillRect(0, 0, flat.width, flat.height);
    fctx.drawImage(src, 0, 0, flat.width, flat.height);
    const warped = warpQuad(fctx.getImageData(0, 0, flat.width, flat.height), crop, w, h);
    flat.width = w;
    flat.height = h;
    fctx.putImageData(new ImageData(warped.data as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
    ctx.drawImage(flat, -w / 2, -h / 2);
    releaseCanvas(flat);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);

  if (edits.filter !== 'original' || !isNeutral(edits.adjust)) {
    const img = ctx.getImageData(0, 0, out.width, out.height);
    processPixels(img, edits.filter, edits.adjust);
    ctx.putImageData(img, 0, 0);
  }
  return out;
}

export function detectQuad(src: CanvasImageSource, srcW: number, srcH: number): CropQuad | null {
  const s = DETECT_PX / Math.max(srcW, srcH);
  const [c, ctx] = newCanvas(srcW * s, srcH * s);
  ctx.drawImage(src, 0, 0, c.width, c.height);
  const quad = detectPaperQuad(ctx.getImageData(0, 0, c.width, c.height));
  releaseCanvas(c);
  return quad;
}

/** Two sides of a card on one A4 sheet at 300 DPI, keeping each card's own proportions. */
export async function combineIdCard(front: Blob, back: Blob): Promise<Blob> {
  const [sheet, ctx] = newCanvas(2480, 3508);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  for (const [i, blob] of [front, back].entries()) {
    const bmp = await decodeImage(blob);
    const crop = detectQuad(bmp, bmp.width, bmp.height) ?? FULL_QUAD;
    const card = renderEdited(bmp, bmp.width, bmp.height, { filter: 'original', rotation: 0, crop }, 1900);
    bmp.close();
    const s = Math.min(1900 / card.width, 1300 / card.height);
    const w = card.width * s, h = card.height * s;
    ctx.drawImage(card, (sheet.width - w) / 2, 1754 * i + (1754 - h) / 2, w, h);
    releaseCanvas(card);
  }
  const out = await canvasToBlob(sheet, 'image/jpeg', 0.95);
  releaseCanvas(sheet);
  return out;
}
